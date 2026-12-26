#pragma once

#include <nlohmann/json.hpp>

namespace milo {

// Desktop-only, read-only snapshot. Runtime IPv4 addresses are intentionally
// separate from the persistent values Windows retains while a link is down.
nlohmann::json QueryNetworkAdapters();

namespace adapter_detail {
// Pure policy seam for caller-independent tests; this never writes settings.
void ProtectAmbiguousTargets(nlohmann::json& adapters);
std::string ConfigurationRisk(const nlohmann::json& adapter);
}  // namespace adapter_detail
}  // namespace milo
