#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include <atomic>
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <thread>

#include "Milo/AskYiyiService.h"
#include "Milo/ReminderStore.h"

namespace {
using Json = nlohmann::json;
using Clock = std::chrono::steady_clock;
void Expect(bool condition, const char* label) {
  if (!condition) throw std::runtime_error(label);
}

template<typename F>
void Reject(F function) {
  try { function(); } catch (const std::exception&) { return; }
  throw std::runtime_error("expected rejection");
}

struct Socket {
  SOCKET value;
  ~Socket() { if (value != INVALID_SOCKET) closesocket(value); }
};

// Only synthetic data, in-memory SQLite and an ephemeral loopback port.
struct LocalServer {
  Socket listener{socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)};
  std::string url;
  std::string received;
  std::atomic<bool> consumed{false};
  std::thread worker;

  LocalServer() {
    sockaddr_in addr = {};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int size = sizeof(addr);
    Expect(!bind(listener.value, reinterpret_cast<sockaddr*>(&addr), size), "bind");
    Expect(!getsockname(listener.value, reinterpret_cast<sockaddr*>(&addr), &size), "port");
    Expect(!listen(listener.value, 2), "listen");
    url = "http://127.0.0.1:" + std::to_string(ntohs(addr.sin_port)) + "/v1";
  }
  ~LocalServer() { Join(); }
  void Join() { if (worker.joinable()) worker.join(); }
  void Start(const std::string& response, bool stall = false) {
    Join();
    received.clear();
    consumed = false;
    worker = std::thread([this, response, stall] {
      fd_set set;
      FD_ZERO(&set);
      FD_SET(listener.value, &set);
      timeval wait = {4, 0};
      if (select(0, &set, nullptr, nullptr, &wait) <= 0) return;
      Socket client{accept(listener.value, nullptr, nullptr)};
      if (client.value == INVALID_SOCKET) return;
      DWORD timeout = 3000;
      setsockopt(client.value, SOL_SOCKET, SO_RCVTIMEO,
                 reinterpret_cast<const char*>(&timeout), sizeof(timeout));
      char chunk[8192];
      for (;;) {
        const int bytes = recv(client.value, chunk, sizeof(chunk), 0);
        if (bytes <= 0) return;
        received.append(chunk, bytes);
        const auto body = received.find("\r\n\r\n");
        if (body == std::string::npos) continue;
        if (received.find("Content-Length: ") == std::string::npos) return;
        if (received.size() >= body + 4 +
            std::stoul(received.substr(received.find("Content-Length: ") + 16))) break;
      }
      consumed.store(true);
      if (stall) {
        recv(client.value, chunk, sizeof(chunk), 0);
        return;
      }
      // Byte-oriented writes exercise incremental framing and split UTF-8.
      for (char c : response) {
        if (send(client.value, &c, 1, 0) <= 0) break;
      }
      shutdown(client.value, SD_SEND);
    });
  }
};

