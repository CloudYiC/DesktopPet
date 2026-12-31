import { requestNativePayload } from './hostBridge';

export interface LongScreenshotResult {
  id: string;
  preview: string;
  width: number;
  height: number;
  frames: number;
  notice: string;
}

// Only a reduced preview crosses WebView2. The full image and the path chosen
// in the Windows save dialog stay in the native process.
export async function startLongScreenshot() {
  const response = await requestNativePayload<{ result: LongScreenshotResult | null }>(
    'screenshot.start', {}, 30 * 60_000);
  return response.result;
}

export async function saveLongScreenshot(id: string) {
  return (await requestNativePayload<{ saved: boolean }>('screenshot.save', { id }, 30 * 60_000)).saved;
}

export async function copyLongScreenshot(id: string) {
  await requestNativePayload('screenshot.copy', { id });
}

export async function clearLongScreenshot(id: string) {
  await requestNativePayload('screenshot.clear', { id });
}
