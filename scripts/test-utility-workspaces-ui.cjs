/** Isolated utility-workspace UI regression. A synthetic host uses known Node fixtures;
 * no application profile, real clipboard, or native file/system operation is touched. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

function syntheticTool(request) {
  const input = String(request.input ?? '');
  const bytes = Buffer.from(input, 'utf8');
  const decodeUtf8 = (value) => new TextDecoder('utf-8', { fatal: true }).decode(value);
  if (request.toolId === 'base64') {
    if (request.operation === 'encode') {
      let encoded = bytes.toString(request.urlSafe ? 'base64url' : 'base64');
      if (request.urlSafe && request.padded !== false) encoded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=');
      return request.padded === false ? encoded.replace(/=+$/, '') : encoded;
    }
    const compact = input.replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(compact) || compact.replace(/=+$/, '').length % 4 === 1) throw new Error('Base64 格式错误。');
    return decodeUtf8(Buffer.from(compact, 'base64'));
  }
  if (request.toolId === 'hex') {
    if (request.operation === 'encode') return bytes.toString('hex');
    const compact = input.replace(/^0x/i, '').replace(/[\s_]/g, '');
    if (!/^(?:[0-9a-f]{2})*$/i.test(compact)) throw new Error('Hex 内容格式不正确。');
    return decodeUtf8(Buffer.from(compact, 'hex'));
  }
  if (request.toolId === 'url-encode') {
    return request.operation === 'decode' ? decodeURIComponent(input.replace(/\+/g, ' '))
      : request.operation === 'encode-url' ? encodeURI(input) : encodeURIComponent(input);
  }
  if (request.toolId === 'hash') return crypto.createHash(request.operation).update(bytes).digest('hex');
  if (request.toolId === 'timestamp') {
    if (!/^-?\d+$/.test(input.trim())) throw new Error('时间戳必须是整数。');
    const milliseconds = Number(input) * (request.operation === 'seconds' ? 1000 : 1);
    if (!Number.isFinite(milliseconds) || Number.isNaN(new Date(milliseconds).getTime())) throw new Error('时间戳超出支持范围。');
    return new Date(milliseconds).toISOString();
  }
  throw new Error(`Unsupported synthetic operation: ${request.toolId}/${request.operation}`);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.exposeBinding('__syntheticUtilityTool', (_source, request) => syntheticTool(request));
  await context.addInitScript(() => {
    const listeners = new Set();
    const state = window.__utilityFixture = { requests: [], clipboard: [], clipboardFails: false, readDelay: 0, pendingReads: 0, delay: 60, failNext: '' };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value) => { if (state.clipboardFails) throw new Error('Synthetic clipboard denied'); state.clipboard.push(String(value)); },
      readText: async () => {
        const value = state.clipboard.at(-1) || '';
        state.pendingReads += 1;
        try { if (state.readDelay) await new Promise((resolve) => setTimeout(resolve, state.readDelay)); return value; }
        finally { state.pendingReads -= 1; }
      },
    } });
    if (!window.chrome) window.chrome = {};
    window.chrome.webview = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
      postMessage: (request) => {
        state.requests.push(request);
        if (request.type !== 'tool.execute') return;
        const failure = state.failNext; state.failNext = '';
        setTimeout(async () => {
          const payload = request.payload;
          try {
            if (failure) throw new Error(failure);
            const output = await window.__syntheticUtilityTool(payload);
            listeners.forEach((listener) => listener({ data: { type: 'tool.result', payload: { requestId: payload.requestId, output } } }));
          } catch (error) {
            listeners.forEach((listener) => listener({ data: { type: 'tool.error', payload: { requestId: payload.requestId, message: String(error.message || error) } } }));
          }
        }, state.delay);
      },
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const outputDirectory = path.resolve(__dirname, '../artifacts/utility-workspaces');
  fs.mkdirSync(outputDirectory, { recursive: true });
  const checks = [];
  const button = (name) => ['执行转换', '计算哈希', '处理 JSON', '转换时间'].includes(name)
    ? page.getByRole('button', { name: new RegExp(`^${name}(?:\\s*Ctrl Enter)?$`) })
    : name === '反向转换' ? page.getByRole('button', { name: /^反向转换/ })
      : page.getByRole('button', { name, exact: true });
  const mode = (name) => page.getByRole('tab', { name, exact: true });
  const header = () => page.locator('header[aria-label="工具详情导航"]:visible');
  const visible = (id) => page.locator(`[data-testid="${id}"]:visible`);
  const input = () => visible('codec-input');
  const output = () => visible('codec-output');
  const fixture = (values) => page.evaluate((values) => Object.assign(window.__utilityFixture, values), values);
  const countRequests = () => page.evaluate(() => window.__utilityFixture.requests.filter((request) => request.type === 'tool.execute').length);
  async function openTool(name) {
    if (await header().count()) await header().getByRole('button', { name: '← 返回工具列表', exact: true }).click();
    await page.getByRole('button', { name: /^工具首页/ }).click();
    const title = ['JSON 格式化', '文本比较', 'Base64'].includes(name) ? '文本处理' : name;
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await card.getByRole('button', { name: '打开', exact: true }).click();
    await header().getByRole('heading', { name: title, exact: true }).waitFor();
    if (name !== title) await mode(name).click();
  }
  async function textValue(locator) {
    return locator.evaluate((element) => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : element.textContent || '');
  }
  async function expectedOutput(expected) {
    await page.waitForFunction(({ expected }) => {
      const element = [...document.querySelectorAll('[data-testid="codec-output"]')].find(el => el.getClientRects().length);
      return element && (element instanceof HTMLTextAreaElement ? element.value : element.textContent) === expected;
    }, { expected });
  }
  async function verifyLayout(name, workspaceId) {
    const dimensions = await visible(workspaceId).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const main = element.closest('main');
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height,
        pageWidth: document.documentElement.scrollWidth, pageHeight: document.documentElement.scrollHeight,
        mainClientWidth: main?.clientWidth, mainScrollWidth: main?.scrollWidth,
        mainClientHeight: main?.clientHeight, mainScrollHeight: main?.scrollHeight };
    });
    const { width, height } = page.viewportSize();
    assert.ok(dimensions.right <= width + 1, `${name}: workspace fits viewport width ${width}`);
    assert.ok(dimensions.bottom <= height + 1, `${name}: workspace fits viewport height ${height}: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.mainScrollWidth <= dimensions.mainClientWidth + 1, `${name}: no main horizontal overflow at ${width}×${height}`);
    assert.ok(dimensions.mainScrollHeight <= dimensions.mainClientHeight + 1, `${name}: no outer vertical growth at ${width}×${height}`);
    const box = await header().boundingBox();
    assert.ok(box.y <= 13, `${name}: compact detail header`);
  }
  async function screenshot(name) {
    const { width, height } = page.viewportSize();
    await page.screenshot({ path: path.join(outputDirectory, `${name}-${width}x${height}.png`), fullPage: true });
  }
  async function runCodec(name = '执行转换') {
    await button(name).click();
    await page.waitForFunction(() => {
      const buttons = [...document.querySelectorAll('button')];
      const copy = buttons.find((element) => element.textContent.trim() === '复制结果' && element.getClientRects().length);
      return copy && !copy.disabled;
    });
  }
  async function visibleMessage(pattern, role = 'alert') {
    const message = page.getByRole(role).filter({ hasText: pattern });
    await message.first().waitFor();
    assert.ok(await message.first().isVisible(), `visible ${role}: ${pattern}`);
  }
  async function verifyCodecTools() {
    const unicode = '云依 A😀 +/?=\nsecond line';
    const codecs = [
      { name: 'Base64', encode: '编码', encoded: Buffer.from(unicode).toString('base64'), invalid: '!!!not-base64!!!' },
      { name: 'Hex 编解码', encode: '编码', encoded: Buffer.from(unicode).toString('hex').toUpperCase().match(/../g).join(' '), invalid: '0G1' },
      { name: 'URL 编解码', encode: '组件编码', encoded: encodeURIComponent(unicode), invalid: '%ZZ' },
    ];
    for (const tool of codecs) {
      await openTool(tool.name);
      await mode(tool.encode).click();
      await input().fill(unicode);
      const bytes = Buffer.byteLength(unicode, 'utf8');
      assert.match(await visible('codec-input-stats').innerText(), new RegExp(`\\b${bytes}\\b`), `${tool.name} counts UTF-8 bytes`);
      await runCodec(); await expectedOutput(tool.encoded);
      await button('反向转换').click(); await expectedOutput(unicode);
      await mode(tool.encode).click();
      assert.ok(await button('复制结果').isDisabled(), `${tool.name} switching mode invalidates prior result`);
      await mode('解码').click(); await input().fill(tool.invalid);
      await button('执行转换').click(); await visibleMessage(/格式|URI|encoding|Base64|Hex|malformed/i);
      assert.ok(await button('复制结果').isDisabled(), `${tool.name} error cannot copy prior result`);
      await mode(tool.encode).click(); await input().fill(''); await runCodec();
      assert.equal(await textValue(output()), '', `${tool.name} empty input returns empty string`);
      assert.equal(await button('复制结果').isDisabled(), false, `${tool.name} successful empty result remains copyable`);
      await verifyLayout(tool.name, 'codec-workspace');
      checks.push(`${tool.name} Unicode roundtrip / bytes / invalid input / empty result / stale copy`);
    }
    await openTool('Base64');
    await input().fill('云依😀');
    await page.getByRole('checkbox', { name: 'URL 安全', exact: true }).check();
    await page.getByRole('checkbox', { name: '保留补位', exact: true }).uncheck();
    await runCodec(); await expectedOutput(Buffer.from('云依😀').toString('base64url'));
    await fixture({ delay: 350 }); await input().fill('single operation');
    const before = await countRequests();
    await button('执行转换').evaluate((element) => { element.click(); element.click(); });
    await expectedOutput(Buffer.from('single operation').toString('base64url'));
    assert.equal(await countRequests(), before + 1, 'synchronous run lock rejects a double click');
    await fixture({ delay: 60, clipboardFails: true });
    await button('复制结果').click(); await visibleMessage(/复制失败|剪贴板/, 'status');
    await fixture({ clipboardFails: false }); await button('复制结果').click();
    assert.equal(await page.evaluate(() => window.__utilityFixture.clipboard.at(-1)), Buffer.from('single operation').toString('base64url'));
    await fixture({ failNext: '模拟原生工具失败' }); await input().fill('native failure');
    await button('执行转换').click(); await visibleMessage(/模拟原生工具失败/);
    assert.ok(await button('复制结果').isDisabled());
    checks.push('Base64 options, synchronous duplicate guard, native failure, isolated clipboard failure/recovery');
    await fixture({ readDelay: 750, clipboard: ['迟到的剪贴板内容'] });
    await input().fill(''); await button('粘贴文本').click(); await button('清空输入').click();
    await page.waitForFunction(() => window.__utilityFixture.pendingReads === 0);
    assert.equal(await input().inputValue(), '', 'clearing an already-empty input cancels a pending clipboard read');
    await input().fill('A'); await button('粘贴文本').click();
    await input().fill('B'); await input().fill('A');
    await page.waitForFunction(() => window.__utilityFixture.pendingReads === 0);
    assert.equal(await input().inputValue(), 'A', 'A-to-B-to-A edits still invalidate an older clipboard read');
    await fixture({ readDelay: 0 });
    checks.push('Delayed clipboard read cancellation after clear-empty and A-B-A edits');

    await openTool('Hex 编解码'); await input().fill(unicode);
    await page.getByRole('checkbox', { name: '大写', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: '分隔字节', exact: true }).uncheck();
    await runCodec(); await expectedOutput(Buffer.from(unicode).toString('hex'));
    checks.push('Hex lowercase and unseparated output options');

    await openTool('URL 编解码');
    await mode('完整 URL 编码').click();
    const url = 'https://x.test/a+b?q=c+d&name=云依 世界#片段';
    await input().fill(url); await runCodec(); await expectedOutput(encodeURI(url));
    await button('反向转换').click(); await expectedOutput(url);
    const plusAsSpace = page.getByRole('checkbox', { name: '加号转空格', exact: true });
    assert.equal(await plusAsSpace.isChecked(), false, 'reversing a full URL preserves literal plus characters');
    await input().fill('a+b'); await runCodec(); await expectedOutput('a+b');
    await plusAsSpace.check(); assert.ok(await button('复制结果').isDisabled(), 'plus-decoding option change invalidates output');
    await runCodec(); await expectedOutput('a b');
    await mode('组件编码').click(); assert.ok(await button('复制结果').isDisabled(), 'switching from URL decode invalidates output');
    await runCodec(); await expectedOutput('a%2Bb');
    await mode('解码').click(); assert.ok(await button('复制结果').isDisabled(), 'switching to URL decode invalidates output');
    checks.push('URL component/full-URL encoding, literal-plus reverse roundtrip and plus-as-space decoding option');

    await openTool('哈希计算');
    for (const [operation, label] of [['sha256', 'SHA-256'], ['md5', 'MD5']]) {
      await mode(label).click(); await input().fill(unicode); await runCodec('计算哈希');
      await expectedOutput(crypto.createHash(operation).update(unicode).digest('hex'));
      await input().fill(''); await runCodec('计算哈希');
      await expectedOutput(crypto.createHash(operation).update('').digest('hex'));
    }
    const digest = crypto.createHash('md5').update('').digest('hex');
    await page.getByRole('textbox', { name: '期望哈希值', exact: true }).fill(digest.toUpperCase());
    await visibleMessage(/摘要一致/, 'status');
    await page.getByRole('textbox', { name: '期望哈希值', exact: true }).fill('0000');
    await visibleMessage(/摘要不一致/, 'status');
    checks.push('SHA-256 and MD5 known Unicode / empty digests');

    await openTool('JSON 格式化');
    const json = { name: '云依😀', enabled: true, values: [1, null, 'a\nb'] };
    await input().fill(JSON.stringify(json)); await mode('格式化').click(); await runCodec('处理 JSON');
    await expectedOutput(JSON.stringify(json, null, 2));
    await page.getByRole('combobox', { name: 'JSON 缩进', exact: true }).selectOption('4');
    assert.ok(await button('复制结果').isDisabled()); await runCodec('处理 JSON');
    await expectedOutput(JSON.stringify(json, null, 4));
    await mode('压缩').click(); assert.ok(await button('复制结果').isDisabled());
    await runCodec('处理 JSON'); await expectedOutput(JSON.stringify(json));
    await input().fill('{invalid:'); await button('处理 JSON').click(); await visibleMessage(/JSON|Unexpected|Expected|属性|解析/);
    assert.ok(await button('复制结果').isDisabled());
    await input().fill(''); await button('处理 JSON').click(); await visibleMessage(/JSON|输入|Unexpected|解析/);
    const longJson = Array.from({ length: 350 }, (_, index) => ({ index, text: `云依的合成测试数据 ${index} ${'long text '.repeat(6)}` }));
    await input().fill(JSON.stringify(longJson, null, 2)); await mode('格式化').click(); await runCodec('处理 JSON');
    const original = await input().boundingBox();
    const outputOriginal = await output().boundingBox();
    await input().evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await output().evaluate((element) => { element.scrollTop = element.scrollHeight; });
    assert.ok(await input().evaluate((element) => element.scrollTop > 0), 'long JSON input scrolls internally');
    assert.ok(await output().evaluate((element) => element.scrollTop > 0), 'long JSON output scrolls internally');
    assert.deepEqual(await input().boundingBox(), original, 'input scrolling does not shift the workspace');
    assert.deepEqual(await output().boundingBox(), outputOriginal, 'output scrolling does not shift the workspace');
    await verifyLayout('JSON 格式化', 'codec-workspace'); await screenshot('json-long');
    checks.push('JSON format/minify, invalid/empty errors, long input/output independent scroll');
  }
  async function verifyTextTabs() {
    await openTool('文本处理');
    assert.equal(await mode('JSON 格式化').getAttribute('aria-selected'), 'true');
    const json = '{"device": 42, "online": true}';
    await input().fill(json);
    await mode('压缩').click();
    await runCodec('处理 JSON');
    const minified = JSON.stringify(JSON.parse(json));
    await expectedOutput(minified);

    await mode('文本比较').click();
    const left = page.getByRole('textbox', { name: '原始文本', exact: true });
    const right = page.getByRole('textbox', { name: '修改后文本', exact: true });
    const changedOnly = page.getByRole('checkbox', { name: '只看差异', exact: true });
    await left.fill('status\nport=5000');
    await right.fill('status\nport=5001');
    await button('开始比较').click();
    await changedOnly.check();
    assert.equal(await page.locator('[data-kind="change"]:visible').count(), 1);

    // A pending native response belongs only to the tab that made the request.
    await mode('Base64').click();
    await mode('解码').click();
    const encoded = Buffer.from('云依-42').toString('base64');
    await input().fill(encoded);
    const before = await countRequests();
    await fixture({ delay: 350 });
    await button('执行转换').click();
    await mode('JSON 格式化').click();
    assert.equal(await input().inputValue(), json);
    assert.equal(await mode('压缩').getAttribute('aria-selected'), 'true');
    await expectedOutput(minified);
    await mode('Base64').click();
    await expectedOutput('云依-42');
    assert.equal(await input().inputValue(), encoded);
    assert.equal(await mode('解码').getAttribute('aria-selected'), 'true');
    await fixture({ delay: 60 });
    await mode('文本比较').click();
    assert.equal(await left.inputValue(), 'status\nport=5000');
    assert.equal(await right.inputValue(), 'status\nport=5001');
    assert.ok(await changedOnly.isChecked());
    assert.equal(await page.locator('[data-kind="change"]:visible').count(), 1);
    assert.ok(await button('复制差异').isEnabled());
    await mode('文本比较').press('End');
    assert.equal(await mode('Base64').getAttribute('aria-selected'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.equal(await mode('JSON 格式化').getAttribute('aria-selected'), 'true');
    assert.ok(await mode('JSON 格式化').evaluate(el => document.activeElement === el));
    assert.equal(await textValue(output()), minified);
    assert.equal(await countRequests(), before + 1, 'switching tabs never triggers a new conversion');
    checks.push('Text tabs preserve independent inputs, modes, results and pending Base64 conversion');
  }
  async function verifyTimestamp() {
    await openTool('时间戳');
    const timestamp = page.getByRole('textbox', { name: 'Unix 时间戳', exact: true });
    await timestamp.fill('0'); await button('秒（s）').click(); await button('转换时间').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="specialized-result"]')?.textContent.includes('1970-01-01'));
    await button('复制 UTC').click(); assert.match(await page.evaluate(() => window.__utilityFixture.clipboard.at(-1)), /^1970-01-01/);
    await timestamp.fill('1000'); assert.ok(!await button('复制 UTC').count() || await button('复制 UTC').isDisabled());
    await button('毫秒（ms）').click(); await button('转换时间').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="specialized-result"]')?.textContent.includes('00:00:01'));
    await timestamp.fill('not-a-timestamp'); await button('转换时间').click(); await visibleMessage(/时间戳|整数/);
    await timestamp.fill(''); await button('转换时间').click(); await visibleMessage(/时间戳|输入|整数/);
    await button('使用当前时间').click(); assert.match(await timestamp.inputValue(), /^\d+$/);
    await timestamp.fill('-1'); await button('毫秒（ms）').click(); await button('转换时间').click();
    await button('复制 Unix 秒').click(); assert.equal(await page.evaluate(() => window.__utilityFixture.clipboard.at(-1)), '-0.001');
    checks.push('Timestamp seconds/milliseconds epoch conversion, copy, invalid/empty input and current time');
  }
  async function verifyResponsive() {
    const tools = [['Base64', 'codec-workspace'], ['Hex 编解码', 'codec-workspace'], ['URL 编解码', 'codec-workspace'], ['JSON 格式化', 'codec-workspace'], ['哈希计算', 'codec-workspace'], ['时间戳', 'specialized-workspace']];
    for (const width of [1280, 1024, 760]) for (const height of [800, 600]) {
      await page.setViewportSize({ width, height });
      for (const [name, testId] of tools) {
        await openTool(name); await verifyLayout(name, testId);
        const actions = await visible(testId).getByRole('button').evaluateAll((elements) => elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { label: element.getAttribute('aria-label') || element.textContent.trim(), x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
        }));
        for (const action of actions.filter((item) => item.width > 0 && item.height > 0)) {
          assert.ok(action.x >= 0 && action.y >= 0 && action.right <= width + 1 && action.bottom <= height + 1,
            `${name} ${action.label} is fully inside ${width}×${height}: ${JSON.stringify(action)}`);
        }
        if (width === 1280 && height === 800 || width === 760 && height === 600) await screenshot(name);
      }
    }
    checks.push('6 workspaces × 6 viewport sizes: fixed workspace, compact headers, no outer overflow');
  }
  try {
    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:3002/?mode=dashboard');
    await verifyCodecTools();
    await verifyTextTabs();
    await verifyTimestamp();
    await verifyResponsive();
    assert.deepEqual(errors, [], 'no uncaught browser errors');
    console.log(`PASS: ${checks.join('; ')}`);
    console.log(`Screenshots: ${outputDirectory}`);
  } finally { await context.close(); await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
