/** Local Playwright preview only. COM3, incoming data and the external-browser bridge are synthetic. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const url = new URL(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'local test server only');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const compact = { width: 760, height: 600 };
    const context = await browser.newContext({ viewport: desktop, serviceWorkers: 'block' });
    const errors = [], external = [];
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url.origin || ['data:', 'blob:'].includes(target.protocol)) return route.continue();
      external.push(target.origin);
      return route.abort();
    });
    await addFixture(context);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    const out = path.resolve(__dirname, '../artifacts/serial-classroom');
    fs.mkdirSync(out, { recursive: true });
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const requestList = type => page.evaluate(t => window.__deviceFixture.requests.filter(r => r.type === t), type);
    const trigger = button('依依课堂');
    const lesson = page.getByTestId('serial-classroom');
    const directory = lesson.locator('nav[aria-label="课程目录"]');
    const section = name => directory.getByRole('button', { name: new RegExp(name) }).click();
    const editor = page.getByLabel('串口发送内容', { exact: true });
    const ending = page.getByLabel('串口行尾', { exact: true });
    const sample = lesson.getByLabel('示例输入', { exact: true });
    const bytes = lesson.getByTestId('lesson-bytes');
    const ascii = lesson.getByTestId('lesson-ascii');
    const expectOutput = async (hex, characters) => {
      assert.equal((await bytes.textContent()).trim(), hex);
      assert.equal((await ascii.textContent()).trim(), characters);
    };
    const shot = async (name, size) => {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await lesson.boundingBox();
      assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= size.width + 1 &&
        box.y + box.height <= size.height + 1, name + ': classroom should stay inside the client');
      assert.ok(Math.abs(box.x + box.width / 2 - size.width / 2) <= 2 &&
        Math.abs(box.y + box.height / 2 - size.height / 2) <= 2, name + ': dialog is centered');
      for (const area of [lesson, directory]) {
        const overflow = await area.evaluate(el => el.scrollWidth - el.clientWidth);
        assert.ok(overflow <= 1, name + ': unexpected horizontal overflow of ' + overflow + ' px');
      }
      await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    };
    const closed = async () => {
      await lesson.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.textContent.trim() === '依依课堂');
      assert.equal(await editor.inputValue(), 'READ_STATUS');
      assert.equal(await ending.inputValue(), 'crlf');
    };
    const playVideo = async isLocal => {
      const video = lesson.locator('video[controls]');
      await video.waitFor();
      await page.waitForFunction(local => {
        const el = document.querySelector('[data-testid="serial-classroom"] video');
        return el && el.currentSrc.startsWith('blob:') === local && (el.error || el.readyState >= 1);
      }, isLocal);
      const metadata = await video.evaluate(el => ({
        src: el.currentSrc, error: el.error?.message, seconds: el.duration, width: el.videoWidth,
      }));
      assert.ok(!metadata.error && metadata.seconds > 0 && metadata.width > 0, JSON.stringify(metadata));
      if (!isLocal) assert.equal(new URL(metadata.src).origin, url.origin, 'built-in video is served locally');
      await video.evaluate(el => { el.muted = true; return el.play(); });
      await page.waitForFunction(() => document.querySelector('[data-testid="serial-classroom"] video')?.currentTime > 0);
      await video.evaluate(el => el.pause());
    };

    await page.goto(url.href);
    await button('打开', page.getByRole('article').filter({ hasText: '串口调试助手' })).click();
    await page.getByLabel('串口', { exact: true }).selectOption('COM3');
    await editor.fill('READ_STATUS');
    await ending.selectOption('crlf');
    // The first lesson must work before a port has been opened.
    await trigger.click();
    await lesson.waitFor();
    assert.ok(await lesson.evaluate(el => el.matches('dialog:modal') && el.contains(document.activeElement)));
    await expectOutput('34 31', '41');
    await shot('desktop', desktop);
    await button('HEX', lesson).click();
    await expectOutput('41', 'A');
    await shot('compact', compact);
    await sample.selectOption('48 69');
    await expectOutput('48 69', 'Hi');
    await sample.selectOption('30');
    await expectOutput('30', '0');
    await sample.selectOption('41');
    await button('文本', lesson).click();
    await expectOutput('34 31', '41');
    await button('播放演示', lesson).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="lesson-ascii"]')?.textContent.trim() === '41');
    await page.keyboard.press('Escape');
    await closed();
    assert.equal((await requestList('serial.start')).length, 0, 'a lesson does not require opening COM');

    await page.setViewportSize(desktop);
    await button('打开串口').click();
    await button('关闭串口').waitFor();
    const stops = (await requestList('serial.stop')).length;
    await trigger.click();
    await lesson.waitFor();
    await page.evaluate(() => {
      const f = window.__deviceFixture;
      f.serial.rxBytes += 2;
      f.serialEvents.push({ id: ++f.sequence, kind: 'rx', timestamp: Date.now(), byteLength: 2, dataHex: '4f4b', message: '' });
    });
    await page.waitForFunction(() => !window.__deviceFixture.serialEvents.length);
    await section('视频讲解');
    await button('打开本地 MP4', lesson).waitFor();
    await playVideo(false);
    await shot('video', desktop);
    await button('十六进制', lesson).click();
    await page.waitForFunction(() => {
      const video = document.querySelector('[data-testid="serial-classroom"] video');
      return video && !video.paused && video.currentTime >= 31.8 && video.currentTime < 39;
    });
    await lesson.locator('video').evaluate(el => el.pause());
    await shot('video-compact', compact);
    await section('互动演示');
    await section('视频讲解');
    await page.waitForFunction(() => document.querySelector('[data-testid="serial-classroom"] video')?.currentTime >= 31.8);
    const upload = lesson.locator('input[type="file"]');
    await upload.setInputFiles(path.resolve(__dirname, '../frontend/public/lessons/serial-text-hex.mp4'));
    await playVideo(true);
    await upload.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a video') });
    await lesson.getByRole('alert').waitFor();
    await button('返回内置视频', lesson).click();
    await playVideo(false);
    await section('随堂练习');
    await button('文本模式', lesson).click();
    await lesson.getByText(/再想一想/).waitFor();
    await button('HEX 模式', lesson).click();
    await lesson.getByText(/答对了/).waitFor();
    await shot('exercise', compact);
    await button('回到演示验证', lesson).click();
    await expectOutput('48 69', 'Hi');
    await sample.waitFor();
    await button('关闭依依课堂', lesson).click();
    await closed();
    await page.locator('[data-testid="serial-log-panel"] code[data-direction="rx"]').filter({ hasText: 'OK' }).waitFor();
    assert.equal((await requestList('lesson.serial.open')).length, 0, 'no automatic online course navigation');

    // The fixture only records this request. It cannot start a browser or open the external course.
    await trigger.click();
    await section('视频讲解');
    await button('在线课程', lesson).click();
    const online = await requestList('lesson.serial.open');
    assert.equal(online.length, 1);
    assert.deepEqual(Object.keys(online[0].payload), ['requestId'], 'never include serial settings, draft, RX, or file path');
    assert.equal((await requestList('serial.start')).length, 1);
    assert.equal((await requestList('serial.stop')).length, stops, 'the ongoing session was not interrupted');
    assert.equal((await requestList('serial.send')).length, 0);
    assert.equal((await requestList('ask.chat')).length, 0);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log('PASS: classroom simulation, local MP4 playback, chapter navigation, responsive dialog, focus, draft and ongoing synthetic RX. No COM output or external requests.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
