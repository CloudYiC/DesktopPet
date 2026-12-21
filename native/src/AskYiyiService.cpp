#include "Milo/AskYiyiService.h"

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <wincrypt.h>
#include <winhttp.h>
#include <objbase.h>

#include <atomic>
#include <chrono>
#include <stdexcept>
#include <vector>

#include "Milo/ReminderStore.h"
#include "Milo/Utils.h"
#include "cloudyi/hex.h"

namespace milo {
namespace {
using Json = nlohmann::json;
using Clock = std::chrono::steady_clock;
using Error = std::runtime_error;
const char kSetting[] = "ask.yiyi.v1";
const std::size_t kMaxRequest = 8 * 1024 * 1024;
const std::size_t kMaxResponse = 8 * 1024 * 1024;
const std::size_t kMaxAnswer = 1024 * 1024;

std::string Field(const Json& j, const char* key, std::size_t maxSize,
                  bool optional = false) {
  const auto it = j.find(key);
  if (optional && it == j.end()) return {};
  if (it == j.end() || !it->is_string()) throw Error("AI 请求字段无效。");
  const std::string& value = it->get_ref<const std::string&>();
  if (value.size() > maxSize || (!optional && value.empty()))
    throw Error("请检查 AI 请求字段是否为空或过长。");
  return value;
}

void CheckPrintable(const std::string& value, bool allowUtf8) {
  for (unsigned char c : value) {
    if (c <= 32 || c == 127 || (!allowUtf8 && c > 127))
      throw Error("请检查地址、密钥或模型名，不能有空格或控制字符。");
  }
}

struct Endpoint {
  std::wstring host, path;
  INTERNET_PORT port;
  bool secure;
};

bool PrivateAddress(const std::wstring& host) {
  if (host == L"::1" || host == L"[::1]") return true;
  IN_ADDR ip = {};
  if (InetPtonW(AF_INET, host.c_str(), &ip) != 1) return false;
  wchar_t canonical[INET_ADDRSTRLEN] = {};
  if (!InetNtopW(AF_INET, &ip, canonical, INET_ADDRSTRLEN) || host != canonical)
    return false;  // Do not allow ambiguous decimal/octal address forms.
  const auto& b = ip.S_un.S_un_b;
  return b.s_b1 == 127 || b.s_b1 == 10 ||
         (b.s_b1 == 172 && b.s_b2 >= 16 && b.s_b2 <= 31) ||
         (b.s_b1 == 192 && b.s_b2 == 168);
}

Endpoint ParseEndpoint(const std::string& url) {
  CheckPrintable(url, false);
  if (url.empty() || url.size() > 2048 || url.find_first_of("?#@\\%") != std::string::npos)
    throw Error("请输入不含用户、密码、查询参数或片段的 API 地址。");
  const std::wstring wide = Utf8ToWide(url);
  URL_COMPONENTS parts = {};
  parts.dwStructSize = sizeof(parts);
  parts.dwHostNameLength = parts.dwUrlPathLength = static_cast<DWORD>(-1);
  if (!WinHttpCrackUrl(wide.c_str(), 0, 0, &parts) ||
      !parts.dwHostNameLength || !parts.nPort ||
      (parts.nScheme != INTERNET_SCHEME_HTTP && parts.nScheme != INTERNET_SCHEME_HTTPS))
    throw Error("API 地址无效，请检查协议、主机和端口。");
  Endpoint ep;
  ep.secure = parts.nScheme == INTERNET_SCHEME_HTTPS;
  ep.host.assign(parts.lpszHostName, parts.dwHostNameLength);
  ep.port = parts.nPort;
  // Some URL parsers accept a numeric prefix or truncate oversized ports.
  // The address the user reviewed must identify exactly the endpoint we dial.
  const auto authority = wide.find(L"://");
  if (authority == std::wstring::npos) throw Error("服务地址缺少协议。");
  const auto start = authority + 3;
  const auto server = wide.substr(start, wide.find(L'/', start) - start);
  const auto colon = server.rfind(L':');
  const auto bracket = server.rfind(L']');
  if (colon != std::wstring::npos && (bracket == std::wstring::npos || colon > bracket)) {
    const auto digits = server.substr(colon + 1);
    if (digits.empty() || digits.size() > 5 ||
        digits.find_first_not_of(L"0123456789") != std::wstring::npos ||
        std::stoul(digits) != ep.port)
      throw Error("API 端口应为 1 到 65535。");
  }
  if (!ep.secure) {
    if (!_wcsicmp(ep.host.c_str(), L"localhost")) ep.host = L"127.0.0.1";
    if (!PrivateAddress(ep.host)) throw Error("公网或域名必须使用 HTTPS。HTTP 仅允许本机或内网 IP。");
  }
  if (parts.dwUrlPathLength) ep.path.assign(parts.lpszUrlPath, parts.dwUrlPathLength);
  while (!ep.path.empty() && ep.path.back() == L'/') ep.path.pop_back();
  const std::wstring suffix = L"/chat/completions";
  if (ep.path.size() < suffix.size() ||
      ep.path.compare(ep.path.size() - suffix.size(), suffix.size(), suffix))
    ep.path += suffix;
  return ep;
}

std::string Hex(const BYTE* bytes, std::size_t length) {
  std::string result(cy_hex_encode_size(length), '\0');
  if (cy_hex_encode(bytes, length, &result[0], result.size()) < 0)
    throw Error("无法编码 AI 配置。");
  return result;
}

std::string NewRevision() {
  GUID guid = {};
  if (FAILED(CoCreateGuid(&guid))) throw Error("无法创建 AI 配置标识。");
  return Hex(reinterpret_cast<const BYTE*>(&guid), sizeof(guid));
}

DATA_BLOB Blob(const std::string& value) {
  return {static_cast<DWORD>(value.size()),
          reinterpret_cast<BYTE*>(const_cast<char*>(value.data()))};
}

// Bind each protected secret to its exact configured endpoint. Even a modified
// settings row cannot silently redirect an old key to a different server.
std::string Protect(const std::string& key, const std::string& url) {
  DATA_BLOB input = Blob(key), entropy = Blob(url), output = {};
  if (!CryptProtectData(&input, nullptr, &entropy, nullptr, nullptr,
                        CRYPTPROTECT_UI_FORBIDDEN, &output))
    throw Error("Windows 无法加密 API Key，配置未保存。");
  std::unique_ptr<void, decltype(&LocalFree)> guard(output.pbData, &LocalFree);
  return Hex(output.pbData, output.cbData);
}

std::string Unprotect(const std::string& encoded, const std::string& url) {
  if (encoded.empty()) return {};
  std::vector<BYTE> bytes(encoded.size() / 2);
  const long length = cy_hex_decode(encoded.data(), encoded.size(), bytes.data(), bytes.size());
  DATA_BLOB input = {static_cast<DWORD>(length), bytes.data()};
  DATA_BLOB entropy = Blob(url), output = {};
  if (length <= 0 || !CryptUnprotectData(&input, nullptr, &entropy, nullptr, nullptr,
                                         CRYPTPROTECT_UI_FORBIDDEN, &output))
    throw Error("当前 Windows 用户无法读取 API Key，请重新输入。");
  std::unique_ptr<void, decltype(&LocalFree)> guard(output.pbData, &LocalFree);
  std::string result(reinterpret_cast<char*>(output.pbData), output.cbData);
  SecureZeroMemory(output.pbData, output.cbData);
  CheckPrintable(result, false);
  return result;
}

struct Settings {
  bool enabled = false;
  std::string url, model, encrypted, revision = "0";

