#include "Milo/NetworkDebugService.h"

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include <chrono>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

#include "cloudyi/network_debug.h"

namespace {

void Expect(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void ValidateEventKinds(const std::vector<milo::NetworkDebugEvent>& events) {
  for (std::vector<milo::NetworkDebugEvent>::const_iterator event =
           events.begin();
       event != events.end(); ++event) {
    Expect(event->kind == "received" || event->kind == "sent" ||
               event->kind == "system" || event->kind == "error",
           "A network event used an unsupported kind.");
  }
}

bool WaitForState(milo::NetworkDebugService* service,
                  const std::string& desiredState,
                  std::size_t minimumPeers,
                  milo::NetworkDebugSnapshot* snapshot,
                  DWORD timeoutMilliseconds = 5000) {
  const ULONGLONG deadline = GetTickCount64() + timeoutMilliseconds;
  do {
    const milo::NetworkDebugPollResult poll = service->Poll();
    ValidateEventKinds(poll.events);
    if (poll.snapshot.state == "error") {
      throw std::runtime_error(poll.snapshot.lastError);
    }
    if (poll.snapshot.state == desiredState &&
        poll.snapshot.peers.size() >= minimumPeers) {
      if (snapshot != nullptr) *snapshot = poll.snapshot;
      return true;
    }
    Sleep(5);
  } while (GetTickCount64() < deadline);
  return false;
}

bool WaitForReceivedHex(milo::NetworkDebugService* service,
                        const std::string& expected,
                        DWORD timeoutMilliseconds = 5000) {
  const ULONGLONG deadline = GetTickCount64() + timeoutMilliseconds;
  std::string combined;
  do {
    const milo::NetworkDebugPollResult poll = service->Poll();
    ValidateEventKinds(poll.events);
    if (poll.snapshot.state == "error") {
      throw std::runtime_error(poll.snapshot.lastError);
    }
    for (std::vector<milo::NetworkDebugEvent>::const_iterator event =
             poll.events.begin();
         event != poll.events.end(); ++event) {
      if (event->kind == "received") combined += event->dataHex;
    }
    if (combined == expected) return true;
    if (combined.size() > expected.size() ||
        expected.compare(0, combined.size(), combined) != 0) {
      return false;
    }
    Sleep(5);
  } while (GetTickCount64() < deadline);
  return false;
}

bool HasReceivedData(milo::NetworkDebugService* service,
                     DWORD observationMilliseconds) {
  const ULONGLONG deadline = GetTickCount64() + observationMilliseconds;
  do {
    const milo::NetworkDebugPollResult poll = service->Poll();
    ValidateEventKinds(poll.events);
    for (std::vector<milo::NetworkDebugEvent>::const_iterator event =
             poll.events.begin();
         event != poll.events.end(); ++event) {
      if (event->kind == "received") return true;
    }
    Sleep(5);
  } while (GetTickCount64() < deadline);
  return false;
}

milo::NetworkDebugStartOptions TcpServerOptions() {
  milo::NetworkDebugStartOptions options;
  options.mode = "tcp-server";
  options.localHost = "127.0.0.1";
  options.localPort = 0;
  return options;
}

milo::NetworkDebugStartOptions TcpClientOptions(std::uint16_t port) {
  milo::NetworkDebugStartOptions options;
  options.mode = "tcp-client";
  options.remoteHost = "127.0.0.1";
  options.remotePort = port;
  return options;
}

milo::NetworkDebugStartOptions UdpOptions(std::uint16_t localPort,
                                          std::uint16_t remotePort) {
  milo::NetworkDebugStartOptions options;
  options.mode = "udp";
  options.localHost = "127.0.0.1";
  options.localPort = localPort;
  options.remoteHost = "127.0.0.1";
  options.remotePort = remotePort;
  return options;
}

void TestTcpBidirectionalAndMultipleClients() {
  milo::NetworkDebugService server;
  milo::NetworkDebugService firstClient;
  milo::NetworkDebugService secondClient;
  std::string error;

  Expect(server.Start(TcpServerOptions(), &error),
         "TCP server start request was rejected.");
  milo::NetworkDebugSnapshot serverSnapshot;
  Expect(WaitForState(&server, "listening", 0, &serverSnapshot),
         "TCP server did not begin listening.");
  Expect(serverSnapshot.localPort != 0,
         "TCP server did not report its assigned port.");

  Expect(firstClient.Start(TcpClientOptions(serverSnapshot.localPort), &error),
         "First TCP client start request was rejected.");
  Expect(secondClient.Start(TcpClientOptions(serverSnapshot.localPort), &error),
         "Second TCP client start request was rejected.");
  milo::NetworkDebugSnapshot firstSnapshot;
  milo::NetworkDebugSnapshot secondSnapshot;
  Expect(WaitForState(&firstClient, "connected", 1, &firstSnapshot),
         "First TCP client did not connect.");
  Expect(WaitForState(&secondClient, "connected", 1, &secondSnapshot),
         "Second TCP client did not connect.");
  Expect(WaitForState(&server, "listening", 2, &serverSnapshot),
         "TCP server did not expose both peers.");

  const std::string binaryHex = "007f80ff4100";
  Expect(firstClient.Send(binaryHex, 0, &error),
         "TCP client binary send was rejected.");
  Expect(WaitForReceivedHex(&server, binaryHex),
         "TCP server did not receive the binary payload.");

  const std::string broadcastHex = "1122334455";
  Expect(server.Send(broadcastHex, 0, &error),
         "TCP broadcast was rejected.");
  Expect(WaitForReceivedHex(&firstClient, broadcastHex),
         "First TCP client did not receive the broadcast.");
  Expect(WaitForReceivedHex(&secondClient, broadcastHex),
         "Second TCP client did not receive the broadcast.");

  std::uint64_t firstPeerId = 0;
  for (std::vector<milo::NetworkDebugPeer>::const_iterator peer =
           serverSnapshot.peers.begin();
       peer != serverSnapshot.peers.end(); ++peer) {
    if (peer->port == firstSnapshot.localPort) firstPeerId = peer->id;
  }
  Expect(firstPeerId != 0, "Unable to match the first TCP client peer.");
  const std::string targetedHex = "a1b2c3";
  Expect(server.Send(targetedHex, firstPeerId, &error),
         "Targeted TCP send was rejected.");
  Expect(WaitForReceivedHex(&firstClient, targetedHex),
         "Targeted TCP data did not reach the selected peer.");
  Expect(!HasReceivedData(&secondClient, 150),
         "Targeted TCP data leaked to another peer.");

  serverSnapshot = server.Snapshot();
  Expect(serverSnapshot.rxBytes >= binaryHex.size() / 2U &&
             serverSnapshot.txBytes >=
                 (broadcastHex.size() + targetedHex.size()) / 2U,
         "TCP server counters were not updated.");

  firstClient.Stop();
  secondClient.Stop();
  server.Stop();
  server.Stop();
  Expect(server.Snapshot().state == "stopped" &&
             server.Snapshot().peers.empty(),
         "TCP Stop must be idempotent and clear peers.");
}

void TestUdpBinaryDatagram() {
  milo::NetworkDebugService receiver;
  milo::NetworkDebugService sender;
  std::string error;
  Expect(receiver.Start(UdpOptions(0, 9), &error),
         "UDP receiver start request was rejected.");
  milo::NetworkDebugSnapshot receiverSnapshot;
  Expect(WaitForState(&receiver, "ready", 0, &receiverSnapshot),
         "UDP receiver did not become ready.");
  Expect(receiverSnapshot.localPort != 0,
         "UDP receiver did not report its assigned port.");

  Expect(sender.Start(UdpOptions(0, receiverSnapshot.localPort), &error),
         "UDP sender start request was rejected.");
  milo::NetworkDebugSnapshot senderSnapshot;
  Expect(WaitForState(&sender, "ready", 0, &senderSnapshot),
         "UDP sender did not become ready.");

  const std::string dataHex = "0001027f80feff00414243";
  Expect(sender.Send(dataHex, 0, &error), "UDP binary send was rejected.");
  Expect(WaitForReceivedHex(&receiver, dataHex),
         "UDP receiver did not receive the complete datagram.");
  Expect(receiver.Snapshot().rxPackets == 1 &&
             receiver.Snapshot().rxBytes == dataHex.size() / 2U,
         "UDP receive counters were not updated.");
  Expect(sender.Snapshot().txPackets == 1 &&
             sender.Snapshot().txBytes == dataHex.size() / 2U,
         "UDP send counters were not updated.");

  std::vector<unsigned char> largeDatagram(60000U);
  for (std::size_t index = 0; index < largeDatagram.size(); ++index) {
    largeDatagram[index] = static_cast<unsigned char>(index & 0xffU);
  }
  const std::string largeHex = [] (const std::vector<unsigned char>& bytes) {
    static const char digits[] = "0123456789abcdef";
    std::string value(bytes.size() * 2U, '0');
    for (std::size_t index = 0; index < bytes.size(); ++index) {
      value[index * 2U] = digits[(bytes[index] >> 4U) & 0x0fU];
      value[index * 2U + 1U] = digits[bytes[index] & 0x0fU];
    }
    return value;
  }(largeDatagram);
  Expect(sender.Send(largeDatagram, 0, &error),
         "Large legal UDP datagram was rejected.");
  Expect(WaitForReceivedHex(&receiver, largeHex),
         "Large UDP datagram was truncated or lost.");

  sender.Stop();
  receiver.Stop();
}

void TestValidationAndBoundedStop() {
  milo::NetworkDebugService service;
  milo::NetworkDebugStartOptions exposed = TcpServerOptions();
  exposed.localHost = "0.0.0.0";
  std::string error;
  Expect(!service.Start(exposed, &error) && !error.empty(),
         "A wildcard listener without LAN consent must be rejected.");

  Expect(service.Start(UdpOptions(0, 9), &error),
         "Validation test UDP service did not start.");
  Expect(WaitForState(&service, "ready", 0, nullptr),
         "Validation test UDP service did not become ready.");
  Expect(!service.Send("abc", 0, &error) && !error.empty(),
         "Odd-length hexadecimal data must be rejected.");
  Expect(!service.Send("zz", 0, &error) && !error.empty(),
         "Non-hexadecimal data must be rejected.");
  std::vector<unsigned char> tooLarge(64U * 1024U + 1U, 0x55U);
  Expect(!service.Send(tooLarge, 0, &error) && !error.empty(),
         "Payloads larger than 64 KiB must be rejected.");

  const std::chrono::steady_clock::time_point started =
      std::chrono::steady_clock::now();
  service.Stop();
  const std::chrono::milliseconds elapsed =
      std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::steady_clock::now() - started);
  Expect(elapsed.count() < 1000,
         "Stop did not join the non-blocking worker in bounded time.");
}

void TestPacketSenderUdpRestartAndLimits() {
  // Only ephemeral loopback endpoints are used. No LAN, multicast or public
  // traffic is sent while validating the packet-sender session contract.
  milo::NetworkDebugService firstReceiver;
  milo::NetworkDebugService secondReceiver;
  milo::NetworkDebugService sender;
  std::string error;
  Expect(firstReceiver.Start(UdpOptions(0, 9), &error),
         "First packet-sender receiver did not start.");
  Expect(secondReceiver.Start(UdpOptions(0, 9), &error),
         "Second packet-sender receiver did not start.");
  milo::NetworkDebugSnapshot firstEndpoint;
  milo::NetworkDebugSnapshot secondEndpoint;
  Expect(WaitForState(&firstReceiver, "ready", 0, &firstEndpoint),
         "First packet-sender receiver did not become ready.");
  Expect(WaitForState(&secondReceiver, "ready", 0, &secondEndpoint),
         "Second packet-sender receiver did not become ready.");

  const std::string firstHex = "00007f80ff414243";
  Expect(sender.Start(UdpOptions(0, firstEndpoint.localPort), &error),
         "Packet-sender initial session was rejected.");
  // Start is asynchronous. A successful Send acknowledges queue admission;
  // actual completion is observed through the receiving endpoint/counters.
  Expect(sender.Send(firstHex, 0, &error),
         "An immediate send after Start was not queued.");
  Expect(WaitForReceivedHex(&firstReceiver, firstHex),
         "The initial packet did not reach the configured endpoint.");
  Expect(sender.Snapshot().txPackets == 1,
         "The initial packet completion was not counted.");

  Expect(sender.Start(UdpOptions(0, secondEndpoint.localPort), &error),
         "Restarting with the new fixed UDP target was rejected.");
  milo::NetworkDebugSnapshot restarted;
  Expect(WaitForState(&sender, "ready", 0, &restarted),
         "Restarted packet-sender session did not become ready.");
  Expect(restarted.remotePort == secondEndpoint.localPort &&
             restarted.txPackets == 0 && restarted.txBytes == 0,
         "A restarted session must replace its target and reset counters.");
  const std::string secondHex = "feff0022";
  Expect(sender.Send(secondHex, 0, &error),
         "The second packet was rejected.");
  Expect(WaitForReceivedHex(&secondReceiver, secondHex),
         "The second packet did not reach the replacement target.");
  Expect(!HasReceivedData(&firstReceiver, 100),
         "Restarted sending leaked to the previous UDP target.");

  Expect(!sender.Send(secondHex, 1, &error),
         "UDP must reject a peer override instead of changing its target.");
  std::vector<unsigned char> tooLargeUdp(65508U, 0x55U);
  Expect(!sender.Send(tooLargeUdp, 0, &error),
         "A UDP datagram exceeding 65507 bytes must be rejected.");
  Expect(!sender.Send(std::string(), 0, &error),
         "An empty packet must be rejected.");
  sender.Stop();
  Expect(!sender.Send(secondHex, 0, &error),
         "A stopped packet-sender session must not accept new sends.");
  firstReceiver.Stop();
  secondReceiver.Stop();
}

void TestMulticastValidationAndReadOnlyInterfaces() {
  std::string error;
  const std::vector<milo::NetworkDebugInterface> interfaces =
      milo::NetworkDebugService::Interfaces(&error);
  Expect(error.empty() && !interfaces.empty(), "IPv4 interface enumeration failed.");
  bool loopbackFound = false;
  for (std::size_t index = 0; index < interfaces.size(); ++index) {
    const milo::NetworkDebugInterface& item = interfaces[index];
    Expect(!item.name.empty() && item.index != 0 &&
               cy_net_ipv4_is_address(item.address.c_str()),
           "Interface enumeration returned an invalid entry.");
    Expect(item.prefixLength >= -1 && item.prefixLength <= 32 &&
               (item.prefixLength < 0 ? item.mask.empty() : cy_net_ipv4_is_address(item.mask.c_str())) &&
               (item.gateway.empty() || cy_net_ipv4_is_address(item.gateway.c_str())),
           "Interface metadata contained an invalid prefix, mask or gateway.");
    if (item.prefixLength >= 0) {
      const unsigned long mask = item.prefixLength == 0 ? 0UL :
          0xffffffffUL << (32 - item.prefixLength);
      const std::string expected = std::to_string(mask >> 24) + "." +
          std::to_string((mask >> 16) & 255UL) + "." +
          std::to_string((mask >> 8) & 255UL) + "." + std::to_string(mask & 255UL);
      Expect(item.mask == expected, "IPv4 mask did not match its prefix length.");
    }
    if (item.loopback && item.address == "127.0.0.1") loopbackFound = true;
    int interfaceError = 0;
    Expect(cy_net_validate_multicast_interface(item.address.c_str(), &interfaceError),
           "A currently enumerated interface was rejected.");
  }
  Expect(loopbackFound, "Loopback IPv4 must be available for isolated tests.");
  int code = 0;
  Expect(cy_net_validate_multicast_interface("0.0.0.0", &code) &&
             cy_net_validate_multicast_interface("", &code),
         "Automatic multicast route should remain supported.");
  Expect(!cy_net_validate_multicast_interface("0.0.0.3", &code) &&
             !cy_net_validate_multicast_interface("example.com", &code),
         "Interface-index encodings and hostnames must be rejected.");
  Expect(cy_net_ipv4_is_multicast("224.0.0.0") &&
             cy_net_ipv4_is_multicast("239.255.255.255") &&
             !cy_net_ipv4_is_multicast("223.255.255.255") &&
             !cy_net_ipv4_is_multicast("240.0.0.0") &&
             !cy_net_ipv4_is_multicast("224.020.20.20") &&
             !cy_net_ipv4_is_multicast("224.20.20.999"),
         "Strict IPv4 multicast validation failed.");

  milo::NetworkDebugService service;
  milo::NetworkDebugStartOptions options = UdpOptions(0, 9);
  options.multicastTtl = 256;
  Expect(!service.Start(options, &error), "Out-of-range multicast TTL accepted.");
  options.multicastTtl = -1;
  Expect(!service.Start(options, &error), "Negative multicast TTL accepted.");
  options.multicastTtl = 1;
  options.multicastGroup = "127.0.0.1";
  Expect(!service.Start(options, &error), "A unicast receive group was accepted.");
  options.multicastGroup = "239.255.42.99";
  options.multicastInterface = "127.0.0.1";
  Expect(!service.Start(options, &error), "Membership must require wildcard binding.");
  options.localHost = "0.0.0.0";
  Expect(!service.Start(options, &error), "Membership without LAN consent accepted.");
  options.allowLan = true;
  options.multicastInterface = "239.255.42.99";
  Expect(!service.Start(options, &error), "A group address cannot be a local interface.");
  options = TcpClientOptions(9);
  options.multicastInterface = "127.0.0.1";
  Expect(!service.Start(options, &error), "TCP cannot use UDP multicast options.");
  options = UdpOptions(0, 9);
  options.remoteHost = "239.255.42.99";
  Expect(!service.Start(options, &error), "Implicit multicast route without consent accepted.");
  Expect(service.Snapshot().state == "stopped" &&
             !service.Snapshot().multicastJoined,
         "Rejected options must not join or open a session.");
}

void TestBroadcastValidationWithoutTraffic() {
  // Synthetic addresses only. No successful session or send is needed here.
  Expect(cy_net_ipv4_is_broadcast_for("192.0.3.255", "192.0.2.14", 23) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.255", "192.0.2.14", 23) &&
             cy_net_ipv4_is_broadcast_for("192.0.2.127", "192.0.2.14", 25) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.127", "192.0.2.137", 25) &&
             cy_net_ipv4_is_broadcast_for("192.0.2.15", "192.0.2.14", 30) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.15", "192.0.2.14", 31) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.14", "192.0.2.14", 32) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.255", "192.0.2.14", -1),
         "Directed broadcasts must match the source subnet and prefix.");
  Expect(cy_net_ipv4_is_broadcast_for("255.255.255.255", "192.0.2.14", 32) &&
             !cy_net_ipv4_is_broadcast_for("255.255.255.255", "0.0.0.0", 24) &&
             !cy_net_ipv4_is_broadcast_for("255.255.255.255", "127.0.0.1", 8) &&
             !cy_net_ipv4_is_broadcast_for("255.255.255.255", "224.0.0.2", 24) &&
             !cy_net_ipv4_is_broadcast_for("192.0.2.0255", "192.0.2.14", 24),
         "Limited broadcast or strict address validation failed.");

