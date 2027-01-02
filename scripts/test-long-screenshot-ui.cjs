/** Synthetic pixels and a fake WebView bridge. Never reads the real desktop,
 * touches the clipboard, opens a save dialog, or writes a user screenshot. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const url = new URL(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const context = await browser.newContext({ viewport: desktop, serviceWorkers: 'block' });
    const out = path.resolve(__dirname, '../artifacts/long-screenshot');
    fs.mkdirSync(out, { recursive: true });
    const errors = [], external = [];
    await context.route('**/*', route => {
      const address = new URL(route.request().url());
      if (address.origin === url.origin || ['blob:', 'data:'].includes(address.protocol)) return route.continue();
      external.push(address.origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    const space = page.getByTestId('long-screenshot-workspace');
    const button = (name, scope = space) => scope.getByRole('button', { name, exact: true });
    const preview = space.getByRole('img', { name: '长截图预览' });
    const stage = space.getByRole('region', { name: '长图滚动预览' });
    const open = async () => {
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '长截图', exact: true }) });
      await button('打开', card).click();
      await space.waitFor();
    };
    const shot = async (label, size) => {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await space.evaluate(node => node.scrollWidth <= node.clientWidth + 1 &&
        node.getBoundingClientRect().right <= innerWidth + 1), label + ': no horizontal page overflow');
      await page.screenshot({ path: path.join(out, label + '.png'), animations: 'disabled' });
    };
    await page.goto(url.href);
    await page.getByRole('button', { name: /^工具首页/ }).click();
    await open();
    assert.ok(await button('开始长截图').isDisabled(), 'browser preview cannot capture the desktop');

    await page.addInitScript(() => {
      const listeners = new Set();
      const fixture = window.__shot = { calls: [], replies: [], hold: false, flush: null };
      fixture.release = () => listeners.forEach(listener => listener({ data: { type: 'screenshot.released', payload: {} } }));
      const canvas = document.createElement('canvas');
      canvas.width = 440; canvas.height = 2010;
      const paint = canvas.getContext('2d');
      paint.fillStyle = '#ffffff'; paint.fillRect(0, 0, canvas.width, canvas.height);
      paint.font = 'bold 15px sans-serif'; paint.fillStyle = '#24354a'; paint.fillText('页面拼接示例', 26, 35);
      for (let i = 0; i < 20; i++) {
        const y = 60 + 96 * i;
        paint.fillStyle = ['#e3f5f1', '#eaf2fc', '#f0ebfa'][i % 3]; paint.fillRect(26, y, 388, 82);
        paint.fillStyle = '#24354a'; paint.fillText('第 ' + (i + 1) + ' 段', 44, y + 24);
        paint.fillStyle = '#b7cedb'; paint.fillRect(44, y + 38, 320, 6); paint.fillRect(44, y + 56, 258, 6);
      }
      const preview = canvas.toDataURL();
      if (!window.chrome) window.chrome = {};
      window.chrome.webview = {
        addEventListener: (_name, listener) => listeners.add(listener),
        removeEventListener: (_name, listener) => listeners.delete(listener),
        postMessage({ type, payload }) {
          if (!type.startsWith('screenshot.')) return;
          fixture.calls.push({ type, id: payload.id });
          const reply = type === 'screenshot.clear' ? {} : fixture.replies.shift() || {};
          if (reply.result) reply.result.preview = preview;
          const data = { type: type + (reply.message ? '.error' : '.result'), payload: { requestId: payload.requestId, ...reply } };
          const dispatch = () => listeners.forEach(listener => listener({ data }));
          if (fixture.hold && type === 'screenshot.start') fixture.flush = dispatch;
          else setTimeout(dispatch, 15);
        },
      };
    });
    const queue = reply => page.evaluate(value => { window.__shot.replies.push(value); }, reply);
    const calls = () => page.evaluate(() => window.__shot.calls);
    const back = () => space.getByRole('button', { name: /返回工具列表/ }).click();
    const result = { id: 'one', width: 880, height: 4020, frames: 6, notice: '' };
    await page.reload();
    await page.getByRole('button', { name: /^工具首页/ }).click();
    await open();
    const guide = await space.getByRole('list').innerText();
    assert.match(guide, /连续向下滚动/);
    assert.match(guide, /未接上.*向上回滚/);
    assert.match(guide, /撤销.*自动暂停.*重叠.*继续/);
    assert.match(guide, /暂停.*完成.*只保留已拼接/);
    assert.doesNotMatch(guide, /不超过半屏/);
    await shot('guide', desktop);
    await shot('compact', { width: 920, height: 560 });
    assert.deepEqual(await calls(), [], 'no automatic capture on entry');
    assert.equal(await space.getByText('问依依').count(), 0);
    await queue({ result: null });
    await button('开始长截图').click();
    await page.getByText('已取消截取。', { exact: true }).waitFor();
    await queue({ message: '模拟截图失败' });
    await button('开始长截图').click();
    await space.getByRole('alert').filter({ hasText: '模拟截图失败' }).waitFor();
    await queue({ result });
    await button('开始长截图').click();
    await preview.waitFor();
    await space.getByText('880 × 4020 px', { exact: true }).waitFor();
    await space.getByText('6 段拼接', { exact: true }).waitFor();
    await shot('preview', desktop);
    assert.ok(await stage.evaluate(node => node.scrollHeight > node.clientHeight * 2 && node.scrollWidth <= node.clientWidth + 1));
    const atWidth = await preview.boundingBox();
    await button('整图').click();
    assert.ok(await stage.evaluate(node => node.scrollHeight <= node.clientHeight + 1), 'whole image fits');
    await button('适应宽度').click();
    assert.equal(await stage.evaluate(node => node.scrollTop), 0, 'overview to fit-width starts at the top');
    await stage.evaluate(node => new Promise(resolve => {
      node.addEventListener('scroll', () => resolve(), { once: true });
      node.scrollTop = (node.scrollHeight - node.clientHeight) * .36;
    }));
    await button('整图').click();
    await button('适应宽度').click();
    assert.ok(await stage.evaluate(node => Math.abs(node.scrollTop / (node.scrollHeight - node.clientHeight) - .36) < .01),
      'preserve reading position after switching to overview and back');
    await button('放大预览').click();
    assert.ok((await preview.boundingBox()).width > atWidth.width);
    await button('缩小预览').click();
    await button('适应宽度').click();
    await shot('preview-narrow', { width: 760, height: 560 });
    await queue({ saved: false });
    await button('另存 PNG').click();
    await button('复制图片').click();
    await page.getByText('原图已复制到剪贴板。').waitFor();
    await queue({ saved: true });
    await button('另存 PNG').click();
    await page.getByText('已保存 PNG 原图。').waitFor();
    await queue({ result: null });
    await button('重新框选').click();
    await page.getByText('已取消截取，原图已保留。').waitFor();
    assert.ok(await preview.isVisible());
    await queue({ message: '模拟复制失败' });
    await button('复制图片').click();
    await space.getByRole('alert').filter({ hasText: '模拟复制失败' }).waitFor();
    assert.ok((await calls()).filter(item => /copy|save/.test(item.type)).every(item => item.id === 'one'));
    await queue({ result: { ...result, id: 'two', frames: 1, notice: '仅保留已成功拼接的部分。' } });
    await button('重新框选').click();
    await space.getByText('单屏截图').waitFor();
    await space.getByText('仅保留已成功拼接的部分。').waitFor();
    await button('清除').click();
    await button('取消', page.getByRole('dialog')).click();
    assert.ok(await preview.isVisible());
    await button('清除').click();
    await button('清除截图', page.getByRole('dialog')).click();
    await button('开始长截图').waitFor();
    assert.deepEqual((await calls()).at(-1), { type: 'screenshot.clear', id: 'two' });
    await queue({ result: { ...result, id: 'closed' } });
    await button('开始长截图').click(); await preview.waitFor();
    await button('清除').click(); await page.getByRole('dialog').waitFor();
    const beforeRelease = await calls();
    await page.evaluate(() => window.__shot.release());
    await button('开始长截图').waitFor();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.deepEqual(await calls(), beforeRelease, 'native release clears hidden UI without another bridge request');
    await queue({ result: { ...result, id: 'third' } });
    await button('开始长截图').click(); await preview.waitFor();
    await back();
    await page.waitForFunction(() => window.__shot.calls.some(item => item.type === 'screenshot.clear' && item.id === 'third'));
    await open();
    await queue({ result: { ...result, id: 'late' } });
    await page.evaluate(() => { window.__shot.hold = true; });
    await button('开始长截图').click();
    await page.waitForFunction(() => !!window.__shot.flush);
    await back();
    await page.evaluate(() => window.__shot.flush());
    await page.waitForFunction(() => window.__shot.calls.some(item => item.type === 'screenshot.clear' && item.id === 'late'));
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('PASS: long screenshot guide, preview/zoom/scroll, copy/save, cancellation, errors, cleanup, stale replies and small windows. Synthetic pixels only.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
