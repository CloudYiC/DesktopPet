#include "Milo/Ipv4Configuration.h"

#include <cstdint>
#include <stdexcept>

namespace milo {
namespace ipv4 {
namespace {
using U32 = std::uint32_t;

U32 Parse(const std::string& text, bool mask = false) {
  U32 result = 0;
  std::size_t at = 0;
  for (int n = 0; n < 4; ++n) {
    const auto begin = at;
    unsigned int value = 0;
    while (at < text.size() && text[at] >= '0' && text[at] <= '9') {
      value = value * 10 + text[at++] - '0';
      if (at - begin > 3 || value > 255) throw std::runtime_error("IPv4 每段应为 0–255。");
    }
    if (at == begin || (at > begin + 1 && text[begin] == '0') ||
        (n < 3 && (at >= text.size() || text[at++] != '.')))
      throw std::runtime_error("请输入四段十进制 IPv4 地址，不要使用前导零。");
    result = (result << 8) | value;
  }
  if (at != text.size()) throw std::runtime_error("IPv4 地址格式不正确。");
  const U32 first = result >> 24;
  if (mask) {
    if (!result || ~result < 3u || ((~result + 1u) & ~result))
      throw std::runtime_error("子网掩码应连续且在 /1 到 /30 之间。");
  } else if (!first || first == 127 || first >= 224) {
    throw std::runtime_error("请输入有效的 IPv4 单播地址。");
  }
  return result;
}

void CheckHost(U32 ip, U32 mask) {
  if (!(ip & ~mask) || (ip & ~mask) == ~mask)
    throw std::runtime_error("请勿填写网络地址或广播地址。");
}

bool AddressMatches(const Json& card, const Json& settings) {
  if (card.at("dhcp") != settings.at("dhcp")) return false;
  if (settings.at("dhcp") == true) return true;
  const auto& ips = card.at("savedIpv4");
  const auto& gateways = card.at("savedGateways");
  return ips.size() == 1 && ips[0].at("address") == settings.at("address") &&
         ips[0].at("mask") == settings.at("mask") &&
         (settings.at("gateway") == "" ? gateways.empty()
             : gateways.size() == 1 && gateways[0] == settings.at("gateway"));
}

bool DnsMatches(const Json& card, const Json& settings) {
  const auto& mode = settings.at("dnsMode");
  return mode == "keep" || (mode == "auto" && card.at("dnsAutomatic") == true) ||
         (mode == "manual" && card.at("dnsAutomatic") == false && card.at("savedDns") == settings.at("dns"));
}

void Validate(const Json& settings) {
  if (!settings.is_object() || settings.size() != 6 || !settings.at("dhcp").is_boolean() ||
      !settings.at("dns").is_array()) throw std::runtime_error("IP 分配参数不完整。");
  const auto ip = settings.at("address").get<std::string>();
  const auto mask = settings.at("mask").get<std::string>();
  const auto gateway = settings.at("gateway").get<std::string>();
  if (settings.at("dhcp") == true) {
    if (!ip.empty() || !mask.empty() || !gateway.empty())
      throw std::runtime_error("DHCP 不能与静态地址同时使用。");
  } else {
    const U32 address = Parse(ip), bits = Parse(mask, true);
    CheckHost(address, bits);
    if (!gateway.empty()) {
      const U32 router = Parse(gateway);
      CheckHost(router, bits);
      if (address == router || (address & bits) != (router & bits))
        throw std::runtime_error("默认网关需为同子网内另一台主机的地址。");
    }
  }
  const auto& dns = settings.at("dns");
  const auto& mode = settings.at("dnsMode");
  if (mode == "manual") {
    if (dns.empty() || dns.size() > 2 || (dns.size() == 2 && dns[0] == dns[1]))
      throw std::runtime_error("请填写一个或两个不同的 DNS 地址。");
    for (const auto& value : dns) Parse(value.get<std::string>());
  } else if ((mode != "auto" && mode != "keep") || !dns.empty()) {
    throw std::runtime_error("DNS 分配方式无效。");
  }
}
}  // namespace

bool SameTarget(const Json& before, const Json& after) {
  return before.at("id") == after.at("id") && before.at("index") == after.at("index") &&
         before.at("mac") == after.at("mac") && before.at("name") == after.at("name") &&
         before.at("type") == after.at("type") && after.at("virtual") == false;
}

bool MatchesSettings(const Json& card, const Json& settings) {
  return AddressMatches(card, settings) && DnsMatches(card, settings);
}

// After each command wait for Windows to reflect that exact intermediate
// state. A DHCP lease may change, but unrelated saved settings may not.
bool MatchesStep(const Plan& plan, std::size_t completed, const Json& card) {
  if (!completed || completed > plan.commands.size() || card.is_null() ||
      !SameTarget(plan.target, card) || card.at("editable") != true ||
      !AddressMatches(card, plan.settings)) return false;
  if (completed == plan.commands.size() && plan.settings.at("dnsMode") != "keep")
    return DnsMatches(card, plan.settings);
  if (plan.changesAddress && completed == 1)
    return card.at("dnsAutomatic") == plan.target.at("dnsAutomatic") &&
           card.at("savedDns") == plan.target.at("savedDns");
  // The only other intermediate state is a primary DNS server waiting for
  // its secondary. Never append to another application's configuration.
  return card.at("dnsAutomatic") == false &&
         card.at("savedDns") == Json::array({plan.settings.at("dns").at(0)});
}

Plan BuildPlan(const Json& request, const Json& adapters) {
  if (!request.is_object() || !request.contains("confirmed") || request.at("confirmed") != true ||
      !request.contains("adapter") || !request.contains("settings") || !adapters.is_array())
    throw std::runtime_error("请先核对并确认 IPv4 配置。");
  Plan plan;
  const auto& expected = request.at("adapter");
  plan.settings = request.at("settings");
  const auto& next = plan.settings;
  Validate(next);
  for (const auto& card : adapters) {
    if (card.at("id") == expected.at("id")) {
      if (card != expected || !plan.target.is_null())
        throw std::runtime_error("网卡身份或配置已变化，请刷新后重新核对。");
      plan.target = card;
    } else if (next.at("dhcp") == false) {
      for (const char* field : {"ipv4", "savedIpv4"}) {
        for (const auto& ip : card.at(field)) {
          if (ip.at("address") == next.at("address"))
            throw std::runtime_error("另一张本机网卡已使用此地址。");
        }
      }
    }
  }
  const auto& card = plan.target;
  if (card.is_null() || card.at("editable") != true || card.at("virtual") != false ||
      (card.at("type") != "ethernet" && card.at("type") != "wifi") ||
      !card.at("index").is_number_integer() || card.at("index") <= 0 ||
      card.at("index") > 0xffffffffu || !card.at("dnsAutomatic").is_boolean())
    throw std::runtime_error("网卡已移除或不支持简易配置，请刷新查看。");
  const std::string name = " name=" + std::to_string(card.at("index").get<U32>());
  // Never reset an existing lease/address just to change DNS, or vice versa.
  if (!AddressMatches(card, next)) {
    plan.changesAddress = true;
    std::string address = "interface ipv4 set address" + name;
    if (next.at("dhcp") == true) address += " source=dhcp";
    else {
      address += " source=static address=" + next.at("address").get<std::string>() +
                 " mask=" + next.at("mask").get<std::string>() + " gateway=" +
                 (next.at("gateway") == "" ? "none" : next.at("gateway").get<std::string>());
    }
    plan.commands.push_back(address + " store=persistent");
  }
  if (!DnsMatches(card, next)) {
    std::string dns = "interface ipv4 set dnsservers" + name;
    const auto& servers = next.at("dns");
    if (next.at("dnsMode") == "auto") dns += " source=dhcp";
    else dns += " source=static address=" + servers[0].get<std::string>() + " validate=no";
    plan.commands.push_back(dns);
    if (servers.size() == 2)
      plan.commands.push_back("interface ipv4 add dnsservers" + name +
          " address=" + servers[1].get<std::string>() + " index=2 validate=no");
  }
  if (plan.commands.empty()) throw std::runtime_error("没有需要应用的更改。");
  return plan;
}
}  // namespace ipv4
}  // namespace milo
