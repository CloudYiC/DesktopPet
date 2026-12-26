/** Synthetic WebView regressions only. No real adapter, shell, registry, UAC or network configuration. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

function installFixture() {
  const listeners = new Set();
  const emit = (type, payload) => listeners.forEach(listener => listener({ data: { type, payload: structuredClone(payload) } }));
  const state = {
    reminders: [], now: Date.now(), petName: '可爱依依', soundEnabled: false, speechEnabled: false, characters: [],
    activeCharacterId: 'builtin', workspaceTheme: 'warm', workspaceTextSize: 'comfortable',
    openLastView: true, lastDashboardView: 'toolbox', lastToolCategory: 'system',
  };
  const addr = address => ({ address, mask: '255.255.255.0', prefix: 24 });
  const card = (index, name, fields) => ({
    id: '{00000000-0000-4000-8000-' + String(index).padStart(12, '0') + '}', index, name,
    description: 'Synthetic Ethernet Controller', type: 'ethernet', virtual: false, connected: true,
    mac: '02-00-00-00-00-' + String(index).padStart(2, '0'), dhcp: false, ipv4: [], gateways: [], dns: [],
    savedIpv4: [], savedGateways: [], savedDns: [], dnsAutomatic: true, editable: true, readOnlyReason: '', ...fields,
  });
  const snapshot = {
    operatingSystem: 'Windows 11', osEdition: '专业版', osDisplayVersion: '24H2', osBuild: 26100, architecture: 'x64',
    computerName: 'SYNTHETIC-PC', userName: '测试用户', processorName: 'Synthetic CPU', physicalCores: 8, logicalProcessors: 16,
    totalMemoryBytes: 16 * 1024 ** 3, availableMemoryBytes: 9 * 1024 ** 3, memoryLoadPercent: 44,
    systemDrive: 'C:\\', systemDiskTotalBytes: 512 * 1024 ** 3, systemDiskFreeBytes: 268 * 1024 ** 3,
    manufacturer: 'Synthetic', model: 'Test', biosVersion: '1.0', biosDate: '2026-01-01', uptimeMilliseconds: 1200000,
    primaryNetworkAdapter: 'WLAN', primaryIpv4: '192.0.2.20', activeNetworkAdapters: 3, canConfigureIpv4: true,
    networkAdapters: [
      card(7, '设备调试口', { connected: false, savedIpv4: [addr('198.51.100.10')], savedGateways: ['198.51.100.1'],
        dnsAutomatic: false, savedDns: ['198.51.100.53'] }),
      card(11, 'WLAN', { type: 'wifi', description: 'Synthetic Wi-Fi 6', dhcp: true, ipv4: [addr('192.0.2.20')],
        gateways: ['192.0.2.1'], dns: ['192.0.2.53'] }),
      card(15, '虚拟交换机', { virtual: true, editable: false, ipv4: [addr('203.0.113.2')], readOnlyReason: '虚拟网卡仅供查看。' }),
      card(18, '多地址接口', { ipv4: [addr('203.0.113.8'), addr('203.0.113.9')] }),
    ],
  };
  const f = window.__nic = {
    state, snapshot, requests: [], failRead: false, failApply: false, pending: null,
    sync(patch) { Object.assign(state, patch); emit('state.sync', state); },
  };
  if (!window.chrome) window.chrome = {};
  window.chrome.webview = {
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
    postMessage(request) {
      f.requests.push(structuredClone(request));
      const { type, payload } = request;
      const reply = (data, error = false) => emit(type + (error ? '.error' : '.result'), { requestId: payload.requestId, ...data });
      if (type === 'app.ready' || type === 'settings.update') {
        setTimeout(() => f.sync(type === 'app.ready' ? {} : payload), 5);
      } else if (type === 'system.snapshot') {
        setTimeout(() => {
          if (f.failRead) { f.failRead = false; reply({ message: '模拟快照读取失败' }, true); }
          else reply({ snapshot });
        }, 25);
      } else if (type === 'system.ipv4.apply') {
        // Hold the request while the test verifies busy/focus handling. Only the synthetic fixture is changed.
        f.pending = () => {
          f.pending = null;
          if (f.failApply) {
            f.failApply = false;
            snapshot.networkAdapters[1].ipv4 = [addr('192.0.2.24')];
            reply({ message: '模拟拒绝授权' }, true);
            return;
          }
          const a = snapshot.networkAdapters.find(item => item.id === payload.adapter.id);
          const s = payload.settings;
          a.dhcp = s.dhcp;
          a.savedIpv4 = s.dhcp ? [] : [addr(s.address)];
          a.savedGateways = s.gateway ? [s.gateway] : [];
          if (a.connected) {
            a.ipv4 = s.dhcp ? [addr('192.0.2.29')] : a.savedIpv4;
            a.gateways = s.dhcp ? ['192.0.2.1'] : a.savedGateways;
          }
          if (s.dnsMode !== 'keep') {
            a.dnsAutomatic = s.dnsMode === 'auto';
            a.savedDns = s.dns;
            a.dns = a.dnsAutomatic ? ['192.0.2.53'] : s.dns;
          }
          reply({ message: '模拟配置已保存' });
        };
      }
    },
  };
}

(async () => {
  const url = new URL(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'local test server only');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 762 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
    await context.addInitScript(installFixture);
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const out = path.resolve(__dirname, '../artifacts/ipv4');
    fs.mkdirSync(out, { recursive: true });
    const center = page.getByTestId('system-center-workspace');
    const panel = center.getByTestId('network-adapters');
    const details = panel.getByTestId('adapter-details');
    const list = panel.getByTestId('adapter-list');
    const dialog = page.getByRole('dialog');
    const button = (label, scope = page) => scope.getByRole('button', { name: label, exact: true });
    const edit = button('配置 IPv4', details);
    const field = label => dialog.getByLabel(label, { exact: true });
    const review = button('核对更改', dialog);
    const confirm = button('确认应用', dialog);
    const refresh = button('刷新信息', center);
    const writes = () => page.evaluate(() => window.__nic.requests.filter(r => r.type === 'system.ipv4.apply').map(r => r.payload));
    const readCount = () => page.evaluate(() => window.__nic.requests.filter(r => r.type === 'system.snapshot').length);
    const reload = async () => { await refresh.click(); await refresh.waitFor(); };
    const fit = async (label, modal = false) => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const areas = modal ? [dialog] : [page.getByRole('main').last(), center, center.getByRole('tabpanel'), panel, list, details];
      for (const area of areas) {
        const margin = await area.evaluate(el => el.scrollWidth - el.clientWidth);
        assert.ok(margin <= 1, label + ': ' + area + ' horizontal overflow ' + margin);
      }
      await page.screenshot({ path: path.join(out, label + '.png'), animations: 'disabled', fullPage: !modal });
    };
    const invalid = async (label, value, expected) => {
      await field(label).fill(value);
      assert.match(await dialog.getByRole('alert').innerText(), expected);
      assert.equal(await review.isDisabled(), true);
    };
    const submit = async (index, settings, fail = false) => {
      const before = (await writes()).length;
      const reads = await readCount();
      const adapter = await page.evaluate(i => window.__nic.snapshot.networkAdapters[i], index);
      if (fail) await page.evaluate(() => { window.__nic.failApply = true; });
      await confirm.click();
      await page.waitForFunction(() => !!window.__nic.pending);
      const calls = await writes();
      assert.equal(calls.length, before + 1);
      const { requestId, ...sent } = calls.at(-1);
      assert.ok(requestId);
      assert.deepEqual(sent, { adapter, settings, confirmed: true });
      assert.equal(await dialog.getAttribute('aria-busy'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(), true, 'do not dismiss while the native result is pending');
      await page.evaluate(() => window.__nic.pending());
      await dialog.waitFor({ state: 'hidden' });
      await panel.getByRole(fail ? 'alert' : 'status').filter({ hasText: fail ? '模拟拒绝授权' : '模拟配置已保存' }).waitFor();
      await refresh.waitFor();
      assert.equal(await readCount(), reads + 1, 'refresh after each outcome');
      assert.equal((await writes()).length, before + 1, 'apply is single-use');
    };

    await page.goto(url.href);
    const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '系统中心', exact: true }) });
    await button('打开', article).click();
    await center.getByRole('tab', { name: '网卡与 IPv4', exact: true }).click();
    await panel.getByText('网卡 4 张', { exact: true }).waitFor();
    assert.match(await panel.innerText(), /3 已连接/);
    assert.equal(await list.getByRole('button').count(), 4);
    const wlan = button('网卡 2 · WLAN', list);
    assert.equal(await wlan.getAttribute('aria-pressed'), 'true', 'prefer a connected physical adapter');
    for (const value of ['192.0.2.20', '255.255.255.0', '/24', '192.0.2.1', '192.0.2.53', '02-00-00-00-00-11', 'DHCP']) {
      assert.ok((await details.innerText()).includes(value), 'expected ' + value);
    }
    await fit('adapters');
    await button('网卡 3 · 虚拟交换机', list).click();
    assert.equal(await edit.isDisabled(), true);
    assert.match(await details.innerText(), /虚拟网卡仅供查看/);
    await button('网卡 4 · 多地址接口', list).click();
    for (const ip of ['203.0.113.8', '203.0.113.9']) await details.getByText(ip, { exact: true }).waitFor();
    assert.equal(await edit.isDisabled(), true, 'never replace a secondary address');
    await wlan.click();
    await page.evaluate(() => { window.__nic.snapshot.canConfigureIpv4 = false; });
    await reload();
    assert.match(await details.innerText(), /当前平台仅支持查看/);
    assert.equal(await edit.isDisabled(), true);
    await page.evaluate(() => { window.__nic.snapshot.canConfigureIpv4 = true; });
    await reload();
    assert.equal(await edit.isEnabled(), true);
    await page.evaluate(() => { window.__nic.failRead = true; });
    await reload();
    assert.match(await center.innerText(), /模拟快照读取失败/);
    assert.equal(await edit.isDisabled(), true, 'an old snapshot must not be editable');
    await reload();

    await edit.click();
    assert.equal(await review.isDisabled(), true, 'unchanged settings');
    assert.equal(await field('IP 分配').inputValue(), 'dhcp');
    assert.equal(await field('DNS 分配').inputValue(), 'keep');
    await field('IP 分配').selectOption('manual');
    await field('子网掩码').fill('255.255.255.0');
    await invalid('IPv4 地址', '192.0.2.030', /前导零|单播/);
    await invalid('IPv4 地址', '192.0.2.255', /广播地址/);
    await field('IPv4 地址').fill('192.0.2.30');
    await invalid('子网掩码', '255.0.255.0', /掩码/);
    await field('子网掩码').fill('255.255.255.0');
    await invalid('默认网关', '203.0.113.1', /网关/);
    await invalid('默认网关', '192.0.2.30', /网关/);
    await field('默认网关').fill('192.0.2.1');
    await field('DNS 分配').selectOption('manual');
    await invalid('首选 DNS', '224.0.0.1', /首选 DNS/);
    await field('首选 DNS').fill('192.0.2.53');
    await invalid('备用 DNS', '192.0.2.53', /不能相同/);
    await field('备用 DNS').fill('192.0.2.54');
    await fit('manual', true);
    await review.click();
    assert.match(await dialog.innerText(), /中断/);
    assert.match(await dialog.innerText(), /管理员权限/);
    assert.match(await dialog.getByRole('table').innerText(), /192\.0\.2\.54/);
    await fit('review', true);
    await button('返回修改', dialog).click();
    assert.equal(await field('IPv4 地址').inputValue(), '192.0.2.30');
    await button('取消', dialog).click();
    assert.deepEqual(await writes(), [], 'view, change and cancel must not apply');

    // A disconnected interface has no active lease; editing must use the saved profile.
    await button('网卡 1 · 设备调试口', list).click();
    for (const value of ['暂无地址', '已保存 IPv4', '198.51.100.10', '198.51.100.53']) assert.ok((await details.innerText()).includes(value));
    await fit('disconnected');
    await edit.click();
    assert.equal(await field('IPv4 地址').inputValue(), '198.51.100.10');
    assert.equal(await field('默认网关').inputValue(), '198.51.100.1');
    await field('IPv4 地址').fill('198.51.100.12');
    await field('默认网关').fill('');
    await review.click();
    assert.match(await dialog.innerText(), /保持不变/);
    await submit(0, { dhcp: false, address: '198.51.100.12', mask: '255.255.255.0', gateway: '', dnsMode: 'keep', dns: [] });
    assert.match(await details.innerText(), /198\.51\.100\.12/);
    assert.match(await details.innerText(), /暂无地址/);

    await wlan.click();
    const manual = { dhcp: false, address: '192.0.2.31', mask: '255.255.255.0', gateway: '192.0.2.1',
      dnsMode: 'manual', dns: ['192.0.2.53', '192.0.2.54'] };
    for (const fail of [true, false]) {
      await edit.click();
      await field('IP 分配').selectOption('manual');
      await field('IPv4 地址').fill(manual.address);
      await field('子网掩码').fill(manual.mask);
      await field('默认网关').fill(manual.gateway);
      await field('DNS 分配').selectOption('manual');
      await field('首选 DNS').fill(manual.dns[0]);
      await field('备用 DNS').fill(manual.dns[1]);
      await review.click();
      await submit(1, manual, fail);
      assert.match(await details.innerText(), fail ? /192\.0\.2\.24/ : /192\.0\.2\.31/, 'show the fresh snapshot, not an optimistic local edit');
    }
    await edit.click();
    await field('IP 分配').selectOption('dhcp');
    await field('DNS 分配').selectOption('auto');
    assert.equal(await field('IPv4 地址').count(), 0);
    await review.click();
    await submit(1, { dhcp: true, address: '', mask: '', gateway: '', dnsMode: 'auto', dns: [] });
    assert.match(await details.innerText(), /192\.0\.2\.29/);
    assert.match(await details.innerText(), /DHCP/);
    await button('关闭操作提示', panel).click();

    await page.evaluate(() => {
      window.__nic.snapshot.networkAdapters[1].description = 'Synthetic-Wi-Fi-Adapter-'.repeat(8);
      window.__nic.sync({ workspaceTextSize: 'large' });
    });
    await page.waitForFunction(() => document.documentElement.dataset.workspaceTextSize === 'large');
    await reload();
    for (const [width, height] of [[1920, 980], [1024, 640], [760, 600]]) {
      await page.setViewportSize({ width, height });
      await fit('large-' + width);
    }
    await edit.click();
    await field('IP 分配').selectOption('manual');
    await field('DNS 分配').selectOption('manual');
    await fit('compact-dialog', true);
    await button('取消', dialog).click();
    await page.evaluate(() => { window.__nic.snapshot.networkAdapters = []; });
    await reload();
    await panel.getByText('未发现非回环网卡。').waitFor();
    assert.equal(await edit.count(), 0);
    assert.equal((await writes()).length, 4);
    assert.equal(await page.evaluate(() => window.__nic.requests.some(r => r.type === 'ask.chat')), false);
    assert.deepEqual(errors, []);
    console.log('PASS: synthetic IPv4 cards, read-only and stale states, disconnected profiles, validation, confirmation, DHCP, DNS, result refresh and narrow layouts. No OS configuration changed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
