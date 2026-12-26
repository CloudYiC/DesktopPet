#include "Milo/NetworkAdapters.h"

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <iphlpapi.h>
#include <netioapi.h>

#include <algorithm>
#include <cstdio>
#include <cwchar>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace milo {
namespace {
using Json = nlohmann::json;
struct RegistryKey {
  HKEY value = nullptr;
  ~RegistryKey() { if (value) RegCloseKey(value); }
};

// IP Helper's INCLUDE_ALL_INTERFACES includes NDIS filter layers as well as
// adapters. The network class installer also marks internal miniports hidden.
// Resolve characteristics once per snapshot; never trust a user-supplied path.
using DriverFlags = std::map<std::string, DWORD>;
const DWORD kVirtual = 0x01;  // NCF_VIRTUAL
const DWORD kPhysical = 0x04; // NCF_PHYSICAL
const DWORD kHidden = 0x08;   // NCF_HIDDEN
DriverFlags NetworkDrivers() {
  RegistryKey key;
  DriverFlags drivers;
  const auto path = L"SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e972-e325-11ce-bfc1-08002be10318}";
  if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, path, 0, KEY_ENUMERATE_SUB_KEYS | KEY_QUERY_VALUE,
                    &key.value) != ERROR_SUCCESS) return drivers;
  for (DWORD i = 0;; ++i) {
    WCHAR subkey[256] = {};
    DWORD chars = ARRAYSIZE(subkey);
    if (RegEnumKeyExW(key.value, i, subkey, &chars, nullptr, nullptr, nullptr, nullptr) != ERROR_SUCCESS) break;
    if (chars != 4 || std::wcsspn(subkey, L"0123456789") != 4) continue;
    char id[40] = {};
    DWORD bytes = sizeof(id);
    char name[5] = {};
    for (int n = 0; n < 4; ++n) name[n] = static_cast<char>(subkey[n]);
    if (RegGetValueA(key.value, name, "NetCfgInstanceId", RRF_RT_REG_SZ,
                     nullptr, id, &bytes) != ERROR_SUCCESS) continue;
    DWORD flags = 0;
    bytes = sizeof(flags);
    if (RegGetValueW(key.value, subkey, L"Characteristics", RRF_RT_REG_DWORD,
                     nullptr, &flags, &bytes) != ERROR_SUCCESS) continue;
    _strupr_s(id, sizeof(id));
    drivers[id] = flags;
  }
  return drivers;
}

std::string Utf8(const WCHAR* value) {
  if (!value || !*value) return {};
  const int length = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (length < 2) return {};
  std::string result(length, '\0');
  WideCharToMultiByte(CP_UTF8, 0, value, -1, &result[0], length, nullptr, nullptr);
  result.pop_back();
  return result;
}

std::string GuidText(const GUID& id) {
  char text[39] = {};
  std::snprintf(text, sizeof(text),
                "{%08lX-%04X-%04X-%02X%02X-%02X%02X%02X%02X%02X%02X}",
                id.Data1, id.Data2, id.Data3, id.Data4[0], id.Data4[1],
                id.Data4[2], id.Data4[3], id.Data4[4], id.Data4[5],
                id.Data4[6], id.Data4[7]);
  return text;
}

std::string MacText(const IP_ADAPTER_ADDRESSES& card) {
  std::string result;
  if (card.PhysicalAddressLength > sizeof(card.PhysicalAddress)) return result;
  for (ULONG i = 0; i < card.PhysicalAddressLength; ++i) {
    if (i) result += ':';
    char pair[3] = {};
    std::snprintf(pair, sizeof(pair), "%02X", card.PhysicalAddress[i]);
    result += pair;
  }
  return result;
}

const char* Kind(ULONG type) {
  switch (type) {
    case IF_TYPE_ETHERNET_CSMACD: return "ethernet";
    case IF_TYPE_IEEE80211: return "wifi";
    case IF_TYPE_TUNNEL: return "tunnel";
    default: return "other";
  }
}

std::string Ipv4(const IN_ADDR& address) {
  char value[INET_ADDRSTRLEN] = {};
  return InetNtopA(AF_INET, &address, value, sizeof(value)) ? value : "";
}

std::string Ipv4(const SOCKET_ADDRESS& socket) {
  if (!socket.lpSockaddr || socket.lpSockaddr->sa_family != AF_INET ||
      socket.iSockaddrLength < static_cast<int>(sizeof(SOCKADDR_IN))) return {};
  return Ipv4(reinterpret_cast<const SOCKADDR_IN*>(socket.lpSockaddr)->sin_addr);
}

