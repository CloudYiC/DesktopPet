/** Isolated WebView bridge only. The synthetic COM3, bytes, counters and errors never touch a device. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const context = await browser.newContext({ viewport: desktop });
    await addFixture(context);
    const page = await context.newPage();
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const out = path.resolve(__dirname, '../artifacts/serial-upgrade');
    fs.mkdirSync(out, { recursive: true });
    const shot = name => page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const field = name => page.getByLabel(name, { exact: true });
    const controls = page.getByTestId('serial-controls');
    const sendArea = page.getByRole('region', { name: '串口发送数据' });
    const panel = page.getByTestId('serial-log-panel');
    const log = page.getByRole('log', { name: '串口收发记录' });
    const rx = log.locator('code[data-direction="rx"]');
    const rxHex = async () => (await rx.allTextContents()).map(t => t.replace(/\s/g, '').toLowerCase());
    const requests = type => page.evaluate(t => window.__deviceFixture.requests.filter(r => r.type === t), type);
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const fits = async label => {
      await settle();
      for (const area of [page.getByRole('main').last(), controls, panel, log]) {
        const overflow = await area.evaluate(el => el.scrollWidth - el.clientWidth);
        assert.ok(overflow <= 1, label + ': unexpected horizontal overflow of ' + overflow + ' px');
      }
    };
    const queue = async (...parts) => {
      await page.evaluate(parts => {
        const f = window.__deviceFixture;
        for (const hex of parts) {
          const gap = hex === null;
          const size = gap ? 0 : hex.length / 2;
          f.serial.rxBytes += size;
          f.serialEvents.push({ id: ++f.sequence, kind: gap ? 'status' : 'rx', timestamp: Date.now(),
            streamGap: gap, dataHex: hex || '', byteLength: size, message: gap ? '模拟断流' : '' });
        }
      }, parts);
      // Wait for the next native poll and the renderer to commit even when no complete frame exists yet.
      await page.waitForFunction(() => !window.__deviceFixture.serialEvents.length);
      await settle();
    };
    const openRules = async mode => {
      await button('接收分帧').click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel('分帧方式', { exact: true }).selectOption(mode);
      return dialog;
    };
    const apply = async dialog => {
      await button('应用分帧', dialog).click();
      await dialog.waitFor({ state: 'hidden' });
    };

    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
    await button('打开', page.getByRole('article').filter({ hasText: '串口调试助手' })).click();
    await field('串口').selectOption('COM3');
    const wiring = controls.locator('summary').filter({ hasText: '接线与引脚' });
    assert.equal(await controls.locator('details table').count(), 0, 'generic mode assumes no wiring standard');
    await fits('default');
    await shot('default');
    const duplex = field('双工模式'), direction = field('收发方向'), flow = field('流控');
    for (const port of ['RS-232', 'RS-422', 'RS-485']) {
      await button(port).click();
      await wiring.click();
      await controls.getByRole('table', { name: new RegExp(port) }).waitFor();
      assert.equal(await controls.locator('details tbody tr').count(), port === 'RS-232' ? 3 : port === 'RS-422' ? 4 : 2);
      await wiring.click();
      if (port !== 'RS-485') assert.equal(await duplex.isVisible(), false);
    }
    assert.equal(await duplex.inputValue(), 'half');
    assert.equal(await direction.inputValue(), 'auto');
    await direction.selectOption('rtsLow');
    assert.equal(await flow.isDisabled(), true);
    assert.equal(await flow.inputValue(), '0');
    await duplex.selectOption('full');
    if (await direction.isVisible()) assert.equal(await direction.inputValue(), 'auto');
    await wiring.click();
    await controls.getByRole('table', { name: /RS-485.*四线全双工/ }).waitFor();
    await wiring.click();
    await duplex.selectOption('half');
    await direction.selectOption('rtsHigh');
    await button('通用串口').click();
    assert.equal(await direction.isVisible(), false);
    assert.equal(await flow.isEnabled(), true);
    await button('RS-485').click();
    await duplex.selectOption('half');
    await direction.selectOption('rtsHigh');
    assert.equal((await requests('serial.start')).length, 0, 'changing interface never opens a port');
    await button('打开串口').click();
    await button('关闭串口').waitFor();
    const start = (await requests('serial.start')).at(-1).payload;
    assert.deepEqual([start.interfaceType, start.direction, start.flowControl], ['rs485', 'rtsHigh', 0]);
    for (const item of [direction, duplex, flow, button('通用串口'), button('RS-232'), button('RS-422')]) {
      assert.equal(await item.isDisabled(), true, 'open serial connection locks the interface');
    }
    await fits('RS-485');
    await shot('rs485');

    const txCrc = field('追加 CRC-16/MODBUS');
    const editor = field('串口发送内容');
    const send = sendArea.getByRole('button', { name: /^发送/ });
    const good = '01030000000ac5cd';
    await button('HEX', sendArea).click();
    await editor.fill('01 03 00 00 00 0A');
    assert.equal(await txCrc.isChecked(), false);
    await txCrc.check();
    await send.click();
    await page.waitForFunction(() => window.__deviceFixture.requests.some(r => r.type === 'serial.send'));
    assert.deepEqual((await requests('serial.send')).map(r => r.payload.dataHex), [good]);
    await button('文本', sendArea).click();
    await button('HEX', sendArea).click();
    assert.equal(await txCrc.isChecked(), false, 'switching send modes clears CRC');
    await txCrc.check();
    await editor.fill('00'.repeat(65534));
    assert.equal(await send.isEnabled(), true, '65534 payload + two CRC bytes fit');
    await editor.fill('00'.repeat(65535));
    assert.equal(await send.isDisabled(), true, 'CRC counts toward the 64 KiB limit');
    await editor.press('Control+Enter');
    assert.equal((await requests('serial.send')).length, 1);
    await editor.fill('01 03 00 00 00 0A');

    await button('HEX', panel).click();
    const fixed = await openRules('fixed');
    await field('固定帧长').fill('8');
    await field('接收 CRC-16/MODBUS 校验').check();
    await apply(fixed);
    await queue(good.slice(0, 6));
    assert.equal(await rx.count(), 0, 'a partial frame is not a standalone row');
    const damaged = '01030000000bc5cd';
    await queue(good.slice(6) + damaged + good);
    await rx.nth(2).waitFor();
    assert.deepEqual(await rxHex(), [good, damaged, good]);
    assert.equal(await log.locator('[data-crc="ok"]').count(), 2);
    assert.equal(await log.locator('[data-crc="bad"]').count(), 1);
    await page.evaluate(() => Object.assign(window.__deviceFixture.serial, {
      parityErrors: 11, frameErrors: 22, overrunErrors: 33, droppedEvents: 44,
    }));
    await button('通信统计').click();
    const stats = page.getByTestId('serial-statistics');
    for (const count of [11, 22, 33, 44]) await stats.filter({ hasText: String(count) }).waitFor();
    await fits('framed messages with statistics');
    await shot('frames');
    await page.setViewportSize({ width: 1008, height: 610 });
    await fits('scaled window');
    await page.setViewportSize(desktop);
    await button('通信统计').click();

    const clear = () => button('清空', panel).click();
    await queue('ffaabb');
    await clear();
    await queue(good);
    assert.deepEqual(await rxHex(), [good], 'clear breaks the previous partial frame');
    await queue('fefe');
    await queue(null, good);
    await log.locator('[data-partial="true"]').first().waitFor();
    assert.deepEqual(await rxHex(), [good, 'fefe', good], 'streamGap must retain the old tail separately');
    await clear();
    const delimiter = await openRules('delimiter');
    await field('帧尾 HEX').fill('0D 0A');
    await field('接收 CRC-16/MODBUS 校验').uncheck();
    await apply(delimiter);
    await queue('410d');
    assert.equal(await rx.count(), 0);
    await queue('0a42430d0a');
    assert.deepEqual(await rxHex(), ['410d0a', '42430d0a']);
    await queue('420d');
    await apply(await openRules('raw'));
    await log.locator('[data-partial="true"] code[data-direction="rx"]').filter({ hasText: '42 0D' }).waitFor();
    await clear();
    await queue('41', '420d0a');
    assert.deepEqual(await rxHex(), ['41', '420d0a'], 'raw mode retains native chunk boundaries');
    await button('关闭串口').click();
    await button('打开串口').waitFor();
    assert.equal((await requests('serial.send')).length, 1, 'framing and statistics never send extra bytes');
    assert.equal((await requests('ask.chat')).length, 0);
    assert.deepEqual(errors, []);
    console.log('PASS: serial interface lock, RS-485 direction, CRC limits, split/coalesced frames, clear, gaps and errors. Synthetic COM only.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