  Json Public() const {
    return {{"enabled", enabled}, {"baseUrl", url}, {"model", model},
            {"hasKey", !encrypted.empty()}, {"revision", revision}};
  }

  void Load(ReminderStore& store) {
    std::string row;
    if (!store.GetSetting(kSetting, row)) return;
    if (row.size() > 64 * 1024) throw Error("AI 配置过大，请清空并重新保存。");
    const Json saved = Json::parse(row, nullptr, false);
    if (!saved.is_object() || !saved.contains("enabled") || !saved["enabled"].is_boolean())
      throw Error("AI 配置已损坏，请清空并重新保存。");
    enabled = saved.at("enabled").get<bool>();
    url = Field(saved, "baseUrl", 2048, true);
    model = Field(saved, "model", 256, true);
    encrypted = Field(saved, "protectedKey", 32768, true);
    revision = Field(saved, "revision", 32);
  }

  void Edit(const Json& fields, bool test) {
    enabled = fields.at("enabled").get<bool>();
    const std::string next = Field(fields, "baseUrl", 2048, true);
    model = Field(fields, "model", 256, true);
    CheckPrintable(model, true);
    const bool clear = fields.value("clearKey", false);
    std::string key = Field(fields, "apiKey", 4096, true);
    if (clear && !key.empty()) throw Error("不能同时清除和设置 API Key。");
    if (test || enabled || !next.empty() || !key.empty()) ParseEndpoint(next);
    if ((test || enabled) && model.empty()) throw Error("请填写模型名。");
    if (clear) encrypted.clear();
    if (!key.empty()) {
      CheckPrintable(key, false);
      encrypted = Protect(key, next);
      SecureZeroMemory(&key[0], key.size());
    } else if (url != next && !encrypted.empty()) {
      throw Error("服务地址已更改，请重填 API Key 或明确清除旧密钥。");
    }
    url = next;
  }