void RunTests() {
  milo::ReminderStore db;
  db.Open(L":memory:");
  milo::AskYiyiService service;
  auto handle = [&](const std::string& action, const Json& fields) {
    return service.Handle(action, fields, db);
  };
  const Json empty = Json::object();
  Expect(!handle("get", empty)["enabled"].get<bool>(), "disabled by default");
  Json input{{"enabled", true}, {"model", "demo-model"}, {"apiKey", "synthetic-key"}};
  for (const char* value : {"http://1.1.1.1/v1", "http://example.com", "http://127.0.0.1.example",
      "https://a:b@host", "https://one/v1?key=value", "http://localhost/abc#def",
      "https://host:65537/v1", "https://host:0/v1", "http://localhost:88demo/api",
      "https://host/path\r\nX-Leak:test", "ftp://localhost/", "http://127.0.0.1\\@example.com"}) {
    input["baseUrl"] = value;
    Reject([&] { handle("save", input); });
  }
  for (const char* value : {"http://192.168.66.8:8080/v1", "http://10.0.0.3:7211/api",
      "https://ai.example/v1", "http://localhost:11434/v1", "http://[::1]:8000/v1"}) {
    input["baseUrl"] = value;
    handle("save", input);
  }
  LocalServer server;
  input["baseUrl"] = server.url;
  Json config = handle("save", input);
  Expect(config["hasKey"] && config.dump().find("synthetic-key") == std::string::npos, "secret not returned");
  std::string saved;
  Expect(db.GetSetting("ask.yiyi.v1", saved) && saved.find("synthetic-key") == std::string::npos, "secret encrypted");
  input.erase("apiKey");
  input["baseUrl"] = server.url + "/other";
  Reject([&] { handle("test", input); });
  Reject([&] { handle("save", input); });
  input["baseUrl"] = server.url;
  input["apiKey"] = "test\r\nX-Header";
  Reject([&] { handle("save", input); });
  input.erase("apiKey");
  const Json old = config;
  config = handle("save", input);
  Expect(config["revision"] != old["revision"], "changed revision");
  const Json token{{"token", "chat-token"}};
  Json chat = token;
  chat["revision"] = old["revision"];
  chat["messages"] = Json::array({{{"role", "user"}, {"text", "hello"}}});
  Reject([&] { handle("chat", chat); });
  chat["revision"] = config["revision"];
  auto drain = [&] {
    std::string answer;
    for (int i = 0; i < 500; ++i) {
      Json result = handle("poll", token);
      answer += result.at("delta").get<std::string>();
      if (result.at("done")) return answer;
      Sleep(10);
    }
    throw std::runtime_error("poll timeout");
  };
  const std::string ok = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: ";
  server.Start(ok + "text/event-stream\r\n\r\n: heartbeat\r\n\r\n"
      "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\r\n\r\n"
      "data: {\"choices\":[{\"delta\":{\"content\":\"，依依\"}}]}\n\n"
      "data: [DONE]\r\n\r\n");
  chat["messages"][0]["images"] = Json::array({"data:image/png;base64,AA=="});
  handle("chat", chat);
  Reject([&] { handle("poll", {{"token", "wrong"}}); });
  Expect(drain() == "你好，依依", "SSE output");
  server.Join();
  Expect(server.received.find("POST /v1/chat/completions ") == 0, "correct endpoint");
  Expect(server.received.find("Authorization: Bearer synthetic-key") != std::string::npos, "decrypted key");
  Expect(server.received.find("data:image/png;base64,AA==") != std::string::npos, "inline image");
  chat["messages"][0]["images"] = Json::array({"http://example.com/remote.png"});
  handle("chat", chat);
  Reject([&] { drain(); });
  chat["messages"][0].erase("images");
  const std::string normal = ok + "application/json\r\n\r\n"
      "{\"choices\":[{\"message\":{\"content\":\"OK\"}}]}";
  server.Start(normal);
  input["token"] = token["token"];
  handle("test", input);
  Expect(drain().empty(), "test hides service output");
  server.Join();
  Expect(server.received.find("Reply with OK.") != std::string::npos &&
         server.received.find("hello") == std::string::npos, "test omits chat data");
  server.Start(normal);
  handle("chat", chat);
  Expect(drain() == "OK", "plain JSON output");
  server.Start("HTTP/1.1 307 Temporary Redirect\r\nConnection: close\r\nLocation: " +
               server.url + "/other\r\nContent-Length: 0\r\n\r\n");
  handle("chat", chat);
  Reject([&] { drain(); });
  server.Start(ok + "text/event-stream\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"cut\"}}]}\n\n");
  handle("chat", chat);
  Reject([&] { drain(); });
  server.Start(normal, true);
  handle("chat", chat);
  for (int i = 0; !server.consumed.load() && i < 300; ++i) Sleep(10);
  Expect(server.consumed.load(), "pending response");
  const auto start = Clock::now();
  handle("cancel", token);
  Reject([&] { handle("poll", token); });
  server.Join();
  Expect(Clock::now() - start < std::chrono::seconds(2), "cancel closes stalled request");
  server.Start(normal);
  handle("chat", chat);
  Expect(drain() == "OK", "restart after cancel");
  config = handle("save", {{"enabled", false}, {"baseUrl", ""}, {"model", ""}, {"clearKey", true}});
  Expect(!config["enabled"].get<bool>() && !config["hasKey"].get<bool>(), "clear all settings");
  Reject([&] { handle("chat", chat); });
}
}  // namespace

int main() {
  WSADATA data = {};
  if (WSAStartup(MAKEWORD(2, 2), &data)) return 1;
  try {
    RunTests();
    std::cout << "AskYiyiService: loopback tests passed.\n";
  } catch (const std::exception& error) {
    std::cerr << "AskYiyiService: " << error.what() << '\n';
    WSACleanup();
    return 1;
  }
  WSACleanup();
  return 0;
}
