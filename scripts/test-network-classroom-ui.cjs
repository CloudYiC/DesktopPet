/** Local browser preview with a synthetic host: no sockets, adapters or LAN devices. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const url = new URL(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'local test server only');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const context = await browser.newContext({ viewport: desktop, serviceWorkers: 'block' });
    const errors = [], external = [];
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url.origin || ['data:', 'blob:'].includes(target.protocol)) return route.continue();
      external.push(target.origin);
      return route.abort();
    });
    await context.addInitScript(() => {
      const listeners = new Set();
      const requests = window.__lessonNetworkActions = [];
      if (!window.chrome) window.chrome = {};
      window.chrome.webview = {
        addEventListener: (_name, listener) => listeners.add(listener),
        removeEventListener: (_name, listener) => listeners.delete(listener),
        postMessage({ type, payload }) {
          if (!type.startsWith('network.')) return;
          if (type !== 'network.interfaces') { requests.push(type); return; }
          const data = { type: type + '.result', payload: { requestId: payload.requestId,
            interfaces: [{ name: 'Demo', address: '192.0.2.2', index: 2, loopback: false }] } };
          setTimeout(() => listeners.forEach(listener => listener({ data })), 10);
        },
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    const out = path.resolve(__dirname, '../artifacts/network-classroom');
    fs.mkdirSync(out, { recursive: true });
    const workspace = page.getByTestId('network-workspace');
    const lesson = page.getByTestId('network-classroom');
    const button = (name, scope = lesson) => scope.getByRole('button', { name, exact: true });
    const trigger = button('依依课堂', workspace);
    const direction = () => lesson.locator('[data-direction]').getAttribute('data-direction');
    const selectedPeers = () => lesson.locator('[data-peer][data-active="true"]').evaluateAll(
      items => items.map(item => item.dataset.peer).join(''));
    const shot = async (name, size) => {
      await page.setViewportSize(size);
      const rect = await lesson.boundingBox();
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= size.width + 1 &&
        rect.y + rect.height <= size.height + 1, 'dialog must stay inside ' + name);
      assert.ok(await lesson.evaluate(el => [el, ...el.querySelectorAll('nav, nav + section, footer, [data-peer]')]
        .every(node => node.scrollWidth <= node.clientWidth + 1)), 'no horizontal overflow: ' + name);
      await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    };
    const open = async expected => {
      await trigger.click();
      await lesson.waitFor();
      assert.ok(await lesson.evaluate(el => el.matches('dialog:modal') && el.contains(document.activeElement)));
      assert.equal(await button(expected).getAttribute('aria-pressed'), 'true', 'uses current network mode');
      assert.equal(await direction(), 'idle', 'preview never autoplays');
    };
    const draft = workspace.getByLabel('报文内容', { exact: true });
    const closed = async () => {
      await lesson.waitFor({ state: 'hidden' });
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true, 'restore focus');
      assert.equal(await draft.inputValue(), 'READ_STATUS', 'retain the real editor');
    };
    await page.goto(url.href);
    await page.getByRole('button', { name: /^工具首页/ }).click();
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '网络调试助手', exact: true }) });
    await button('打开', card).click();
    await draft.fill('READ_STATUS');
    await open('TCP 客户端');
    const next = button('下一步');
    await next.click();
    assert.equal(await direction(), 'out');
    await next.click(); await next.click();
    assert.equal(await direction(), 'back');
    await button('重新播放').click();
    await button('暂停演示').click();
    assert.equal(await direction(), 'idle');
    await button('TCP 服务端').click();
    await next.click();
    assert.equal(await direction(), 'back');
    await next.click(); await next.click();
    assert.equal(await direction(), 'out');
    await shot('tcp-server', desktop);

    await button('UDP 单播').click();
    await next.click();
    assert.equal(await selectedPeers(), 'A');
    await next.click();
    assert.equal(await direction(), 'back');
    await button('UDP 组播').click();
    await next.click();
    assert.equal(await selectedPeers(), 'AC');
    await shot('multicast', { width: 760, height: 600 });
    await button('让设备 B 加组').click();
    assert.equal(await selectedPeers(), 'ABC');
    await button('让设备 B 退组').click();
    assert.equal(await selectedPeers(), 'AC');
    await button('UDP 广播').click();
    await next.click();
    assert.equal(await selectedPeers(), 'ABC');
    await shot('broadcast', { width: 480, height: 540 });
    await page.keyboard.press('Escape');
    await closed();

    await page.setViewportSize(desktop);
    await workspace.getByRole('tab', { name: 'UDP', exact: true }).click();
    const host = workspace.getByLabel('目标地址', { exact: true });
    await host.fill('224.20.20.20');
    await open('UDP 组播');
    await button('播放演示').click();
    await lesson.locator('[data-direction="out"]').waitFor();
    await button('关闭依依课堂').click();
    await closed();
    assert.equal(await host.inputValue(), '224.20.20.20');
    assert.deepEqual(await page.evaluate(() => window.__lessonNetworkActions), [], 'no socket actions');
    assert.deepEqual(external, [], 'no external resource loads');
    assert.deepEqual(errors, []);
    console.log('PASS: network classroom, five modes, TCP roles, UDP recipients, group toggle, playback, focus, small windows, no network actions.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