  void Save(ReminderStore& store) {
    revision = NewRevision();
    Json row = Public();
    row["protectedKey"] = encrypted;
    store.SetSetting(kSetting, row.dump());
  }
};

// Only explicit user text and inline image bytes can leave the client. Do not
// forward arbitrary tool calls, remote image links, URLs or message metadata.
std::string Body(const Json& items, const std::string& model, bool test) {
  Json messages = Json::array();
  if (test) {
    messages.push_back({{"role", "user"}, {"content", "Reply with OK."}});
  } else {
    if (!items.is_array() || items.empty() || items.size() > 128 ||
        Field(items.back(), "role", 9) != "user")
      throw Error("请检查对话内容或减少历史消息。");
    std::size_t imageCount = 0;
    for (const auto& item : items) {
      const std::string role = Field(item, "role", 9);
      if (role != "user" && role != "assistant") throw Error("会话角色无效。");
      const std::string text = Field(item, "text", kMaxRequest, true);
      Json content = text;
      if (item.contains("images") && !item.at("images").is_array())
        throw Error("图片参数无效。");
      if (item.contains("images") && !item.at("images").empty()) {
        if (role != "user") throw Error("仅允许用户添加图片。");
        content = Json::array();
        if (!text.empty()) content.push_back({{"type", "text"}, {"text", text}});
        for (const Json& image : item.at("images")) {
          const auto& value = image.get_ref<const std::string&>();
          if (++imageCount > 16 ||
              (value.find("data:image/png;base64,") != 0 &&
               value.find("data:image/jpeg;base64,") != 0 &&
               value.find("data:image/webp;base64,") != 0))
            throw Error("仅允许内嵌 PNG、JPEG、WebP 图片，最多 16 张。");
          const std::size_t offset = value.find(',') + 1;
          if (offset == value.size() || value.find_first_not_of(
              "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=", offset)
              != std::string::npos)
            throw Error("图片数据无效。");
          content.push_back({{"type", "image_url"}, {"image_url", {{"url", value}}}});
        }
      } else if (text.empty()) throw Error("无法发送空消息。");
      messages.push_back({{"role", role}, {"content", std::move(content)}});
    }
  }
  Json payload{{"model", model}, {"stream", !test}};
  payload["messages"] = std::move(messages);
  std::string encoded = payload.dump();
  if (encoded.size() > kMaxRequest) throw Error("请将请求缩小到 8 MiB 以内。");
  return encoded;
}

void HttpError(DWORD code) {
  if (code == ERROR_WINHTTP_TIMEOUT) throw Error("模型服务请求超时。");
  if (code == ERROR_WINHTTP_SECURE_FAILURE) throw Error("HTTPS 证书验证失败，请检查地址和证书。");
  throw Error("无法完成模型请求，请检查服务地址和网络（WinHTTP " + std::to_string(code) + "）。");
}

using HttpHandle = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;

// WinHTTP delivers completion on its own threads. The worker waits for just
// one pending operation and owns ALL calls on the request handle, including
// cancellation. Send/read buffers live until HANDLE_CLOSING (last callback).
class HttpRequest {
 public:
  explicit HttpRequest(HINTERNET h) : handle_(h, &WinHttpCloseHandle) {
    if (!h) HttpError(GetLastError());
    DWORD flags = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS |
                  WINHTTP_DISABLE_AUTHENTICATION;
    DWORD_PTR context = reinterpret_cast<DWORD_PTR>(this);
    if (!WinHttpSetOption(h, WINHTTP_OPTION_DISABLE_FEATURE, &flags, sizeof(flags)) ||
        !WinHttpSetOption(h, WINHTTP_OPTION_CONTEXT_VALUE, &context, sizeof(context)) ||
        WinHttpSetStatusCallback(h, &HttpRequest::Callback,
            WINHTTP_CALLBACK_FLAG_ALL_COMPLETIONS | WINHTTP_CALLBACK_FLAG_HANDLES, 0) ==
            WINHTTP_INVALID_STATUS_CALLBACK) HttpError(GetLastError());
  }

