/** Desktop workspaces only: isolated browser storage, mock native bridge, no messages sent. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');
const { UDP_HEX } = require('./packet-fixture.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const context = await browser.newContext({ viewport: desktop });
    await addFixture(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5500);
    const output = path.resolve(__dirname, '../artifacts/ask-width');
    fs.mkdirSync(output, { recursive: true });
    const shot = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
    const ui = (role, name) => page.getByRole(role, { name, exact: true });
    const click = name => ui('button', name).click();
    const separator = ui('separator', '调整问依依宽度');
    const chat = page.locator('section[aria-label="问依依对话"]');
    const draft = chat.getByLabel('向依依提问');
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const width = async () => {
      await settle();
      return chat.evaluate(el => el.getBoundingClientRect().width);
    };
    const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1,
      label + ': expected ' + expected + 'px, got ' + actual + 'px');
    const fits = async label => {
      const sizes = await chat.evaluate(el => [el.closest('main'), el].map(area => ({
        width: area.clientWidth, scroll: area.scrollWidth, right: area.getBoundingClientRect().right,
      })));
      for (const size of sizes) {
        assert.ok(size.width > 0 && size.scroll <= size.width + 1 && size.right <= page.viewportSize().width + 1,
          label + ': horizontal overflow ' + JSON.stringify(size));
      }
    };
    const home = async () => {
      // The injected desktop startup state initially selects the network category.
      await ui('heading', 'MQTT 调试助手').waitFor();
      await page.getByRole('button', { name: /^工具首页/ }).click();
      await ui('heading', 'UUID 生成器').waitFor();
    };
    const open = async name => {
      const card = page.getByRole('article').filter({ has: ui('heading', name) });
      await card.getByRole('button', { name: '打开', exact: true }).click();
      await click('问依依');
      await draft.waitFor();
      await separator.waitFor();
    };
    const back = async () => {
      await click('收起问依依');
      await separator.waitFor({ state: 'hidden' });
      await click('← 返回工具列表');
    };
    const dragLeft = async distance => {
      const box = await separator.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, 'visible draggable handle');
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - distance, y, { steps: 4 });
      await page.mouse.up();
      return width();
    };
    const noMessages = async () => assert.equal(await page.evaluate(() =>
      window.__deviceFixture.requests.filter(request => request.type === 'ask.chat').length), 0);

    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
    await home();
    const catalog = await page.getByRole('article').locator('h3').allTextContents();
    assert.equal(catalog.length, 22);
    assert.ok(catalog.includes('长截图'));
    const names = catalog.filter(name => name !== '长截图'); // the capture surface has no AI context
    assert.equal(names.length, 21);
    const innerChecks = [];
    for (const name of names) {
      await open(name);
      const initial = await width();
      const moved = await dragLeft(42);
      assert.ok(moved >= initial + 20, name + ': drag must widen chat (' + initial + ' → ' + moved + ')');
      await fits(name + ' drag');
      await separator.dblclick();
      near(await width(), initial, name + ' reset');
      await separator.press('ArrowLeft');
      near(await width(), initial + 16, name + ' keyboard enlargement');
      await separator.press('ArrowRight');
      near(await width(), initial, name + ' keyboard reduction');
      await separator.press('End');
      const max = await width();
      assert.ok(max >= moved - 1, name + ': End reaches widest chat');
      await separator.press('ArrowLeft');
      near(await width(), max, name + ' maximum clamp');
      await fits(name + ' maximum');
      await separator.press('Home');
      const min = await width();
      assert.ok(min <= initial + 1 && min < max, name + ': Home reaches narrowest chat');
      await separator.press('ArrowRight');
      near(await width(), min, name + ' minimum clamp');
      await fits(name + ' minimum');
      await separator.dblclick();
      near(await width(), initial, name + ' final reset');
      await click('收起问依依');
      if (name === '十六进制报文分析器') {
        const input = ui('textbox', '十六进制报文');
        await input.fill(UDP_HEX);
        await input.press('Control+Enter');
        await page.getByTestId('packet-layer-panel').waitFor();
      }
      if (name === '图片转换器') {
        const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
        await page.locator('input[type=file][accept*="image/gif"]').setInputFiles({
          name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
        });
        await page.getByTestId('image-controls').waitFor();
      }
      const inner = page.locator('[data-divider]:not([data-divider="ask"]):visible');
      await settle(); // Reflow after the chat yields space to the serial controls or packet layers.
      if (await inner.count()) {
        innerChecks.push(name);
        const panes = () => inner.evaluate(el => {
          const left = el.previousElementSibling.getBoundingClientRect();
          const right = el.nextElementSibling.getBoundingClientRect();
          return [left.width, right.width, right.right, el.parentElement.getBoundingClientRect().right];
        });
        const before = await panes();
        await inner.press('ArrowRight');
        await settle();
        const after = await panes();
        near(after[0], before[0] + 16, name + ' left pane grows');
        near(after[1], before[1] - 16, name + ' right pane shrinks');
        near(after[2], after[3], name + ' consumes available width');
        await inner.press('End');
        await settle();
        const end = await panes();
        assert.ok(end[1] >= 200 && end[2] <= end[3] + 1, name + ' keeps both panes visible');
        await inner.dblclick();
        await settle();
        near((await panes())[0], before[0], name + ' inner reset');
      }
      await click('← 返回工具列表');
    }
    assert.ok(innerChecks.includes('定位与坐标转换'), 'coordinate input and output panes are resizable');
    assert.equal(innerChecks.length, 15, 'all two-column workspaces except the unopened database: ' + innerChecks);

    await open('UUID 生成器');
    const initial = await width();
    const note = '本机模拟草稿，仅用于检查分栏';
    await draft.fill(note);
    const saved = await dragLeft(100);
    near(saved, initial + 100, 'UUID pointer tracks the entire drag');
    await shot('uuid-drag');
    await click('收起问依依');
    await click('问依依');
    near(await width(), saved, 'reopening chat');
    assert.equal(await draft.inputValue(), note);
    await back();
    await open('JSON 格式化');
    near(await width(), saved, 'another tool shares the width');
    assert.equal(await draft.inputValue(), '', 'another tool never shares a draft');
    await back();
    await open('UUID 生成器');
    assert.equal(await draft.inputValue(), note, 'returning to the original tool preserves its draft');
    await click('放大对话');
    await separator.waitFor({ state: 'hidden' });
    assert.ok(await width() > saved);
    await click('返回并排');
    near(await width(), saved, 'restoring split view');
    await page.setViewportSize({ width: 760, height: 600 });
    await separator.waitFor({ state: 'hidden' });
    await draft.waitFor();
    await settle();
    await fits('small window');
    await page.setViewportSize({ width: 1920, height: 1040 });
    await separator.waitFor();
    near(await width(), saved, 'wide window restores preferred pixel width');
    await fits('wide window');
    assert.equal(await draft.inputValue(), note);
    await shot('uuid-wide');
    await page.setViewportSize(desktop);
    near(await width(), saved, 'returning to default window');
    await noMessages();
    await page.reload();
    await home();
    await open('UUID 生成器');
    near(await width(), saved, 'width survives reload');
    assert.equal(await draft.inputValue(), '', 'private drafts stay in memory, unlike the width preference');
    await separator.dblclick();
    near(await width(), initial, 'reset after reload');
    await back();
    await page.setViewportSize({width:1920,height:900});
    await open('串口调试助手');
    const serial = page.locator('[data-divider="serial"]');
    await serial.press('End');
    await separator.press('End');
    for (const w of [1460, 1280, 760, 1920]) {
      await page.setViewportSize({width:w,height:762});
      await settle();
      await fits('serial after resizing both dividers ' + w);
      const log = page.getByTestId('serial-log-panel');
      if (w !== 760) assert.ok((await log.boundingBox()).width >= 340, 'serial log retains space');
    }
    await noMessages();
    assert.deepEqual(errors, []);
    console.log('PASS: all 21 chat dividers, pointer and keyboard limits, reset, shared width, draft isolation, compact/full layouts and reload. No model calls.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
