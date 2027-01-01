#include "Milo/Application.h"

#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <strsafe.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstring>
#include <iterator>
#include <limits>
#include <stdexcept>
#include <utility>

#include "Milo/CharacterImage.h"
#include "Milo/DatabaseService.h"
#include "Milo/ImageService.h"
#include "Milo/Ipv4Configuration.h"
#include "Milo/NetworkAdapters.h"
#include "Milo/ScreenshotImage.h"
#include "Milo/SystemService.h"
#include "Milo/ToolService.h"
#include "Milo/Utils.h"
#include "cloudyi/file_dialog.h"
#include "cloudyi/icon_file.h"
#include "cloudyi/pet_behavior.h"
#include "resource.h"

namespace milo {
namespace {

constexpr UINT kTrayIconId = 1;
constexpr UINT kTrayMessage = WM_APP + 42;
constexpr UINT kOpenDashboardCommand = 1001;
constexpr UINT kHidePetCommand = 1002;
constexpr UINT kQuitCommand = 1003;
constexpr wchar_t kPackagedGirlRelativePath[] =
    L"assets\\private-default-girl.png";

bool FilesHaveSameContent(const std::wstring& leftPath,
                          const std::wstring& rightPath) {
  HANDLE left = CreateFileW(leftPath.c_str(), GENERIC_READ, FILE_SHARE_READ,
                            nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL,
                            nullptr);
  if (left == INVALID_HANDLE_VALUE) return false;
  HANDLE right = CreateFileW(rightPath.c_str(), GENERIC_READ, FILE_SHARE_READ,
                             nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL,
                             nullptr);
  if (right == INVALID_HANDLE_VALUE) {
    CloseHandle(left);
    return false;
  }

  LARGE_INTEGER leftSize{};
  LARGE_INTEGER rightSize{};
  bool equal = GetFileSizeEx(left, &leftSize) &&
               GetFileSizeEx(right, &rightSize) &&
               leftSize.QuadPart == rightSize.QuadPart;
  std::vector<unsigned char> leftBuffer(64 * 1024);
  std::vector<unsigned char> rightBuffer(leftBuffer.size());
  while (equal) {
    DWORD leftRead = 0;
    DWORD rightRead = 0;
    if (!ReadFile(left, leftBuffer.data(),
                  static_cast<DWORD>(leftBuffer.size()), &leftRead, nullptr) ||
        !ReadFile(right, rightBuffer.data(),
                  static_cast<DWORD>(rightBuffer.size()), &rightRead,
                  nullptr) ||
        leftRead != rightRead ||
        std::memcmp(leftBuffer.data(), rightBuffer.data(), leftRead) != 0) {
      equal = false;
      break;
    }
    if (leftRead == 0) break;
  }
  CloseHandle(right);
  CloseHandle(left);
  return equal;
}

/** Converts the persistence model to the protocol shape consumed by React. */
nlohmann::json ReminderToJson(const Reminder& reminder) {
  return {{"id", reminder.id},
          {"title", reminder.title},
          {"dueAt", reminder.dueAt},
          {"completed", reminder.completed},
          {"notified", reminder.notified},
          {"repeatRule", reminder.repeatRule},
          {"priority", reminder.priority}};
}

nlohmann::json SystemSnapshotToJson(const SystemSnapshot& snapshot) {
  return {{"operatingSystem", snapshot.operatingSystem},
          {"osEdition", snapshot.osEdition},
          {"osDisplayVersion", snapshot.osDisplayVersion},
          {"osBuild", snapshot.osBuild},
          {"architecture", snapshot.architecture},
          {"computerName", snapshot.computerName},
          {"userName", snapshot.userName},
          {"processorName", snapshot.processorName},
          {"physicalCores", snapshot.physicalCores},
          {"logicalProcessors", snapshot.logicalProcessors},
          {"processorPackages", snapshot.processorPackages},
          {"processorMaxMegahertz", snapshot.processorMaxMegahertz},
          {"virtualizationEnabled", snapshot.virtualizationEnabled},
          {"totalMemoryBytes", snapshot.totalMemoryBytes},
          {"availableMemoryBytes", snapshot.availableMemoryBytes},
          {"memoryLoadPercent", snapshot.memoryLoadPercent},
          {"totalPageFileBytes", snapshot.totalPageFileBytes},
          {"availablePageFileBytes", snapshot.availablePageFileBytes},
          {"systemDrive", snapshot.systemDrive},
          {"systemDiskTotalBytes", snapshot.systemDiskTotalBytes},
          {"systemDiskFreeBytes", snapshot.systemDiskFreeBytes},
          {"manufacturer", snapshot.manufacturer},
          {"model", snapshot.model},
          {"biosVersion", snapshot.biosVersion},
          {"biosDate", snapshot.biosDate},
          {"primaryGraphics", snapshot.primaryGraphics},
          {"primaryDisplayWidth", snapshot.primaryDisplayWidth},
          {"primaryDisplayHeight", snapshot.primaryDisplayHeight},
          {"primaryDisplayDpi", snapshot.primaryDisplayDpi},
          {"timeZone", snapshot.timeZone},
          {"localeName", snapshot.localeName},
          {"activeNetworkAdapters", snapshot.activeNetworkAdapters},
          {"primaryNetworkAdapter", snapshot.primaryNetworkAdapter},
          {"primaryIpv4", snapshot.primaryIpv4},
          {"batteryPercent", snapshot.batteryPercent},
          {"acLineStatus", snapshot.acLineStatus},
          {"uptimeMilliseconds", snapshot.uptimeMilliseconds},
          {"installUnixSeconds", snapshot.installUnixSeconds}};
}

nlohmann::json PortEntryToJson(const PortEntry& entry) {
  return {{"protocol", entry.protocol},
          {"localAddress", entry.localAddress},
          {"localPort", entry.localPort},
          {"remoteAddress", entry.remoteAddress},
          {"remotePort", entry.remotePort},
          {"state", entry.state},
          {"processId", entry.processId},
          {"processName", entry.processName}};
}

nlohmann::json NetworkDebugSnapshotToJson(
    const NetworkDebugSnapshot& snapshot) {
  nlohmann::json peers = nlohmann::json::array();
  for (std::vector<NetworkDebugPeer>::const_iterator peer =
           snapshot.peers.begin();
       peer != snapshot.peers.end(); ++peer) {
    peers.push_back({{"id", std::to_string(peer->id)},
                     {"address", peer->address},
                     {"port", peer->port}});
  }
  return {{"mode", snapshot.mode},
          {"state", snapshot.state},
          {"localHost", snapshot.localHost},
          {"localPort", snapshot.localPort},
          {"remoteHost", snapshot.remoteHost},
          {"remotePort", snapshot.remotePort},
          {"peers", peers},
          {"rxPackets", snapshot.rxPackets},
          {"rxBytes", snapshot.rxBytes},
          {"txPackets", snapshot.txPackets},
          {"txBytes", snapshot.txBytes},
          {"multicastInterface", snapshot.multicastInterface},
          {"multicastGroup", snapshot.multicastGroup},
          {"multicastTtl", snapshot.multicastTtl},
          {"multicastJoined", snapshot.multicastJoined},
          {"lastError", snapshot.lastError}};
}

nlohmann::json NetworkDebugEventToJson(const NetworkDebugEvent& event) {
  return {{"id", event.id},
          {"kind", event.kind},
          {"timestamp", event.timestamp},
          {"peerId", event.peerId == 0 ? "" : std::to_string(event.peerId)},
          {"peerLabel", event.peerLabel},
          {"dataHex", event.dataHex},
          {"byteLength", event.byteLength},
          {"message", event.message}};
}

nlohmann::json InstalledSoftwareToJson(const InstalledSoftware& entry) {
  return {{"id", entry.id},
          {"displayName", entry.displayName},
          {"displayVersion", entry.displayVersion},
          {"publisher", entry.publisher},
          {"installLocation", entry.installLocation},
          {"registryPath", entry.registryPath},
          {"estimatedSizeBytes", entry.estimatedSizeBytes},
          {"installLocationInferred", entry.installLocationInferred},
          {"currentUser", entry.currentUser},
          {"noRemove", entry.noRemove},
          {"windowsInstaller", entry.windowsInstaller}};
}

nlohmann::json SoftwareResidualToJson(const SoftwareResidual& residual) {
  return {{"path", residual.path},
          {"targetPath", residual.targetPath},
          {"label", residual.label},
          {"kind", residual.kind},
          {"evidence", residual.evidence},
          {"confidence", residual.confidence},
          {"sizeBytes", residual.sizeBytes},
          {"itemCount", residual.itemCount},
          {"sizeTruncated", residual.sizeTruncated},
          {"defaultSelected", residual.defaultSelected},
          {"personalData", residual.personalData}};
}

nlohmann::json SoftwareCleanupPlanToJson(
    const SoftwareCleanupPlan& plan) {
  nlohmann::json residuals = nlohmann::json::array();
  for (std::vector<SoftwareResidual>::const_iterator residual =
           plan.residuals.begin();
       residual != plan.residuals.end(); ++residual) {
    residuals.push_back(SoftwareResidualToJson(*residual));
  }
  return {{"token", plan.token},
          {"softwareId", plan.softwareId},
          {"displayName", plan.displayName},
          {"scanTruncated", plan.scanTruncated},
          {"scanWarnings", plan.scanWarnings},
          {"residuals", residuals}};
}

nlohmann::json SoftwareOperationToJson(
    const SoftwareOperationResult& result) {
  return {{"succeeded", result.succeeded},
          {"message", result.message},
          {"removedPaths", result.removedPaths},
          {"failedPaths", result.failedPaths}};
}

nlohmann::json DatabaseColumnToJson(const DatabaseColumn& column) {
  return {{"name", column.name},
          {"type", column.type},
          {"defaultValue", column.defaultValue},
          {"notNull", column.notNull},
          {"primaryKey", column.primaryKey}};
}

nlohmann::json DatabaseObjectToJson(const DatabaseObject& object) {
  nlohmann::json columns = nlohmann::json::array();
  for (std::vector<DatabaseColumn>::const_iterator column =
           object.columns.begin();
       column != object.columns.end(); ++column) {
    columns.push_back(DatabaseColumnToJson(*column));
  }
  return {{"type", object.type},
          {"name", object.name},
          {"tableName", object.tableName},
          {"sql", object.sql},
          {"columns", columns}};
}

nlohmann::json DatabaseOverviewToJson(const DatabaseOverview& overview) {
  nlohmann::json objects = nlohmann::json::array();
  for (std::vector<DatabaseObject>::const_iterator object =
           overview.objects.begin();
       object != overview.objects.end(); ++object) {
    objects.push_back(DatabaseObjectToJson(*object));
  }
  return {{"path", overview.path},
          {"fileName", overview.fileName},
          {"fileSizeBytes", overview.fileSizeBytes},
          {"pageSize", overview.pageSize},
          {"pageCount", overview.pageCount},
          {"userVersion", overview.userVersion},
          {"journalMode", overview.journalMode},
          {"objects", objects}};
}

nlohmann::json DatabaseQueryResultToJson(
    const DatabaseQueryResult& result) {
  return {{"columns", result.columns},
          {"rows", result.rows},
          {"affectedRows", result.affectedRows},
          {"lastInsertId", result.lastInsertId},
          {"elapsedMilliseconds", result.elapsedMilliseconds},
          {"statementCount", result.statementCount},
          {"truncated", result.truncated},
          {"wroteData", result.wroteData},
          {"message", result.message}};
}

bool IsValidLabel(const std::string& name, std::size_t maximumCharacters) {
  if (name.empty() || maximumCharacters == 0 ||
      name.size() > maximumCharacters * 4) {
    return false;
  }
  bool hasVisibleCharacter = false;
  std::size_t characterCount = 0;
  // Count UTF-8 code points by counting non-continuation bytes. This is a
  // compact display-length guard, not a general Unicode grapheme algorithm.
  for (const unsigned char character : name) {
    if (character < 0x20 || character == 0x7f) {
      return false;
    }
    if (character >= 0x80 || !std::isspace(character)) {
      hasVisibleCharacter = true;
    }
    if ((character & 0xc0) != 0x80) {
      ++characterCount;
    }
  }
  return hasVisibleCharacter && characterCount <= maximumCharacters;
}

bool IsValidPetName(const std::string& name) {
  return IsValidLabel(name, 16);
}

bool IsValidCharacterName(const std::string& name) {
  return IsValidLabel(name, 20);
}

bool IsValidWorkspaceTheme(const std::string& value) {
  return value == "warm" || value == "cloud" || value == "rose";
}

bool IsValidWorkspaceTextSize(const std::string& value) {
  return value == "compact" || value == "comfortable" || value == "large";
}

bool IsValidDashboardView(const std::string& value) {
  static const char* views[] = {
      "toolbox", "today", "all", "status", "settings", "account"};
  return std::find(std::begin(views), std::end(views), value) !=
         std::end(views);
}

bool IsValidToolCategory(const std::string& value) {
  if (value.empty()) return true;
  static const char* categories[] = {
      "data", "network", "system", "file-conversion"};
  return std::find(std::begin(categories), std::end(categories), value) !=
         std::end(categories);
}

bool IsValidNetworkHost(const std::string& value, bool allowEmpty) {
  if (value.empty()) return allowEmpty;
  if (value.size() > 253) return false;
  return std::none_of(value.begin(), value.end(), [](unsigned char character) {
    return character <= 0x20 || character == 0x7f;
  });
}

bool TryParseNetworkPeerId(const std::string& value,
                           std::uint64_t* peerId) {
  if (peerId == nullptr) return false;
  if (value.empty()) {
    *peerId = 0;
    return true;
  }
  std::uint64_t parsed = 0;
  for (std::string::const_iterator character = value.begin();
       character != value.end(); ++character) {
    if (*character < '0' || *character > '9') return false;
    const std::uint64_t digit = static_cast<std::uint64_t>(*character - '0');
    if (parsed > (std::numeric_limits<std::uint64_t>::max() - digit) / 10) {
      return false;
    }
    parsed = parsed * 10 + digit;
  }
  *peerId = parsed;
  return true;
}

bool TryReadJsonInteger(const nlohmann::json& object, const char* key,
                        std::int64_t minimum, std::int64_t maximum,
                        std::int64_t* result) {
  if (result == nullptr || !object.is_object()) return false;
  const nlohmann::json::const_iterator value = object.find(key);
  if (value == object.end()) return false;
  if (value->is_number_unsigned()) {
    const std::uint64_t number = value->get<std::uint64_t>();
    if (maximum < 0 ||
        number < static_cast<std::uint64_t>((std::max)(minimum, 0LL)) ||
        number > static_cast<std::uint64_t>(maximum)) {
      return false;
    }
    *result = static_cast<std::int64_t>(number);
    return true;
  }
  if (!value->is_number_integer()) return false;
  const std::int64_t number = value->get<std::int64_t>();
  if (number < minimum || number > maximum) return false;
  *result = number;
  return true;
}

bool TryReadJsonString(const nlohmann::json& object, const char* key,
                       std::string* result) {
  if (result == nullptr || !object.is_object()) return false;
  const nlohmann::json::const_iterator value = object.find(key);
  if (value == object.end() || !value->is_string()) return false;
  *result = value->get<std::string>();
  return true;
}

bool IsSafeCharacterId(const std::string& value) {
  // Character ids are later embedded in filenames, so allow a strict subset.
  return !value.empty() && value.size() <= 64 &&
         std::all_of(value.begin(), value.end(), [](const unsigned char value) {
           return std::isalnum(value) || value == '-' || value == '_';
         });
}

void UpdateDesktopShortcutIcon(const std::wstring& iconPath) {
  PWSTR rawDesktop = nullptr;
  if (FAILED(SHGetKnownFolderPath(FOLDERID_Desktop, KF_FLAG_DEFAULT, nullptr,
                                  &rawDesktop)) ||
      rawDesktop == nullptr) {
    return;
  }
  const std::wstring desktop(rawDesktop);
  CoTaskMemFree(rawDesktop);

  const std::wstring legacyPetShortcut =
      JoinPath(desktop, L"可爱依依桌面宠物.lnk");
  const std::wstring legacyAssistantShortcut =
      JoinPath(desktop, L"可爱依依小助手.lnk");
  const std::wstring legacyWorkbenchShortcut =
      JoinPath(desktop, L"依依工作台.lnk");
  const std::wstring cloudYiAssistantShortcut =
      JoinPath(desktop, L"云依助手.lnk");
  if (!PathExists(cloudYiAssistantShortcut) &&
      PathExists(legacyWorkbenchShortcut)) {
    MoveFileExW(legacyWorkbenchShortcut.c_str(),
                cloudYiAssistantShortcut.c_str(),
                MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH);
  }
  if (!PathExists(cloudYiAssistantShortcut) &&
      PathExists(legacyAssistantShortcut)) {
    MoveFileExW(legacyAssistantShortcut.c_str(),
                cloudYiAssistantShortcut.c_str(),
                MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH);
  }
  if (!PathExists(cloudYiAssistantShortcut) && PathExists(legacyPetShortcut)) {
    MoveFileExW(legacyPetShortcut.c_str(), cloudYiAssistantShortcut.c_str(),
                MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH);
  }
  const std::wstring shortcut =
      PathExists(cloudYiAssistantShortcut)
          ? cloudYiAssistantShortcut
          : (PathExists(legacyWorkbenchShortcut)
                 ? legacyWorkbenchShortcut
                 : (PathExists(legacyAssistantShortcut)
                        ? legacyAssistantShortcut
                        : (PathExists(legacyPetShortcut)
                               ? legacyPetShortcut
                               : std::wstring{})));
  if (shortcut.empty()) return;

  Microsoft::WRL::ComPtr<IShellLinkW> shellLink;
  if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER,
                              IID_PPV_ARGS(&shellLink)))) {
    return;
  }
  Microsoft::WRL::ComPtr<IPersistFile> persisted;
  if (FAILED(shellLink.As(&persisted)) ||
      FAILED(persisted->Load(shortcut.c_str(), STGM_READWRITE)) ||
      FAILED(shellLink->SetIconLocation(iconPath.c_str(), 0)) ||
      FAILED(persisted->Save(shortcut.c_str(), TRUE))) {
    return;
  }
  SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSHNOWAIT,
                 shortcut.c_str(), nullptr);
}

}  // namespace