  ~HttpRequest() {
    handle_.reset();
    std::unique_lock<std::mutex> lock(mutex_);
    changed_.wait(lock, [this] { return closing_; });
  }

  void Check(const std::atomic<bool>& stopped, Clock::time_point deadline) {
    if (stopped.load()) throw Error("已停止生成。");
    if (Clock::now() >= deadline) throw Error("模型服务请求已超时。");
  }

  DWORD Wait(BOOL accepted, DWORD expected, const std::atomic<bool>& stopped,
             Clock::time_point deadline) {
    if (!accepted) HttpError(GetLastError());
    std::unique_lock<std::mutex> lock(mutex_);
    while (!completion_) {
      Check(stopped, deadline);
      changed_.wait_for(lock, std::chrono::milliseconds(50));
    }
    Check(stopped, deadline);
    if (completion_ == WINHTTP_CALLBACK_STATUS_REQUEST_ERROR) HttpError(error_);
    if (completion_ != expected) throw Error("模型服务响应顺序异常。");
    completion_ = 0;
    return length_;
  }

 private:
  static void CALLBACK Callback(HINTERNET, DWORD_PTR context, DWORD status,
                                LPVOID info, DWORD size) {
    if (!context) return;
    auto& self = *reinterpret_cast<HttpRequest*>(context);
    std::lock_guard<std::mutex> lock(self.mutex_);
    if (status == WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING) {
      self.closing_ = true;
    } else if (status & WINHTTP_CALLBACK_FLAG_ALL_COMPLETIONS) {
      self.completion_ = status;
      self.length_ = size;
      if (status == WINHTTP_CALLBACK_STATUS_REQUEST_ERROR)
        self.error_ = static_cast<WINHTTP_ASYNC_RESULT*>(info)->dwError;
    }
    self.changed_.notify_one();
  }

  HttpHandle handle_;
  std::mutex mutex_;
  std::condition_variable changed_;
  bool closing_{};
  DWORD completion_{}, length_{}, error_{};
};

// Buffer incomplete UTF-8 / SSE lines rather than decoding individual reads.
struct Reply {
  std::string buffer;
  bool sse = false, done = false, finished = false;
  std::size_t received = 0, produced = 0;

