#include "Milo/NetworkAdapters.h"

#include <iostream>
#include <stdexcept>
#include <string>

namespace {
using Json = nlohmann::json;
using milo::adapter_detail::ConfigurationRisk;
using milo::adapter_detail::ProtectAmbiguousTargets;

void Require(bool valid, const char* message) {
  if (!valid) throw std::runtime_error(message);
}

void TestPolicy() {
  const Json empty = Json::array();
  const Json defaults = {{"dhcp", true}, {"dnsAutomatic", true}, {"ipv4", empty},
      {"gateways", empty}, {"savedIpv4", empty}, {"savedGateways", empty}, {"savedDns", empty}};
  Json card = defaults;
  Require(ConfigurationRisk(card).empty(), "Disconnected DHCP");
  const Json ip = {{"address", "192.0.2.10"}, {"prefix", 24}, {"mask", "255.255.255.0"}};
  card["ipv4"].push_back(ip);
  Require(ConfigurationRisk(card).empty(), "Current DHCP lease");
  card["savedIpv4"].push_back(ip);
  Require(!ConfigurationRisk(card).empty(), "Mixed address modes");
  card["dhcp"] = false;
  Require(ConfigurationRisk(card).empty(), "Static no gateway");
  card["ipv4"] = empty;
  Require(ConfigurationRisk(card).empty(), "Disconnected static");
  card["ipv4"] = Json::array({ip, ip});
  Require(!ConfigurationRisk(card).empty(), "Secondary current IP");
  card["ipv4"] = Json::array({ip});
  card["ipv4"][0]["address"] = "192.0.2.20";
  Require(!ConfigurationRisk(card).empty(), "Transient static address");
  card["ipv4"] = empty;
  card["savedIpv4"][0]["prefix"] = 32;
  Require(!ConfigurationRisk(card).empty(), "Point-to-point scope");
  card["savedIpv4"] = Json::array({ip, ip});
  Require(!ConfigurationRisk(card).empty(), "Secondary saved IP");
  card = defaults;
  card["gateways"] = Json::array({"192.0.2.1", "192.0.2.2"});
  Require(!ConfigurationRisk(card).empty(), "Secondary gateway");
  card = defaults;
  card["dnsAutomatic"] = nullptr;
  Require(!ConfigurationRisk(card).empty(), "Unconfirmed DNS mode");
  card["dnsAutomatic"] = false;
  card["savedDns"] = Json::array({"192.0.2.1", "192.0.2.2", "192.0.2.3"});
  Require(!ConfigurationRisk(card).empty(), "Extra saved DNS entries");

  Json targets = Json::array({
      {{"index", 4}, {"id", "a"}, {"name", "Ethernet"}, {"editable", true}},
      {{"index", 7}, {"id", "b"}, {"name", "004"}, {"editable", false}},
      {{"index", 8}, {"id", "c"}, {"name", "Wi-Fi"}, {"editable", true}},
      {{"index", 8}, {"id", "d"}, {"name", "Other"}, {"editable", true}},
      {{"index", 9}, {"id", "e"}, {"name", "9a"}, {"editable", true}},
      {{"index", 10}, {"id", "f"}, {"name", "A"}, {"editable", true}},
      {{"index", 11}, {"id", "f"}, {"name", "B"}, {"editable", true}},
  });
  ProtectAmbiguousTargets(targets);
  for (std::size_t i = 0; i < targets.size(); ++i)
    Require(targets[i]["editable"] == (i == 4), "Ambiguous index, alias or GUID");
}
}  // namespace

int main() {
  try {
    TestPolicy();
    const auto cards = milo::QueryNetworkAdapters();
    Require(cards.is_array(), "Non-array snapshot");
    std::size_t editable = 0, physical = 0;
    for (const auto& card : cards) {
      Require(card.at("id").is_string() && card.at("name").is_string() &&
              card.at("description").is_string() && card.at("index").is_number_unsigned() &&
              card.at("virtual").is_boolean() && card.at("connected").is_boolean() &&
              card.at("mac").is_string() && card.at("dhcp").is_boolean() &&
              card.at("ipv4").is_array() && card.at("gateways").is_array() &&
              card.at("dns").is_array() && card.at("savedDns").is_array() &&
              card.at("savedIpv4").is_array() && card.at("savedGateways").is_array(),
              "Invalid adapter schema");
      if (!card.at("virtual").get<bool>()) ++physical;
      for (const auto& ip : card.at("ipv4"))
        Require(ip.at("address").is_string() && ip.at("mask").is_string() &&
                ip.at("prefix").is_number_unsigned(), "Invalid address schema");
      if (card.at("editable") == true) {
        ++editable;
        Require(card.at("id").get<std::string>().size() == 38 && card.at("index") > 0 &&
                (card.at("type") == "wifi" || card.at("type") == "ethernet") &&
                card.at("virtual") == false && card.at("readOnlyReason") == "" &&
                ConfigurationRisk(card).empty(), "Unsafe edit permission");
      } else Require(!card.at("readOnlyReason").get<std::string>().empty(), "Missing reason");
    }
    std::cout << "Read-only adapter tests passed. Total: " << cards.size() << ", physical: "
              << physical << ", editable: " << editable << ". No changes applied.\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 1;
  }
}
