#include "Milo/ScrollCaptureSession.h"

#include <algorithm>
#include <cstring>
#include <stdexcept>
#include <utility>

#include "cloudyi/scroll_stitch.h"

namespace milo {
namespace {
constexpr int kMaxHeight = 32000;
constexpr std::size_t kMaxPixels = 40000000;

// Only skip repeated samples. Never wait for a changing frame to settle:
// during fast scrolling it may be the only overlap between two views.
unsigned Fingerprint(const unsigned char* data, int width, int height) {
  unsigned value = 2166136261U;
  for (int y = 0; y < height; y += 5) {
    const unsigned char* line = data + static_cast<std::size_t>(y) * width * 4;
    for (int x = 0; x < width; x += 5) {
      const unsigned char* p = line + x * 4;
      value = (value ^ (p[0] | p[1] << 8 | p[2] << 16)) * 16777619U;
    }
  }
  return value;
}
}  // namespace

bool ScrollCaptureSession::ValidSize(int width, int height) {
  return width >= 80 && width <= 65535 && height >= 96 && height <= kMaxHeight &&
         static_cast<std::size_t>(width) * height <= 16000000U;
}

ScrollCaptureSession::ScrollCaptureSession(int width, int height) : viewportHeight_(height) {
  if (!ValidSize(width, height)) throw std::invalid_argument("Invalid capture viewport");
  image_.width = width;
}

void ScrollCaptureSession::TogglePause() {
  if (!image_.frames || state_ == State::Limit) return;
  paused_ = !paused_;
  evaluated_ = false;
  repeats_ = 0;
}

bool ScrollCaptureSession::Undo() {
  if (!CanUndo() || state_ == State::Limit) return false;
  image_.height -= undoShift_;
  --image_.frames;
  image_.pixels.resize(static_cast<std::size_t>(image_.width) * image_.height * 4);
  std::copy(undoTail_.begin(), undoTail_.end(), image_.pixels.end() - undoTail_.size());
  previous_.swap(undoFrame_);
  undoShift_ = 0;
  paused_ = true;  // Don't immediately re-append the frame just removed.
  state_ = State::Ready;
  evaluated_ = false;
  repeats_ = 0;
  return true;
}

void ScrollCaptureSession::Covered() {
  if (paused_ || state_ == State::Limit) return;
  state_ = State::Covered;
  evaluated_ = false;
  repeats_ = 0;
}

unsigned ScrollCaptureSession::IntervalMs() const {
  if (paused_ || state_ == State::Covered) return 100;
  return repeats_ >= 12 ? 80 : 32;
}

bool ScrollCaptureSession::Submit(const unsigned char* data, bool final) {
  if (paused_ || !data || state_ == State::Limit) return false;
  const int w = image_.width, h = viewportHeight_;
  const unsigned signature = Fingerprint(data, w, h);
  if (!final && evaluated_ && signature == signature_) {
    ++repeats_;
    return false;
  }
  signature_ = signature;
  evaluated_ = true;
  repeats_ = 0;
  int shift = h, seam = 0;
  if (image_.frames) {
    const int result = cy_scroll_match(previous_.data(), data, w, h, &shift, &seam);
    if (result != 1 || shift <= 0 || shift >= h || seam < 0 || seam > h - shift) {
      state_ = result == 0 ? State::Ready : State::Retry;
      return false;
    }
  }
  const int nextHeight = image_.height + shift;
  if (nextHeight > kMaxHeight || static_cast<std::size_t>(nextHeight) * w > kMaxPixels) {
    state_ = State::Limit;
    return false;
  }
  const std::size_t row = static_cast<std::size_t>(w) * 4;
  const std::size_t needed = row * nextHeight;
  const std::size_t first = row * (nextHeight - h + seam);
  if (image_.frames) {
    // A seam rewrites part of the old image (e.g. the old sticky footer).
    // Keep that exact tail, not the entire long image, plus one raw reference.
    undoTail_.assign(image_.pixels.begin() + first, image_.pixels.end());
    previous_.swap(undoFrame_);
    undoShift_ = shift;
  }
  if (needed > image_.pixels.capacity()) {
    image_.pixels.reserve(std::min(kMaxPixels * 4, needed + needed / 4));
  }
  image_.pixels.resize(needed);
  std::memcpy(image_.pixels.data() + first, data + row * seam, needed - first);
  // BI_RGB DIB alpha is undefined. Normalize only newly written rows.
  for (std::size_t i = first + 3; i < needed; i += 4) image_.pixels[i] = 255;
  previous_.assign(data, data + row * h);
  image_.height = nextHeight;
  ++image_.frames;
  state_ = State::Ready;
  return true;
}

ScrollCaptureResult ScrollCaptureSession::Finish(bool timedOut) {
  if (state_ == State::Limit) {
    image_.notice = "已达到长截图尺寸上限，已保留此前成功拼接的部分。";
  } else if (timedOut) {
    image_.notice = "已达到单次截图的时间上限，已保留此前成功拼接的部分。";
  } else if (state_ == State::Retry || state_ == State::Covered) {
    image_.notice = "最后一屏未能可靠拼接，只保留到上次成功的位置。";
  } else if (paused_) {
    image_.notice = "已在暂停状态下完成，仅保留已拼接的部分。";
  }
  return std::move(image_);
}

}  // namespace milo