Json Address(const std::string& ip, UCHAR prefix) {
  IN_ADDR mask = {};
  const bool valid = ConvertLengthToIpv4Mask(prefix, &mask.S_un.S_addr) == NO_ERROR;
  return Json{{"address", ip}, {"prefix", prefix}, {"mask", valid ? Ipv4(mask) : ""}};
}

// Only read documented TCP/IP settings under a verified interface GUID.
// Missing values are distinct from registry errors: no NameServer means
// automatic DNS; an unreadable value must never be treated as automatic.
bool Values(HKEY key, const wchar_t* name, std::vector<std::string>& out) {
  DWORD size = 0;
  const DWORD flags = RRF_RT_REG_MULTI_SZ | RRF_RT_REG_SZ;
  LONG status = RegGetValueW(key, nullptr, name, flags, nullptr, nullptr, &size);
  if (status == ERROR_FILE_NOT_FOUND) return true;
  if (status != ERROR_SUCCESS || size > 65536) return false;
  std::vector<wchar_t> data(size / sizeof(wchar_t) + 2);
  status = RegGetValueW(key, nullptr, name, flags, nullptr, data.data(), &size);
  if (status != ERROR_SUCCESS || (size % sizeof(wchar_t))) return false;
  for (const wchar_t* p = data.data(); *p; p += std::wcslen(p) + 1) out.push_back(Utf8(p));
  return true;
}

bool ReadDns(HKEY key, Json& card) {
  std::vector<std::string> names;
  if (!Values(key, L"NameServer", names)) return false;
  const char* separators = ",; \t\r\n";
  for (const std::string& name : names) {
    for (std::size_t start = name.find_first_not_of(separators); start != std::string::npos;) {
      const auto end = name.find_first_of(separators, start);
      const std::string entry = name.substr(start, end - start);
      IN_ADDR addr = {};
      if (InetPtonA(AF_INET, entry.c_str(), &addr) != 1) return false;
      card["savedDns"].push_back(Ipv4(addr));
      start = name.find_first_not_of(separators, end);
    }
  }
  card["dnsAutomatic"] = card["savedDns"].empty();
  return true;
}

std::string SavedSettings(HKEY key, Json& card) {
  if (!ReadDns(key, card)) return "无法确认 IPv4 DNS 模式，或含其他协议的 DNS 地址。";
  DWORD dhcp = 0;
  DWORD size = sizeof(dhcp);
  if (RegGetValueW(key, nullptr, L"EnableDHCP", RRF_RT_REG_DWORD, nullptr,
                   &dhcp, &size) != ERROR_SUCCESS || dhcp > 1) return "无法确认 DHCP 配置。";
  const bool changed = card["connected"] == true && card["dhcp"] != (dhcp != 0);
  card["dhcp"] = dhcp != 0;
  std::vector<std::string> ips, masks, gateways;
  if (!Values(key, L"IPAddress", ips) || !Values(key, L"SubnetMask", masks) ||
      !Values(key, L"DefaultGateway", gateways)) return "无法读取已保存的 IPv4 配置。";
  for (std::size_t i = 0; i < ips.size(); ++i) {
    if (ips[i] == "0.0.0.0") continue;
    IN_ADDR ip = {}, mask = {};
    UCHAR prefix = 0;
    if (i >= masks.size() || InetPtonA(AF_INET, ips[i].c_str(), &ip) != 1 ||
        InetPtonA(AF_INET, masks[i].c_str(), &mask) != 1 ||
        ConvertIpv4MaskToLength(mask.S_un.S_addr, &prefix) != NO_ERROR)
      return "已保存的 IP 地址或子网掩码无法确认。";
    card["savedIpv4"].push_back(Address(Ipv4(ip), prefix));
  }
  for (const std::string& gateway : gateways) {
    if (gateway == "0.0.0.0") continue;
    IN_ADDR ip = {};
    if (InetPtonA(AF_INET, gateway.c_str(), &ip) != 1) return "已保存的默认网关无法确认。";
    card["savedGateways"].push_back(Ipv4(ip));
  }
  if (changed) return "DHCP 状态正在变化，请刷新后重试。";
  return {};
}

std::string LoadSettings(const std::string& id, Json& card) {
  const std::wstring path = L"SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\" +
                            std::wstring(id.begin(), id.end());
  RegistryKey key;
  if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, path.c_str(), 0, KEY_QUERY_VALUE, &key.value) != ERROR_SUCCESS)
    return "未读取到已保存的网络设置。";
  return SavedSettings(key.value, card);
}