  std::string Decode(const std::string& value) {
    if (value == "[DONE]") {
      done = true;
      return {};
    }
    const Json object = Json::parse(value, [](int depth, Json::parse_event_t, Json&) {
      if (depth > 64) throw Error("模型响应嵌套过深。");
      return true;
    });
    if (!object.is_object() || object.contains("error"))
      throw Error("模型返回错误，请检查模型、密钥、额度和输入长度。");
    const auto& choices = object.at("choices");
    if (sse && choices.is_array() && choices.empty()) return {}; // usage only
    const auto& first = choices.at(0);
    if (first.contains("finish_reason") && !first.at("finish_reason").is_null()) {
      if (first.at("finish_reason") == "length") throw Error("回复已达到模型长度限制。");
      finished = true;
    }
    const auto& text = first.at(first.contains("message") ? "message" : "delta");
    if (!text.contains("content") || text.at("content").is_null()) return {};
    const auto& out = text.at("content").get_ref<const std::string&>();
    produced += out.size();
    if (produced > kMaxAnswer) throw Error("模型输出超过 1 MiB，已停止生成。");
    return out;
  }

  std::string Feed(const char* bytes, DWORD length) {
    received += length;
    if (received > kMaxResponse) throw Error("模型响应过大，已停止生成。");
    buffer.append(bytes, length);
    const std::size_t start = buffer.find_first_not_of(" \t\r\n");
    if (!sse && start != std::string::npos && buffer[start] != '{') sse = true;
    if (!sse) return !length ? Decode(buffer) : std::string();
    std::size_t pos = 0;
    std::string result;
    while (pos < buffer.size() && !done) {
      std::size_t end = buffer.find('\n', pos);
      if (end == std::string::npos) {
        if (length) break;
        end = buffer.size();
      }
      std::string line = buffer.substr(pos, end - pos);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      if (line.compare(0, 5, "data:") == 0) {
        const auto payload = line.find_first_not_of(" \t", 5);
        if (payload != std::string::npos) result += Decode(line.substr(payload));
      }
      pos = end + 1;
    }
    buffer.erase(0, pos);
    if (!length && !done && !finished) throw Error("模型连接提前断开，回答可能不完整。");
    return result;
  }
};
}  // namespace

struct AskYiyiService::Job {
  std::string token;
  Settings config;
  Json messages;
  bool test = false;
  std::atomic<bool> cancelled{false};
  std::mutex outputMutex;
  std::string delta, error;
  bool done = false;

  void Execute() {
    if (cancelled.load()) return;
    const auto deadline = Clock::now() + std::chrono::seconds(test ? 45 : 180);
    const Endpoint ep = ParseEndpoint(config.url);
    std::string body = Body(messages, config.model, test);
    messages.clear();
    std::string key = Unprotect(config.encrypted, config.url);
    std::wstring headers = L"Content-Type: application/json; charset=utf-8\r\n";
    if (!key.empty()) {
      headers += L"Authorization: Bearer " + Utf8ToWide(key) + L"\r\n";
      SecureZeroMemory(&key[0], key.size());
    }
    HttpHandle session(WinHttpOpen(L"CloudYiAssistant", WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, WINHTTP_FLAG_ASYNC), &WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 8000, 10000, 15000, 90000))
      HttpError(GetLastError());
    HttpHandle connection(WinHttpConnect(session.get(), ep.host.c_str(), ep.port, 0), &WinHttpCloseHandle);
    if (!connection) HttpError(GetLastError());
    char chunk[16384];
    HINTERNET h = WinHttpOpenRequest(connection.get(), L"POST", ep.path.c_str(),
        nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
        ep.secure ? WINHTTP_FLAG_SECURE : 0);
    HttpRequest request(h);
    request.Check(cancelled, deadline);
    const DWORD size = static_cast<DWORD>(body.size());
    request.Wait(WinHttpSendRequest(h, headers.c_str(), static_cast<DWORD>(headers.size()),
                  &body[0], size, size, reinterpret_cast<DWORD_PTR>(&request)),
                  WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE, cancelled, deadline);
    SecureZeroMemory(&headers[0], headers.size() * sizeof(wchar_t));
    request.Wait(WinHttpReceiveResponse(h, nullptr), WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE,
                 cancelled, deadline);
    DWORD status = 0, bytes = sizeof(status);
    if (!WinHttpQueryHeaders(h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX, &status, &bytes, WINHTTP_NO_HEADER_INDEX)) HttpError(GetLastError());
    if (status >= 300 && status < 400) throw Error("模型服务要求重定向，已拒绝。请配置最终地址。");
    if (status == 401 || status == 403) throw Error("模型服务拒绝访问，请检查 API Key 和模型权限。");
    if (status == 429) throw Error("模型服务限流或额度不足。");
    if (status < 200 || status >= 300)
      throw Error("模型服务返回 HTTP " + std::to_string(status) + "，请核对地址、模型和输入。");
    Reply reply;
    for (;;) {
      const DWORD length = request.Wait(WinHttpReadData(h, chunk, sizeof(chunk), nullptr),
          WINHTTP_CALLBACK_STATUS_READ_COMPLETE, cancelled, deadline);
      const std::string piece = reply.Feed(chunk, length);
      if (!test && !piece.empty()) {
        std::lock_guard<std::mutex> lock(outputMutex);
        delta += piece;
      }
      if (!length || reply.done) break;
    }
    if (!reply.produced) throw Error("模型没有返回可显示的文本。");
  }
};