Application::Application(HINSTANCE instance) : instance_(instance) {
  const std::wstring executableDirectory = ExecutableDirectory();
  uiDirectory_ = JoinPath(executableDirectory, L"ui");

  const std::wstring appData = AppDataDirectory();
  webViewDataDirectory_ = JoinPath(appData, L"WebView2");
  characterDirectory_ = JoinPath(appData, L"Characters");
  onboardingMarker_ = JoinPath(appData, L"onboarding.complete");
  showDashboardOnStart_ = !PathExists(onboardingMarker_);
  EnsureDirectory(webViewDataDirectory_);
  EnsureDirectory(characterDirectory_);
  reminders_.Open(JoinPath(appData, L"yiyi.db"));
  // User preferences are recoverable. A malformed legacy setting must not keep
  // the application from starting with safe defaults.
  try {
    std::string setting;
    if (reminders_.GetSetting("pet.name", setting) &&
        IsValidPetName(setting)) {
      petName_ = setting;
    }
    if (reminders_.GetSetting("audio.sound", setting)) {
      soundEnabled_ = setting != "0";
    }
    if (reminders_.GetSetting("audio.speech", setting)) {
      speechEnabled_ = setting == "1";
    }
    // A single JSON value makes the two shortcut addresses an atomic update.
    // Retired auto-hide keys are deliberately left in SQLite but never read.
    if (reminders_.GetSetting("workspace.shortcuts", setting)) {
      const nlohmann::json shortcuts = nlohmann::json::parse(setting, nullptr, false);
      if (shortcuts.is_object()) {
        const auto finance = shortcuts.find("financeWebsiteUrl");
        const auto learning = shortcuts.find("learningWebsiteUrl");
        if (finance != shortcuts.end() && finance->is_string()) {
          const std::string value = finance->get<std::string>();
          if (cloudyi_shortcut_url_is_valid(value.data(), value.size())) financeWebsiteUrl_ = value;
        }
        if (learning != shortcuts.end() && learning->is_string()) {
          const std::string value = learning->get<std::string>();
          if (cloudyi_shortcut_url_is_valid(value.data(), value.size())) learningWebsiteUrl_ = value;
        }
      }
    }
    if (reminders_.GetSetting("workspace.theme", setting) &&
        IsValidWorkspaceTheme(setting)) {
      workspaceTheme_ = setting;
    }
    if (reminders_.GetSetting("workspace.textSize", setting) &&
        IsValidWorkspaceTextSize(setting)) {
      workspaceTextSize_ = setting;
    }
    if (reminders_.GetSetting("workspace.openLastView", setting)) {
      openLastView_ = setting != "0";
    }
    bool restoreToolHome = false;
    if (reminders_.GetSetting("workspace.lastView", setting)) {
      // Older clients could reopen the removed module manager. Restore the
      // toolbox instead, without changing unrelated preferences or user data.
      restoreToolHome = setting == "marketplace";
      if (restoreToolHome) setting = "toolbox";
      if (IsValidDashboardView(setting)) lastDashboardView_ = setting;
    }
    if (reminders_.GetSetting("workspace.lastCategory", setting) &&
        IsValidToolCategory(setting)) {
      lastToolCategory_ = setting;
    }
    if (restoreToolHome) lastToolCategory_.clear();
    std::string x;
    std::string y;
    if (reminders_.GetSetting("pet.x", x) &&
        reminders_.GetSetting("pet.y", y)) {
      petPosition_.x = std::stoi(x);
      petPosition_.y = std::stoi(y);
      hasPetPosition_ = true;
    }
    LoadCharacters();
  } catch (const std::exception&) {
    hasPetPosition_ = false;
    characters_.clear();
    activeCharacterId_ = DefaultCharacterId();
  }
}

Application::~Application() {
  ReleaseScreenshot();
  if (screenshotTask_.valid()) screenshotTask_.wait();
  askYiyiService_.Cancel();
  CancelSoftwareScan(true);
  networkDebugService_.Stop();
  serialDebugService_.Stop();
  mqttDebugService_.Stop();
  modbusDebugService_.Stop();
  RemoveTrayIcon();
  dashboardWindow_.reset();
  petWindow_.reset();
  if (activeSmallIcon_ != nullptr && activeSmallIcon_ != activeLargeIcon_) {
    DestroyIcon(activeSmallIcon_);
  }
  if (activeLargeIcon_ != nullptr) DestroyIcon(activeLargeIcon_);
}

int Application::Run(int) {
  if (!PathExists(JoinPath(uiDirectory_, L"index.html"))) {
    throw std::runtime_error(
        "React UI was not found. Run scripts/build.ps1 to build the app.");
  }

  petWindow_.reset(new WebViewWindow(*this, WindowKind::Pet));

  if (!petWindow_->Create(instance_)) {
    throw std::runtime_error("Unable to create the application windows.");
  }

  AddTrayIcon();
  petWindow_->Show();
  if (showDashboardOnStart_) {
    ShowDashboard();
    const std::string marker = "CuteYiyiDesktopPet 1.10.0";
    WriteBinaryFile(onboardingMarker_, marker.data(), marker.size());
  }

  MSG message{};
  while (GetMessageW(&message, nullptr, 0, 0) > 0) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
  return static_cast<int>(message.wParam);
}

