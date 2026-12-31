#include "Milo/ScreenshotImage.h"

#include <shlwapi.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stdexcept>
#include <vector>

#include "cloudyi/base64.h"

namespace milo {
namespace {
using Microsoft::WRL::ComPtr;

void CheckImage(const ScrollCaptureResult& image) {
  if (image.width < 1 || image.height < 1 || image.height > 32000 ||
      image.width > 40000000 / image.height ||
      image.pixels.size() != static_cast<std::size_t>(image.width) * image.height * 4)
    throw std::runtime_error("截图尺寸或像素数据无效。");
}

void Check(HRESULT result) {
  if (FAILED(result)) throw std::runtime_error("PNG 编码失败，请检查可用内存和保存位置。");
}

// Area average preserves text strokes in long, downscaled previews. Work in
// small strips so saving a full image doesn't require another full-sized copy.
void Encode(const ScrollCaptureResult& image, int width, int height, IStream* output) {
  ComPtr<IWICImagingFactory> factory;
  Check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                         IID_PPV_ARGS(factory.GetAddressOf())));
  ComPtr<IWICBitmapEncoder> encoder;
  Check(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder));
  Check(encoder->Initialize(output, WICBitmapEncoderNoCache));
  ComPtr<IWICBitmapFrameEncode> frame;
  Check(encoder->CreateNewFrame(&frame, nullptr));
  Check(frame->Initialize(nullptr));
  Check(frame->SetSize(width, height));
  WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
  Check(frame->SetPixelFormat(&format));
  if (!IsEqualGUID(format, GUID_WICPixelFormat24bppBGR))
    throw std::runtime_error("系统不支持所需的 PNG 像素格式。");
  const UINT stride = static_cast<UINT>(width) * 3;
  const int strip = std::min(32, height);
  std::vector<BYTE> pixels(static_cast<std::size_t>(strip) * stride);
  for (int y = 0; y < height; y += strip) {
    const int lines = std::min(strip, height - y);
    for (int line = 0; line < lines; ++line) {
      BYTE* out = pixels.data() + line * stride;
      const int top = (y + line) * image.height / height;
      const int bottom = (y + line + 1) * image.height / height;
      if (width == image.width && height == image.height) {
        const BYTE* src = image.pixels.data() + static_cast<std::size_t>(top) * width * 4;
        for (int x = 0; x < width; ++x, src += 4, out += 3) std::memcpy(out, src, 3);
        continue;
      }
      for (int x = 0; x < width; ++x, out += 3) {
        const int left = static_cast<int>(static_cast<long long>(x) * image.width / width);
        const int right = static_cast<int>(static_cast<long long>(x + 1) * image.width / width);
        unsigned int total[3] = {};
        for (int row = top; row < bottom; ++row) {
          const BYTE* p = image.pixels.data() + (static_cast<std::size_t>(row) * image.width + left) * 4;
          for (int i = left; i < right; ++i, p += 4) {
            total[0] += p[0]; total[1] += p[1]; total[2] += p[2];
          }
        }
        const unsigned int count = (right - left) * (bottom - top);
        for (int c = 0; c < 3; ++c) out[c] = static_cast<BYTE>((total[c] + count / 2) / count);
      }
    }
    Check(frame->WritePixels(lines, stride, lines * stride, pixels.data()));
  }
  Check(frame->Commit());
  Check(encoder->Commit());
}
}  // namespace

void EncodeScreenshotPng(const ScrollCaptureResult& image, IStream* stream) {
  CheckImage(image);
  Encode(image, image.width, image.height, stream);
}

