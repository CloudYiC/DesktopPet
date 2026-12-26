#pragma once

#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace milo {
namespace ipv4 {
using Json = nlohmann::json;

// Only built from a freshly enumerated Windows interface and canonical IPv4
// literals. A WebView cannot supply a command, interface alias or executable.
struct Plan {
  Json target;
  Json settings;
  std::vector<std::string> commands;
  bool changesAddress = false;
};
Plan BuildPlan(const Json& request, const Json& adapters);
bool MatchesSettings(const Json& adapter, const Json& settings);
bool SameTarget(const Json& before, const Json& after);
bool MatchesStep(const Plan& plan, std::size_t completed, const Json& adapter);
bool SupportsEditing();

// The helper runs before the tray singleton/WebView is initialized.
bool IsHelperCommand(const wchar_t* args);
int RunHelper(const wchar_t* args);
std::string ApplyWithConsent(const Json& request, void* owner);
}  // namespace ipv4
}  // namespace milo
