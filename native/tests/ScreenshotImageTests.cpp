#include "Milo/ScreenshotImage.h"

#include <wincodec.h>
#include <wrl/client.h>

#include <cstring>
#include <iostream>
#include <stdexcept>
#include <vector>

#include "cloudyi/base64.h"

namespace {
using Microsoft::WRL::ComPtr;

void Expect(bool ok, const char* message) {
  if (!ok) throw std::runtime_error(message);
}

// Test the same PNG file and clipboard layout used by the host, with synthetic
// pixels only. No screen DC, system clipboard or interactive dialog is used.
void TestImage() {
  milo::ScrollCaptureResult image;
  image.width = 3;
  image.height = 2;
  image.pixels = {0,0,255,255, 0,255,0,255, 255,0,0,255,
                  9,19,29,255, 39,49,59,255, 69,79,89,255};
  HGLOBAL dib = milo::ScreenshotDib(image);
  const BITMAPINFOHEADER* header = static_cast<const BITMAPINFOHEADER*>(GlobalLock(dib));
  Expect(header && header->biWidth == 3 && header->biHeight == 2 &&
         header->biBitCount == 32 && header->biSizeImage == 24, "Invalid clipboard header");
  const BYTE* raster = reinterpret_cast<const BYTE*>(header + 1);
  Expect(!std::memcmp(raster, image.pixels.data() + 12, 12) &&
         !std::memcmp(raster + 12, image.pixels.data(), 12), "Upside-down clipboard output");
  GlobalUnlock(dib);
  GlobalFree(dib);

  ComPtr<IWICImagingFactory> factory;
  Expect(SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                  IID_PPV_ARGS(factory.GetAddressOf()))), "WIC initialization");
  GUID id = {};
  wchar_t guid[40] = {};
  Expect(SUCCEEDED(CoCreateGuid(&id)) && StringFromGUID2(id, guid, ARRAYSIZE(guid)), "GUID");
  const std::wstring path = std::wstring(L".\\") + guid + L".png";
  milo::SaveScreenshotPng(image, path);
  ComPtr<IWICBitmapDecoder> decoder;
  Expect(SUCCEEDED(factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ,
                  WICDecodeMetadataCacheOnLoad, &decoder)), "Read saved PNG");
  ComPtr<IWICBitmapFrameDecode> frame;
  Expect(SUCCEEDED(decoder->GetFrame(0, &frame)), "Read PNG frame");
  UINT w = 0, h = 0;
  Expect(SUCCEEDED(frame->GetSize(&w, &h)) && w == 3 && h == 2, "Wrong original dimensions");
  ComPtr<IWICBitmapSource> converted;
  Expect(SUCCEEDED(WICConvertBitmapSource(GUID_WICPixelFormat32bppBGRA, frame.Get(), &converted)),
         "Convert decoded PNG");
  std::vector<BYTE> decoded(24);
  Expect(SUCCEEDED(converted->CopyPixels(nullptr, 12, 24, decoded.data())) &&
         decoded == image.pixels, "PNG color/row mismatch");
  converted.Reset(); frame.Reset(); decoder.Reset();
  Expect(DeleteFileW(path.c_str()) != 0, "Release test PNG");

  image.width = 320;
  image.height = 20000;
  image.pixels.assign(static_cast<std::size_t>(image.width) * image.height * 4, 255);
  const std::string prefix = "data:image/png;base64,";
  const std::string preview = milo::ScreenshotPreview(image);
  Expect(preview.compare(0, prefix.size(), prefix) == 0, "Preview is not a PNG data URL");
  const std::string base64 = preview.substr(prefix.size());
  std::vector<BYTE> data(cy_base64_decode_max_size(base64.size()));
  const long count = cy_base64_decode(base64.data(), base64.size(), data.data(), data.size());
  Expect(count > 24 && !std::memcmp(data.data(), "\x89PNG\r\n\x1a\n", 8), "Invalid preview");
  const unsigned int pw = (data[18] << 8) + data[19], ph = (data[22] << 8) + data[23];
  Expect(pw == 192 && ph == 12000 && image.height == 20000, "Unbounded or distorted preview");
  image.pixels.pop_back();
  try { milo::ScreenshotPreview(image); }
  catch (const std::runtime_error&) { return; }
  throw std::runtime_error("Truncated pixel data accepted");
}
}  // namespace

int main() {
  if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 1;
  int status = 0;
  try { TestImage(); }
  catch (const std::exception& error) { std::cerr << error.what() << '\n'; status = 1; }
  CoUninitialize();
  return status;
}