  milo::NetworkDebugService service;
  std::string error;
  milo::NetworkDebugStartOptions options = UdpOptions(0, 9);
  options.remoteHost = "255.255.255.255";
  options.allowLan = true;
  Expect(!service.Start(options, &error), "LAN access was mistaken for broadcast consent.");
  options.allowBroadcast = true;
  Expect(!service.Start(options, &error), "Broadcast consent without an adapter identity was accepted.");
  options.broadcastIndex = 42;
  options.broadcastPrefix = 24;
  Expect(!service.Start(options, &error), "Loopback broadcast was accepted.");
  options.localHost = "0.0.0.0";
  Expect(!service.Start(options, &error), "Wildcard broadcast source was accepted.");
  options.localHost = "192.0.2.14";
  options.allowLan = false;
  Expect(!service.Start(options, &error), "Broadcast without LAN access was accepted.");
  options.allowLan = true;
  options.remoteHost = "example.com";
  Expect(!service.Start(options, &error), "Broadcast consent was applied to a hostname.");
  options.remoteHost = "192.0.2.12";
  Expect(!service.Start(options, &error), "Broadcast consent was applied to unicast.");
  options.remoteHost = "239.255.255.255";
  Expect(!service.Start(options, &error), "Broadcast consent was applied to multicast.");
  options.remoteHost = "255.255.255.255";
  options.multicastInterface = "127.0.0.1";
  Expect(!service.Start(options, &error), "Broadcast and multicast options were mixed.");
  options = TcpServerOptions();
  options.allowBroadcast = true;
  Expect(!service.Start(options, &error), "TCP server accepted UDP broadcast consent.");
  options = TcpClientOptions(9);
  options.allowBroadcast = true;
  Expect(!service.Start(options, &error), "TCP client accepted UDP broadcast consent.");
  Expect(service.Snapshot().state == "stopped" && service.Snapshot().txPackets == 0,
         "A rejected broadcast request caused traffic.");
}

