#pragma once

#include <windows.h>
#include <objidl.h>
#include <string>

#include "Milo/ScrollCapture.h"

namespace milo {

// The caller initializes COM on the encoding thread. Full PNG output is
// streamed; only a pixel-bounded preview is serialized into a WebView message.
void EncodeScreenshotPng(const ScrollCaptureResult& image, IStream* stream);
std::string ScreenshotPreview(const ScrollCaptureResult& image);
void SaveScreenshotPng(const ScrollCaptureResult& image, const std::wstring& path);
HGLOBAL ScreenshotDib(const ScrollCaptureResult& image);
void CopyScreenshot(HWND owner, const ScrollCaptureResult& image);

}  // namespace milo
