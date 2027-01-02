// Render an offline test document, then replay actual browser scroll captures
// through the native Release session. No desktop pixels, files or clipboard.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');

function bgra(png) {
  const { data } = PNG.sync.read(png);
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i];
    data[i] = data[i + 2];
    data[i + 2] = red;
  }
  return data;
}

(async () => {
  const runner = path.resolve(__dirname, '../out/build/native/Release/MiloScrollCaptureSessionTests.exe');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 560 }, deviceScaleFactor: 1 });
    await page.route('**/*', route => route.abort());
    await page.setContent(`<style>
      body { margin: 0; color: #193759; font: 16px/28px "Microsoft YaHei", sans-serif; }
      section { height: 140px; box-sizing: border-box; padding: 10px 24px; border-bottom: 1px solid #adc5cf; }
      section:nth-child(odd) { background: #eff6fc; }
      b { color: #107876; } table { font: inherit; border-spacing: 0; width: 100%; }
      td { width: 25%; }
    </style>` + Array.from({ length: 40 }, (_, i) => `
      <section><b>设备记录 ${1000 + i} · 第 ${i + 1} 组</b>
      <div>记录编号 ${(i * 77137 + 95237) % 194171}，本组共有 ${i * 31 + 65} 条记录，以下是本地渲染的示例数据。</div>
      <table><tr><td>采样时间</td><td>设备号</td><td>接收字节</td><td>发送字节</td></tr>
      <tr><td>12:${String(i).padStart(2,'0')}:35</td><td>DEV-${8723 + i * 127}</td>
      <td>${569928 + i * 234}</td><td>${33562 + i * 737}</td></tr></table></section>`).join(''));
    const reference = bgra(await page.screenshot({ fullPage: true }));
    assert.equal(reference.length, 800 * 5600 * 4);
    for (const step of [117, 312, 455]) {
      const frames = [reference];
      for (let y = 0; ; y = Math.min(y + step, 5040)) {
        await page.evaluate(top => window.scrollTo(0, top), y);
        assert.equal(await page.evaluate(() => window.scrollY), y);
        frames.push(bgra(await page.screenshot()));
        if (y === 5040) break;
      }
      const replay = spawnSync(runner, ['--replay'], { input: Buffer.concat(frames), windowsHide: true });
      if (replay.error) throw replay.error;
      assert.equal(replay.status, 0, step + 'px: ' + replay.stderr.toString());
      console.log(step + 'px per view: ' + replay.stdout.toString().trim());
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
