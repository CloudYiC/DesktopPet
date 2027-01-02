#include "Milo/ScrollCaptureSession.h"

#include <iostream>
#include <stdexcept>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace {
using Session = milo::ScrollCaptureSession;
using Pixels = std::vector<unsigned char>;
#define CHECK(condition) do { if (!(condition)) throw std::runtime_error(#condition); } while (0)

// Optional browser regression: see scripts/test-long-screenshot-scroll.cjs.
// Receive a reference raster and equally sized viewport samples over stdin.
void Replay() {
#ifdef _WIN32
  CHECK(_setmode(_fileno(stdin), _O_BINARY) != -1);
#endif
  const int w = 800, h = 560, total = 5600;
  Pixels reference(w * total * 4), frame(w * h * 4);
  Session session(w, h);
  CHECK(std::cin.read(reinterpret_cast<char*>(reference.data()), reference.size()));
  while (std::cin.read(reinterpret_cast<char*>(frame.data()), frame.size())) {
    if (!session.Submit(frame.data())) {
      std::cerr << "Browser replay stopped after " << session.Image().frames
                << " views at height " << session.Image().height << '\n';
      throw std::runtime_error("No reliable overlap");
    }
  }
  CHECK(std::cin.eof() && !std::cin.gcount());
  const auto result = session.Finish(false);
  CHECK(result.height == total && result.pixels == reference);
  std::cout << "Matched all " << w * total << " browser pixels across "
            << result.frames << " views.\n";
}

// Consecutive slices of a deterministic document with pinned bands. The
// expected long image is rendered independently at the final height.
Pixels Render(int width, int height, int offset, unsigned char alpha = 255) {
  Pixels data(static_cast<std::size_t>(width) * height * 4);
  for (int y = 0; y < height; ++y) {
    const int docY = y < 18 ? y : y >= height - 14 ? 50000 + height - y : y + offset;
    unsigned value = 2654435761U * (docY + 1);
    for (int x = 0; x < width; ++x) {
      value ^= value << 13;
      value ^= value >> 17;
      value ^= value << 5;
      const std::size_t i = (static_cast<std::size_t>(y) * width + x) * 4;
      data[i] = static_cast<unsigned char>(value);
      data[i + 1] = static_cast<unsigned char>(value >> 8);
      data[i + 2] = static_cast<unsigned char>(value >> 16);
      data[i + 3] = alpha;
    }
  }
  return data;
}

void FastSequence() {
  const int w = 384, h = 432;
  Session capture(w, h);
  CHECK(capture.Submit(Render(w, h, 0, 0).data()));
  CHECK(!capture.CanUndo() && !capture.Undo());
  int offset = 0;
  for (int i = 1; i <= 32; ++i) {
    // A new viewport every 40 ms, with no intermediate stationary samples.
    // Waiting 220 ms for motion to settle would lose multiple entire screens.
    CHECK(capture.IntervalMs() <= 40);
    offset += i % 2 ? 171 : 350;
    CHECK(capture.Submit(Render(w, h, offset, static_cast<unsigned char>(i)).data()));
    CHECK(capture.Image().height == h + offset && capture.Image().frames == i + 1);
  }
  const Pixels end = Render(w, h, offset);
  for (int i = 0; i < 20; ++i) CHECK(!capture.Submit(end.data()));
  CHECK(capture.IntervalMs() > 40);
  CHECK(!capture.Submit(end.data(), true));
  CHECK(capture.Image().frames == 33);
  CHECK(capture.Image().pixels == Render(w, h + offset, 0));
  CHECK(capture.Finish(false).notice.empty());
  std::cout << "Continuous 33-view capture: " << w << " x " << h + offset
            << " BGRA, all pixels matched.\n";
}

void RecoverAndUndo() {
  const int w = 260, h = 360;
  Session capture(w, h);
  const Pixels first = Render(w, h, 0), second = Render(w, h, 151);
  const Pixels next = Render(w, h, 423), gap = Render(w, h, 950);
  CHECK(capture.Submit(first.data()) && capture.Submit(second.data()));
  const Pixels saved = capture.Image().pixels;
  CHECK(!capture.Submit(gap.data()) && !capture.Submit(gap.data()));
  CHECK(capture.Status() == Session::State::Retry);
  CHECK(!capture.Submit(first.data()));  // Backwards beyond last good position.
  CHECK(capture.Status() == Session::State::Retry && capture.Image().pixels == saved);
  CHECK(!capture.Submit(second.data()) && capture.Status() == Session::State::Ready);
  capture.Covered();
  CHECK(capture.Status() == Session::State::Covered);
  CHECK(!capture.Submit(second.data()) && capture.Status() == Session::State::Ready);
  CHECK(!capture.Submit(gap.data()) && capture.Submit(next.data()));
  CHECK(capture.Image().pixels == Render(w, h + 423, 0));
  CHECK(capture.Undo() && capture.Paused() && !capture.Undo());
  CHECK(!capture.Submit(next.data(), true));  // Finish must not bypass pause.
  CHECK(capture.Image().pixels == saved && capture.Image().height == h + 151);
  CHECK(capture.Image().frames == 2);
  capture.TogglePause();
  CHECK(capture.Submit(next.data()) && capture.Image().frames == 3);
  capture.TogglePause();
  CHECK(!capture.Submit(gap.data()));
  CHECK(capture.Status() == Session::State::Ready);
  capture.TogglePause();
  CHECK(!capture.Submit(gap.data(), true));
  const auto result = capture.Finish(false);
  CHECK(!result.notice.empty() && result.pixels == Render(w, h + 423, 0));
}

void LimitsAndSingleShot() {
  CHECK(Session::ValidSize(80, 96) && !Session::ValidSize(79, 96));
  CHECK(!Session::ValidSize(4096, 4096) && !Session::ValidSize(80, 32001));
  const Pixels first = Render(80, 96, 0);
  Session single(80, 96);
  CHECK(single.Submit(first.data()));
  single.TogglePause();
  CHECK(!single.Submit(Render(80, 96, 15).data(), true));
  const auto paused = single.Finish(false);
  CHECK(paused.pixels == first && !paused.notice.empty());
  Session limit(80, 800);
  for (int i = 0; i <= 52; ++i) CHECK(limit.Submit(Render(80, 800, i * 600).data()));
  CHECK(limit.Image().height == 32000);
  CHECK(!limit.Submit(Render(80, 800, 31201).data()));
  CHECK(limit.Status() == Session::State::Limit);
  const auto result = limit.Finish(false);
  CHECK(!result.notice.empty() && result.pixels == Render(80, 32000, 0));
}
}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc == 2 && std::string(argv[1]) == "--replay") {
      Replay();
      return 0;
    }
    FastSequence();
    RecoverAndUndo();
    LimitsAndSingleShot();
  } catch (const std::exception& error) {
    std::cerr << "FAIL: " << error.what() << '\n';
    return 1;
  }
  return 0;
}
