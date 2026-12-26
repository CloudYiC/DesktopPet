#include "Milo/Ipv4Configuration.h"
#include "Milo/NetworkAdapters.h"

#include <windows.h>
#include <shellapi.h>
#include <sddl.h>
#include <objbase.h>
#include <cstring>
#include <cwchar>
#include <stdexcept>

namespace milo {
namespace ipv4 {
namespace {
const wchar_t kPrefix[] = L"--cloudyi-apply-ipv4=";
const DWORD kCapacity = 32768;
enum Result { Applied = 0, Declined = 31, Stale, Failed, Partial, Unverified, TimedOut, AccessDenied };

struct Handle {
  HANDLE value = nullptr;
  ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};
struct View {
  void* data = nullptr;
  ~View() { if (data) UnmapViewOfFile(data); }
};
struct Descriptor {
  PSECURITY_DESCRIPTOR data = nullptr;
  ~Descriptor() { if (data) LocalFree(data); }
};

std::wstring SystemFolder() {
  wchar_t path[MAX_PATH] = {};
  const UINT length = GetSystemDirectoryW(path, MAX_PATH);
  if (!length || length >= MAX_PATH) throw std::runtime_error("未找到 Windows 系统目录。");
  return path;
}

bool Elevated() {
  Handle token;
  TOKEN_ELEVATION elevation = {};
  DWORD bytes = 0;
  return OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token.value) &&
      GetTokenInformation(token.value, TokenElevation, &elevation, sizeof(elevation), &bytes) &&
      elevation.TokenIsElevated != 0;
}

std::wstring MappingName(const std::wstring& token) {
  if (token.size() != 38 || token.front() != L'{' || token.back() != L'}' ||
      token.find_first_not_of(L"{}0123456789ABCDEFabcdef-") != std::wstring::npos)
    throw std::runtime_error("无效的 IPv4 授权请求。");
  return L"Local\\CloudYi.Ipv4." + token;
}

Result RunNetsh(const std::string& arguments) {
  const std::wstring directory = SystemFolder();
  const std::wstring exe = directory + L"\\netsh.exe";
  // BuildPlan emits only fixed verbs, a re-enumerated numeric interface
  // index and strictly parsed dotted-decimal addresses. No command shell.
  std::wstring line = L"\"" + exe + L"\" " + std::wstring(arguments.begin(), arguments.end());
  STARTUPINFOW si = {};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi = {};
  if (!CreateProcessW(exe.c_str(), &line[0], nullptr, nullptr, FALSE,
                      CREATE_NO_WINDOW, nullptr, directory.c_str(), &si, &pi)) return Failed;
  CloseHandle(pi.hThread);
  Handle process;
  process.value = pi.hProcess;
  const DWORD wait = WaitForSingleObject(pi.hProcess, 20000);
  if (wait != WAIT_OBJECT_0) {
    // The child belongs to this single change. Do not start another command
    // or attempt rollback on a device that could already have disappeared.
    if (wait == WAIT_TIMEOUT) TerminateProcess(pi.hProcess, ERROR_TIMEOUT);
    return TimedOut;
  }
  DWORD code = 0;
  return GetExitCodeProcess(pi.hProcess, &code) && code == 0 ? Applied : Failed;
}

Json FindTarget(const Json& target) {
  const Json cards = QueryNetworkAdapters();
  for (const auto& card : cards) {
    if (SameTarget(target, card) && card.at("editable") == true) return card;
  }
  return Json();
}

Result Execute(const Json& request) {
  const Plan plan = BuildPlan(request, QueryNetworkAdapters());
  std::size_t completed = 0;
  try {
    for (const auto& command : plan.commands) {
      const Result result = RunNetsh(command);
      if (result == TimedOut) return TimedOut;
      if (result != Applied) return completed ? Partial : Failed;
      ++completed;
      bool verified = false;
      for (int i = 0; i < 10 && !verified; ++i) {
        if (i) Sleep(300);
        verified = MatchesStep(plan, completed, FindTarget(plan.target));
      }
      if (!verified) return completed == plan.commands.size() ? Unverified : Partial;
    }
  } catch (...) { return completed ? Unverified : Failed; }
  return Applied;
}

std::string Describe(DWORD code, const Plan& plan) {
  switch (code) {
    case Applied:
      if (!plan.target.at("connected").get<bool>())
        return "已核对保存的配置。网卡未连接，接通后请刷新查看实际地址。";
      return plan.settings.at("dhcp") == true
          ? "已核对保存的配置。DHCP 分配可能需要一点时间，请刷新查看实际地址。"
          : "已核对保存的 IPv4 配置，请检查实际连接。";
    case Declined: throw std::runtime_error("授权已取消或请求已过期，未应用更改。");
    case AccessDenied: throw std::runtime_error("需要 Windows 管理员权限，未应用更改。");
    case Stale: throw std::runtime_error("网卡或设置已变化，未应用更改。请刷新后重新核对。");
    case Partial: throw std::runtime_error("仅部分设置可能已写入。请核对 IP 和 DNS，必要时在 Windows 网络设置中恢复。");
    case Unverified: throw std::runtime_error("Windows 已接受更改，但尚未核实全部设置。请刷新并核对实际配置。");
    case TimedOut: throw std::runtime_error("Windows 配置操作超时，部分更改可能已生效。请先核对设置，勿重复提交。");
    default: throw std::runtime_error("Windows 未完成配置，请检查权限及网络策略，并核对当前网卡设置。");
  }
}
}  // namespace

bool SupportsEditing() {
  const HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
  return ntdll && !GetProcAddress(ntdll, "wine_get_version") &&
         GetFileAttributesW((SystemFolder() + L"\\netsh.exe").c_str()) != INVALID_FILE_ATTRIBUTES;
}

bool IsHelperCommand(const wchar_t* args) {
  return args && std::wcsncmp(args, kPrefix, ARRAYSIZE(kPrefix) - 1) == 0;
}

int RunHelper(const wchar_t* args) {
  try {
    if (!IsHelperCommand(args) || !Elevated() || !SupportsEditing()) return AccessDenied;
    const std::wstring name = MappingName(args + ARRAYSIZE(kPrefix) - 1);
    Handle memory;
    memory.value = OpenFileMappingW(FILE_MAP_READ, FALSE, name.c_str());
    if (!memory.value) return Declined;
    View view;
    view.data = MapViewOfFile(memory.value, FILE_MAP_READ, 0, 0, kCapacity);
    if (!view.data) return Declined;
    const char* data = static_cast<const char*>(view.data);
    const std::string bytes(data, kCapacity);
    const Json request = Json::parse(bytes.substr(0, bytes.find('\0')));
    const ULONGLONG issued = request.at("issued").get<ULONGLONG>();
    if (GetTickCount64() - issued > 105000) return Declined;
    return Execute(request);
  } catch (...) { return Stale; }
}

std::string ApplyWithConsent(const Json& request, void* owner) {
  if (!SupportsEditing()) throw std::runtime_error("当前平台不支持配置 Windows 网卡。");
  const Plan plan = BuildPlan(request, QueryNetworkAdapters());
  // The helper gets an opaque one-shot name, not network identifiers, secrets,
  // raw commands or file paths. Only the owner, SYSTEM and admins can read it.
  GUID id = {};
  wchar_t token[40] = {};
  if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, token, ARRAYSIZE(token)))
    throw std::runtime_error("无法创建 IPv4 授权请求。");
  const std::wstring name = MappingName(token);
  const std::string data = Json{{"adapter", plan.target}, {"settings", plan.settings},
      {"confirmed", true}, {"issued", GetTickCount64()}}.dump();
  if (data.size() >= kCapacity) throw std::runtime_error("网卡信息过长，请使用系统网络设置。");
  Descriptor descriptor;
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
        L"D:P(A;;GA;;;OW)(A;;GR;;;BA)(A;;GA;;;SY)", SDDL_REVISION_1, &descriptor.data, nullptr))
    throw std::runtime_error("无法保护授权请求。");
  SECURITY_ATTRIBUTES security = { sizeof(SECURITY_ATTRIBUTES), descriptor.data, FALSE };
  Handle memory;
  memory.value = CreateFileMappingW(INVALID_HANDLE_VALUE, &security, PAGE_READWRITE, 0, kCapacity, name.c_str());
  if (!memory.value || GetLastError() == ERROR_ALREADY_EXISTS) throw std::runtime_error("无法创建独立的授权请求。");
  {
    View view;
    view.data = MapViewOfFile(memory.value, FILE_MAP_WRITE, 0, 0, kCapacity);
    if (!view.data) throw std::runtime_error("无法准备授权请求。");
    std::memcpy(view.data, data.c_str(), data.size() + 1);
  }
  wchar_t path[32768] = {};
  const DWORD length = GetModuleFileNameW(nullptr, path, ARRAYSIZE(path));
  if (!length || length >= ARRAYSIZE(path)) throw std::runtime_error("无法定位客户端。");
  const std::wstring args = std::wstring(kPrefix) + token;
  const std::wstring directory = SystemFolder();
  SHELLEXECUTEINFOW info = {};
  info.cbSize = sizeof(info);
  info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
  info.hwnd = static_cast<HWND>(owner);
  info.lpVerb = L"runas";
  info.lpFile = path;
  info.lpParameters = args.c_str();
  info.lpDirectory = directory.c_str();
  info.nShow = SW_HIDE;
  if (!ShellExecuteExW(&info)) {
    if (GetLastError() == ERROR_CANCELLED) return Describe(Declined, plan);
    throw std::runtime_error("未能启动管理员授权，请检查系统权限或公司策略。");
  }
  Handle helper;
  helper.value = info.hProcess;
  DWORD code = 0;
  if (!helper.value || WaitForSingleObject(helper.value, 80000) != WAIT_OBJECT_0 ||
      !GetExitCodeProcess(helper.value, &code)) return Describe(TimedOut, plan);
  if (code == Applied) {
    try {
      if (!MatchesStep(plan, plan.commands.size(), FindTarget(plan.target))) code = Unverified;
    } catch (...) { code = Unverified; }
  }
  return Describe(code, plan);
}
}  // namespace ipv4
}  // namespace milo