void Application::HandleWebMessage(WebViewWindow& source,
                                   const std::string& rawMessage) {
  try {
    // The WebView is a trust boundary: every message is parsed and validated
    // before it reaches persistence, the filesystem, or native window APIs.
    const nlohmann::json message = nlohmann::json::parse(rawMessage);
    const std::string type = message.value("type", "");
    const nlohmann::json payload =
        message.contains("payload") ? message.at("payload")
                                    : nlohmann::json::object();

    // Network access is available only to the conventional dashboard WebView.
    // The transparent pet surface never receives socket privileges.
    if (type.compare(0, 8, "network.") == 0 &&
        source.Kind() != WindowKind::Dashboard) {
      SendError(source, "网络调试功能只能从云依助手工作台使用。");
      return;
    }

    if (type.compare(0, 11, "screenshot.") == 0) {
      HandleScreenshot(source, type, payload);
      return;
    }

    if (type == "app.ready" || type == "reminder.list") {
      SendState(&source);
      if (type == "app.ready" && source.Kind() == WindowKind::Dashboard) {
        ReleaseScreenshot();
        askYiyiService_.Cancel();
        dashboardFrontendReady_ = true;
        SendPendingWorkspaceDestination();
      }
      return;
    }
    if (type == "window.petMenu") {
      if (source.Kind() == WindowKind::Pet) {
        const std::string layout = payload.value("layout", "single");
        if (layout == "single" || layout == "sheet")
          source.SetPetMenuOpen(payload.value("open", false), layout);
      }
      return;
    }
    if (type == "window.openToolbox") {
      OpenWorkspaceDestination("toolbox");
      return;
    }
    if (type == "window.openShortcutSettings") {
      const std::string shortcut = payload.value("shortcut", "");
      if (!shortcut.empty() && shortcut != "finance" && shortcut != "learning") {
        SendError(source, "未知的网站快捷入口。");
        return;
      }
      OpenWorkspaceDestination("shortcuts", shortcut);
      return;
    }
    if (type == "lesson.serial.open") {
      std::string requestId;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) return;
      const auto fail = [&](const char* reason) {
        source.PostJson(nlohmann::json{{"type", "lesson.serial.open.error"},
            {"payload", {{"requestId", requestId}, {"message", reason}}}}.dump());
      };
      const HWND window = source.Handle();
      if (source.Kind() != WindowKind::Dashboard || quitting_ ||
          !IsWindowVisible(window) || IsIconic(window)) {
        fail("请从工作台中的依依课堂打开视频。");
        return;
      }
      if (message.size() != 2 || payload.size() != 1) {
        fail("课程请求无效，请重新打开依依课堂。");
        return;
      }
      // Never pass WebView input, serial data, or a local video path to the shell.
      SHELLEXECUTEINFOW execute{};
      execute.cbSize = sizeof(execute);
      execute.fMask = SEE_MASK_FLAG_NO_UI;
      execute.hwnd = window;
      execute.lpVerb = L"open";
      execute.lpFile = L"https://www.bilibili.com/video/BV1th411z7sn?p=25";
      execute.nShow = SW_SHOWNORMAL;
      if (!ShellExecuteExW(&execute)) {
        fail("无法打开默认浏览器，请检查系统浏览器设置。");
        return;
      }
      source.PostJson(nlohmann::json{{"type", "lesson.serial.open.result"},
          {"payload", {{"requestId", requestId}}}}.dump());
      return;
    }
    if (type == "shortcuts.save") {
      std::string requestId;
      try {
        if (!TryReadJsonString(payload, "requestId", &requestId) ||
            requestId.empty() || requestId.size() > 80)
          throw std::runtime_error("网站设置请求编号无效。");
        if (source.Kind() != WindowKind::Dashboard)
          throw std::runtime_error("请在工作台设置中保存网站地址。");
        std::string finance, learning;
        if (!TryReadJsonString(payload, "financeWebsiteUrl", &finance) ||
            !TryReadJsonString(payload, "learningWebsiteUrl", &learning))
          throw std::runtime_error("网站地址必须为文本。");
        if (!cloudyi_shortcut_url_is_valid(finance.data(), finance.size()))
          throw std::runtime_error("理财网站地址无效：请填写 HTTP 或 HTTPS 网址，不包含账号密码，最多 2048 字节。");
        if (!cloudyi_shortcut_url_is_valid(learning.data(), learning.size()))
          throw std::runtime_error("学习网站地址无效：请填写 HTTP 或 HTTPS 网址，不包含账号密码，最多 2048 字节。");
        reminders_.SetSetting("workspace.shortcuts",
            nlohmann::json{{"financeWebsiteUrl", finance}, {"learningWebsiteUrl", learning}}.dump());
        financeWebsiteUrl_ = finance;
        learningWebsiteUrl_ = learning;
        SendState();
        source.PostJson(nlohmann::json{{"type", "shortcuts.save.result"},
            {"payload", {{"requestId", requestId}, {"financeWebsiteUrl", finance},
                         {"learningWebsiteUrl", learning}}}}.dump());
      } catch (const std::exception& error) {
        source.PostJson(nlohmann::json{{"type", "shortcuts.save.error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}.dump());
      }
      return;
    }
    if (type == "shortcuts.open") {
      const std::string shortcut = payload.value("shortcut", "");
      if (shortcut != "finance" && shortcut != "learning") {
        SendError(source, "未知的网站快捷入口。");
        return;
      }
      const std::string& url = shortcut == "finance" ? financeWebsiteUrl_ : learningWebsiteUrl_;
      if (url.empty()) {
        OpenWorkspaceDestination("shortcuts", shortcut);
        return;
      }
      // Validate again immediately before crossing into the Windows shell.
      // This is a URL association, never cmd.exe, a command line or a path.
      if (!cloudyi_shortcut_url_is_valid(url.data(), url.size())) {
        SendError(source, "已保存的网站地址无效，请在设置中重新填写。");
        return;
      }
      const std::wstring target = Utf8ToWide(url);
      SHELLEXECUTEINFOW execute{};
      execute.cbSize = sizeof(execute);
      execute.fMask = SEE_MASK_FLAG_NO_UI;
      execute.hwnd = source.Handle();
      execute.lpVerb = L"open";
      execute.lpFile = target.c_str();
      execute.nShow = SW_SHOWNORMAL;
      if (!ShellExecuteExW(&execute))
        SendError(source, "无法打开默认浏览器，请检查系统浏览器设置。");
      return;
    }
    if (type == "window.drag.start") {
      source.BeginDrag();
      return;
    }
    if (type == "window.drag.move") {
      source.UpdateDrag();
      return;
    }
    if (type == "window.drag.end") {
      source.EndDrag();
      return;
    }
    if (type == "window.openDashboard") {
      ShowDashboard();
      return;
    }
    if (type == "window.hideDashboard") {
      CloseDashboard();
      return;
    }
    if (type == "window.hidePet") {
      SetPetHiddenByUser(true);
      return;
    }
    if (type == "app.quit") {
      Quit();
      return;
    }
    if (type == "pet.action") {
      const std::string action = payload.value("action", "");
      constexpr const char* kAllowedActions[] = {
          "idle", "walkLeft", "walkRight", "wave", "hop", "sleepy",
          "petted"};
      const bool validAction = std::find(
          std::begin(kAllowedActions), std::end(kAllowedActions), action) !=
                               std::end(kAllowedActions);
      if (!validAction) {
        SendError(source, "这个动作暂时还不会哦。");
        return;
      }
      Broadcast({{"type", "pet.action"},
                 {"payload", {{"action", action}}}});
      return;
    }
    if (type == "character.upload") {
      if (characters_.size() >= 12) {
        SendError(source, "角色衣柜最多保存 12 个自定义角色。");
        return;
      }
      const std::string name = payload.value("name", "");
      const std::string layout = payload.value("layout", "single");
      const std::string dataUrl = payload.value("dataUrl", "");
      if (!IsValidCharacterName(name)) {
        SendError(source, "衣柜款式名称需要是 1 到 20 个左右的可见字符。");
        return;
      }
      if (layout != "single" && layout != "sheet") {
        SendError(source, "请选择单图或 4×2 动作精灵图。");
        return;
      }

      DecodedCharacterImage image = DecodeCharacterImage(dataUrl);
      std::string id = "character-" + std::to_string(UnixTimeMilliseconds());
      int suffix = 1;
      while (HasCharacter(id)) {
        id = "character-" + std::to_string(UnixTimeMilliseconds()) + "-" +
             std::to_string(suffix++);
      }
      const std::string fileName = id + image.extension;
      const std::wstring imagePath =
          JoinPath(characterDirectory_, Utf8ToWide(fileName));
      const std::wstring temporaryPath = imagePath + L".uploading";

      // Write-then-rename prevents half-written character files from appearing
      // in the virtual host if the process is interrupted.
      WriteBinaryFile(temporaryPath, image.bytes.data(), image.bytes.size());
      try {
        MoveFileReplacing(temporaryPath, imagePath);
      } catch (...) {
        DeleteFileW(temporaryPath.c_str());
        throw;
      }

      // Keep the in-memory wardrobe and persisted JSON transaction-like: revert
      // both metadata and image file when saving the settings fails.
      const std::vector<CharacterProfile> previousCharacters = characters_;
      const std::string previousActiveId = activeCharacterId_;
      characters_.push_back({id, name, fileName, layout});
      activeCharacterId_ = id;
      try {
        SaveCharacters();
      } catch (...) {
        characters_ = previousCharacters;
        activeCharacterId_ = previousActiveId;
        DeleteFileW(imagePath.c_str());
        throw;
      }
      SendState();
      return;
    }
    if (type == "character.activate") {
      const std::string id = payload.value("id", "");
      if (!HasCharacter(id)) {
        SendError(source, "找不到这个角色，可能已经被删除。");
        return;
      }
      activeCharacterId_ = id;
      SaveCharacters();
      SendState();
      Broadcast({{"type", "pet.action"},
                 {"payload", {{"action", "wave"}}}});
      return;
    }
    if (type == "character.icon.update") {
      const std::string id = payload.value("id", "");
      if (id != activeCharacterId_ || !IsSafeCharacterId(id)) {
        // An asynchronous render for the previously selected character may
        // arrive after a quick wardrobe switch; silently ignore stale icons.
        return;
      }
      const DecodedCharacterImage icon =
          DecodeCharacterImage(payload.value("dataUrl", ""));
      if (icon.extension != ".png") {
        SendError(source, "小助手图标必须使用 PNG 格式。");
        return;
      }
      const std::wstring iconPath = JoinPath(
          characterDirectory_, L"assistant-icon-" + Utf8ToWide(id) + L".ico");
      const std::wstring temporaryPath = iconPath + L".updating";
      if (!cy_write_png_icon(temporaryPath.c_str(), icon.bytes.data(),
                             icon.bytes.size())) {
        throw std::runtime_error("无法生成当前角色的小助手图标。");
      }
      try {
        MoveFileReplacing(temporaryPath, iconPath);
      } catch (...) {
        DeleteFileW(temporaryPath.c_str());
        throw;
      }
      ApplyCharacterIcon(iconPath);
      return;
    }
    if (type == "character.delete") {
      const std::string id = payload.value("id", "");
      auto character = std::find_if(
          characters_.begin(), characters_.end(),
          [&id](const CharacterProfile& item) { return item.id == id; });
      if (character == characters_.end()) {
        SendError(source, "内置角色不能删除，或角色已经不存在。");
        return;
      }
      const CharacterProfile removed = *character;
      const std::size_t removedIndex =
          static_cast<std::size_t>(std::distance(characters_.begin(), character));
      const std::string previousActiveId = activeCharacterId_;
      characters_.erase(character);
      if (activeCharacterId_ == id) {
        activeCharacterId_ = DefaultCharacterId();
      }
      try {
        SaveCharacters();
      } catch (...) {
        characters_.insert(characters_.begin() +
                               static_cast<std::ptrdiff_t>(removedIndex),
                           removed);
        activeCharacterId_ = previousActiveId;
        throw;
      }
      const std::wstring removedPath =
          JoinPath(characterDirectory_, Utf8ToWide(removed.fileName));
      DeleteFileW(removedPath.c_str());
      SendState();
      return;
    }
    if (type == "tool.execute") {
      const std::string requestId = payload.value("requestId", "");
      const std::string toolId = payload.value("toolId", "");
      const std::string operation = payload.value("operation", "");
      const std::string input = payload.value("input", "");
      if (requestId.empty() || requestId.size() > 80 || toolId.empty() ||
          operation.empty()) {
        source.PostJson(
            nlohmann::json{{"type", "tool.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "工具请求缺少必要参数。"}}}}
                .dump());
        return;
      }

      // Only the allow-listed C core is reachable through this command. File,
      // process and network capabilities will use separate permission gates.
      const ToolExecutionResult result = ExecuteTool(
          toolId, operation, input, payload.value("urlSafe", false),
          payload.value("padded", true));
      const nlohmann::json responsePayload = result.succeeded
          ? nlohmann::json{{"requestId", requestId},
                           {"toolId", toolId},
                           {"output", result.output}}
          : nlohmann::json{{"requestId", requestId},
                           {"toolId", toolId},
                           {"message", result.error}};
      source.PostJson(
          nlohmann::json{{"type",
                          result.succeeded ? "tool.result" : "tool.error"},
                         {"payload", responsePayload}}
              .dump());
      return;
    }
    if (type.compare(0, 4, "ask.") == 0) {
      std::string requestId;
      if (source.Kind() != WindowKind::Dashboard || type.size() > 24 ||
          !TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) return;
      try {
        if (quitting_ || (!IsWindowVisible(source.Handle()) &&
            type != "ask.cancel" && type != "ask.poll" && type != "ask.get"))
          throw std::runtime_error("请打开工作台后使用问依依。");
        if (rawMessage.size() > 8U * 1024U * 1024U)
          throw std::runtime_error("请求过大，请减少历史或附件。");
        nlohmann::json result = askYiyiService_.Handle(type.substr(4), payload, reminders_);
        result["requestId"] = requestId;
        source.PostJson(nlohmann::json{{"type", type + ".result"},
                                       {"payload", result}}.dump());
      } catch (const std::exception& error) {
        source.PostJson(nlohmann::json{
            {"type", type + ".error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}.dump());
      }
      return;
    }
    if (type.compare(0, 7, "serial.") == 0 ||
        type.compare(0, 5, "mqtt.") == 0 ||
        type.compare(0, 7, "modbus.") == 0) {
      std::string requestId;
      try {
        if (!TryReadJsonString(payload, "requestId", &requestId) ||
            requestId.empty() || requestId.size() > 80 ||
            type.size() > 40 || rawMessage.size() > 1024U * 1024U ||
            source.Kind() != WindowKind::Dashboard || quitting_) {
          throw std::runtime_error("调试请求无效，或工作台已关闭。");
        }
        const std::string action = type.substr(type.find('.') + 1);
        if (!IsWindowVisible(source.Handle()) && action != "poll" &&
            action != "stop") {
          throw std::runtime_error("请先打开工作台再进行设备通信。");
        }
        // Per-capability services validate their action allow-list and every
        // payload field before enqueueing work. They never block on device IO.
        nlohmann::json result;
        if (type.compare(0, 7, "serial.") == 0) {
          result = serialDebugService_.Handle(type.substr(7), payload);
        } else if (type.compare(0, 5, "mqtt.") == 0) {
          result = mqttDebugService_.Handle(type.substr(5), payload);
        } else {
          result = modbusDebugService_.Handle(type.substr(7), payload);
        }
        result["requestId"] = requestId;
        source.PostJson(nlohmann::json{{"type", type + ".result"},
                                       {"payload", result}}.dump());
      } catch (const std::exception& error) {
        source.PostJson(nlohmann::json{
            {"type", type + ".error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}
            .dump());
      }
      return;
    }
    if (type == "network.interfaces") {
      std::string requestId;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) return;
      std::string error;
      const std::vector<NetworkDebugInterface> adapters =
          NetworkDebugService::Interfaces(&error);
      if (!error.empty()) {
        source.PostJson(nlohmann::json{{"type", "network.interfaces.error"},
            {"payload", {{"requestId", requestId}, {"message", error}}}}.dump());
        return;
      }
      nlohmann::json items = nlohmann::json::array();
      for (const NetworkDebugInterface& adapter : adapters) {
        items.push_back({{"name", adapter.name}, {"address", adapter.address},
                         {"prefixLength", adapter.prefixLength}, {"mask", adapter.mask},
                         {"gateway", adapter.gateway},
                         {"index", adapter.index}, {"loopback", adapter.loopback}});
      }
      source.PostJson(nlohmann::json{{"type", "network.interfaces.result"},
          {"payload", {{"requestId", requestId}, {"interfaces", items}}}}.dump());
      return;
    }
    if (type == "network.start") {
      std::string requestId;
      std::string mode;
      std::string localHost;
      std::string remoteHost;
      std::string multicastInterface;
      std::string multicastGroup;
      std::int64_t multicastTtl = 1;
      std::int64_t broadcastIndex = 0;
      std::int64_t broadcastPrefix = -1;
      std::int64_t localPort = -1;
      std::int64_t remotePort = -1;
      bool allowLan = false;
      const nlohmann::json::const_iterator allowLanValue =
          payload.is_object() ? payload.find("allowLan") : payload.end();
      const bool validShape =
          TryReadJsonString(payload, "requestId", &requestId) &&
          TryReadJsonString(payload, "mode", &mode) &&
          TryReadJsonString(payload, "localHost", &localHost) &&
          TryReadJsonString(payload, "remoteHost", &remoteHost) &&
          TryReadJsonInteger(payload, "localPort", 0, 65535, &localPort) &&
          TryReadJsonInteger(payload, "remotePort", 0, 65535,
                             &remotePort) &&
          allowLanValue != payload.end() && allowLanValue->is_boolean() &&
          (!payload.contains("allowBroadcast") || payload.at("allowBroadcast").is_boolean()) &&
          (!payload.value("allowBroadcast", false) ||
           (TryReadJsonInteger(payload, "broadcastIndex", 1, 0xffffffffLL, &broadcastIndex) &&
            TryReadJsonInteger(payload, "broadcastPrefix", -1, 32, &broadcastPrefix)));
      const bool validMulticastShape = payload.is_object() &&
          (!payload.contains("multicastInterface") ||
           TryReadJsonString(payload, "multicastInterface", &multicastInterface)) &&
          (!payload.contains("multicastGroup") ||
           TryReadJsonString(payload, "multicastGroup", &multicastGroup)) &&
          (!payload.contains("multicastTtl") ||
           TryReadJsonInteger(payload, "multicastTtl", 0, 255, &multicastTtl)) &&
          multicastInterface.size() <= 15 && multicastGroup.size() <= 15;
      if (validShape) allowLan = allowLanValue->get<bool>();
      NetworkDebugStartOptions options;
      options.mode = mode;
      options.localHost = localHost;
      options.remoteHost = remoteHost;
      options.allowLan = allowLan;
      options.allowBroadcast = validShape && payload.value("allowBroadcast", false);
      options.broadcastIndex = static_cast<std::uint32_t>(broadcastIndex);
      options.broadcastPrefix = static_cast<int>(broadcastPrefix);
      options.multicastInterface = multicastInterface;
      options.multicastGroup = multicastGroup;
      options.multicastTtl = static_cast<int>(multicastTtl);
      const bool validMode = options.mode == "tcp-client" ||
                             options.mode == "tcp-server" ||
                             options.mode == "udp";
      const bool needsRemote = options.mode != "tcp-server";
      if (!validShape || !validMulticastShape || requestId.empty() || requestId.size() > 80 ||
          !validMode ||
          !IsValidNetworkHost(options.localHost, true) ||
          !IsValidNetworkHost(options.remoteHost, !needsRemote) ||
          localPort < 0 || localPort > 65535 ||
          (needsRemote && (remotePort < 1 || remotePort > 65535))) {
        source.PostJson(
            nlohmann::json{{"type", "network.start.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "网络模式、地址或端口无效。"}}}}
                .dump());
        return;
      }
      options.localPort = static_cast<std::uint16_t>(localPort);
      options.remotePort = needsRemote
                               ? static_cast<std::uint16_t>(remotePort)
                               : 0;
      try {
        std::string serviceError;
        if (!networkDebugService_.Start(options, &serviceError)) {
          throw std::runtime_error(serviceError.empty()
                                       ? "网络会话启动失败。"
                                       : serviceError);
        }
        const NetworkDebugSnapshot snapshot = networkDebugService_.Snapshot();
        source.PostJson(
            nlohmann::json{{"type", "network.start.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"snapshot", NetworkDebugSnapshotToJson(snapshot)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "network.start.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "network.stop") {
      std::string requestId;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) {
        source.PostJson(
            nlohmann::json{{"type", "network.stop.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "停止网络调试的请求无效。"}}}}
                .dump());
        return;
      }
      try {
        networkDebugService_.Stop();
        const NetworkDebugSnapshot snapshot = networkDebugService_.Snapshot();
        source.PostJson(
            nlohmann::json{{"type", "network.stop.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"snapshot", NetworkDebugSnapshotToJson(snapshot)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "network.stop.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "network.send") {
      std::string requestId;
      std::string dataHex;
      std::string targetPeerId;
      std::uint64_t parsedPeerId = 0;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          !TryReadJsonString(payload, "dataHex", &dataHex) ||
          !TryReadJsonString(payload, "targetPeerId", &targetPeerId) ||
          requestId.empty() || requestId.size() > 80 || dataHex.empty() ||
          dataHex.size() > 128U * 1024U || targetPeerId.size() > 80 ||
          !TryParseNetworkPeerId(targetPeerId, &parsedPeerId)) {
        source.PostJson(
            nlohmann::json{{"type", "network.send.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message",
                              "发送内容为空、超过 64 KiB，或目标连接标识无效。"}}}}
                .dump());
        return;
      }
      try {
        std::string serviceError;
        if (!networkDebugService_.Send(dataHex, parsedPeerId,
                                       &serviceError)) {
          throw std::runtime_error(serviceError.empty()
                                       ? "网络数据发送失败。"
                                       : serviceError);
        }
        const NetworkDebugSnapshot snapshot = networkDebugService_.Snapshot();
        source.PostJson(
            nlohmann::json{{"type", "network.send.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"snapshot", NetworkDebugSnapshotToJson(snapshot)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "network.send.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "network.poll") {
      std::string requestId;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) {
        source.PostJson(
            nlohmann::json{{"type", "network.poll.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "网络事件读取请求无效。"}}}}
                .dump());
        return;
      }
      try {
        const NetworkDebugPollResult result = networkDebugService_.Poll();
        nlohmann::json events = nlohmann::json::array();
        for (std::vector<NetworkDebugEvent>::const_iterator event =
                 result.events.begin();
             event != result.events.end(); ++event) {
          events.push_back(NetworkDebugEventToJson(*event));
        }
        source.PostJson(
            nlohmann::json{{"type", "network.poll.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"snapshot", NetworkDebugSnapshotToJson(
                                              result.snapshot)},
                             {"events", events}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "network.poll.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "system.snapshot") {
      const std::string requestId = payload.value("requestId", "");
      if (requestId.empty() || requestId.size() > 80) {
        SendError(source, "系统信息请求缺少有效标识。");
        return;
      }
      try {
        if (source.Kind() != WindowKind::Dashboard || quitting_)
          throw std::runtime_error("请在系统中心查看本机信息。");
        auto snapshot = SystemSnapshotToJson(QuerySystemSnapshot());
        try {
          snapshot["networkAdapters"] = QueryNetworkAdapters();
          snapshot["canConfigureIpv4"] = ipv4::SupportsEditing();
        } catch (const std::exception&) {
          snapshot["canConfigureIpv4"] = false;
          snapshot["networkAdaptersError"] = "未能读取网卡信息，请刷新后重试。";
        }
        source.PostJson(
            nlohmann::json{{"type", "system.snapshot.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"snapshot", std::move(snapshot)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "system.snapshot.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "system.ipv4.apply") {
      std::string requestId;
      if (!TryReadJsonString(payload, "requestId", &requestId) ||
          requestId.empty() || requestId.size() > 80) return;
      const HWND window = source.Handle();
      const auto reply = [requestId, type](bool ok, const std::string& text) {
        return nlohmann::json{{"type", type + (ok ? ".result" : ".error")},
            {"payload", {{"requestId", requestId}, {"message", text}}}}.dump();
      };
      if (source.Kind() != WindowKind::Dashboard || quitting_ ||
          !IsWindowVisible(window) || IsIconic(window) || rawMessage.size() > 16384 ||
          !payload.contains("confirmed") || payload.at("confirmed") != true) {
        source.PostJson(reply(false, "请在工作台核对并确认 IPv4 设置。"));
        return;
      }
      DrainIpv4Change();
      if (ipv4Change_.valid()) {
        source.PostJson(reply(false, "已有网卡配置正在应用，请稍候。"));
        return;
      }
      try {
        ipv4Window_ = window;
        ipv4Change_ = std::async(std::launch::async, [window, payload, reply]() {
          const HRESULT status = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
          if (FAILED(status)) return reply(false, "无法初始化 Windows 授权。");
          std::string result;
          try {
            result = reply(true, ipv4::ApplyWithConsent(payload, window));
          } catch (const std::runtime_error& e) {
            result = reply(false, e.what());
          } catch (...) {
            result = reply(false, "网卡配置请求无效，请刷新并核对实际设置。");
          }
          CoUninitialize();
          return result;
        });
      } catch (...) {
        source.PostJson(reply(false, "无法启动网卡配置任务。"));
      }
      return;
    }
    if (type == "ports.list") {
      const std::string requestId = payload.value("requestId", "");
      if (requestId.empty() || requestId.size() > 80) {
        SendError(source, "端口请求缺少有效标识。");
        return;
      }
      const std::vector<PortEntry> entries = ListPortEntries();
      nlohmann::json rows = nlohmann::json::array();
      for (std::vector<PortEntry>::const_iterator entry = entries.begin();
           entry != entries.end(); ++entry) {
        rows.push_back(PortEntryToJson(*entry));
      }
      source.PostJson(
          nlohmann::json{{"type", "ports.list.result"},
                         {"payload",
                          {{"requestId", requestId}, {"entries", rows}}}}
              .dump());
      return;
    }
    if (type == "ports.terminate") {
      const std::string requestId = payload.value("requestId", "");
      const std::uint32_t processId = payload.value("processId", 0U);
      const std::string processName = payload.value("processName", "");
      const bool confirmed = payload.value("confirmed", false);
      if (requestId.empty() || requestId.size() > 80 || !confirmed) {
        source.PostJson(
            nlohmann::json{{"type", "ports.terminate.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "结束进程前必须明确确认。"}}}}
                .dump());
        return;
      }
      const ProcessOperationResult result =
          TerminatePortOwner(processId, processName);
      source.PostJson(
          nlohmann::json{{"type", result.succeeded
                                     ? "ports.terminate.result"
                                     : "ports.terminate.error"},
                         {"payload",
                          {{"requestId", requestId},
                           {"message", result.message}}}}
              .dump());
      return;
    }
    if (type.compare(0, 9, "software.") == 0) {
      std::string requestId;
      const bool validRequest = TryReadJsonString(payload, "requestId", &requestId) &&
                                !requestId.empty() && requestId.size() <= 80;
      if (!validRequest || source.Kind() != WindowKind::Dashboard ||
          quitting_ || rawMessage.size() > 1024U * 1024U ||
          (!IsWindowVisible(source.Handle()) && type != "software.scan.cancel")) {
        source.PostJson(nlohmann::json{{"type", type + ".error"},
            {"payload", {{"requestId", requestId},
                         {"message", "请在已打开的工作台中操作软件卸载工具。"}}}}.dump());
        return;
      }
      // Reject malformed field types with the original request ID. A generic
      // WebView error would leave the caller waiting until its timeout.
      bool validFields = true;
      const auto boundedString = [&payload](const char* key, std::size_t limit) {
        std::string value;
        return TryReadJsonString(payload, key, &value) && !value.empty() &&
               value.size() <= limit && value.find('\0') == std::string::npos;
      };
      if (type == "software.scan" || type == "software.uninstall") {
        validFields = boundedString("softwareId", 2048) &&
                      boundedString("displayName", 640);
      } else if (type == "software.refresh" || type == "software.reveal" ||
                 type == "software.cleanup") {
        validFields = boundedString("planToken", 32);
      }
      if (type == "software.reveal") validFields = validFields && boundedString("path", 32768);
      if (type == "software.cleanup") validFields = validFields && boundedString("typedName", 640);
      if (type == "software.uninstall" || type == "software.cleanup") {
        validFields = validFields && payload.contains("confirmed") &&
                      payload.at("confirmed").is_boolean();
      }
      if (!validFields) {
        source.PostJson(nlohmann::json{{"type", type + ".error"},
            {"payload", {{"requestId", requestId}, {"message", "软件操作请求字段无效。"}}}}.dump());
        return;
      }
      DrainSoftwareScan();
      if (softwareScanRunning_.load() && type != "software.scan.cancel") {
        source.PostJson(nlohmann::json{{"type", type + ".error"},
            {"payload", {{"requestId", requestId},
                         {"message", "扫描仍在进行，请等待完成或先取消扫描。"}}}}.dump());
        return;
      }
    }
    if (type == "software.scan.cancel") {
      const std::string requestId = payload.value("requestId", "");
      CancelSoftwareScan();
      source.PostJson(nlohmann::json{{"type", "software.scan.cancel.result"},
          {"payload", {{"requestId", requestId}}}}.dump());
      return;
    }
    if (type == "software.refresh") {
      const std::string requestId = payload.value("requestId", "");
      const std::string planToken = payload.value("planToken", "");
      try {
        if (planToken.size() != 32) throw std::runtime_error("清理计划标识无效。");
        StartSoftwareScan(source.Handle(), requestId, "", "", planToken);
      } catch (const std::exception& error) {
        source.PostJson(nlohmann::json{{"type", "software.refresh.error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}.dump());
      }
      return;
    }
    if (type == "software.reveal") {
      const std::string requestId = payload.value("requestId", "");
      const std::string planToken = payload.value("planToken", "");
      const std::string path = payload.value("path", "");
      try {
        if (planToken.size() != 32 || path.empty() || path.size() > 32768) {
          throw std::runtime_error("文件位置请求无效，请重新扫描。");
        }
        const SoftwareOperationResult result = softwareService_.RevealResidual(planToken, path);
        source.PostJson(nlohmann::json{{"type", result.succeeded ? "software.reveal.result" : "software.reveal.error"},
            {"payload", {{"requestId", requestId}, {"message", result.message},
                         {"operation", SoftwareOperationToJson(result)}}}}.dump());
      } catch (const std::exception& error) {
        source.PostJson(nlohmann::json{{"type", "software.reveal.error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}.dump());
      }
      return;
    }
    if (type == "software.list") {
      const std::string requestId = payload.value("requestId", "");
      if (requestId.empty() || requestId.size() > 80) {
        SendError(source, "软件列表请求缺少有效标识。");
        return;
      }
      try {
        const std::vector<InstalledSoftware> entries =
            softwareService_.ListInstalled();
        nlohmann::json rows = nlohmann::json::array();
        for (std::vector<InstalledSoftware>::const_iterator entry =
                 entries.begin();
             entry != entries.end(); ++entry) {
          rows.push_back(InstalledSoftwareToJson(*entry));
        }
        source.PostJson(
            nlohmann::json{{"type", "software.list.result"},
                           {"payload",
                            {{"requestId", requestId}, {"entries", rows}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "software.list.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "software.scan") {
      const std::string requestId = payload.value("requestId", "");
      const std::string softwareId = payload.value("softwareId", "");
      const std::string displayName = payload.value("displayName", "");
      if (requestId.empty() || requestId.size() > 80 || softwareId.empty() ||
          softwareId.size() > 2048 || !IsValidLabel(displayName, 160)) {
        source.PostJson(nlohmann::json{{"type", "software.scan.error"},
            {"payload", {{"requestId", requestId}, {"message", "软件残留扫描请求无效。"}}}}.dump());
        return;
      }
      try {
        StartSoftwareScan(source.Handle(), requestId, softwareId, displayName);
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "software.scan.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "software.uninstall") {
      const std::string requestId = payload.value("requestId", "");
      const std::string softwareId = payload.value("softwareId", "");
      const std::string displayName = payload.value("displayName", "");
      const bool confirmed = payload.value("confirmed", false);
      if (requestId.empty() || requestId.size() > 80 || softwareId.empty() ||
          softwareId.size() > 2048 || !IsValidLabel(displayName, 160)) {
        source.PostJson(nlohmann::json{{"type", "software.uninstall.error"},
            {"payload", {{"requestId", requestId}, {"message", "软件卸载请求无效。"}}}}.dump());
        return;
      }
      try {
        const SoftwareOperationResult result =
            softwareService_.LaunchRegisteredUninstaller(
                softwareId, displayName, confirmed);
        source.PostJson(
            nlohmann::json{{"type", result.succeeded
                                       ? "software.uninstall.result"
                                       : "software.uninstall.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", result.message},
                             {"operation", SoftwareOperationToJson(result)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "software.uninstall.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "software.cleanup") {
      const std::string requestId = payload.value("requestId", "");
      const std::string planToken = payload.value("planToken", "");
      const std::string typedName = payload.value("typedName", "");
      const bool confirmed = payload.value("confirmed", false);
      std::vector<std::string> selectedPaths;
      if (payload.contains("selectedPaths") &&
          payload.at("selectedPaths").is_array()) {
        const nlohmann::json& paths = payload.at("selectedPaths");
        if (paths.size() <= 256) {
          for (nlohmann::json::const_iterator path = paths.begin();
               path != paths.end(); ++path) {
            if (!path->is_string() || path->get<std::string>().empty() ||
                path->get<std::string>().size() > 32768 ||
                path->get<std::string>().find('\0') != std::string::npos) {
              selectedPaths.clear();
              break;
            }
            selectedPaths.push_back(path->get<std::string>());
          }
        }
      }
      if (requestId.empty() || requestId.size() > 80 ||
          planToken.size() != 32 || !IsValidLabel(typedName, 160) ||
          selectedPaths.empty()) {
        source.PostJson(nlohmann::json{{"type", "software.cleanup.error"},
            {"payload", {{"requestId", requestId}, {"message", "软件残留清理请求无效。"}}}}.dump());
        return;
      }
      try {
        const SoftwareOperationResult result =
            softwareService_.CleanupResiduals(planToken, typedName,
                                               selectedPaths, confirmed);
        source.PostJson(
            nlohmann::json{{"type", (result.succeeded ||
                                      !result.removedPaths.empty())
                                       ? "software.cleanup.result"
                                       : "software.cleanup.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", result.message},
                             {"operation", SoftwareOperationToJson(result)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "software.cleanup.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "image.save") {
      const std::string requestId = payload.value("requestId", "");
      if (requestId.empty() || requestId.size() > 96) {
        SendError(source, "图片保存请求无效。");
        return;
      }
      try {
        const ImageSaveResult result = SaveExportedImage(
            source.Handle(), payload.value("dataUrl", ""),
            payload.value("format", ""),
            payload.value("suggestedBaseName", "converted-image"));
        source.PostJson(
            nlohmann::json{{"type", "image.save.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"cancelled", result.cancelled},
                             {"path", result.path},
                             {"sizeBytes", result.sizeBytes}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "image.save.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }

    if (type == "database.pick") {
      const std::string requestId = payload.value("requestId", "");
      if (requestId.empty() || requestId.size() > 80) {
        SendError(source, "数据库请求缺少有效标识。");
        return;
      }
      wchar_t selectedPath[32768]{};
      const bool createNew = payload.value("createNew", false);
      const int selected = cy_pick_sqlite_database(
          source.Handle(), createNew ? 1 : 0, selectedPath,
          sizeof(selectedPath) / sizeof(selectedPath[0]));
      if (selected == 0) {
        source.PostJson(
            nlohmann::json{{"type", "database.pick.result"},
                           {"payload",
                            {{"requestId", requestId}, {"cancelled", true}}}}
                .dump());
        return;
      }
      if (selected < 0) {
        source.PostJson(
            nlohmann::json{{"type", "database.pick.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", "无法打开 Windows 文件选择器。"}}}}
                .dump());
        return;
      }
      try {
        const std::wstring path(selectedPath);
        const DatabaseOverview overview =
            createNew ? CreateDatabase(path) : InspectDatabase(path);
        activeDatabasePath_ = path;
        source.PostJson(
            nlohmann::json{{"type", "database.pick.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"cancelled", false},
                             {"overview", DatabaseOverviewToJson(overview)}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "database.pick.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "database.refresh") {
      const std::string requestId = payload.value("requestId", "");
      try {
        if (requestId.empty() || requestId.size() > 80 ||
            activeDatabasePath_.empty()) {
          throw std::runtime_error("请先打开一个 SQLite 数据库。");
        }
        source.PostJson(
            nlohmann::json{{"type", "database.refresh.result"},
                           {"payload",
                            {{"requestId", requestId},
                             {"overview", DatabaseOverviewToJson(
                                              InspectDatabase(
                                                  activeDatabasePath_))}}}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "database.refresh.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "database.execute") {
      const std::string requestId = payload.value("requestId", "");
      try {
        if (requestId.empty() || requestId.size() > 80 ||
            activeDatabasePath_.empty()) {
          throw std::runtime_error("请先打开一个 SQLite 数据库。");
        }
        const DatabaseQueryResult result = ExecuteDatabaseSql(
            activeDatabasePath_, payload.value("sql", ""),
            payload.value("allowWrite", false));
        nlohmann::json response =
            {{"requestId", requestId},
             {"result", DatabaseQueryResultToJson(result)}};
        if (result.wroteData) {
          response["overview"] = DatabaseOverviewToJson(
              InspectDatabase(activeDatabasePath_));
        }
        source.PostJson(
            nlohmann::json{{"type", "database.execute.result"},
                           {"payload", response}}
                .dump());
      } catch (const std::exception& error) {
        source.PostJson(
            nlohmann::json{{"type", "database.execute.error"},
                           {"payload",
                            {{"requestId", requestId},
                             {"message", error.what()}}}}
                .dump());
      }
      return;
    }
    if (type == "database.close") {
      const std::string requestId = payload.value("requestId", "");
      activeDatabasePath_.clear();
      source.PostJson(
          nlohmann::json{{"type", "database.close.result"},
                         {"payload", {{"requestId", requestId}}}}
              .dump());
      return;
    }
    if (type == "settings.update") {
      const std::string petName = payload.value("petName", petName_);
      if (!IsValidPetName(petName)) {
        SendError(source, "名字需要是 1 到 16 个左右的可见字符。");
        return;
      }
      const std::string workspaceTheme =
          payload.value("workspaceTheme", workspaceTheme_);
      const std::string workspaceTextSize =
          payload.value("workspaceTextSize", workspaceTextSize_);
      if (!IsValidWorkspaceTheme(workspaceTheme) ||
          !IsValidWorkspaceTextSize(workspaceTextSize)) {
        SendError(source, "工作台主题或字号设置无效。");
        return;
      }
      petName_ = petName;
      soundEnabled_ = payload.value("soundEnabled", soundEnabled_);
      speechEnabled_ = payload.value("speechEnabled", speechEnabled_);
      workspaceTheme_ = workspaceTheme;
      workspaceTextSize_ = workspaceTextSize;
      openLastView_ = payload.value("openLastView", openLastView_);
      reminders_.SetSetting("pet.name", petName_);
      reminders_.SetSetting("audio.sound", soundEnabled_ ? "1" : "0");
      reminders_.SetSetting("audio.speech", speechEnabled_ ? "1" : "0");
      reminders_.SetSetting("workspace.theme", workspaceTheme_);
      reminders_.SetSetting("workspace.textSize", workspaceTextSize_);
      reminders_.SetSetting("workspace.openLastView",
                            openLastView_ ? "1" : "0");
      UpdateBranding();
      SendState();
      return;
    }
    if (type == "workspace.navigation.update") {
      const std::string view = payload.value("view", "");
      const std::string category = payload.value("category", "");
      if (!IsValidDashboardView(view) || !IsValidToolCategory(category)) {
        SendError(source, "无法保存未知的工作台页面。");
        return;
      }
      lastDashboardView_ = view;
      lastToolCategory_ = category;
      reminders_.SetSetting("workspace.lastView", lastDashboardView_);
      reminders_.SetSetting("workspace.lastCategory", lastToolCategory_);
      return;
    }
    if (type == "reminder.create") {
      const std::string title = payload.value("title", "");
      const std::int64_t dueAt = payload.value("dueAt", std::int64_t{});
      const std::string repeatRule = payload.value("repeatRule", "none");
      const std::string priority = payload.value("priority", "normal");
      const bool validRule =
          repeatRule == "none" || repeatRule == "daily" ||
          repeatRule == "weekdays" || repeatRule == "weekly";
      const bool validPriority = priority == "normal" ||
                                 priority == "important" ||
                                 priority == "urgent";
      if (title.empty() || title.size() > 160 || dueAt <= 0 || !validRule ||
          !validPriority) {
        SendError(source, "请填写有效的事项名称和提醒时间。");
        return;
      }
      reminders_.Create(title, dueAt, repeatRule, priority);
      SendState();
      Broadcast({{"type", "pet.action"},
                 {"payload", {{"action", "wave"}}}});
      return;
    }
    if (type == "reminder.complete") {
      const auto id = payload.value("id", std::int64_t{});
      reminders_.Complete(id, UnixTimeMilliseconds());
      Broadcast({{"type", "reminder.completed"},
                 {"payload", {{"id", id}}}});
      if (soundEnabled_) {
        MessageBeep(MB_OK);
      }
      if (hasPresentedReminder_ && presentedReminderId_ == id) {
        petWindow_->EndReminderPresentation();
        hasPresentedReminder_ = false;
        Broadcast({{"type", "reminder.dismissed"}, {"payload", {{"id", id}}}});
      }
      SendState();
      return;
    }
    if (type == "reminder.delete") {
      const auto id = payload.value("id", std::int64_t{});
      reminders_.Remove(id);
      if (hasPresentedReminder_ && presentedReminderId_ == id) {
        petWindow_->EndReminderPresentation();
        hasPresentedReminder_ = false;
        Broadcast({{"type", "reminder.dismissed"}, {"payload", {{"id", id}}}});
      }
      SendState();
      return;
    }
    if (type == "reminder.snooze") {
      const auto id = payload.value("id", std::int64_t{});
      const int requestedMinutes = payload.value("minutes", 5);
      const int minutes =
          (std::max)(1, (std::min)(requestedMinutes, 24 * 60));
      reminders_.Snooze(id,
                        UnixTimeMilliseconds() + minutes * 60LL * 1000LL);
      if (hasPresentedReminder_ && presentedReminderId_ == id) {
        petWindow_->EndReminderPresentation();
        hasPresentedReminder_ = false;
      }
      SendState();
      Broadcast({{"type", "reminder.dismissed"}, {"payload", {{"id", id}}}});
      return;
    }

    SendError(source, "暂不支持这个操作。");
  } catch (const nlohmann::json::exception&) {
    SendError(source, "界面发送的数据格式不正确。");
  } catch (const std::exception& error) {
    SendError(source, error.what());
  }
}

void Application::StartSoftwareScan(HWND source, const std::string& requestId,
                                    const std::string& softwareId,
                                    const std::string& displayName,
                                    const std::string& planToken) {
  DrainSoftwareScan();
  if (softwareScanRunning_.load()) throw std::runtime_error("请先取消正在进行的扫描。");
  if (softwareScanThread_.joinable()) softwareScanThread_.join();
  const std::uint64_t generation = ++softwareScanGeneration_;
  const std::string requestType = planToken.empty() ? "software.scan" : "software.refresh";
  softwareScanWindow_ = source;
  softwareScanRequestId_ = requestId;
  softwareScanRequestType_ = requestType;
  softwareScanRunning_.store(true);
  try {
    softwareScanThread_ = std::thread([this, generation, requestId, requestType,
                                       softwareId, displayName, planToken]() {
      const HRESULT initialized = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
      std::string response;
      try {
        if (FAILED(initialized)) throw std::runtime_error("无法初始化快捷方式扫描服务。");
        const auto cancelled = [this, generation]() {
          return softwareScanGeneration_.load() != generation;
        };
        if (cancelled()) throw std::runtime_error("扫描已取消。");
        const SoftwareCleanupPlan plan = planToken.empty()
            ? softwareService_.ScanResiduals(softwareId, displayName, cancelled)
            : softwareService_.RefreshResiduals(planToken);
        if (cancelled()) throw std::runtime_error("扫描已取消。");
        response = nlohmann::json{{"type", requestType + ".result"},
            {"payload", {{"requestId", requestId},
                         {"plan", SoftwareCleanupPlanToJson(plan)}}}}.dump();
      } catch (const std::exception& error) {
        response = nlohmann::json{{"type", requestType + ".error"},
            {"payload", {{"requestId", requestId}, {"message", error.what()}}}}.dump();
      } catch (...) {
        response = nlohmann::json{{"type", requestType + ".error"},
            {"payload", {{"requestId", requestId}, {"message", "扫描未完成，请重试。"}}}}.dump();
      }
      if (SUCCEEDED(initialized)) CoUninitialize();
      {
        std::lock_guard<std::mutex> lock(softwareScanMutex_);
        if (softwareScanGeneration_.load() == generation) softwareScanResponse_.swap(response);
      }
      softwareScanRunning_.store(false);
    });
  } catch (...) {
    softwareScanRunning_.store(false);
    softwareScanRequestId_.clear();
    throw;
  }
}

void Application::CancelSoftwareScan(bool waitForWorker) {
  ++softwareScanGeneration_;
  softwareService_.CancelScan();
  if (!softwareScanRequestId_.empty() && dashboardWindow_ != nullptr &&
      dashboardWindow_->Handle() == softwareScanWindow_ && !quitting_) {
    dashboardWindow_->PostJson(nlohmann::json{{"type", softwareScanRequestType_ + ".error"},
        {"payload", {{"requestId", softwareScanRequestId_}, {"message", "扫描已取消。"}}}}.dump());
  }
  softwareScanRequestId_.clear();
  {
    std::lock_guard<std::mutex> lock(softwareScanMutex_);
    softwareScanResponse_.clear();
  }
  if (waitForWorker && softwareScanThread_.joinable()) softwareScanThread_.join();
}

void Application::DrainSoftwareScan() {
  if (softwareScanRunning_.load()) return;
  if (softwareScanThread_.joinable()) softwareScanThread_.join();
  std::string response;
  {
    std::lock_guard<std::mutex> lock(softwareScanMutex_);
    response.swap(softwareScanResponse_);
  }
  softwareScanRequestId_.clear();
  if (!response.empty() && !quitting_ && dashboardWindow_ != nullptr &&
      dashboardWindow_->Handle() == softwareScanWindow_ &&
      IsWindowVisible(softwareScanWindow_)) {
    dashboardWindow_->PostJson(response);
  }
}

void Application::DrainIpv4Change() {
  if (!ipv4Change_.valid() ||
      ipv4Change_.wait_for(std::chrono::seconds(0)) != std::future_status::ready) return;
  const auto response = ipv4Change_.get();
  if (!quitting_ && dashboardWindow_ && dashboardWindow_->Handle() == ipv4Window_)
    dashboardWindow_->PostJson(response);
}

void Application::HandleScreenshot(WebViewWindow& source, const std::string& type,
                                   const nlohmann::json& payload) {
  std::string request, id;
  if (source.Kind() != WindowKind::Dashboard || &source != dashboardWindow_.get() ||
      !TryReadJsonString(payload, "requestId", &request) || request.empty() || request.size() > 96 ||
      (type != "screenshot.start" && type != "screenshot.copy" &&
       type != "screenshot.save" && type != "screenshot.clear")) {
    SendError(source, "长截图只能由本机工作台发起。");
    return;
  }
  nlohmann::json reply = {{"requestId", request}};
  try {
    if (type != "screenshot.start" &&
        (!TryReadJsonString(payload, "id", &id) || id.empty() || id.size() > 96))
      throw std::runtime_error("截图标识无效。");
    if (type == "screenshot.clear") {
      if (id == screenshotId_) { screenshot_.reset(); screenshotId_.clear(); }
    } else {
      if (!IsDashboardOnDesktop() || quitting_ || screenshotTask_.valid())
        throw std::runtime_error("请在可见的工作台中操作，并等待上次截图任务结束。");
      if (type == "screenshot.start") {
        if (petWindow_->IsReminderPresenting())
          throw std::runtime_error("请先处理桌面提醒，再开始截图。");
        PrepareScrollCapture();
        screenshotRequest_ = request;
        selectingScreenshot_ = true;
        source.Hide();
        try {
          screenshotTask_ = std::async(std::launch::async, [] {
            ScreenshotReply completed;
            std::shared_ptr<ScrollCaptureResult> image(new ScrollCaptureResult);
            if (!RunScrollCapture(image.get(), &completed.error)) return completed;
            const HRESULT initialized = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
            if (FAILED(initialized)) throw std::runtime_error("无法初始化截图编码器。");
            try {
              completed.preview = ScreenshotPreview(*image);
              completed.image = image;
            } catch (...) {
              CoUninitialize();
              throw;
            }
            CoUninitialize();
            return completed;
          });
        } catch (...) {
          selectingScreenshot_ = false;
          screenshotRequest_.clear();
          source.Show();
          throw std::runtime_error("无法启动长截图，请关闭其他任务后重试。");
        }
        return;
      }
      if (!screenshot_ || id != screenshotId_) throw std::runtime_error("截图已释放，请重新截取。");
      if (type == "screenshot.copy") {
        CopyScreenshot(source.Handle(), *screenshot_);
      } else {
        SYSTEMTIME now = {};
        GetLocalTime(&now);
        wchar_t suggested[64] = {};
        StringCchPrintfW(suggested, ARRAYSIZE(suggested), L"长截图-%04u%02u%02u-%02u%02u%02u.png",
                         now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
        wchar_t fileName[32768] = {};
        const int picked = cy_pick_image_destination(source.Handle(), L"png", suggested, fileName, ARRAYSIZE(fileName));
        if (picked < 0) throw std::runtime_error("无法打开保存窗口。");
        reply["saved"] = false;
        if (picked) {
          const std::wstring path(fileName);
          if (path.size() <= 4 || _wcsicmp(path.c_str() + path.size() - 4, L".png") != 0)
            throw std::runtime_error("请使用 .png 扩展名保存长截图。");
          const std::shared_ptr<ScrollCaptureResult> image = screenshot_;
          if (!image || screenshotId_ != id) throw std::runtime_error("截图已释放。");
          screenshotRequest_ = request;
          screenshotTask_ = std::async(std::launch::async, [image, path] {
            const HRESULT initialized = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
            if (FAILED(initialized)) throw std::runtime_error("无法初始化截图编码器。");
            try { SaveScreenshotPng(*image, path); }
            catch (...) { CoUninitialize(); throw; }
            CoUninitialize();
            return ScreenshotReply();
          });
          return;
        }
      }
    }
    source.PostJson(nlohmann::json{{"type", type + ".result"}, {"payload", reply}}.dump());
  } catch (const std::exception& error) {
    reply["message"] = error.what();
    source.PostJson(nlohmann::json{{"type", type + ".error"}, {"payload", reply}}.dump());
  }
}

void Application::ReleaseScreenshot() {
  if (selectingScreenshot_) CancelScrollCapture();
  // A worker may have finished capturing but still be preparing the preview.
  // Never deliver its image to a closed or reloaded workbench.
  screenshotRequest_.clear();
  screenshot_.reset();
  screenshotId_.clear();
}

void Application::DrainScreenshot() {
  if (!screenshotTask_.valid() ||
      screenshotTask_.wait_for(std::chrono::milliseconds(0)) != std::future_status::ready) return;
  const bool capture = selectingScreenshot_;
  selectingScreenshot_ = false;
  std::string request;
  request.swap(screenshotRequest_);
  ScreenshotReply completed;
  try { completed = screenshotTask_.get(); }
  catch (const std::bad_alloc&) { completed.error = "可用内存不足，请缩小截图区域。"; }
  catch (const std::exception& error) { completed.error = error.what(); }
  catch (...) { completed.error = "长截图操作未能完成。"; }
  if (!dashboardWindow_ || quitting_ || request.empty()) return;
  if (capture) dashboardWindow_->Show();
  const std::string type = capture ? "screenshot.start" : "screenshot.save";
  nlohmann::json reply = {{"requestId", request}};
  if (!completed.error.empty()) {
    reply["message"] = completed.error;
  } else if (!capture) {
    reply["saved"] = true;
  } else if (!completed.image) {
    reply["result"] = nullptr;
  } else {
    screenshot_ = std::move(completed.image);
    screenshotId_ = request;
    reply["result"] = {{"id", screenshotId_}, {"width", screenshot_->width},
                       {"height", screenshot_->height}, {"frames", screenshot_->frames},
                       {"notice", screenshot_->notice}};
    reply["result"]["preview"] = std::move(completed.preview);
  }
  nlohmann::json event = {{"type", type + (completed.error.empty() ? ".result" : ".error")}};
  event["payload"] = std::move(reply);
  dashboardWindow_->PostJson(event.dump());
}

void Application::HandleTimer() {
  try {
    DrainScreenshot();
    DrainIpv4Change();
    DrainSoftwareScan();
    // TakeDue atomically claims occurrences before any UI or audio side effect.
    const std::vector<Reminder> due =
        reminders_.TakeDue(UnixTimeMilliseconds());
    const bool dashboardVisible = IsDashboardOnDesktop();
    for (const Reminder& reminder : due) {
      if (selectingScreenshot_) CancelScrollCapture();
      // Due reminders are an explicit interruption, including the ten-second
      // test inside the workspace. Idle-pet hiding must never suppress them.
      // The native return callback hides the pet again if the workspace is open.
      suppressCurrentPresentation_ = false;
      petWindow_->BeginReminderPresentation(
          reminder.priority,
          dashboardVisible ? dashboardWindow_->Handle() : nullptr);
      presentedReminderId_ = reminder.id;
      hasPresentedReminder_ = true;
      PlayReminderAlert(reminder);
      ShowNativeNotification(reminder);
      Broadcast({{"type", "reminder.triggered"},
                 {"payload", ReminderToJson(reminder)}});
    }
    if (!due.empty()) {
      SendState();
    }

    SyncPetVisibility();
  } catch (const std::exception& error) {
    Broadcast({{"type", "app.error"},
               {"payload", {{"message", error.what()}}}});
  }
}

void Application::HandleTrayMessage(LPARAM event) {
  const UINT notification = LOWORD(event);
  if (notification == WM_LBUTTONDBLCLK ||
      notification == NIN_BALLOONUSERCLICK) {
    ShowDashboard();
  } else if (notification == WM_RBUTTONUP ||
             notification == WM_CONTEXTMENU) {
    ShowTrayMenu();
  }
}

void Application::ShowDashboard() {
  if (selectingScreenshot_) { CancelScrollCapture(); return; }
  EnsureDashboard();
  dashboardWindow_->Show();
  SyncPetVisibility();
  SendState(dashboardWindow_.get());
}

void Application::OpenWorkspaceDestination(const std::string& destination,
                                             const std::string& shortcut) {
  pendingWorkspaceDestination_ = destination;
  pendingShortcut_ = shortcut;
  ShowDashboard();
  SendPendingWorkspaceDestination();
}

void Application::SendPendingWorkspaceDestination() {
  if (!dashboardFrontendReady_ || dashboardWindow_ == nullptr ||
      pendingWorkspaceDestination_.empty()) return;
  dashboardWindow_->PostJson(nlohmann::json{
      {"type", pendingWorkspaceDestination_ == "toolbox"
                   ? "workspace.toolbox.open" : "workspace.shortcuts.open"},
      {"payload", {{"shortcut", pendingShortcut_}}}}.dump());
  pendingWorkspaceDestination_.clear();
  pendingShortcut_.clear();
}

void Application::CloseDashboard() {
  const std::string pending = screenshotRequest_;
  ReleaseScreenshot();
  if (dashboardWindow_) dashboardWindow_->PostJson(nlohmann::json{
      {"type", "screenshot.released"}, {"payload", {{"requestId", pending}}}}.dump());
  askYiyiService_.Cancel();
  CancelSoftwareScan();
  // Network debugging is intentionally scoped to a visible workbench session;
  // hiding the dashboard must never leave a listener running in the background.
  networkDebugService_.Stop();
  serialDebugService_.Stop();
  mqttDebugService_.Stop();
  modbusDebugService_.Stop();
  if (dashboardWindow_ != nullptr) {
    dashboardWindow_->Hide();
  }
  SyncPetVisibility();
}

void Application::OnReminderPresentationFinished() {
  // Called after the return animation, for timeout as well as complete/snooze.
  // Opening/closing the workspace during the animation uses its current state;
  // it never replays a reminder that has already been presented.
  suppressCurrentPresentation_ = false;
  SyncPetVisibility();
}

bool Application::IsDashboardOnDesktop() const {
  return dashboardWindow_ != nullptr &&
         IsWindowVisible(dashboardWindow_->Handle()) &&
         !IsIconic(dashboardWindow_->Handle());
}

void Application::SyncPetVisibility() {
  if (quitting_ || petWindow_ == nullptr || petWindow_->Handle() == nullptr) {
    return;
  }
  const bool shouldShow = !selectingScreenshot_ && cloudyi_pet_should_show(
      IsDashboardOnDesktop(), petManuallyHidden_,
      petWindow_->IsReminderPresenting() && !suppressCurrentPresentation_) != 0;
  const bool visible = IsWindowVisible(petWindow_->Handle()) != FALSE;
  // Only apply transitions: repeated timer/resize events are idempotent.
  if (shouldShow && !visible) petWindow_->Show();
  if (!shouldShow && visible) petWindow_->Hide();
}

void Application::SetPetHiddenByUser(bool hidden) {
  petManuallyHidden_ = hidden;
  suppressCurrentPresentation_ = hidden;
  if (hidden && petWindow_->IsReminderPresenting()) {
    petWindow_->EndReminderPresentation();
    // Manual hide is not reminder dismissal, but React must leave placard mode
    // so a later tray "show" restores the normal-sized character and bubble.
    petWindow_->PostJson(R"({"type":"presentation.ended"})");
  }
  SyncPetVisibility();
}

void Application::SavePetPosition(HWND window) {
  RECT bounds{};
  if (!GetWindowRect(window, &bounds)) {
    return;
  }
  petPosition_.x = bounds.left;
  petPosition_.y = bounds.top;
  hasPetPosition_ = true;
  reminders_.SetSetting("pet.x", std::to_string(bounds.left));
  reminders_.SetSetting("pet.y", std::to_string(bounds.top));
}

void Application::Quit() {
  quitting_ = true;
  ReleaseScreenshot();
  askYiyiService_.Cancel();
  CancelSoftwareScan(true);
  networkDebugService_.Stop();
  serialDebugService_.Stop();
  mqttDebugService_.Stop();
  modbusDebugService_.Stop();
  RemoveTrayIcon();
  if (dashboardWindow_ != nullptr &&
      IsWindow(dashboardWindow_->Handle())) {
    DestroyWindow(dashboardWindow_->Handle());
  }
  if (petWindow_ != nullptr && IsWindow(petWindow_->Handle())) {
    DestroyWindow(petWindow_->Handle());
  }
}

void Application::AddTrayIcon() {
  trayIcon_ = {};
  trayIcon_.cbSize = sizeof(trayIcon_);
  trayIcon_.hWnd = petWindow_->Handle();
  trayIcon_.uID = kTrayIconId;
  trayIcon_.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
  trayIcon_.uCallbackMessage = kTrayMessage;
  // Load the small resource explicitly so Windows does not downscale the
  // executable's largest frame for the notification area.
  trayIcon_.hIcon = static_cast<HICON>(LoadImageW(
      instance_, MAKEINTRESOURCEW(IDI_CUTE_YIYI_APP), IMAGE_ICON,
      GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON),
      LR_DEFAULTCOLOR | LR_SHARED));
  if (trayIcon_.hIcon == nullptr) {
    trayIcon_.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
  }
  const std::wstring tooltip = L"云依助手";
  StringCchCopyW(trayIcon_.szTip, ARRAYSIZE(trayIcon_.szTip),
                 tooltip.c_str());
  trayIconAdded_ = Shell_NotifyIconW(NIM_ADD, &trayIcon_) == TRUE;
  if (trayIconAdded_) {
    trayIcon_.uVersion = NOTIFYICON_VERSION_4;
    Shell_NotifyIconW(NIM_SETVERSION, &trayIcon_);
  }
}

void Application::RemoveTrayIcon() {
  if (trayIconAdded_) {
    Shell_NotifyIconW(NIM_DELETE, &trayIcon_);
    trayIconAdded_ = false;
  }
}

void Application::ShowTrayMenu() {
  POINT cursor{};
  GetCursorPos(&cursor);

  HMENU menu = CreatePopupMenu();
  AppendMenuW(menu, MF_STRING, kOpenDashboardCommand, L"打开云依助手");
  const std::wstring petName = Utf8ToWide(petName_);
  const bool dashboardVisible = IsDashboardOnDesktop();
  const std::wstring visibilityLabel =
      dashboardVisible
          ? petName + L"会在关闭云依助手后回来"
          : (IsWindowVisible(petWindow_->Handle()) ? L"暂时隐藏" + petName
                                                   : L"显示" + petName);
  AppendMenuW(menu, dashboardVisible ? MF_GRAYED : MF_STRING,
              kHidePetCommand, visibilityLabel.c_str());
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(menu, MF_STRING, kQuitCommand, L"退出");

  SetForegroundWindow(petWindow_->Handle());
  const UINT command = TrackPopupMenu(
      menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY, cursor.x,
      cursor.y, 0, petWindow_->Handle(), nullptr);
  DestroyMenu(menu);

  switch (command) {
    case kOpenDashboardCommand:
      ShowDashboard();
      break;
    case kHidePetCommand:
      if (IsWindowVisible(petWindow_->Handle())) {
        SetPetHiddenByUser(true);
      } else {
        SetPetHiddenByUser(false);
      }
      break;
    case kQuitCommand:
      Quit();
      break;
    default:
      break;
  }
}

void Application::ShowNativeNotification(const Reminder& reminder) {
  if (!trayIconAdded_) {
    return;
  }
  // Audio is handled centrally by PlayReminderAlert to avoid two overlapping
  // sounds when Windows displays the tray notification.
  trayIcon_.uFlags = NIF_INFO;
  trayIcon_.dwInfoFlags =
      NIIF_INFO | NIIF_RESPECT_QUIET_TIME | NIIF_NOSOUND;
  const std::wstring title = Utf8ToWide(petName_) + L"提醒你";
  const std::wstring body = Utf8ToWide(reminder.title);
  StringCchCopyW(trayIcon_.szInfoTitle, ARRAYSIZE(trayIcon_.szInfoTitle),
                 title.c_str());
  StringCchCopyW(trayIcon_.szInfo, ARRAYSIZE(trayIcon_.szInfo), body.c_str());
  Shell_NotifyIconW(NIM_MODIFY, &trayIcon_);
}

void Application::PlayReminderAlert(const Reminder& reminder) {
  if (soundEnabled_) {
    MessageBeep(reminder.priority == "urgent" ? MB_ICONEXCLAMATION
                                               : MB_ICONINFORMATION);
  }
  if (!speechEnabled_) {
    return;
  }
  if (speechVoice_ == nullptr) {
    CoCreateInstance(CLSID_SpVoice, nullptr, CLSCTX_INPROC_SERVER,
                     IID_PPV_ARGS(&speechVoice_));
  }
  if (speechVoice_ != nullptr) {
    const std::wstring speech = Utf8ToWide(petName_) + L"提醒你，" +
                                Utf8ToWide(reminder.title);
    speechVoice_->Speak(speech.c_str(),
                        SPF_ASYNC | SPF_PURGEBEFORESPEAK, nullptr);
  }
}

void Application::UpdateBranding() {
  const std::wstring petName = Utf8ToWide(petName_);
  if (petWindow_ != nullptr) {
    petWindow_->SetTitle(petName);
  }
  if (dashboardWindow_ != nullptr) {
    dashboardWindow_->SetTitle(L"云依助手");
  }
  if (trayIconAdded_) {
    trayIcon_.uFlags = NIF_TIP;
    const std::wstring tooltip = L"云依助手";
    StringCchCopyW(trayIcon_.szTip, ARRAYSIZE(trayIcon_.szTip),
                   tooltip.c_str());
    Shell_NotifyIconW(NIM_MODIFY, &trayIcon_);
  }
}

void Application::ApplyCharacterIcon(const std::wstring& iconPath) {
  HICON largeIcon = static_cast<HICON>(LoadImageW(
      nullptr, iconPath.c_str(), IMAGE_ICON, GetSystemMetrics(SM_CXICON),
      GetSystemMetrics(SM_CYICON), LR_LOADFROMFILE | LR_DEFAULTCOLOR));
  HICON smallIcon = static_cast<HICON>(LoadImageW(
      nullptr, iconPath.c_str(), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON),
      GetSystemMetrics(SM_CYSMICON), LR_LOADFROMFILE | LR_DEFAULTCOLOR));
  if (largeIcon == nullptr || smallIcon == nullptr) {
    if (largeIcon != nullptr) DestroyIcon(largeIcon);
    if (smallIcon != nullptr) DestroyIcon(smallIcon);
    return;
  }

  const HICON previousLarge = activeLargeIcon_;
  const HICON previousSmall = activeSmallIcon_;
  activeLargeIcon_ = largeIcon;
  activeSmallIcon_ = smallIcon;
  activeCharacterIconPath_ = iconPath;
  if (petWindow_ != nullptr) petWindow_->SetIcons(largeIcon, smallIcon);
  if (dashboardWindow_ != nullptr) dashboardWindow_->SetIcons(largeIcon, smallIcon);
  if (trayIconAdded_) {
    trayIcon_.uFlags = NIF_ICON;
    trayIcon_.hIcon = smallIcon;
    Shell_NotifyIconW(NIM_MODIFY, &trayIcon_);
  }
  UpdateDesktopShortcutIcon(iconPath);

  if (previousSmall != nullptr && previousSmall != previousLarge) {
    DestroyIcon(previousSmall);
  }
  if (previousLarge != nullptr) DestroyIcon(previousLarge);
}

void Application::EnsureDashboard() {
  if (dashboardWindow_ != nullptr) {
    return;
  }
  dashboardWindow_.reset(
      new WebViewWindow(*this, WindowKind::Dashboard));
  if (!dashboardWindow_->Create(instance_)) {
    dashboardWindow_.reset();
    throw std::runtime_error("Unable to create the dashboard window.");
  }
  if (activeLargeIcon_ != nullptr || activeSmallIcon_ != nullptr) {
    dashboardWindow_->SetIcons(activeLargeIcon_, activeSmallIcon_);
  }
}

void Application::Broadcast(const nlohmann::json& message) {
  const std::string serialized = message.dump();
  if (petWindow_ != nullptr && petWindow_->IsReady()) {
    petWindow_->PostJson(serialized);
  }
  if (dashboardWindow_ != nullptr && dashboardWindow_->IsReady()) {
    dashboardWindow_->PostJson(serialized);
  }
}

void Application::SendState(WebViewWindow* target) {
  const nlohmann::json message =
      {{"type", "state.sync"}, {"payload", BuildState()}};
  if (target != nullptr) {
    target->PostJson(message.dump());
  } else {
    Broadcast(message);
  }
}

nlohmann::json Application::BuildState() {
  nlohmann::json items = nlohmann::json::array();
  for (const Reminder& reminder : reminders_.List()) {
    items.push_back(ReminderToJson(reminder));
  }
  nlohmann::json characters = nlohmann::json::array();
  if (HasPackagedGirl()) {
    characters.push_back(
        {{"id", "builtin-girl"},
         {"name", "粉色依依"},
         {"imageUrl",
          "https://milo.local/assets/private-default-girl.png"},
         {"layout", "single"},
         {"builtIn", true}});
  }
  characters.push_back(
      {{"id", "builtin"},
       {"name", "经典小鼠"},
       {"imageUrl", "https://milo.local/assets/milo-sprite.png"},
       {"layout", "sheet"},
       {"builtIn", true}});
  for (const CharacterProfile& character : characters_) {
    characters.push_back(
        {{"id", character.id},
         {"name", character.name},
         {"imageUrl", "https://characters.local/" + character.fileName},
         {"layout", character.layout},
         {"builtIn", false}});
  }

  return {{"reminders", std::move(items)},
          {"now", UnixTimeMilliseconds()},
          {"petName", petName_},
          {"soundEnabled", soundEnabled_},
          {"speechEnabled", speechEnabled_},
          {"financeWebsiteUrl", financeWebsiteUrl_},
          {"learningWebsiteUrl", learningWebsiteUrl_},
          {"workspaceTheme", workspaceTheme_},
          {"workspaceTextSize", workspaceTextSize_},
          {"openLastView", openLastView_},
          {"lastDashboardView", lastDashboardView_},
          {"lastToolCategory", lastToolCategory_},
          {"characters", std::move(characters)},
          {"activeCharacterId", activeCharacterId_}};
}

void Application::LoadCharacters() {
  characters_.clear();
  std::vector<std::wstring> redundantCharacterFiles;
  const std::wstring packagedGirlPath =
      JoinPath(uiDirectory_, kPackagedGirlRelativePath);
  std::string serialized;
  if (reminders_.GetSetting("characters.list", serialized) &&
      !serialized.empty()) {
    const nlohmann::json saved = nlohmann::json::parse(serialized);
    if (saved.is_array()) {
      for (const nlohmann::json& item : saved) {
        if (!item.is_object()) {
          continue;
        }
        const CharacterProfile character{
            item.value("id", ""),
            item.value("name", ""),
            item.value("fileName", ""),
            item.value("layout", "single")};
        if (!IsSafeCharacterId(character.id) ||
            !IsValidCharacterName(character.name) ||
            (character.layout != "single" && character.layout != "sheet") ||
            character.fileName.empty()) {
          continue;
        }
        // Reject absolute paths and traversal before mapping a saved filename
        // into the character directory.
        const std::wstring relativeName = Utf8ToWide(character.fileName);
        const std::wstring characterPath =
            JoinPath(characterDirectory_, relativeName);
        if (!IsSimpleFileName(relativeName) || !PathExists(characterPath)) {
          continue;
        }
        if (HasPackagedGirl() &&
            FilesHaveSameContent(characterPath, packagedGirlPath)) {
          redundantCharacterFiles.push_back(characterPath);
          redundantCharacterFiles.push_back(JoinPath(
              characterDirectory_,
              L"assistant-icon-" + Utf8ToWide(character.id) + L".ico"));
          continue;
        }
        characters_.push_back(character);
        if (characters_.size() >= 12) {
          break;
        }
      }
    }
  }

  std::string active;
  const bool hasValidActive =
      reminders_.GetSetting("characters.active", active) &&
      HasCharacter(active);
  std::string packagedGirlDefaultApplied;
  const bool shouldApplyPackagedGirlDefault =
      HasPackagedGirl() &&
      (!reminders_.GetSetting("characters.packagedGirlDefaultApplied",
                              packagedGirlDefaultApplied) ||
       packagedGirlDefaultApplied != "1");

  // Releases before 0.11.3 stored the mouse as the default. Upgrade that old
  // default once, but preserve a user-imported active character. The marker
  // lets a later deliberate switch back to the mouse survive future launches.
  if (shouldApplyPackagedGirlDefault) {
    activeCharacterId_ = hasValidActive && active != "builtin"
                             ? active
                             : "builtin-girl";
    reminders_.SetSetting("characters.active", activeCharacterId_);
    reminders_.SetSetting("characters.packagedGirlDefaultApplied", "1");
  } else {
    activeCharacterId_ = hasValidActive ? active : DefaultCharacterId();
  }

  if (!redundantCharacterFiles.empty()) {
    SaveCharacters();
    for (std::vector<std::wstring>::const_iterator file =
             redundantCharacterFiles.begin();
         file != redundantCharacterFiles.end(); ++file) {
      DeleteFileIfExists(*file);
    }
  }
}

void Application::SaveCharacters() {
  nlohmann::json saved = nlohmann::json::array();
  for (const CharacterProfile& character : characters_) {
    saved.push_back({{"id", character.id},
                     {"name", character.name},
                     {"fileName", character.fileName},
                     {"layout", character.layout}});
  }
  reminders_.SetSetting("characters.list", saved.dump());
  reminders_.SetSetting("characters.active", activeCharacterId_);
}

bool Application::HasCharacter(const std::string& id) const {
  if (id == "builtin") {
    return true;
  }
  if (id == "builtin-girl") {
    return HasPackagedGirl();
  }
  return std::any_of(
      characters_.begin(), characters_.end(),
      [&id](const CharacterProfile& character) { return character.id == id; });
}

bool Application::HasPackagedGirl() const {
  return PathExists(JoinPath(uiDirectory_, kPackagedGirlRelativePath));
}

std::string Application::DefaultCharacterId() const {
  return HasPackagedGirl() ? "builtin-girl" : "builtin";
}

void Application::SendError(WebViewWindow& target,
                            const std::string& message) {
  target.PostJson(
      nlohmann::json{{"type", "app.error"},
                     {"payload", {{"message", message}}}}
          .dump());
}

}  // namespace milo
