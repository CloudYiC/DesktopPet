// Uses the same synthetic desktop host as the device tests. No commands run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const url = new URL(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18781/?mode=dashboard');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const out = path.resolve(__dirname, '../artifacts/linux-classroom');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 762 }, serviceWorkers: 'block' });
    const errors = [];
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url.origin || ['data:', 'blob:', 'file:'].includes(target.protocol)) return route.continue();
      errors.push(target.origin);
      return route.abort();
    });
    await addFixture(context);
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(7000);
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const guide = page.getByTestId('linux-guide');
    const dialog = page.getByRole('dialog', { name: '依依课堂' });
    await page.goto(url.href);
    await page.getByRole('button', { name: /^工具首页/ }).click();
    const cards = page.getByRole('main').last().getByRole('article');
    await cards.first().waitFor();
    const names = await cards.getByRole('heading').allTextContents();
    assert.equal(names.length, 17);
    const commands = [];
    let file, topics = 0;
    const draft = 'LOCAL_ONLY_MUST_NOT_EXPORT';
    for (const name of names) {
      await button('打开', cards.filter({ has: page.getByRole('heading', { name, exact: true }) })).click();
      await page.getByRole('heading', { name, exact: true }).waitFor();
      if (name === '文本处理') await page.getByRole('tab', { name: 'Base64' }).click();
      if (name === '网络调试助手') await page.getByLabel('报文内容', { exact: true }).fill(draft);
      await button('依依课堂').click();
      if (name === '网络调试助手' || name === '串口调试助手') {
        if (name === '网络调试助手') {
          await button('UDP 组播', dialog).click();
          await button('下一步', dialog).click();
          await button('播放演示', dialog).click();
        }
        await button('Linux 命令', dialog).click();
      }
      await guide.waitFor();
      const group = guide.getByRole('group', { name: 'Linux 操作场景' });
      if (name === '文本处理' || name === '网络调试助手') {
        assert.equal(await group.locator('[aria-pressed=true]').innerText(), name === '文本处理' ? 'Base64' : 'UDP 组播');
      }
      if (name === '端口管理') {
        await page.screenshot({ path: path.join(out, 'ports.png') });
        const copy = button('复制命令', guide).first();
        await page.evaluate(() => { window.__deviceFixture.clipboardFailure = true; });
        await copy.click();
        await guide.getByText(/手动复制/).waitFor();
        await page.evaluate(() => { window.__deviceFixture.clipboardFailure = false; });
        await copy.click();
        await guide.getByText('已复制', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.__deviceFixture.clipboard.at(-1)), "ss -ltnp 'sport = :8080'");
      }
      const tabs = await group.getByRole('button').all();
      topics += tabs.length || 1;
      for (const tab of tabs.length ? tabs : [null]) {
        if (tab) await tab.click();
        const codes = await guide.locator('code').allTextContents();
        assert.ok(codes.length >= 2 && codes.every(text => text.trim()), name);
        assert.equal(codes.length, await button('复制命令', guide).count());
        commands.push(...codes);
        assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1), name);
        if (codes[0].includes('IP_ADD_MEMBERSHIP')) {
          await page.setViewportSize({ width: 760, height: 560 });
          await button('复制命令', guide).first().click();
          assert.equal(await page.evaluate(() => window.__deviceFixture.clipboard.at(-1)), codes[0]);
          assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight > el.clientHeight));
          await page.screenshot({ path: path.join(out, 'multicast-small.png') });
          await page.setViewportSize({ width: 1280, height: 762 });
        }
      }
      if (name === '网络调试助手') {
        const pending = page.waitForEvent('download');
        await button('导出全部速查表', guide).click();
        const download = await pending;
        assert.equal(download.suggestedFilename(), '云依助手-Linux命令速查.html');
        file = path.join(out, download.suggestedFilename());
        await download.saveAs(file);
        await button('入门演示', dialog).click();
        await button('播放演示', dialog).waitFor();
        assert.equal(await button('UDP 组播', dialog).getAttribute('aria-pressed'), 'true');
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.ok(await button('依依课堂').evaluate(el => el === document.activeElement), name + ' restore focus');
      if (name === '网络调试助手') assert.equal(await page.getByLabel('报文内容', { exact: true }).inputValue(), draft);
      await button('← 返回工具列表').click();
    }
    assert.ok(!fs.readFileSync(file, 'utf8').includes(draft));
    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false, viewport: { width: 640, height: 700 } });
    const reference = await offline.newPage();
    await reference.goto(pathToFileURL(file).href);
    assert.equal(await reference.locator('script, [src], link, a:not([href^="#"])').count(), 0);
    assert.deepEqual((await reference.locator('section h2').allTextContents()).sort(), names.sort());
    assert.deepEqual((await reference.locator('code').allTextContents()).sort(), commands.sort());
    assert.equal(await reference.locator('article').count(), topics);
    await reference.getByRole('link', { name: '端口管理' }).click();
    assert.ok(reference.url().endsWith('#port-manager'));
    assert.deepEqual(errors, []);
    console.log('PASS:', names.length, 'tools,', topics, 'topics,', commands.length, 'commands, local HTML roundtrip, copy, drafts, demo pause and focus.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
