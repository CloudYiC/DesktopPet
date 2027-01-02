#pragma once

#include "Milo/ScrollCapture.h"

namespace milo {

// A single capture, independent of window handles and the screen DC. Only
// successfully aligned frames may change either the image or the reference.
class ScrollCaptureSession {
 public:
  enum class State { Ready, Retry, Covered, Limit };

  ScrollCaptureSession(int width, int height);
  static bool ValidSize(int width, int height);
  const ScrollCaptureResult& Image() const { return image_; }
  State Status() const { return state_; }
  bool Paused() const { return paused_; }
  bool CanUndo() const { return undoShift_ > 0; }
  void TogglePause();
  bool Undo();
  void Covered();
  // Input is a single top-down BGRA viewport. True = image grew.
  bool Submit(const unsigned char* pixels, bool final = false);
  unsigned IntervalMs() const;
  ScrollCaptureResult Finish(bool timedOut);

 private:
  ScrollCaptureResult image_;
  int viewportHeight_;
  State state_{State::Ready};
  bool paused_{}, evaluated_{};
  unsigned signature_{}, repeats_{};
  int undoShift_{};
  std::vector<unsigned char> previous_, undoFrame_, undoTail_;
};

}  // namespace milo
