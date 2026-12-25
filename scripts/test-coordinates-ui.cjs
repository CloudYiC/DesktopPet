/** Isolated desktop preview: geolocation is replaced before app startup. No device or model calls. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const desktop = { width: 1280, height: 762 };
    const context = await browser.newContext({ viewport: desktop, permissions: [] });
    await addFixture(context);
    await context.addInitScript(() => {
      const fixture = window.__geoFixture = { calls: [], tracked: false };
      Object.defineProperty(navigator, 'geolocation', { value: {
        getCurrentPosition(success, failure, options) { fixture.calls.push({ success, failure, options }); },
        watchPosition() { fixture.tracked = true; throw new Error('Unexpected location tracking'); },
      } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const output = path.resolve(__dirname, '../artifacts/coordinates');
    fs.mkdirSync(output, { recursive: true });
    const shot = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
    const work = page.getByTestId('coordinates-workspace');
    const button = name => page.getByRole('button', { name, exact: true });
    const click = name => button(name).click();
    const field = (n, group = 'point') => work.getByTestId(group + '-' + n);
    const fill = async values => {
      for (const [i, value] of values.entries()) await field(i).fill(String(value));
    };
    const values = async (group = 'point') =>
      Promise.all([0, 1, 2].map(i => field(i, group).inputValue()));
    const result = async name => (await work.getByTestId('result-' + name).innerText()).replace(/[,，\s]/g, '');
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const fits = async label => {
      await settle();
      const overflow = await work.evaluate(el => [document.documentElement, el.closest('main'), el,
        ...el.querySelectorAll('[data-testid^="result-"]')].filter(node => node && node.clientWidth)
        .filter(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 1)
        .map(node => [node.dataset.testid || node.tagName, node.clientWidth, node.scrollWidth]));
      assert.deepEqual(overflow, [], label + ': ' + JSON.stringify(overflow));
    };
    const count = () => page.evaluate(() => window.__geoFixture.calls.length);
    const request = async () => {
      const before = await count();
      await click('获取当前位置');
      assert.equal(await count(), before + 1, 'one location request per click');
    };
    const reply = async (altitude, error = 0) => {
      await page.evaluate(({ altitude, error }) => {
        const call = window.__geoFixture.calls.at(-1);
        if (error) call.failure({ code: error, message: 'synthetic failure', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
        else call.success({ timestamp: Date.now(), coords: { longitude: 12.34567891, latitude: 34.56782391,
          altitude, accuracy: 7.5, altitudeAccuracy: altitude === null ? null : 15, heading: null, speed: null } });
      }, { altitude, error });
      await settle();
    };

    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
    await page.getByRole('heading', { name: 'MQTT 调试助手', exact: true }).waitFor();
    await page.getByRole('button', { name: /^工具首页/ }).click();
    await page.getByRole('article').filter({ has: page.getByRole('heading', { name: '定位与坐标转换', exact: true }) })
      .getByRole('button', { name: '打开', exact: true }).click();
    await work.waitFor();
    assert.deepEqual(await values(), ['', '', ''], 'no fake fix at startup');
    await fits('default');
    await shot('default');
    await click('载入示例');
    assert.match(await result('enu'), /\d+\.\d{3}/);
    await fits('example');
    await shot('demo');
    await page.setViewportSize({ width: 1008, height: 610 });
    await fits('125% scale');
    await shot('compact');
    await page.setViewportSize({ width: 760, height: 560 });
    await fits('minimum window');
    await page.setViewportSize(desktop);
    await click('清空');
    assert.deepEqual(await values('origin'), ['', '', '']);
    assert.equal(await count(), 0, 'opening, resizing and trying an example must never request location');

    // At 0°N, 0°E, the ellipsoid normal is +X, east is +Y and north is +Z.
    await fill([0, 0, 0]);
    assert.match(await result('ecef'), /6378137\.000/);
    await click('设为原点');
    assert.ok((await values('origin')).every(value => value !== '' && Number(value) === 0));
    await field(0).fill('0.001');
    assert.match(await result('enu'), /111\.319/);
    await click('地心 XYZ');
    assert.ok(Math.abs(Number(await field(1).inputValue()) - 111.31949) < 0.001, 'mode switch converts the point');
    await fill([6378142, 12, -7]);
    const enu = await result('enu');
    for (const part of ['12.000', '-7.000', '5.000']) assert.ok(enu.includes(part), enu);
    await click('东北天');
    assert.deepEqual((await values()).map(Number), [12, -7, 5]);
    await fill([0, 0, 30]);
    assert.match(await result('ecef'), /6378167\.000/);
    assert.match(await result('geo'), /30\.000/);
    await click('经纬度');
    assert.deepEqual((await values()).map(Number), [0, 0, 30]);
    await field(1).fill('91');
    assert.doesNotMatch(await result('ecef'), /6378167\.000/, 'invalid input must not retain the previous result');
    await click('地心 XYZ');
    assert.deepEqual(await values(), ['', '', ''], 'invalid input cannot bring back the previous ECEF point');
    await click('经纬度');
    assert.equal(await field(1).inputValue(), '91', 'an unfinished draft is retained until editing another frame');
    await click('清空');
    assert.equal(await count(), 0, 'manual conversion is local');

    await request();
    await reply(null);
    const fix = await values();
    assert.equal(Number(fix[0]), 12.34567891);
    assert.equal(Number(fix[1]), 34.56782391);
    assert.equal(fix[2], '', 'missing altitude is not a measured zero');
    assert.match(await work.innerText(), /7\.5\s*m/);
    assert.equal(await button('复制地心地固').isDisabled(), true);
    assert.doesNotMatch(await result('ecef'), /\d{4,}\.\d{3}/);
    const assumeHeight = work.getByTestId('assume-height');
    assert.equal(await assumeHeight.isChecked(), false);
    await assumeHeight.check();
    assert.match(await result('ecef'), /\d{4,}\.\d{3}/);
    assert.equal(await field(2).inputValue(), '', 'the estimate must not modify the measured fields');
    await click('复制地心地固');
    assert.match(await page.evaluate(() => window.__deviceFixture.clipboard.at(-1)), /估算/);
    await click('清空');
    await click('载入示例');
    await request();
    await reply(42.125);
    assert.deepEqual(await values('origin'), ['', '', ''], 'never combine a real fix with a sample reference');
    assert.deepEqual((await values()).map(Number), [12.34567891, 34.56782391, 42.125]);
    await click('设为原点');
    assert.deepEqual((await values('origin')).map(Number), [12.34567891, 34.56782391, 42.125]);
    await click('问依依');
    const chat = page.locator('section[aria-label="问依依对话"]');
    await chat.getByLabel('向依依提问').waitFor();
    const choices = chat.getByRole('group', { name: '引用当前工具内容' }).getByRole('button');
    assert.deepEqual(await choices.allTextContents(), ['引用换算设置']);
    await click('引用换算设置');
    const quote = await chat.locator('details').textContent();
    assert.match(quote, /WGS\s*84/i);
    assert.doesNotMatch(quote, /12\.34567|34\.56782|42\.125/);
    await fits('chat docked');
    await click('收起问依依');
    await click('清空');
    for (const [code, message] of [[1, /权限|授权|允许|拒绝/], [2, /不可用|无法|未能|未获取|失败/], [3, /超时/]]) {
      await request();
      await reply(null, code);
      assert.match(await work.getByRole('alert').innerText(), message);
      assert.deepEqual(await values(), ['', '', '']);
    }
    await request();
    await click('清空');
    await reply(42.125);
    assert.deepEqual(await values(), ['', '', ''], 'a late result cannot undo Clear');
    await request();
    await field(0).fill('99.12');
    await reply(42.125);
    assert.deepEqual(await values(), ['99.12', '', ''], 'a late result cannot overwrite manual input');
    assert.equal(await count(), 7);
    const privacy = await page.evaluate(() => ({
      tracked: window.__geoFixture.tracked,
      messages: window.__deviceFixture.requests.filter(request => request.type === 'ask.chat').length,
      stored: JSON.stringify([window.__deviceFixture.requests, localStorage, sessionStorage]),
    }));
    assert.equal(privacy.tracked, false);
    assert.equal(privacy.messages, 0);
    assert.doesNotMatch(privacy.stored, /12\.34567|34\.56782|42\.125/, 'location must not enter the host bridge or storage');
    assert.deepEqual(errors, []);
    console.log('PASS: synthetic one-shot location, failures and late results, height assumptions, WGS84 / ECEF / ENU, privacy and responsive layout.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
