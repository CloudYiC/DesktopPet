/** Compact tool-home regression. Runs in an isolated browser profile only;
 * no native host, real reminders, devices, files or user settings are changed. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const output = path.resolve(__dirname, '../artifacts/tool-home');
  fs.mkdirSync(output, { recursive: true });
  try {
    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:3002/?mode=dashboard');
    const sidebar = page.getByRole('complementary').first();
    const main = page.getByRole('main').last();
    await sidebar.getByRole('button', { name: /^工具首页/ }).click();
    const search = main.getByRole('searchbox', { name: '搜索工具', exact: true });
    await search.waitFor();
    for (const viewport of [{ width: 1280, height: 762 }, { width: 1920, height: 1040 }, { width: 1024, height: 640 }, { width: 760, height: 560 }]) {
      await page.setViewportSize(viewport);
      for (const textSize of ['comfortable', 'large']) {
        await page.evaluate((value) => { document.documentElement.dataset.workspaceTextSize = value; }, textSize);
        await main.evaluate((element) => { element.scrollTop = 0; });
        const label = `${viewport.width}x${viewport.height}/${textSize}`;
        const brand = sidebar.locator(':scope > div').first();
        assert.equal((await brand.innerText()).replace(/\s+/g, ''), '依云依助手', `${label}: brand has only the logo and app name`);
        assert.equal(await main.getByText('CLOUDYI TOOLBOX · LOCAL FIRST', { exact: true }).count(), 0, `${label}: introductory banner is removed`);
        assert.equal(await main.getByText('常用开发工具，现在和可爱依依住在一起。', { exact: true }).count(), 0);
        assert.equal(await main.getByText('个工具可直接使用', { exact: true }).count(), 0, `${label}: hero statistic is removed`);
        const geometry = await main.evaluate((area) => {
          const box = area.getBoundingClientRect();
          const first = area.querySelector('section > div');
          const firstBox = first.getBoundingClientRect();
          const brand = document.querySelector('aside > div');
          const mark = brand.firstElementChild.getBoundingClientRect();
          const name = brand.querySelector('strong').getBoundingClientRect();
          return { topGap: firstBox.top - box.top, leftGap: firstBox.left - box.left,
            contentWidth: area.clientWidth, scrollWidth: area.scrollWidth,
            startsWithSearch: !!first.querySelector('input[type=search]'),
            listGap: area.querySelector('article').getBoundingClientRect().top - firstBox.bottom,
            brandCenterDelta: Math.abs((mark.top + mark.bottom) / 2 - (name.top + name.bottom) / 2) };
        });
        assert.ok(geometry.startsWithSearch, `${label}: search is the first content`);
        assert.ok(geometry.listGap >= 0 && geometry.listGap <= 20, `${label}: tools immediately follow search`);
        assert.equal(await main.getByRole('button', { name: /数据处理|网络与协议|系统工具|文件处理/ }).count(), 0);
        assert.ok(geometry.topGap >= 10 && geometry.topGap <= 20, `${label}: no empty hero gap remains (${geometry.topGap}px)`);
        assert.ok(geometry.leftGap >= 12 && geometry.leftGap <= 20, `${label}: standard content inset remains`);
        assert.ok(geometry.scrollWidth <= geometry.contentWidth + 1, `${label}: no page-wide horizontal overflow`);
        assert.ok(geometry.brandCenterDelta <= 1, `${label}: app title stays centered with its logo`);
        assert.equal(await main.getByRole('article').count(), 17, `${label}: every built-in tool remains available`);
        await page.screenshot({ path: path.join(output, `${label.replace('/', '-')}.png`), animations: 'disabled' });
      }
    }
    await page.setViewportSize({ width: 1280, height: 762 });
    await search.blur();
    await page.keyboard.press('Control+k');
    assert.equal(await search.evaluate((element) => element === document.activeElement), true, 'search shortcut remains available');
    await search.fill('JSON');
    assert.equal(await main.getByRole('article').count(), 1);
    await main.getByRole('button', { name: '打开', exact: true }).click();
    await page.getByRole('heading', { name: '文本处理', exact: true }).waitFor();
    await page.getByRole('button', { name: '← 返回工具列表', exact: true }).click();
    await search.fill('');
    for (const [name, count] of [['数据处理', 5], ['网络协议', 6], ['系统工具', 5], ['文件处理', 1]]) {
      await sidebar.getByRole('button', { name, exact: true }).click();
      assert.equal(await main.getByRole('article').count(), count, name + ': sidebar still filters the catalog');
    }
    await sidebar.getByRole('button', { name: /^工具首页/ }).click();
    assert.equal(await main.getByRole('article').count(), 17, 'home navigation restores every tool');
    assert.ok(await search.evaluate(element => document.activeElement === element), 'home is ready to type');
    await page.keyboard.type('mqtt');
    assert.equal(await main.getByRole('article').count(), 1);
    await search.fill('没有这样的工具');
    await main.getByText('没有符合当前搜索的工具。', { exact: true }).waitFor();
    await search.fill('');
    assert.equal(await main.getByRole('article').count(), 17);
    const petNav = sidebar.getByRole('navigation', { name: '小助手功能' });
    assert.deepEqual(await petNav.locator('button > span').allTextContents(), ['今天', '全部事项', '可爱依依状态']);
    assert.equal(await sidebar.getByRole('button', { name: /10 秒后测试提醒|可爱依依现在|^设置$/ }).count(), 0);
    assert.equal(await sidebar.getByRole('button', { name: /^助手设置/ }).count(), 1);
    assert.deepEqual(errors, [], 'no uncaught browser errors');
    console.log('PASS: search-first home at four sizes/two text sizes; sidebar filters, typing, Ctrl+K, direct-open and simplified pet navigation.');
    console.log(`Screenshots: ${output}`);
  } finally {
    await context.close();
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