void TestUdpSocketOptionsWithoutTraffic() {
  // No multicast send, join, IGMP, wildcard bind, or physical NIC mutation.
  // The only opened socket is bound to loopback. TTL/IF are socket-local.
  int error = 0;
  Expect(cy_net_startup(&error), "Socket option test could not initialize Winsock.");
  cy_net_address addresses[CY_NET_MAX_RESOLVED_ADDRESSES] = {};
  Expect(cy_net_resolve("127.0.0.1", 0, CY_NET_SOCKET_DATAGRAM, 1,
             addresses, CY_NET_MAX_RESOLVED_ADDRESSES, &error) > 0,
         "Socket option test could not resolve loopback.");
  const cy_net_socket socket = cy_net_open_socket(&addresses[0], &error);
  Expect(socket != CY_NET_INVALID_SOCKET && cy_net_bind(socket, &addresses[0], &error),
         "Socket option test could not bind loopback.");
  Expect(cy_net_set_multicast_route(socket, "127.0.0.1", 0, &error),
         "Unable to set explicit loopback multicast interface and TTL.");
  DWORD ttl = 99;
  int size = sizeof(ttl);
  Expect(getsockopt(static_cast<SOCKET>(socket), IPPROTO_IP, IP_MULTICAST_TTL,
             reinterpret_cast<char*>(&ttl), &size) == 0 && ttl == 0,
         "Native multicast TTL was not actually applied to the socket.");
  DWORD route = 0;
  size = sizeof(route);
  Expect(getsockopt(static_cast<SOCKET>(socket), IPPROTO_IP, IP_MULTICAST_IF,
             reinterpret_cast<char*>(&route), &size) == 0 && route != 0,
         "Native multicast interface was not actually applied to the socket.");
  Expect(cy_net_set_multicast_route(socket, "127.0.0.1", 1, &error),
         "Unable to set default multicast TTL.");
  size = sizeof(ttl);
  Expect(getsockopt(static_cast<SOCKET>(socket), IPPROTO_IP, IP_MULTICAST_TTL,
             reinterpret_cast<char*>(&ttl), &size) == 0 && ttl == 1,
         "Default multicast TTL must be one hop.");
  Expect(!cy_net_set_multicast_route(socket, "127.0.0.1", 256, &error) &&
             !cy_net_set_multicast_route(socket, "0.0.0.3", 1, &error),
         "C socket wrapper failed to reject invalid route options.");
  Expect(!cy_net_multicast_membership(socket, "239.255.42.99", "127.0.0.1", 1, &error),
         "C membership wrapper must reject a non-wildcard socket before joining.");
  BOOL enabled = TRUE;
  size = sizeof(enabled);
  Expect(getsockopt(static_cast<SOCKET>(socket), SOL_SOCKET, SO_BROADCAST,
             reinterpret_cast<char*>(&enabled), &size) == 0 && !enabled,
         "SO_BROADCAST must stay disabled by default.");
  size = sizeof(enabled);
  Expect(cy_net_enable_broadcast(socket, &error) &&
             getsockopt(static_cast<SOCKET>(socket), SOL_SOCKET, SO_BROADCAST,
             reinterpret_cast<char*>(&enabled), &size) == 0 && enabled,
         "SO_BROADCAST was not set on the isolated socket.");
  cy_net_close(socket);
  cy_net_cleanup();

  milo::NetworkDebugService service;
  milo::NetworkDebugStartOptions options = UdpOptions(0, 9);
  options.remoteHost = "239.255.42.99";
  options.multicastInterface = "127.0.0.1";
  options.multicastTtl = 0;
  std::string message;
  Expect(service.Start(options, &message), "Isolated send-only configuration failed.");
  milo::NetworkDebugSnapshot snapshot;
  Expect(WaitForState(&service, "ready", 0, &snapshot),
         "Isolated send-only configuration did not become ready.");
  Expect(snapshot.localHost == "127.0.0.1" && snapshot.localPort != 0 &&
             snapshot.multicastInterface == "127.0.0.1" &&
             snapshot.multicastTtl == 0 && snapshot.multicastGroup.empty() &&
             !snapshot.multicastJoined && snapshot.txPackets == 0,
         "Send-only configuration must not auto-join or transmit.");
  service.Stop();
  Expect(!service.Snapshot().multicastJoined && service.Snapshot().state == "stopped",
         "Stop must clear multicast membership state.");
}

}  // namespace

int main() {
  try {
    TestTcpBidirectionalAndMultipleClients();
    TestUdpBinaryDatagram();
    TestValidationAndBoundedStop();
    TestPacketSenderUdpRestartAndLimits();
    TestMulticastValidationAndReadOnlyInterfaces();
    TestBroadcastValidationWithoutTraffic();
    TestUdpSocketOptionsWithoutTraffic();
    std::cout << "Milo network debugging service tests passed.\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
