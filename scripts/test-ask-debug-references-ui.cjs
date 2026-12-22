/** Desktop webview doubles only. No device, broker, socket or model is contacted. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

// Extend the shared fixture without replacing its MQTT, Modbus, ask or dashboard handlers.
function addNetworkReplies() {
  const bridge = window.chrome.webview;
  const { addEventListener, removeEventListener, postMessage } = bridge;
  const listeners = new Set();
  bridge.addEventListener = (type, fn) => { listeners.add(fn); addEventListener(type, fn); };
  bridge.removeEventListener = (type, fn) => { listeners.delete(fn); removeEventListener(type, fn); };
  const events = window.__deviceFixture.networkEvents = [];
  const snapshot = {
    mode: 'tcp-client', state: 'stopped', localHost: '127.0.0.1', localPort: 52123,
    remoteHost: '127.0.0.1', remotePort: 9000, peers: [], rxPackets: 0, rxBytes: 0, txPackets: 0, txBytes: 0,
  };
  bridge.postMessage = (request) => {
    postMessage(request);
    if (!request.type.startsWith('network.')) return;
    if (request.type === 'network.start') snapshot.state = 'connected';
    if (request.type === 'network.stop') snapshot.state = 'stopped';
    const result = request.type === 'network.interfaces'
      ? { interfaces: [{ name: 'Loopback', address: '127.0.0.1', index: 1, loopback: true }] }
      : { snapshot: { ...snapshot }, events: request.type === 'network.poll' ? events.splice(0) : [] };
    const data = { type: request.type + '.result', payload: { requestId: request.payload.requestId, ...result } };
    queueMicrotask(() => listeners.forEach((fn) => fn({ data })));
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1800, height: 960 } });
    // One init script guarantees the extension runs after the shared bridge is installed.
    await addFixture({ addInitScript: (init) => context.addInitScript({ content: `(${init})();(${addNetworkReplies})();` }) });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const field = (name) => page.getByLabel(name, { exact: true });
    const panel = page.locator('section[aria-label="问依依对话"]');
    const refs = panel.locator('details');
    const requests = (type) => page.evaluate((type) => window.__deviceFixture.requests
      .filter((request) => request.type === type).map((request) => request.payload), type);
    async function open(name) {
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
      await card.getByRole('button', { name: '打开', exact: true }).click();
      await button('问依依').click();
      await panel.waitFor();
      assert.equal(await refs.count(), 0, 'opening a tool never imports data or another tool’s references');
    }
    async function quote(name, expected) {
      const index = await refs.count();
      await button(name).click();
      const item = refs.nth(index);
      await item.waitFor({ state: 'attached' });
      const text = await item.textContent();
      assert.match(text, expected, name);
      return text;
    }
    async function preview(expected, excluded) {
      assert.equal((await requests('ask.chat')).length, 0);
      await field('向依依提问').fill('分析所选数据');
      await field('向依依提问').press('Control+Enter');
      const dialog = page.getByRole('dialog', { name: '确认发送给模型' });
      await dialog.waitFor();
      const text = await dialog.textContent();
      for (const pattern of expected) assert.match(text, pattern);
      assert.doesNotMatch(text, excluded);
      await button('返回编辑').click();
      assert.equal((await requests('ask.chat')).length, 0, 'references and preview do not send a chat request');
    }
    async function back() {
      await button('收起问依依').click();
      await button('← 返回工具列表').click();
    }

    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18768/?mode=dashboard');
    await open('网络调试助手');
    assert.ok(await button('引用最近接收').isDisabled());
    assert.ok(await button('引用最近发送').isDisabled());
    await field('报文内容').fill('net-draft-original');
    await quote('引用发送草稿', /net-draft-original/);
    await field('报文内容').fill('net-draft-edited');
    await field('发送网卡').selectOption('127.0.0.1');
    await button('连接服务').click();
    await page.evaluate(() => {
      const f = window.__deviceFixture;
      for (const [kind, dataHex] of [['received', '4f4c44'], ['sent', '54582d31'], ['received', '52582d31'], ['system', '']]) {
        f.networkEvents.push({ id: ++f.sequence, timestamp: Date.now(), kind, dataHex, byteLength: dataHex.length / 2,
          peerLabel: 'private-peer', message: 'private-status' });
      }
    });
    const log = page.getByRole('log', { name: '网络收发记录' });
    await log.getByText('RX-1', { exact: true }).waitFor();
    await quote('引用最近接收', /RX-1/);
    await quote('引用最近发送', /TX-1/);
    await button('清空').click();
    assert.ok(await button('引用最近接收').isDisabled());
    await preview([/net-draft-original/, /RX-1/, /TX-1/], /net-draft-edited|OLD|private-peer|private-status|127\.0\.0\.1/);
    assert.equal((await requests('network.send')).length, 0);
    await back();

    await open('MQTT 调试助手');
    assert.ok(await button('引用选中消息').isDisabled());
    await field('MQTT Broker 地址').fill('broker-private.invalid');
    await field('MQTT 客户端 ID').fill('client-private');
    await page.getByRole('button', { name: /认证与 TLS/ }).click();
    await field('用户名').fill('user-private');
    await field('密码').fill('password-private');
    await field('MQTT 发布主题').fill('fixture/command');
    await field('MQTT 发布内容').fill('mqtt-draft-original');
    const draft = await quote('引用发布草稿', /mqtt-draft-original/);
    const secrets = /broker-private|client-private|user-private|password-private/;
    assert.doesNotMatch(draft, secrets, 'even before connection the draft excludes credentials');
    await field('MQTT 发布内容').fill('mqtt-draft-edited');
    await button('连接 Broker').click();
    await button('断开连接').waitFor();
    assert.equal((await requests('mqtt.start'))[0].password, 'password-private');
    await page.evaluate(() => {
      const f = window.__deviceFixture;
      for (const topic of ['fixture/chosen', 'fixture/unselected']) {
        f.mqttEvents.push({ id: ++f.sequence, timestamp: Date.now(), kind: 'message', topic, qos: 1, retain: true,
          payloadHex: '00ff0a', byteLength: 3 });
      }
    });
    const messages = page.getByRole('listbox', { name: 'MQTT 消息列表' });
    await messages.getByRole('option').filter({ hasText: 'fixture/chosen' }).click();
    await page.getByTestId('mqtt-detail').getByRole('button', { name: 'HEX', exact: true }).click();
    const selected = await quote('引用选中消息', /00 FF 0A/);
    assert.match(selected, /QoS 1 · Retain true/);
    await field('筛选 MQTT 消息').fill('unselected');
    assert.ok(await button('引用选中消息').isDisabled(), 'hidden selection is not replaced by the first match');
    await preview([/fixture\/chosen/, /00 FF 0A/, /fixture\/command/, /mqtt-draft-original/],
      /broker-private|client-private|user-private|password-private|unselected|mqtt-draft-edited|net-draft-original/);
    assert.equal((await requests('mqtt.publish')).length, 0);
    await back();

    await open('Modbus 调试助手');
    assert.ok(await button('引用筛选结果').isDisabled());
    assert.ok(await button('引用最新报文').isDisabled());
    await button('连接设备').click();
    await button('断开连接').waitFor();
    await button('读取').click();
    await page.getByTestId('modbus-data').locator('tbody tr').nth(7).waitFor();
    await field('寄存器数据显示').selectOption('signed');
    await field('筛选 Modbus 数据').fill('40002');
    await quote('引用筛选结果', /40002\s+0xFFFF\s+-1/);
    await quote('引用最新报文', /00 01 00 00 00 06 01 03 00 00 00 08/);
    await field('筛选 Modbus 数据').fill('no-such-value');
    assert.ok(await button('引用筛选结果').isDisabled());
    await preview([/FC 03/, /40002\s+0xFFFF\s+-1/, /Modbus TX/], /40001|40003|127\.0\.0\.1|mqtt-draft-original/);
    assert.deepEqual((await requests('modbus.request')).map((request) => request.functionCode), [3]);
    assert.deepEqual(errors, []);
    console.log('PASS: network, MQTT and Modbus reference selection, snapshot isolation, privacy and preview-only actions.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