std::string ScreenshotPreview(const ScrollCaptureResult& image) {
  CheckImage(image);
  const double ratio = std::min(1.0, std::min(1600.0 / image.width,
      std::min(12000.0 / image.height, std::sqrt(2800000.0 / (image.width * image.height)))));
  ComPtr<IStream> stream;
  Check(CreateStreamOnHGlobal(nullptr, TRUE, &stream));
  Encode(image, std::max(1, static_cast<int>(image.width * ratio)),
         std::max(1, static_cast<int>(image.height * ratio)), stream.Get());
  STATSTG stat = {};
  Check(stream->Stat(&stat, STATFLAG_NONAME));
  if (!stat.cbSize.QuadPart || stat.cbSize.QuadPart > 10 * 1024 * 1024)
    throw std::runtime_error("预览图过大，请缩小截取范围。");
  const ULONG size = stat.cbSize.LowPart;
  HGLOBAL memory = nullptr;
  Check(GetHGlobalFromStream(stream.Get(), &memory));
  std::string encoded(cy_base64_encode_max_size(size), '\0');
  const BYTE* bytes = static_cast<const BYTE*>(GlobalLock(memory));
  if (!bytes) throw std::runtime_error("无法读取截图预览。");
  const long count = cy_base64_encode(bytes, size, &encoded[0], encoded.size(), 0, 1);
  GlobalUnlock(memory);
  if (count <= 0) throw std::runtime_error("无法生成截图预览。");
  encoded.resize(count);
  return "data:image/png;base64," + encoded;
}

void SaveScreenshotPng(const ScrollCaptureResult& image, const std::wstring& path) {
  // Use an exclusive temporary file in the selected directory. Leave an
  // existing destination intact if encoding or writing fails.
  GUID token = {};
  Check(CoCreateGuid(&token));
  wchar_t suffix[40] = {};
  StringFromGUID2(token, suffix, ARRAYSIZE(suffix));
  const std::wstring temp = path.substr(0, path.find_last_of(L"\\/") + 1) + suffix + L".tmp";
  ComPtr<IStream> output;
  if (FAILED(SHCreateStreamOnFileEx(temp.c_str(), STGM_WRITE | STGM_SHARE_EXCLUSIVE |
             STGM_FAILIFTHERE, FILE_ATTRIBUTE_NORMAL, TRUE, nullptr, &output)))
    throw std::runtime_error("无法创建 PNG，请选择可写入的文件夹。");
  try {
    EncodeScreenshotPng(image, output.Get());
    Check(output->Commit(STGC_DEFAULT));
    output.Reset();
    if (!MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
      throw std::runtime_error("无法保存 PNG，请检查目标文件是否被占用。");
  } catch (...) {
    output.Reset();
    DeleteFileW(temp.c_str());
    throw;
  }
}

HGLOBAL ScreenshotDib(const ScrollCaptureResult& image) {
  CheckImage(image);
  HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT,
                               sizeof(BITMAPINFOHEADER) + image.pixels.size());
  BITMAPINFOHEADER* header = memory ? static_cast<BITMAPINFOHEADER*>(GlobalLock(memory)) : nullptr;
  if (!header) {
    if (memory) GlobalFree(memory);
    throw std::runtime_error("无法分配剪贴板内存，请尝试另存 PNG。");
  }
  header->biSize = sizeof(*header);
  header->biWidth = image.width;
  header->biHeight = image.height;
  header->biPlanes = 1;
  header->biBitCount = 32;
  header->biCompression = BI_RGB;
  header->biSizeImage = static_cast<DWORD>(image.pixels.size());
  BYTE* dst = reinterpret_cast<BYTE*>(header + 1);
  const std::size_t stride = image.width * 4U;
  for (int y = 0; y < image.height; ++y)
    std::memcpy(dst + y * stride, image.pixels.data() + (image.height - y - 1) * stride, stride);
  GlobalUnlock(memory);
  return memory;
}

void CopyScreenshot(HWND owner, const ScrollCaptureResult& image) {
  HGLOBAL dib = ScreenshotDib(image);
  const bool opened = OpenClipboard(owner) != FALSE;
  const bool copied = opened && EmptyClipboard() && SetClipboardData(CF_DIB, dib);
  if (opened) CloseClipboard();
  if (!copied) {
    GlobalFree(dib);
    throw std::runtime_error("无法复制图片，请稍后重试或另存 PNG。");
  }
}
}  // namespace milo