bool NumericAlias(const std::string& name, ULONG& index) {
  if (name.empty() || name.find_first_not_of("0123456789") != std::string::npos) return false;
  index = 0;
  for (const char c : name) {
    if (index > (MAXDWORD - (c - '0')) / 10) return false;
    index = index * 10 + (c - '0');
  }
  return true;
}

bool SoftwareInterface(const IP_ADAPTER_ADDRESSES& item, const MIB_IF_ROW2& row) {
  if (!row.InterfaceAndOperStatusFlags.HardwareInterface ||
      row.InterfaceAndOperStatusFlags.FilterInterface ||
      row.InterfaceAndOperStatusFlags.EndPointInterface ||
      item.IfType == IF_TYPE_TUNNEL || item.IfType == IF_TYPE_PPP) return true;
  // Some VPN and hypervisor drivers present an emulated Ethernet device.
  std::string description = Utf8(item.Description);
  for (char& c : description) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
  for (const char* marker : {"virtual", "hyper-v", "vmware", "wintun", "tap-windows",
                              "wireguard", "loopback", " vpn", "虚拟"}) {
    if (description.find(marker) != std::string::npos) return true;
  }
  return false;
}

Json Inspect(const IP_ADAPTER_ADDRESSES& item, const DriverFlags& drivers) {
  MIB_IF_ROW2 row = {};
  row.InterfaceLuid = item.Luid;
  const bool resolved = GetIfEntry2(&row) == NO_ERROR;
  const std::string guid = GuidText(row.InterfaceGuid);
  const bool identified = resolved && item.AdapterName && !_stricmp(item.AdapterName, guid.c_str()) &&
                          guid != "{00000000-0000-0000-0000-000000000000}";
  const std::string id = identified ? guid : "luid-" + std::to_string(item.Luid.Value);
  const auto driver = drivers.find(guid);
  const DWORD flags = driver == drivers.end() ? 0 : driver->second;
  const bool software = (flags & kVirtual) != 0 ||
                        (resolved ? SoftwareInterface(item, row) : item.IfType == IF_TYPE_TUNNEL);
  const bool bound = (item.Flags & (IP_ADAPTER_IPV4_ENABLED | IP_ADAPTER_IPV6_ENABLED)) != 0;
  // A disconnected physical NIC is still a device. An unbound software
  // miniport with unknown/not-present status is not a connection.
  const bool hidden = item.IfType == IF_TYPE_SOFTWARE_LOOPBACK ||
      row.InterfaceAndOperStatusFlags.FilterInterface || (flags & kHidden) ||
      (!bound && !row.InterfaceAndOperStatusFlags.HardwareInterface &&
       (driver == drivers.end() || item.OperStatus == IfOperStatusUnknown ||
        item.OperStatus == IfOperStatusNotPresent));
  if (hidden) return Json{{"id", id}, {"index", item.IfIndex}, {"name", Utf8(item.FriendlyName)},
                          {"hidden", true}};
  Json card = {
      {"id", id}, {"index", item.IfIndex}, {"name", Utf8(item.FriendlyName)},
      {"description", Utf8(item.Description)}, {"type", Kind(item.IfType)},
      {"virtual", software}, {"connected", item.OperStatus == IfOperStatusUp},
      {"mac", MacText(item)}, {"dhcp", (item.Flags & IP_ADAPTER_DHCP_ENABLED) != 0},
      {"ipv4", Json::array()}, {"gateways", Json::array()}, {"dns", Json::array()},
      {"savedIpv4", Json::array()}, {"savedGateways", Json::array()}, {"savedDns", Json::array()},
      {"dnsAutomatic", nullptr}, {"editable", false}, {"readOnlyReason", ""}};
  for (auto* v = item.FirstUnicastAddress; v; v = v->Next) {
    const auto ip = Ipv4(v->Address);
    if (!ip.empty()) card["ipv4"].push_back(Address(ip, v->OnLinkPrefixLength));
  }
  for (auto* v = item.FirstGatewayAddress; v; v = v->Next) {
    const auto ip = Ipv4(v->Address);
    if (!ip.empty()) card["gateways"].push_back(ip);
  }
  for (auto* v = item.FirstDnsServerAddress; v; v = v->Next) {
    const auto ip = Ipv4(v->Address);
    if (!ip.empty()) card["dns"].push_back(ip);
  }

  std::string reason;
  if (!identified || !item.IfIndex || row.InterfaceIndex != item.IfIndex ||
      row.Type != item.IfType || row.InterfaceLuid.Value != item.Luid.Value)
    reason = "无法确认网卡标识或接口索引。";
  else {
    reason = LoadSettings(id, card);
    if (row.AdminStatus != NET_IF_ADMIN_STATUS_UP || !(item.Flags & IP_ADAPTER_IPV4_ENABLED))
      reason = "接口或 IPv4 未启用。";
    else if (software || !(flags & kPhysical) ||
             (item.IfType != IF_TYPE_ETHERNET_CSMACD && item.IfType != IF_TYPE_IEEE80211))
      reason = "仅允许配置物理以太网和 Wi-Fi 网卡。";
  }
  if (reason.empty()) reason = adapter_detail::ConfigurationRisk(card);
  card["readOnlyReason"] = reason;
  card["editable"] = reason.empty();
  return card;
}
}  // namespace