AskYiyiService::~AskYiyiService() {
  Cancel();
  {
    std::lock_guard<std::mutex> lock(mutex_);
    stopping_ = true;
  }
  ready_.notify_one();
  if (worker_.joinable()) worker_.join();
}

void AskYiyiService::Cancel() {
  if (job_) job_->cancelled.store(true);
}

void AskYiyiService::Run() {
  for (;;) {
    std::shared_ptr<Job> job;
    {
      std::unique_lock<std::mutex> lock(mutex_);
      ready_.wait(lock, [this] { return stopping_ || pending_ != nullptr; });
      if (stopping_) return;
      job.swap(pending_);
    }
    std::string message;
    try {
      job->Execute();
    } catch (const Error& error) {
      message = error.what();
    } catch (...) {
      // Never relay parse exceptions, headers, or raw provider error bodies.
      message = "模型响应格式不正确，请确认服务兼容 Chat Completions。";
    }
    std::lock_guard<std::mutex> lock(job->outputMutex);
    job->messages.clear();
    job->error = message;
    job->done = true;
  }
}

Json AskYiyiService::Handle(const std::string& action, const Json& input, ReminderStore& store) {
  try {
    if (action == "poll" || action == "cancel") {
      const std::string token = Field(input, "token", 80);
      if (action == "cancel") {
        if (job_ && job_->token == token) Cancel();
        return Json::object();
      }
      if (!job_ || job_->token != token || job_->cancelled.load())
        throw Error("请求已结束或已取消。");
      std::lock_guard<std::mutex> lock(job_->outputMutex);
      if (!job_->error.empty()) throw Error(job_->error);
      std::string delta;
      delta.swap(job_->delta);
      return {{"done", job_->done}, {"delta", std::move(delta)}};
    }
    Settings config;
    if (action != "save" || !input.value("clearKey", false)) config.Load(store);
    if (action == "get") return config.Public();
    if (action == "save") {
      config.Edit(input, false);
      config.Save(store);
      Cancel();
      return config.Public();
    }
    if (action == "test") {
      config.Edit(input, true);
    } else if (action == "chat") {
      if (!config.enabled) throw Error("请先在 AI 服务中启用问依依。");
      if (Field(input, "revision", 32) != config.revision)
        throw Error("模型配置已更改，请重新核对发送预览。");
    } else throw Error("未知的问依依请求。");
    if (job_ && !job_->cancelled.load()) {
      std::lock_guard<std::mutex> lock(job_->outputMutex);
      if (!job_->done) throw Error("模型仍在回复，请先停止当前请求。");
    }
    std::shared_ptr<Job> next = std::make_shared<Job>();
    next->config = config;
    next->test = action == "test";
    next->token = Field(input, "token", 80);
    if (!next->test) next->messages = input.at("messages");
    if (!worker_.joinable()) worker_ = std::thread(&AskYiyiService::Run, this);
    {
      std::lock_guard<std::mutex> lock(mutex_);
      job_ = pending_ = next;
    }
    ready_.notify_one();
    return Json::object();
  } catch (const Json::exception&) {
    throw Error("AI 请求或配置格式错误。");
  }
}
}  // namespace milo
