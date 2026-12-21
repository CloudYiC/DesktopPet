/** UI integration only. No serial hardware, real model, credentials or external requests. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  const context = await browser.newContext({ viewport: { width: 1280, height: 762 } });
  await addFixture(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const requests = type => page.evaluate(t => window.__deviceFixture.requests.filter(r => r.type === t), type);
  const rows = page.locator('[aria-label="串口收发记录"] code[data-direction]');
  const select = (i, start, j, end) => rows.evaluateAll((nodes, [i, start, j, end]) => {
    const range = document.createRange();
    range.setStart(nodes[i].firstChild, start); range.setEnd(nodes[j].firstChild, end);
    const s = getSelection(); s.removeAllRanges(); s.addRange(range);
  }, [i, start, j, end]);
  const queue = data => page.evaluate(events => {
    const f = window.__deviceFixture;
    for (const [kind, dataHex] of events) {
      f.serialEvents.push({ id: ++f.sequence, kind, dataHex, timestamp: Date.now(), byteLength: dataHex.length / 2, message: '' });
      f.serial.rxBytes += kind === 'rx' ? dataHex.length / 2 : 0;
    }
  }, data);
  const chat = page.getByLabel('问依依对话', { exact: true });
  const panel = page.getByTestId('serial-log-panel');
  const controls = page.getByTestId('serial-controls');
  const editor = page.getByLabel('串口发送内容');
  try {
    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18768/?mode=dashboard');
    await page.getByRole('article').filter({ hasText: '串口调试助手' }).getByRole('button', { name: '打开', exact: true }).click();
    await click('打开串口');
    await page.getByRole('button', { name: '关闭串口' }).waitFor();
    const stops = (await requests('serial.stop')).length;
    assert.equal(await chat.isVisible(), false);
    assert.equal((await requests('ask.get')).length, 0, 'collapsed assistant needs no requests');
    await queue([['rx', '414243'], ['rx', '444546'], ['tx', '47']]);
    await rows.nth(2).waitFor();
    await click('暂停显示');
    await queue([['rx', '4849']]);
    await panel.getByText(/RX 8 B/).waitFor();
    assert.equal(await rows.count(), 3, 'paused screen remains stable while the receiver continues');
    await select(1, 1, 2, 1);
    await click('引用到问依依');
    await panel.getByText(/请分开引用/).waitFor();
    assert.equal(await chat.isVisible(), false, 'mixed directions are rejected');
    await select(0, 1, 1, 2);
    await click('引用到问依依');
    await chat.locator('summary').filter({ hasText: 'RX · 文本 · 4 字符' }).waitFor();
    await click('收起问依依');
    await panel.getByRole('button', { name: 'HEX', exact: true }).click();
    await select(0, 1, 1, 5);
    await click('引用到问依依');
    await panel.getByText(/请完整选中/).waitFor();
    await select(0, 3, 1, 5);
    await click('引用到问依依');
    await chat.locator('summary').filter({ hasText: 'RX · HEX · 4 B' }).waitFor();
    await click('恢复显示');
    await rows.nth(3).waitFor();
    assert.equal(await rows.nth(3).textContent(), '48 49');
    await click('放大对话');
    assert.equal(await panel.isVisible(), false);
    await click('返回并排');
    for (const width of [1920, 1280, 760]) {
      await page.setViewportSize({ width, height: 762 });
      assert.equal(await controls.isVisible(), width === 1920, 'only wide screens keep the controls column');
      assert.equal(await panel.isVisible(), width !== 760, 'small windows dedicate the workspace to chat');
      assert.ok(await chat.evaluate(el => el.clientHeight > 260 && el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await page.getByRole('main').last().evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    await page.setViewportSize({ width: 1280, height: 762 });
    const input = page.getByLabel('向依依提问');
    await input.fill('请给出测试指令');
    await input.press('Control+Enter');
    const review = page.getByRole('dialog', { name: '确认发送给模型' });
    await review.waitFor();
    assert.equal((await requests('ask.chat')).length, 0);
    assert.equal((await requests('serial.send')).length, 0, 'chat shortcut never transmits to COM');
    assert.match(await review.innerText(), /BCDE/);
    assert.match(await review.innerText(), /42 43 44 45/);
    await click('确认发送');
    await click('填入发送区');
    assert.equal((await requests('ask.chat')).length, 1);
    const message = (await requests('ask.chat'))[0].payload.messages[0].text;
    assert.doesNotMatch(message, /48 49|41 42|45 46|COM3|TX/);
    await click('填入草稿');
    assert.equal(await editor.inputValue(), 'PING');
    assert.equal((await requests('serial.send')).length, 0);
    assert.ok(await page.getByLabel('循环发送', { exact: true }).isDisabled());
    await editor.press('Control+Enter');
    const approval = page.getByRole('dialog', { name: '确认发送到串口？' });
    await approval.waitFor();
    assert.match(await approval.innerText(), /COM3/);
    assert.match(await approval.innerText(), /50 49 4E 47/);
    await click('取消');
    await editor.fill('OK');
    await page.getByLabel('串口行尾', { exact: true }).selectOption('crlf');
    await editor.press('Control+Enter');
    assert.match(await approval.innerText(), /4F 4B 0D 0A/);
    assert.equal((await requests('serial.send')).length, 0);
    await click('确认发送一次');
    assert.deepEqual((await requests('serial.send')).map(r => r.payload.dataHex), ['4f4b0d0a']);
    await page.getByRole('button', { name: /^核对发送/ }).click();
    await approval.waitFor();
    await page.evaluate(() => { window.__deviceFixture.serial.state = 'stopped'; });
    await approval.waitFor({ state: 'hidden' });
    assert.equal((await requests('serial.send')).length, 1);
    assert.equal((await requests('serial.stop')).length, stops, 'chat never unmounts the active serial tool');
    assert.deepEqual(errors, []);
    console.log('PASS: serial frozen display, cross-read privacy, responsive chat, preview, command review and disconnect. All device and model calls synthetic.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
