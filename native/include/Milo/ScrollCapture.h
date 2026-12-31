#pragma once

#include <string>
#include <vector>

namespace milo {

struct ScrollCaptureResult {
  int width = 0;
  int height = 0;
  int frames = 0;
  std::vector<unsigned char> pixels;  // Top-down, tightly packed opaque BGRA.
  std::string notice;
};

// The host serializes sessions. Reset before launching the worker so that an
// immediate shutdown/cancellation cannot be lost while that worker starts.
void PrepareScrollCapture();
void CancelScrollCapture();

// Run on a dedicated worker with no other windows. False + no error = cancelled.
bool RunScrollCapture(ScrollCaptureResult* result, std::string* error);

}  // namespace milo
