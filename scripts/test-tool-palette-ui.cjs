/** Tool-only paint regression: isolated browser, no native host or user data. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const sass = require(path.join(root, 'frontend/node_modules/sass'));
const postcss = require(path.join(root, 'frontend/node_modules/postcss'));
const styleFiles = [
  // Network, MQTT, Modbus and the packet inspector intentionally use redesigned
  // result-first layouts. Dedicated workspace tests cover their geometry; in
  // particular test-packet-workbench-ui.cjs owns packet pane sizing, responsive
  // byte columns and payload-field placement. Their theme checks remain below.
  ...['DatabaseStudio', 'ImageToolbox', 'Toolbox', 'SerialDebugger',
    'UtilityCodecWorkspace', 'UtilitySpecializedWorkspace',
    'TextDiffWorkspace'].map((name) => `frontend/src/toolbox/${name}.module.scss`),
  'shared/tool-workspace/ToolWorkspaceHeader.module.scss',
];

function geometry(source, file) {
  const css = sass.compileString(source, { url: pathToFileURL(path.join(root, file)), logger: sass.Logger.silent }).css;
  const rules = new Map();
  postcss.parse(css).walkDecls((decl) => {
    const prop = decl.prop;
    // The contextual-feedback release adds only these local error gutters.
    // Device/action-feedback regressions cover them; all other serial layout
    // declarations remain under this original paint-only guard.
    if (file === 'frontend/src/toolbox/SerialDebugger.module.scss'
      && ((decl.parent.selector === '.connection > .error, .connection > .notice' && prop === 'margin-bottom' && decl.value === '10px')
        || (decl.parent.selector === '.logPanel > .error' && prop === 'margin' && decl.value === '0 0 8px'))) return;
    if (/^(color|background(?:-color|-image)?|box-shadow|text-shadow|caret-color|accent-color|fill|stroke|opacity|-webkit-text-fill-color)$/.test(prop)
      || /-color$/.test(prop) || /^--(?:tool-|theme-(?:ink|muted|paper|sand)$)/.test(prop)) return;
    let value = decl.value;
    if (/^(?:border(?:-top|-right|-bottom|-left|-block|-inline)?|outline)$/.test(prop)) {
      const edges = value.match(/^(?:0|none|(?:\d*\.?\d+(?:px|em|rem)|thin|medium|thick))(?:\s+(?:solid|dotted|dashed|double|none|hidden))?/);
      assert.ok(edges, `unsupported border shorthand: ${file}: ${value}`);
      value = edges[0];
    }
    const ancestry = [];
    for (let node = decl.parent; node && node.type !== 'root'; node = node.parent) {
      ancestry.unshift(node.type === 'rule' ? node.selector : `@${node.name} ${node.params}`);
    }
    const key = ancestry.join(' > ');
    if (!rules.has(key)) rules.set(key, new Map());
    rules.get(key).set(prop, `${value}${decl.important ? ' !important' : ''}`);
  });
  return [...rules].sort(([a], [b]) => a.localeCompare(b)).map(([key, props]) => [key, [...props].sort(([a], [b]) => a.localeCompare(b))]);
}

(async () => {
  for (const file of styleFiles) {
    const before = execFileSync('git', ['show', `HEAD:${file}`], { cwd: root, encoding: 'utf8' });
    const after = fs.readFileSync(path.join(root, file), 'utf8');
    // The new dock reuses an existing compact breakpoint; check it independently
    // so no changes to the normal workspace geometry go unnoticed.
    function normalGeometry(source) {
      const rules = geometry(source, file);
      // The desktop no longer renders either generator. Keep the timestamp guard.
      if (file.endsWith('/UtilitySpecializedWorkspace.module.scss')) {
        return rules.map(([key, props]) => [key.replace(', .uuidList button', ''), props])
          .filter(([key]) => !/\.(uuidList|numberInput|lengthRange|parameterHint|passwordResult|passwordValue|passwordRules|privacyNote)\b|\.resultHeading \.actions/.test(key));
      }
      const media = file.endsWith('/DatabaseStudio.module.scss') ? 1100 : file.endsWith('/ImageToolbox.module.scss') ? 1050 : null;
      if (!media) return rules;
      const dock = rules.filter(([key]) => key.startsWith('@container ask-tool '));
      if (dock.length) {
        const compact = rules.filter(([key]) => key.startsWith('@media (max-width: ' + media + 'px) > '));
        const selectors = rows => rows.map(([key, props]) => [key.slice(key.indexOf(' > ')),props]);
        assert.deepEqual(selectors(dock), selectors(compact), file + ': dock must reuse the compact layout');
      }
      return rules.filter(([key]) => !key.startsWith('@container ask-tool '));
    }
    assert.deepEqual(normalGeometry(after), normalGeometry(before), `${file}: only paint may change; preserve all layout/font/scroll declarations`);
  }
  console.log(`PASS paint-only guard: ${styleFiles.length} styles preserve layout, font, sizing and scrolling declarations.`);

  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const output = path.join(root, 'artifacts/tool-palette');
  fs.mkdirSync(output, { recursive: true });
  const unchanged = new Set(['系统中心', '端口管理', '软件卸载']);
  const header = () => page.locator('header[aria-label="工具详情导航"]');
  const main = () => page.getByRole('main').last();
  const sidebar = () => page.getByRole('complementary').first();
  const snapshotSidebar = () => sidebar().evaluate((el) => {
    const style = getComputedStyle(el);
    return { color: style.color, background: style.backgroundColor, width: el.getBoundingClientRect().width };
  });
  try {
    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
    await page.getByRole('button', { name: /^工具首页/ }).click();
    const names = await page.getByRole('article').filter({ has: page.getByRole('button', { name: '打开', exact: true }) }).locator('h3').allTextContents();
    assert.equal(names.length, 17);
    assert.equal(names.filter((name) => name === '网络调试助手').length, 1);
    assert.equal(names.includes('发包工具'), false);
    for (const theme of ['apricot', 'cloud', 'rose']) {
      await page.evaluate((theme) => { document.documentElement.dataset.workspaceTheme = theme; }, theme);
      const sidebarBefore = await snapshotSidebar();
      for (const name of names) {
        await page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) }).getByRole('button', { name: '打开', exact: true }).click();
        await header().waitFor();
        if (!unchanged.has(name)) {
          const title = header().getByRole('heading');
          assert.equal(await title.evaluate((el) => getComputedStyle(el).color), 'rgb(36, 53, 74)', `${theme}/${name}: slate-blue tool title`);
          const contrast = await main().evaluate((area) => {
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const rgba = (color) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
            const luminance = (rgb) => rgb.slice(0, 3).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
            const values = [];
            // Solid primary buttons and headers: disabled controls are intentionally subdued.
            for (const el of area.querySelectorAll('button,h2,h3')) {
              if (el.disabled || !el.getClientRects().length) continue;
              const style = getComputedStyle(el);
              if (Number(style.opacity) < 1) continue;
              const fg = rgba(style.color);
              const bg = rgba(style.backgroundColor);
              if (el.tagName === 'BUTTON' && fg.slice(0, 3).every((c) => c > 245) && bg[3] === 255) {
                const ratio = (Math.max(luminance(fg), luminance(bg)) + .05) / (Math.min(luminance(fg), luminance(bg)) + .05);
                values.push({ label: el.textContent.trim(), ratio });
              }
            }
            return values;
          });
          for (const item of contrast) assert.ok(item.ratio >= 4.5, `${theme}/${name}/${item.label}: white action text contrast ${item.ratio}`);
          if (name === '网络调试助手') {
            const modes = page.getByRole('tablist', { name: '网络模式', exact: true });
            assert.equal(await modes.getByRole('tab').count(), 3, `${theme}: network modes retain explicit tab semantics`);
            for (const mode of ['TCP 客户端', 'TCP 服务端', 'UDP']) {
              await modes.getByRole('tab', { name: mode, exact: true }).click();
              const tabs = await modes.getByRole('tab').evaluateAll((elements) => elements.map((el) => {
                const style = getComputedStyle(el);
                const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.fillStyle = style.backgroundColor; ctx.fillRect(0, 0, 1, 1);
                return { name: el.textContent.trim(), selected: el.getAttribute('aria-selected'), color: style.color,
                  background: style.backgroundColor, fill: [...ctx.getImageData(0, 0, 1, 1).data], fontWeight: Number(style.fontWeight) };
              }));
              const selected = tabs.filter((tab) => tab.selected === 'true');
              assert.equal(selected.length, 1, `${theme}/${mode}: exactly one mode is selected`);
              assert.equal(selected[0].name, mode);
              assert.equal(selected[0].color, 'rgb(255, 255, 255)', `${theme}/${mode}: selected mode uses clear white text`);
              assert.ok(selected[0].fontWeight >= 650, `${theme}/${mode}: selected mode has a strong label`);
              assert.equal(selected[0].fill[3], 255, `${theme}/${mode}: selected mode has an opaque fill`);
              const channels = selected[0].fill.slice(0, 3).map((value) => value / 255)
                .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
              const luminance = channels.reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
              assert.ok(1.05 / (luminance + .05) >= 4.5, `${theme}/${mode}: selected mode remains readable against its solid fill`);
              for (const inactive of tabs.filter((tab) => tab.selected !== 'true')) {
                assert.notEqual(inactive.background, selected[0].background, `${theme}/${mode}: selected mode is distinct from ${inactive.name}`);
                assert.notEqual(inactive.color, selected[0].color, `${theme}/${mode}: inactive modes do not mimic the selected label`);
              }
            }
            await modes.getByRole('tab', { name: 'TCP 客户端', exact: true }).click();
          }
          if (name === '文本处理') {
            const input = page.getByRole('region', { name: '输入区域' });
            const result = page.getByRole('region', { name: '输出区域' });
            assert.notEqual(await input.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor), await result.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor), 'input and output are visually distinct');
          }
          if (['文本处理', '网络调试助手', 'MQTT 调试助手', 'Modbus 调试助手', '数据库工作台', '图片转换器', '十六进制报文分析器'].includes(name)) {
            await page.screenshot({ path: path.join(output, `${name}-${theme}.png`), fullPage: true, animations: 'disabled' });
          }
        }
        assert.deepEqual(await snapshotSidebar(), sidebarBefore, `${theme}/${name}: tool colors cannot leak into the sidebar`);
        await header().getByRole('button', { name: '← 返回工具列表', exact: true }).click();
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS palette UI: all 17 tools / 3 themes open; 14 palette-aligned titles, readable solid actions, distinct input/output and unchanged sidebar. Synthetic preview only.');
  } finally { await context.close(); await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
