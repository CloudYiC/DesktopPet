/** Desktop only. Synthetic WebView bridge, no external AI service or real user content. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { addFixture } = require('./test-device-debuggers-ui.cjs');

(async () => {
  const browser = await chromium.launch({ headless:true, executablePath:process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const context = await browser.newContext({ viewport:{width:1280,height:762} });
    await addFixture(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(5500);
    const click = name => page.getByRole('button', {name,exact:true}).click();
    const open = name => page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})}).getByRole('button',{name:'打开'}).click();
    const chat = page.locator('section[aria-label="问依依对话"]');
    const talk = chat.getByLabel('向依依提问');
    const refs = chat.locator('details');
    const calls = () => page.evaluate(() => window.__deviceFixture.requests.filter(r => r.type === 'ask.chat'));
    await page.goto(process.env.PACKET_TEST_URL || 'http://127.0.0.1:18779/?mode=dashboard');
    await page.getByRole('heading',{name:'MQTT 调试助手',exact:true}).waitFor();
    await page.getByRole('button',{name:/^工具首页/}).click();
    const catalog = await page.getByRole('article').locator('h3').allTextContents();
    assert.equal(catalog.length, 17);
    assert.ok(catalog.includes('长截图'));
    const names = catalog.filter(name => name !== '长截图'); // the capture surface has no AI context
    assert.equal(names.length,16);
    const overflow = [];
    for (const name of names) {
      await open(name);
      await click('问依依');
      await talk.waitFor();
      assert.equal(await talk.inputValue(),'',name + ' must not share another tool’s draft');
      assert.equal(await refs.count(),0,name + ' never attaches content on open');
      const dock = page.locator('[data-ask-layout]');
      if (await dock.count()) {
        const choices = await chat.getByRole('group',{name:'引用当前工具内容'}).getByRole('button').allTextContents();
        assert.ok(choices.length,name);
        const size = await dock.evaluate(el => {
          const work = el.firstElementChild.firstElementChild;
          const panel = el.firstElementChild.lastElementChild;
          const main = el.closest('main');
          return [work.clientWidth,work.scrollWidth,panel.clientWidth,panel.scrollWidth,main.clientWidth,main.scrollWidth];
        });
        if (size[0] < 500 || size[1] > size[0]+1 || size[2] < 310 || size[3] > size[2]+1 || size[5] > size[4]+1) overflow.push({name,size});
        await page.screenshot({path:path.resolve(__dirname,'../artifacts/all-ask',name+'.png')});
        if (name === '定位与坐标转换') {
          assert.deepEqual(choices,['引用换算设置']);
          await click('引用换算设置');
          assert.match(await refs.textContent(),/WGS\s*84/i);
        }
        if (name === '哈希计算') {
          assert.deepEqual(choices,['引用算法','引用摘要']);
          await page.getByTestId('codec-input').fill('private-hash-source');
          await click('引用算法');
          assert.doesNotMatch(await refs.textContent(),/private-hash-source/);
        }
        if (name === '文本处理') {
          const area = page.getByTestId('codec-input');
          await area.fill('{"public":123,"private":456}');
          await area.evaluate(el => el.setSelectionRange(10,13));
          await click('引用输入选区');
          await area.fill('changed');
          assert.equal(await refs.locator('pre').textContent(),'123');
          await area.fill('A'.repeat(20001));
          await click('引用输入');
          await chat.getByText(/内容超过/).waitFor();
          assert.equal(await refs.count(),1);
          await click('关闭提示');
          await area.fill('{"keep":true}');
          await click('放大对话');
          assert.equal(await area.isVisible(),false);
          await click('返回并排');
          assert.equal(await area.inputValue(),'{"keep":true}');
          await talk.fill('explain selection');
          const switchTo = mode => page.getByRole('tab', { name: mode, exact: true }).click();
          await switchTo('文本比较');
          assert.equal(await refs.count(), 0);
          assert.equal(await talk.inputValue(), '');
          assert.equal(await chat.getByRole('button', {name:'引用当前差异'}).count(), 1);
          await talk.fill('compare only');
          await switchTo('Base64');
          assert.equal(await refs.count(), 0);
          assert.equal(await talk.inputValue(), '');
          await switchTo('文本比较');
          assert.equal(await talk.inputValue(), 'compare only');
          await switchTo('JSON 格式化');
          assert.equal(await refs.locator('pre').textContent(),'123');
          assert.equal(await talk.inputValue(),'explain selection');
          await talk.press('Control+Enter');
          const modal = page.getByRole('dialog');
          await modal.waitFor();
          assert.match(await modal.innerText(),/123/);
          assert.doesNotMatch(await modal.innerText(),/private|456|changed|keep/);
          await click('返回编辑');
          assert.equal((await calls()).length,0);
          await click('发送预览');
          await click('确认发送');
          await chat.getByText('PING',{exact:true}).waitFor();
          assert.equal(await chat.getByRole('button',{name:'填入发送区'}).count(),0);
        }
        if (name === '图片转换器') {
          assert.deepEqual(choices,['引用转换参数']);
          assert.ok(await chat.getByRole('button',{name:'引用转换参数'}).isDisabled());
          const png = await page.evaluate(() => {
            const c = document.createElement('canvas');
            c.width = 120; c.height = 80;
            return c.toDataURL().split(',')[1];
          });
          await page.locator('input[type=file][accept*="image/gif"]').setInputFiles({
            name:'private-file.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')
          });
          await click('引用转换参数');
          assert.match(await refs.textContent(),/120 × 80 px/);
          assert.doesNotMatch(await refs.textContent(),/private-file|data:image|blob:/);
          assert.equal(await refs.locator('img').count(),0);
        }
        if (name === '数据库工作台') {
          assert.deepEqual(choices,['引用选中 SQL','引用对象定义']);
          assert.equal(await chat.locator('[role=group] button:enabled').count(),0);
        }
      }
      await talk.fill('草稿：' + name);
      await click('收起问依依');
      await click('问依依');
      assert.equal(await talk.inputValue(),'草稿：' + name);
      await click('收起问依依');
      await click('← 返回工具列表');
    }
    assert.equal((await calls()).length,1);
    for (const name of ['文本处理','网络调试助手','图片转换器']) {
      await open(name);
      await click('问依依');
      assert.equal(await talk.inputValue(),'草稿：' + name);
      for (const viewport of [{width:1008,height:610},{width:1920,height:1040},{width:1280,height:762}]) {
        await page.setViewportSize(viewport);
        const box = await chat.boundingBox();
        assert.ok(box.x + box.width <= viewport.width + 1 && box.y+box.height <= viewport.height+1,name);
      }
      await click('收起问依依');
      await click('← 返回工具列表');
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(overflow,[]);
    console.log('PASS: all 16 tool entries, independent drafts, explicit snapshots, privacy, 3 viewport sizes and one reviewed synthetic model call.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
