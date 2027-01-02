#include "Milo/ScrollCapture.h"
#include "Milo/ScrollCaptureSession.h"

#include <windows.h>
#include <dwmapi.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <memory>

namespace milo {
namespace {

constexpr wchar_t kOverlayClass[] = L"CloudYi.ScrollCapture";
constexpr COLORREF kClear = RGB(255, 0, 255);
constexpr COLORREF kAccent = RGB(16, 192, 171);
constexpr int kCancel = 1, kFinish = 2;
constexpr int kBarWidth = 484;
constexpr int kStackHeight = 220;
std::atomic<bool> cancelled(false);

int Width(const RECT& r) { return r.right - r.left; }
int Height(const RECT& r) { return r.bottom - r.top; }
int Bound(int v, int lo, int hi) { return std::max(lo, std::min(v, hi)); }

RECT MonitorBounds(const RECT& r) {
  MONITORINFO info = {};
  info.cbSize = sizeof(info);
  GetMonitorInfoW(MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST), &info);
  return info.rcMonitor;
}

void Fill(HDC dc, RECT r, COLORREF color) {
  SetDCBrushColor(dc, color);
  FillRect(dc, &r, static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
}

void Text(HDC dc, RECT r, const wchar_t* label, COLORREF color) {
  SetTextColor(dc, color);
  DrawTextW(dc, label, -1, &r, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
}

// A single top-down DIB is reused for the selected rectangle only. The overlay
// never needs a desktop-sized screenshot, even during multi-monitor selection.
class ScreenRegion {
 public:
  ~ScreenRegion() {
    if (old_) SelectObject(dc_, old_);
    if (bitmap_) DeleteObject(bitmap_);
    if (dc_) DeleteDC(dc_);
  }
  bool Create(const RECT& area) {
    area_ = area;
    BITMAPINFO info = {};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = Width(area);
    info.bmiHeader.biHeight = -Height(area);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    dc_ = CreateCompatibleDC(nullptr);
    if (!dc_) return false;
    bitmap_ = CreateDIBSection(dc_, &info, DIB_RGB_COLORS, &bits_, nullptr, 0);
    if (!bitmap_ || !bits_) return false;
    old_ = SelectObject(dc_, bitmap_);
    return old_ != nullptr;
  }
  const unsigned char* Read() {
    HDC screen = GetDC(nullptr);
    if (!screen) return nullptr;
    const BOOL ok = BitBlt(dc_, 0, 0, Width(area_), Height(area_), screen,
                           area_.left, area_.top, SRCCOPY | CAPTUREBLT);
    ReleaseDC(nullptr, screen);
    if (!ok || !GdiFlush()) return nullptr;
    return static_cast<const unsigned char*>(bits_);
  }
 private:
  RECT area_{};
  HDC dc_{};
  HBITMAP bitmap_{};
  HGDIOBJ old_{};
  void* bits_{};
};

class Overlay {
 public:
  ~Overlay() {
    if (hotCancel_) UnregisterHotKey(mask_, kCancel);
    if (hotFinish_) UnregisterHotKey(mask_, kFinish);
    if (bar_) DestroyWindow(bar_);
    if (mask_) DestroyWindow(mask_);
  }

  bool Run(ScrollCaptureResult* out, std::string* error);

 private:
  enum class Status { Select, InvalidSize, NeedSpace };
  using State = ScrollCaptureSession::State;
  static LRESULT CALLBACK WindowProc(HWND hwnd, UINT message, WPARAM w, LPARAM l);
  bool Open();
  void Paint(HWND hwnd);
  void Drag();
  bool PlaceBar();
  void Begin();
  void Sample(bool final);
  void Control(POINT hit);
  void Update(Status status) {
    status_ = status;
    InvalidateRect(active_ ? bar_ : mask_, nullptr, FALSE);
  }
  int Px(int units) const { return MulDiv(units, dpi_, 96); }
  HWND Target() const {
    const POINT center = {area_.left + Width(area_) / 2, area_.top + Height(area_) / 2};
    return GetAncestor(WindowFromPoint(center), GA_ROOT);
  }
  bool Stopped() const { return cancel_ || cancelled.load() || error_ != nullptr; }

  HWND mask_{}, bar_{}, target_{};
  bool hotCancel_{}, hotFinish_{}, dragging_{}, selected_{}, active_{}, vertical_{};
  bool cancel_{}, finish_{}, undone_{};
  int dpi_{96};
  RECT desktop_{}, area_{}, finishRect_{}, cancelRect_{}, pauseRect_{}, undoRect_{};
  POINT origin_{};
  const char* error_{};
  Status status_{Status::Select};
  ULONGLONG lastMatch_{}, nextSample_{};
  ScreenRegion region_;
  std::unique_ptr<ScrollCaptureSession> session_;
};

bool Overlay::Open() {
  WNDCLASSW wc = {};
  wc.lpfnWndProc = WindowProc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = kOverlayClass;
  if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return false;
  desktop_.left = GetSystemMetrics(SM_XVIRTUALSCREEN);
  desktop_.top = GetSystemMetrics(SM_YVIRTUALSCREEN);
  desktop_.right = desktop_.left + GetSystemMetrics(SM_CXVIRTUALSCREEN);
  desktop_.bottom = desktop_.top + GetSystemMetrics(SM_CYVIRTUALSCREEN);
  POINT cursor = {};
  GetCursorPos(&cursor);
  const DWORD style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW;
  bar_ = CreateWindowExW(style | WS_EX_NOACTIVATE, kOverlayClass, L"长截图控制条",
      WS_POPUP, cursor.x, cursor.y, 1, 1, nullptr, nullptr, wc.hInstance, this);
  mask_ = CreateWindowExW(style | WS_EX_LAYERED, kOverlayClass, L"长截图框选",
      WS_POPUP, desktop_.left, desktop_.top, Width(desktop_), Height(desktop_),
      nullptr, nullptr, wc.hInstance, this);
  if (!mask_ || !bar_ ||
      !SetLayeredWindowAttributes(mask_, kClear, 145, LWA_COLORKEY | LWA_ALPHA)) return false;
  dpi_ = static_cast<int>(GetDpiForWindow(bar_));
  hotCancel_ = RegisterHotKey(mask_, kCancel, MOD_NOREPEAT, VK_ESCAPE) != FALSE;
  ShowWindow(mask_, SW_SHOW);
  SetForegroundWindow(mask_);
  UpdateWindow(mask_);
  return true;
}

void Overlay::Drag() {
  POINT point;
  if (!GetCursorPos(&point)) return;
  area_ = RECT{std::min(origin_.x, point.x), std::min(origin_.y, point.y),
               std::max(origin_.x, point.x) + 1, std::max(origin_.y, point.y) + 1};
  InvalidateRect(mask_, nullptr, FALSE);
}

LRESULT CALLBACK Overlay::WindowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
  if (msg == WM_NCCREATE) {
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(
        reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
  }
  Overlay* s = reinterpret_cast<Overlay*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (!s) return DefWindowProcW(hwnd, msg, w, l);
  switch (msg) {
    case WM_CLOSE:
    case WM_RBUTTONDOWN:
      s->cancel_ = true;
      return 0;
    case WM_DISPLAYCHANGE:
      s->error_ = "显示器布局已改变，请重新框选。";
      return 0;
    case WM_KEYDOWN:
    case WM_HOTKEY:
      if (w == (msg == WM_HOTKEY ? kCancel : VK_ESCAPE)) s->cancel_ = true;
      if (w == (msg == WM_HOTKEY ? kFinish : VK_RETURN) && s->active_) s->finish_ = true;
      return 0;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: s->Paint(hwnd); return 0;
    case WM_SETCURSOR:
      SetCursor(LoadCursorW(nullptr, hwnd == s->bar_ ? IDC_ARROW : IDC_CROSS));
      return TRUE;
    case WM_LBUTTONDOWN:
      if (hwnd == s->bar_) {
        SetCapture(hwnd);
      } else if (!s->active_ && GetCursorPos(&s->origin_)) {
        s->dragging_ = true;
        SetCapture(hwnd);
        s->Drag();
      }
      return 0;
    case WM_MOUSEMOVE:
      if (s->dragging_) s->Drag();
      return 0;
    case WM_LBUTTONUP:
      if (hwnd == s->bar_ && GetCapture() == hwnd) {
        ReleaseCapture();
        const POINT hit = {static_cast<short>(LOWORD(l)), static_cast<short>(HIWORD(l))};
        s->Control(hit);
      } else if (s->dragging_) {
        s->Drag();
        s->dragging_ = false;
        ReleaseCapture();
        s->selected_ = true;
      }
      return 0;
    case WM_CAPTURECHANGED:
      if (s->dragging_) { s->dragging_ = false; s->Update(Status::Select); }
      return 0;
  }
  return DefWindowProcW(hwnd, msg, w, l);
}

void Overlay::Control(POINT hit) {
  if (!session_) return;
  if (PtInRect(&finishRect_, hit)) { finish_ = true; return; }
  if (PtInRect(&cancelRect_, hit)) { cancel_ = true; return; }
  if (PtInRect(&pauseRect_, hit)) {
    session_->TogglePause();
    undone_ = false;
  } else if (PtInRect(&undoRect_, hit) && session_->Undo()) {
    undone_ = true;
  } else {
    return;
  }
  lastMatch_ = GetTickCount64();
  nextSample_ = 0;
  InvalidateRect(bar_, nullptr, FALSE);
}

void Overlay::Paint(HWND hwnd) {
  PAINTSTRUCT ps = {};
  HDC dc = BeginPaint(hwnd, &ps);
  RECT r;
  GetClientRect(hwnd, &r);
  SetBkMode(dc, TRANSPARENT);
  const HFONT font = CreateFontW(-Px(14), 0, 0, 0, FW_MEDIUM, FALSE, FALSE, FALSE,
      DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Microsoft YaHei UI");
  const HGDIOBJ oldFont = font ? SelectObject(dc, font) : nullptr;
  const COLORREF ink = RGB(248, 251, 255);
  const COLORREF dark = RGB(17, 34, 49);
  wchar_t line[128] = {};
  if (hwnd == bar_ && session_) {
    Fill(dc, r, dark);
    const int pad = Px(6);
    RECT label = {pad, pad, r.right - pad, r.bottom - pad};
    if (vertical_) {
      cancelRect_ = RECT{pad, r.bottom - pad - Px(32), r.right - pad, r.bottom - pad};
      finishRect_ = cancelRect_;
      OffsetRect(&finishRect_, 0, -Px(38));
      undoRect_ = finishRect_;
      OffsetRect(&undoRect_, 0, -Px(38));
      pauseRect_ = undoRect_;
      OffsetRect(&pauseRect_, 0, -Px(38));
      label.bottom = pauseRect_.top - pad;
    } else {
      cancelRect_ = RECT{r.right - pad - Px(76), pad, r.right - pad, r.bottom - pad};
      finishRect_ = RECT{cancelRect_.left - pad - Px(90), pad, cancelRect_.left - pad, r.bottom - pad};
      undoRect_ = RECT{finishRect_.left - pad - Px(60), pad, finishRect_.left - pad, r.bottom - pad};
      pauseRect_ = RECT{undoRect_.left - pad - Px(60), pad, undoRect_.left - pad, r.bottom - pad};
      label.right = pauseRect_.left - pad;
    }
    const State status = session_->Status();
    const bool paused = session_->Paused();
    const wchar_t* hint = undone_ ? L"已撤销 · 暂停中" :
        paused ? L"已暂停" : status == State::Retry ? L"未接上 · 向上回滚" :
        status == State::Covered ? L"请回到原窗口" : L"向下滚动";
    const ScrollCaptureResult& image = session_->Image();
    swprintf_s(line, L"%d 段 · %d px", image.frames, image.height);
    RECT dim = label;
    dim.bottom = (label.top + label.bottom) / 2;
    label.top = dim.bottom;
    Text(dc, dim, line, ink);
    Text(dc, label, hint, (paused || status == State::Retry || status == State::Covered)
        ? RGB(255, 197, 95) : RGB(115, 230, 216));
    Fill(dc, pauseRect_, paused ? RGB(11, 126, 117) : RGB(54, 74, 92));
    Text(dc, pauseRect_, paused ? L"继续" : L"暂停", ink);
    Fill(dc, undoRect_, session_->CanUndo() ? RGB(54, 74, 92) : RGB(33, 48, 61));
    Text(dc, undoRect_, L"撤销", session_->CanUndo() ? ink : RGB(137, 151, 167));
    Fill(dc, finishRect_, RGB(11, 126, 117));
    Fill(dc, cancelRect_, RGB(54, 74, 92));
    Text(dc, finishRect_, hotFinish_ ? L"完成 Enter" : L"完成", ink);
    Text(dc, cancelRect_, hotCancel_ ? L"取消 Esc" : L"取消", ink);
  } else if (active_) {
    Fill(dc, r, kAccent);
  } else {
    Fill(dc, r, RGB(5, 16, 29));
    if (dragging_) {
      RECT hole = area_;
      OffsetRect(&hole, -desktop_.left, -desktop_.top);
      RECT edge = hole;
      InflateRect(&edge, 3, 3);
      Fill(dc, edge, kAccent);
      Fill(dc, hole, kClear);
    }
    POINT cursor = {};
    GetCursorPos(&cursor);
    const RECT point = {cursor.x, cursor.y, cursor.x + 1, cursor.y + 1};
    const RECT monitor = MonitorBounds(point);
    const LONG center = (monitor.left + monitor.right) / 2 - desktop_.left;
    const LONG y = monitor.top - desktop_.top + Px(20);
    const RECT banner = {center - Px(270), y, center + Px(270), y + Px(40)};
    if (dragging_) {
      swprintf_s(line, L"%d × %d  ·  松开开始截图", Width(area_), Height(area_));
    } else if (status_ == Status::InvalidSize) {
      wcscpy_s(line, L"请重新框选：至少 80 × 96，单屏不超过 1600 万像素");
    } else if (status_ == Status::NeedSpace) {
      wcscpy_s(line, L"请在选区上方或下方留出控制条空间，重新框选");
    } else {
      wcscpy_s(line, L"拖动框选滚动内容，避开固定栏   ·   Esc 或右键取消");
    }
    Fill(dc, banner, dark);
    Text(dc, banner, line, ink);
  }
  if (oldFont) SelectObject(dc, oldFont);
  if (font) DeleteObject(font);
  EndPaint(hwnd, &ps);
}

// Win10 before 2004 treats EXCLUDEFROMCAPTURE as MONITOR and would leave an
// opaque box. Only use it when the normal outside-the-selection dock won't fit.
bool CanExcludeBar(HWND bar) {
  typedef LONG (WINAPI *ReadVersion)(OSVERSIONINFOW*);
  const auto version = reinterpret_cast<ReadVersion>(
      GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"));
  OSVERSIONINFOW info = {};
  info.dwOSVersionInfoSize = sizeof(info);
  DWORD affinity = 0;
  return version && version(&info) == 0 && info.dwBuildNumber >= 19041 &&
      SetWindowDisplayAffinity(bar, 0x11) &&
      GetWindowDisplayAffinity(bar, &affinity) && affinity == 0x11;
}

bool Overlay::PlaceBar() {
  RECT mon = MonitorBounds(area_);
  SetWindowPos(bar_, nullptr, mon.left, mon.top, 1, 1, SWP_NOACTIVATE | SWP_NOZORDER);
  dpi_ = Bound(static_cast<int>(GetDpiForWindow(bar_)), 96, 384);
  // A compact dock must leave the actionable buttons on even a narrow display.
  if (Px(kBarWidth) > Width(mon)) dpi_ = std::max(72, Width(mon) * 96 / kBarWidth);
  const int gap = Px(6);
  int w = Px(kBarWidth), h = Px(54);
  int x = Bound((area_.left + area_.right - w) / 2, mon.left, mon.right - w);
  int y;
  if (area_.bottom + h + gap <= mon.bottom) {
    y = area_.bottom + gap;
  } else if (area_.top - h - gap >= mon.top) {
    y = area_.top - h - gap;
  } else if (Px(kStackHeight) <= Height(mon) &&
             (area_.right + Px(150) + gap <= mon.right ||
              area_.left - Px(150) - gap >= mon.left)) {
    vertical_ = true;
    w = Px(150);
    h = Px(kStackHeight);
    x = area_.right + w + gap <= mon.right ? area_.right + gap : area_.left - w - gap;
    y = Bound(area_.top, mon.top, mon.bottom - h);
  } else {
    if (!CanExcludeBar(bar_)) return false;
    x = std::max(mon.left, mon.right - w - gap);
    y = mon.top + gap;
  }
  return SetWindowPos(bar_, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE) != FALSE;
}

void Overlay::Begin() {
  selected_ = false;
  const int width = Width(area_), height = Height(area_);
  if (!ScrollCaptureSession::ValidSize(width, height)) {
    Update(Status::InvalidSize);
    return;
  }
  if (!PlaceBar()) { Update(Status::NeedSpace); return; }
  if (!region_.Create(area_)) { error_ = "无法创建截图缓冲区，请缩小选区。"; return; }
  // Cut a true hole in a narrow border window. Subsequent screenshots and
  // wheel messages go straight through it to the window underneath.
  ShowWindow(mask_, SW_HIDE);
  const int edge = Px(2);
  HRGN ring = CreateRectRgn(0, 0, width + 2 * edge, height + 2 * edge);
  HRGN hole = CreateRectRgn(edge, edge, width + edge, height + edge);
  const bool regionOk = ring && hole && CombineRgn(ring, ring, hole, RGN_DIFF) != ERROR;
  if (hole) DeleteObject(hole);
  if (!regionOk || !SetWindowRgn(mask_, ring, FALSE)) {
    if (ring) DeleteObject(ring);
    error_ = "无法创建选区边框，请重试。";
    return;
  }
  active_ = true;
  session_.reset(new ScrollCaptureSession(width, height));
  SetWindowLongPtrW(mask_, GWL_EXSTYLE, GetWindowLongPtrW(mask_, GWL_EXSTYLE) |
                    WS_EX_NOACTIVATE | WS_EX_TRANSPARENT);
  SetLayeredWindowAttributes(mask_, 0, 255, LWA_ALPHA);
  if (!SetWindowPos(mask_, HWND_TOPMOST, area_.left - edge, area_.top - edge,
                    width + 2 * edge, height + 2 * edge, SWP_SHOWWINDOW | SWP_NOACTIVATE)) {
    error_ = "无法显示长截图选区。";
    return;
  }
  hotFinish_ = RegisterHotKey(mask_, kFinish, MOD_NOREPEAT, VK_RETURN) != FALSE;
  ShowWindow(bar_, SW_SHOWNOACTIVATE);
  UpdateWindow(mask_);
  UpdateWindow(bar_);
  DwmFlush();
  target_ = Target();
  if (!target_ || target_ == bar_ || target_ == mask_) {
    error_ = "未找到选区内的窗口，请重新框选。";
    return;
  }
  Sample(false);
}

void Overlay::Sample(bool final) {
  if (Stopped() || !session_ || session_->Paused() || session_->Status() == State::Limit) return;
  POINT cursor;
  if (!GetCursorPos(&cursor) || !IsWindowVisible(bar_) || !IsWindowVisible(mask_)) {
    cancel_ = true;
    return;
  }
  const State before = session_->Status();
  bool appended = false;
  if (Target() != target_) {
    session_->Covered();
  } else {
    const unsigned char* data = region_.Read();
    if (!data) { error_ = "读取选区失败，请检查屏幕状态后重试。"; return; }
    if (Target() != target_) {
      session_->Covered();
    } else {
      appended = session_->Submit(data, final);
      if (appended) lastMatch_ = GetTickCount64();
    }
  }
  if (appended || before != session_->Status()) InvalidateRect(bar_, nullptr, FALSE);
}

bool Overlay::Run(ScrollCaptureResult* out, std::string* error) {
  if (cancelled.load()) return false;
  if (!Open()) { *error = "无法打开长截图框选窗口。"; return false; }
  lastMatch_ = GetTickCount64();
  const ULONGLONG began = lastMatch_;
  bool timedOut = false;
  while (!Stopped() && !finish_) {
    MSG msg;
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
      if (msg.message == WM_QUIT) { cancel_ = true; break; }
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
      if (Stopped() || selected_ || finish_) break;
    }
    if (Stopped() || finish_) break;
    if (selected_) {
      Begin();
      if (Stopped()) break;
      if (session_) nextSample_ = GetTickCount64() + session_->IntervalMs();
    }
    const ULONGLONG now = GetTickCount64();
    // Always settle before the WebView bridge's 30-minute response timeout.
    if (now - began >= 25ULL * 60 * 1000) { timedOut = true; break; }
    const bool paused = session_ && session_->Paused();
    if (!paused && now - lastMatch_ > 180000) {
      error_ = "长截图 3 分钟无新增内容，已自动取消。";
      break;
    }
    DWORD wait = 50;
    if (session_ && !paused) {
      if (now >= nextSample_) {
        Sample(false);
        if (Stopped() || session_->Status() == State::Limit) break;
        // Charge the capture and match to this interval, not to the next one.
        nextSample_ = now + session_->IntervalMs();
      }
      const ULONGLONG after = GetTickCount64();
      wait = after >= nextSample_ ? 1 :
          static_cast<DWORD>(std::min<ULONGLONG>(wait, nextSample_ - after));
    }
    if (MsgWaitForMultipleObjectsEx(0, nullptr, wait, QS_ALLINPUT, MWMO_INPUTAVAILABLE) == WAIT_FAILED) {
      error_ = "长截图消息循环已终止。";
    }
  }
  if (finish_ && !Stopped()) Sample(true);
  if (Stopped() || !session_ || !session_->Image().frames) {
    if (error_) *error = error_;
    return false;
  }
  *out = session_->Finish(timedOut);
  return true;
}

}  // namespace

void PrepareScrollCapture() { cancelled.store(false); }
void CancelScrollCapture() { cancelled.store(true); }

bool RunScrollCapture(ScrollCaptureResult* result, std::string* error) {
  if (!result || !error) return false;
  *result = ScrollCaptureResult();
  error->clear();
  try {
    Overlay session;
    return session.Run(result, error);
  } catch (...) {
    *error = "无法分配长截图所需的内存，请缩小选区后重试。";
    return false;
  }
}

}  // namespace milo
