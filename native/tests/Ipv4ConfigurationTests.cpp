#include "Milo/Ipv4Configuration.h"

#include <iostream>
#include <stdexcept>

namespace {
using milo::ipv4::BuildPlan;
using milo::ipv4::Json;
using milo::ipv4::MatchesSettings;
using milo::ipv4::MatchesStep;
using milo::ipv4::SameTarget;
using Commands = std::vector<std::string>;

void Require(bool passed, const char* label) {
  if (!passed) throw std::runtime_error(label);
}

void Reject(const Json& request, const Json& cards, const char* label) {
  try {
    BuildPlan(request, cards);
  } catch (const std::exception&) {
    return;
  }
  throw std::runtime_error(label);
}

Json Address(const char* address) {
  return {{"address", address}, {"prefix", 24u}, {"mask", "255.255.255.0"}};
}

Json Card(bool dhcp) {
  const Json empty = Json::array();
  const Json addresses = Json::array({Address("192.0.2.10")});
  const Json gateway = Json::array({"192.0.2.1"});
  return {{"id", "{12345678-9ABC-4DEF-ABCD-012345678901}"}, {"index", 7u},
          {"name", "Ethernet"}, {"description", "Synthetic adapter"}, {"type", "ethernet"},
          {"virtual", false}, {"connected", true}, {"mac", "02-00-00-00-00-10"},
          {"editable", true}, {"readOnlyReason", ""}, {"dhcp", dhcp},
          {"ipv4", addresses}, {"gateways", gateway}, {"dns", Json::array({"192.0.2.2"})},
          {"savedIpv4", dhcp ? empty : addresses}, {"savedGateways", dhcp ? empty : gateway},
          {"dnsAutomatic", true}, {"savedDns", empty}};
}

Json Settings(bool dhcp) {
  return {{"dhcp", dhcp}, {"address", dhcp ? "" : "192.0.2.10"},
          {"mask", dhcp ? "" : "255.255.255.0"}, {"gateway", dhcp ? "" : "192.0.2.1"},
          {"dnsMode", "keep"}, {"dns", Json::array()}};
}

Json Request(const Json& card, const Json& settings) {
  return {{"adapter", card}, {"settings", settings}, {"confirmed", true}};
}

Commands PlanFor(const Json& card, const Json& settings) {
  const auto plan = BuildPlan(Request(card, settings), Json::array({card}));
  Require(plan.target == card && plan.settings == settings, "Snapshot and reviewed settings preserved");
  return plan.commands;
}

void TestAddressPlan() {
  const auto lease = Card(true);
  const auto fixed = Card(false);
  auto next = Settings(false);
  Require(PlanFor(lease, next) == Commands{
      "interface ipv4 set address name=7 source=static address=192.0.2.10 mask=255.255.255.0 gateway=192.0.2.1 store=persistent"},
      "Pin an address without changing DNS");
  Require(PlanFor(fixed, Settings(true)) == Commands{"interface ipv4 set address name=7 source=dhcp store=persistent"},
          "Restore DHCP without changing DNS");
  Require(!MatchesSettings(lease, next) && MatchesSettings(fixed, next), "DHCP versus manual assignment");
  Reject(Request(fixed, next), Json::array({fixed}), "Reject no-op");
  next["gateway"] = "";
  Require(PlanFor(fixed, next) == Commands{
      "interface ipv4 set address name=7 source=static address=192.0.2.10 mask=255.255.255.0 gateway=none store=persistent"},
      "A directly connected device requires no default route");
  Require(!MatchesSettings(fixed, next), "Stale gateway detected");
  auto disconnected = fixed;
  disconnected["connected"] = false;
  disconnected["ipv4"] = disconnected["gateways"] = disconnected["savedGateways"] = Json::array();
  Require(MatchesSettings(disconnected, next), "Read back saved static settings while disconnected");
  disconnected["savedIpv4"][0]["mask"] = "255.255.255.128";
  Require(!MatchesSettings(disconnected, next), "Stale subnet mask detected");
  auto pending = lease;
  pending["ipv4"] = pending["gateways"] = Json::array();
  Require(MatchesSettings(pending, Settings(true)), "Pending DHCP lease is not a static address");
  next["mask"] = "255.255.255.252";
  next["gateway"] = "192.0.2.9";
  Require(PlanFor(lease, next).size() == 1, "Accept /30");
  next["mask"] = "128.0.0.0";
  Require(PlanFor(lease, next).size() == 1, "Accept /1");
}

void TestDnsPlan() {
  auto card = Card(true);
  card["type"] = "wifi";
  card["name"] = "Wi-Fi & ignored \"name=99\"";
  auto next = Settings(true);
  next["dnsMode"] = "manual";
  next["dns"] = Json::array({"192.0.2.5", "192.0.2.6"});
  Require(PlanFor(card, next) == Commands{
      "interface ipv4 set dnsservers name=7 source=static address=192.0.2.5 validate=no",
      "interface ipv4 add dnsservers name=7 address=192.0.2.6 index=2 validate=no"},
      "DNS-only edits preserve the DHCP lease and use the verified numeric index, never an alias");
  card["dnsAutomatic"] = false;
  card["savedDns"] = next.at("dns");
  Require(MatchesSettings(card, next), "Verify persisted DNS rather than active lease DNS");
  next["dns"] = Json::array({"192.0.2.6", "192.0.2.5"});
  Require(!MatchesSettings(card, next), "DNS order matters");
  next["dns"] = Json::array({"192.0.2.5"});
  Require(PlanFor(card, next).size() == 1, "Remove secondary server without renewing lease");
  next["dns"] = Json::array();
  next["dnsMode"] = "auto";
  Require(PlanFor(card, next) == Commands{"interface ipv4 set dnsservers name=7 source=dhcp"},
          "Reset DNS independently");
  auto both = Settings(false);
  both["dnsMode"] = "auto";
  Require(PlanFor(card, both).size() == 2, "Combined address and DNS change");
  Require(PlanFor(card, Settings(false)).size() == 1, "Preserve manual DNS across address mode change");
}

void TestIntermediateStates() {
  const auto lease = Card(true);
  auto fixed = Card(false);
  auto settings = Settings(false);
  const auto addressOnly = BuildPlan(Request(lease, settings), Json::array({lease}));
  settings["dnsMode"] = "manual";
  settings["dns"] = Json::array({"192.0.2.5", "192.0.2.6"});
  const auto plan = BuildPlan(Request(lease, settings), Json::array({lease}));
  const auto dnsOnly = BuildPlan(Request(fixed, settings), Json::array({fixed}));
  Require(!MatchesStep(plan, 1, lease) && !MatchesStep(plan, 1, nullptr), "Wait for the new address");
  Require(MatchesStep(plan, 1, fixed) && MatchesStep(addressOnly, 1, fixed), "Address verified");
  fixed["editable"] = false;
  Require(!MatchesStep(plan, 1, fixed), "Block writes during transient state");
  fixed["editable"] = true;
  fixed["dnsAutomatic"] = false;
  fixed["savedDns"] = Json::array({"192.0.2.9"});
  Require(!MatchesStep(plan, 1, fixed) && !MatchesStep(plan, 2, fixed) &&
          !MatchesStep(addressOnly, 1, fixed), "Stop if DNS changes unexpectedly");
  fixed["savedDns"] = Json::array({"192.0.2.5"});
  Require(MatchesStep(plan, 2, fixed) && MatchesStep(dnsOnly, 1, fixed) &&
          !MatchesStep(plan, 3, fixed), "Primary saved, secondary not yet present");
  fixed["savedDns"] = settings["dns"];
  Require(MatchesStep(plan, 3, fixed) && MatchesStep(dnsOnly, 2, fixed), "Both servers saved");
  fixed["index"] = 8;
  Require(!MatchesStep(plan, 3, fixed), "Do not verify a replacement interface");
}

void TestInputRejections() {
  const auto card = Card(true);
  const auto cards = Json::array({card});
  const auto invalid = [&](const char* field, const Json& value) {
    auto settings = Settings(false);
    settings[field] = value;
    Reject(Request(card, settings), cards, field);
  };
  for (const char* value : {"", "192.0.2", "192.0.2.a", "192.00.2.1", "192.0.2.256", "192.0.2.1 ",
       "192.0.2.8\n", "192.0.2.8 & echo", "192.0.2.8/24", "0.0.0.1", "127.0.0.1", "224.0.0.1",
       "255.255.255.255", "192.0.2.0", "192.0.2.255"}) {
    auto settings = Settings(false);
    settings["gateway"] = "";
    settings["address"] = value;
    Reject(Request(card, settings), cards, "Noncanonical, non-unicast or non-host address");
  }
  invalid("address", std::string("192.0.2.9\0x", 11));
  invalid("address", 1234);
  invalid("dhcp", true);
  invalid("dhcp", 1);
  invalid("extra", "unexpected field");
  for (const char* value : {"0.0.0.0", "255.0.255.0", "255.255.255.254", "255.255.255.255", "/24"})
    invalid("mask", value);
  for (const char* value : {"192.0.2.0", "192.0.2.255", "192.0.2.10", "192.0.3.1", "192.0.2.1 gateway=none"})
    invalid("gateway", value);
  invalid("dnsMode", "custom");
  invalid("dns", Json::array({"192.0.2.2"}));
  invalid("dns", "192.0.2.2");
  for (const auto& invalidDns : {Json::array(), Json::array({"192.0.2.1", "192.0.2.1"}),
       Json::array({"192.0.2.1", "192.0.2.2", "192.0.2.3"}), Json::array({"192.0.2.2", "127.0.0.1"}),
       Json::array({"192.0.2.1 index=3"}), Json::array({"fe80::1"}), Json::array({24})}) {
    auto next = Settings(true);
    next["dnsMode"] = "manual";
    next["dns"] = invalidDns;
    Reject(Request(card, next), cards, "Invalid DNS");
  }
}

void TestIdentityAndConsent() {
  const auto card = Card(true);
  const auto next = Settings(false);
  const auto request = Request(card, next);
  auto unconfirmed = request;
  unconfirmed["confirmed"] = false;
  Reject(unconfirmed, Json::array({card}), "Explicit confirmation required");
  unconfirmed["confirmed"] = "true";
  Reject(unconfirmed, Json::array({card}), "Do not coerce confirmation strings");
  unconfirmed.erase("confirmed");
  Reject(unconfirmed, Json::array({card}), "Missing consent");
  Reject(request, Json::array(), "Removed adapter");
  Reject(request, Json::array({card, card}), "Duplicate adapter");
  Require(SameTarget(card, Card(false)), "Configuration change alone should not change target identity");
  for (const char* field : {"id", "index", "mac", "name", "type", "virtual"}) {
    auto changed = card;
    changed[field] = field == std::string("virtual") ? Json(true) : Json("different");
    Require(!SameTarget(card, changed), "Target identity changed");
    Reject(request, Json::array({changed}), "Fresh identity must match reviewed target");
  }
  auto renewed = card;
  renewed["ipv4"][0] = Address("192.0.2.11");
  Reject(request, Json::array({renewed}), "Lease changed while reviewing");
  const auto blocked = [&](const char* field, const Json& value) {
    auto changed = card;
    changed[field] = value;
    Reject(Request(changed, next), Json::array({changed}), field);
  };
  blocked("editable", false);
  blocked("virtual", true);
  blocked("type", "tunnel");
  blocked("index", 0);
  blocked("index", 1.5);
  blocked("index", 4294967296ULL);
  blocked("index", "7 source=dhcp");
  blocked("dnsAutomatic", nullptr);
  auto other = Card(false);
  other["id"] = "{12345678-9ABC-4DEF-ABCD-012345678902}";
  other["index"] = 8u;
  other["savedIpv4"] = Json::array();
  Reject(request, Json::array({card, other}), "Address active on a different local interface");
  other["savedIpv4"] = other.at("ipv4");
  other["ipv4"] = Json::array();
  other["connected"] = false;
  Reject(request, Json::array({other, card}), "Address reserved on a disconnected interface");
  other["savedIpv4"][0] = Address("192.0.2.22");
  Require(BuildPlan(request, Json::array({other, card})).target == card, "Match GUID independent of enumeration order");
}
}  // namespace

int main() {
  try {
    TestAddressPlan();
    TestDnsPlan();
    TestIntermediateStates();
    TestInputRejections();
    TestIdentityAndConsent();
    std::cout << "IPv4 plan checks passed on synthetic snapshots only; no commands executed.\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "IPv4 plan check failed: " << e.what() << '\n';
    return 1;
  }
}