namespace adapter_detail {
std::string ConfigurationRisk(const Json& card) {
  if (card.at("ipv4").size() > 1 || card.at("savedIpv4").size() > 1 ||
      card.at("gateways").size() > 1 || card.at("savedGateways").size() > 1)
    return "多地址或多网关配置请使用系统网络设置。";
  if (card.at("dnsAutomatic").is_null() || card.at("savedDns").size() > 2)
    return "DNS 配置超出简易编辑范围。";
  if (card.at("dhcp") == true) {
    if (!card.at("savedIpv4").empty() || !card.at("savedGateways").empty())
      return "DHCP 与手动地址或网关并存。";
  } else {
    const auto& saved = card.at("savedIpv4");
    if (saved.size() != 1 || saved[0].at("prefix") < 1 || saved[0].at("prefix") > 30)
      return "无法安全还原原有静态地址，请使用系统网络设置。";
    if ((!card.at("ipv4").empty() && card.at("ipv4") != saved) ||
        (!card.at("gateways").empty() && card.at("gateways") != card.at("savedGateways")))
      return "当前与已保存的 IPv4 配置不一致，请刷新或使用系统网络设置。";
  }
  return {};
}

void ProtectAmbiguousTargets(Json& cards) {
  std::map<ULONG, unsigned> indexes;
  std::map<std::string, unsigned> ids;
  std::set<ULONG> aliases;
  for (const auto& card : cards) {
    ++indexes[card.at("index").get<ULONG>()];
    ++ids[card.at("id").get<std::string>()];
    ULONG alias = 0;
    if (NumericAlias(card.at("name").get<std::string>(), alias)) aliases.insert(alias);
  }
  for (auto& card : cards) {
    const ULONG index = card.at("index").get<ULONG>();
    if (aliases.count(index) || indexes[index] > 1 || ids[card.at("id").get<std::string>()] > 1) {
      card["editable"] = false;
      card["readOnlyReason"] = "网卡索引、数字别名或标识存在歧义。";
    }
  }
}
}  // namespace adapter_detail

Json QueryNetworkAdapters() {
  ULONG bytes = 16384;
  ULONG result = ERROR_BUFFER_OVERFLOW;
  std::vector<unsigned char> storage;
  const ULONG flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST |
                      GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_INCLUDE_ALL_INTERFACES;
  for (int attempt = 0; attempt < 4 && result == ERROR_BUFFER_OVERFLOW; ++attempt) {
    if (!bytes || bytes > 16U * 1024 * 1024) break;
    storage.resize(bytes);
    result = GetAdaptersAddresses(AF_UNSPEC, flags, nullptr,
        reinterpret_cast<IP_ADAPTER_ADDRESSES*>(storage.data()), &bytes);
  }
  Json cards = Json::array();
  if (result == ERROR_NO_DATA) return cards;
  if (result != NO_ERROR) throw std::runtime_error("枚举网卡失败（Win32 " + std::to_string(result) + "）。");
  const auto drivers = NetworkDrivers();
  for (auto* item = reinterpret_cast<IP_ADAPTER_ADDRESSES*>(storage.data()); item; item = item->Next)
    cards.push_back(Inspect(*item, drivers));
  adapter_detail::ProtectAmbiguousTargets(cards);
  cards.erase(std::remove_if(cards.begin(), cards.end(),
      [](const Json& card) { return card.value("hidden", false); }), cards.end());
  std::sort(cards.begin(), cards.end(), [](const Json& a, const Json& b) {
    if (a.at("virtual") != b.at("virtual")) return a.at("virtual") < b.at("virtual");
    if (a.at("connected") != b.at("connected")) return a.at("connected") > b.at("connected");
    return a.at("index") < b.at("index");
  });
  return cards;
}
}  // namespace milo
