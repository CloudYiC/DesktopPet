/** Exercise local field interpretation in the built desktop UI using synthetic data only. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 762 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.__copied = value; } },
    }));
    const out = path.resolve(__dirname, '../artifacts/packet-values');
    fs.mkdirSync(out, { recursive: true });
    const ui = (role, name) => page.getByRole(role, { name, exact: true });
    const button = name => ui('button', name);
    const cell = index => page.locator('[data-byte-index="' + index + '"]');
    const width = length => button('选择 ' + length + ' 字节');
    const value = label => button('复制' + label + ' 数值');
    const input = ui('textbox', '十六进制报文');
    const table = ui('table', '选区数值对照');
    async function open() {
      await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:3002/?mode=dashboard', { waitUntil: 'networkidle' });
      await button('网络协议').click();
      await page.getByRole('article').filter({ hasText: '十六进制报文分析器' }).getByRole('button', { name: '打开', exact: true }).click();
      await ui('combobox', '解析起点').selectOption('raw');
    }
    const prefix = 'AA 55 FE FF 00 00 20 C0 ';
    await open();
    // A seven-byte selection is valid; the four common widths are shortcuts, not limits.
    await input.fill('00 '.repeat(24) + '78 99 72 77 47 2A 5E 08');
    await input.press('Control+Enter');
    await cell(24).click();
    await cell(30).click({ modifiers: ['Shift'] });
    const footer = page.getByTestId('packet-byte-panel').locator('footer');
    assert.match(await footer.innerText(), /0x0018[\s\S]*0x001E[\s\S]*7 字节/);
    assert.equal(await value('大端 UInt56').innerText(), '33945714111752798');
    assert.equal(await value('小端 UInt56').innerText(), '26505134245845368');
    for (const length of [1, 2, 4, 8]) {
      assert.equal(await width(length).getAttribute('aria-pressed'), 'false');
      assert.ok(await width(length).isEnabled());
    }
    await button('复制选中字节').click();
    assert.equal(await page.evaluate(() => window.__copied), '78 99 72 77 47 2A 5E');
    await width(4).click();
    assert.equal(await width(4).getAttribute('aria-pressed'), 'true');
    assert.match(await footer.innerText(), /0x0018[\s\S]*0x001B[\s\S]*4 字节/);
    assert.equal(await value('大端 UInt56').count(), 0);
    assert.equal(await value('大端 Float').count(), 1);
    await input.fill('');
    assert.equal(await table.count(), 0);
    assert.equal(await cell(24).count(), 0);
    await input.fill(prefix + '00 00 00 00 00 88 66 40');
    await input.press('Control+Enter');
    await cell(2).click();
    await width(2).click();
    assert.equal(await value('小端 Int16').innerText(), '-2');
    assert.equal(await value('小端 UInt16').innerText(), '65534');
    assert.equal(await value('大端 Int16').innerText(), '-257');
    await cell(4).click();
    await cell(7).click({ modifiers: ['Shift'] });
    assert.equal(await value('小端 Float').innerText(), '-2.5');
    await cell(15).click();
    assert.ok(await width(2).isDisabled());
    await cell(8).click();
    await width(8).click();
    assert.equal(await value('小端 Double').innerText(), '180.25');
    for (const [w, h] of [[1280, 762], [1008, 610], [1920, 1040]]) {
      await page.setViewportSize({ width: w, height: h });
      await width(8).click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1));
      assert.ok(await value('小端 Double').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1),
        'selected floating point reading should be visible without a manual page scroll');
      await page.screenshot({ path: path.join(out, 'numbers-' + w + '.png') });
    }
    await value('小端 Double').click();
    assert.equal(await page.evaluate(() => window.__copied), '180.25');
    await button('保存为字段').click();
    assert.equal(await ui('textbox', '字段起始偏移').inputValue(), '8');
    const length = ui('textbox', '字段长度');
    assert.equal(await length.inputValue(), '8');
    await ui('textbox', '字段名称').fill('示例角度');
    await ui('combobox', '字段解释方式').selectOption('float64');
    await ui('combobox', '字段字节序').selectOption('little');
    assert.equal(await page.locator('output').innerText(), '180.25');
    await length.fill('4');
    await button('保存字段').click();
    await page.getByText('Double（双精度）必须为 8 字节。', { exact: true }).waitFor();
    await length.fill('8');
    await button('保存字段').click();
    await ui('tab', '自定义字段 (1)').waitFor();
    await open();
    await input.fill(prefix + '00 00 00 00 00 80 56 40');
    await input.press('Control+Enter');
    await cell(15).waitFor();
    await ui('tab', '自定义字段 (1)').click();
    assert.match(await ui('tabpanel', '自定义字段 (1)').innerText(), /示例角度[\s\S]*90/);
    await cell(0).click();
    await cell(9).click({ modifiers: ['Shift'] });
    assert.equal(await table.count(), 0);
    await width(8).click();
    await table.waitFor();
    await input.fill('FF FF FF FF FF FF FF FF');
    assert.equal(await table.count(), 0, 'edited input must not show earlier numeric results');
    await input.press('Control+Enter');
    await cell(0).click();
    await width(8).click();
    assert.equal(await value('大端 UInt64').innerText(), '18446744073709551615');
    assert.equal(await value('小端 Int64').innerText(), '-1');
    assert.deepEqual(errors, []);
    console.log('PASS: byte selection, endian and signed values, Float/Double, copy, field validation and reuse, bounds, pending input and exact 64-bit results.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
