/** Browser test of the production bundle. No real model, serial port, server or user document. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const frontend = path.resolve(__dirname, '../frontend');
const { zipSync, strToU8 } = require(path.join(frontend, 'node_modules/fflate'));

function tinyPdf() {
  const stream = 'BT /F1 12 Tf 30 60 Td (INSPVAXB protocol) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 300 120] /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n', xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  });
  return Buffer.from(pdf + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}

async function bundle() {
  const { build } = await import(pathToFileURL(path.join(frontend, 'node_modules/vite/dist/node/index.js')).href);
  const id = 'virtual:ask-attachments';
  const result = await build({
    root: frontend, logLevel: 'error',
    plugins: [{
      name: 'ask-attachments-fixture',
      resolveId(name) { return name === id ? id : null; },
      load(name) {
        if (name !== id) return null;
        return [
          "import React from 'react'; import { createRoot } from 'react-dom/client';",
          "import { AskAttachments } from '/src/assistant/AskAttachments.tsx';",
          "const mount = createRoot(document.getElementById('app'));",
          "mount.render(React.createElement(AskAttachments, { onAdd: a => window.result = a, onClose: () => mount.unmount() }));",
        ].join('\n');
      },
    }],
    build: { write: false, sourcemap: false, rollupOptions: { input: id } },
  });
  const files = new Map();
  let index = '<!doctype html><meta charset="utf-8"><div id="app"></div>';
  for (const f of result.output) {
    if (f.isEntry) index += '<script type="module" src="/' + f.fileName + '"></script>';
    if (f.fileName.endsWith('.css')) index += '<link rel="stylesheet" href="/' + f.fileName + '">';
    files.set('/' + f.fileName, f.type === 'chunk' ? f.code : f.source);
  }
  files.set('/', index);
  return files;
}

(async () => {
  const files = await bundle();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PACKET_TEST_BROWSER || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 700 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://milo.local' || !files.has(url.pathname)) {
        errors.push('Unexpected request: ' + url.href);
        return route.abort();
      }
      const contentType = url.pathname === '/' ? 'text/html' : url.pathname.endsWith('.js') ? 'text/javascript' :
        url.pathname.endsWith('.css') ? 'text/css' : 'application/octet-stream';
      return route.fulfill({ contentType, body: Buffer.from(files.get(url.pathname)) });
    });
    page.setDefaultTimeout(8000);
    const input = page.locator('input[type=file]');
    const submit = page.getByRole('button', { name: '添加到草稿' });
    const load = (name, buffer) => input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    const open = () => page.goto('https://milo.local/');
    const word = xml => Buffer.from(zipSync({ 'word/document.xml': strToU8(xml), 'word/externalLinks.xml': strToU8('https://invalid.example') }));
    await open();
    await load('proto.docx', word('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:r><w:t>INSPVAXB</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>航向</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>H+76</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'));
    assert.match(await page.locator('textarea').inputValue(), /INSPVAXB\n航向\s+H\+76/);
    await page.getByRole('searchbox').fill('航向');
    await page.getByRole('button', { name: '查找下一个' }).click();
    await page.getByRole('button', { name: '仅保留选区' }).click();
    assert.equal(await page.locator('textarea').inputValue(), '航向');
    await submit.click();
    assert.deepEqual(await page.evaluate(() => window.result), { name: 'proto.docx', text: '航向' });
    await open();
    await load('test.pdf', tinyPdf());
    assert.match(await page.locator('textarea').inputValue(), /【第 1 页】\nINSPVAXB protocol/);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.result), undefined);
    await open();
    await load('document.docx', word('<!DOCTYPE a><a/>'));
    await page.getByRole('alert').filter({ hasText: 'XML' }).waitFor();
    await load('bad.png', Buffer.from('<svg onload="alert(1)"></svg>'));
    await page.getByRole('alert').filter({ hasText: '图片内容' }).waitFor();
    await load('big.txt', Buffer.alloc(1024 * 1024 + 1));
    await page.getByRole('alert').filter({ hasText: '1 MB' }).waitFor();
    await load('large.txt', Buffer.from('a'.repeat(20001)));
    await page.locator('textarea').waitFor();
    assert.equal(await submit.isDisabled(), true);
    await page.locator('textarea').fill('可编辑摘录');
    assert.equal(await submit.isDisabled(), false);
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
    await load('img.png', Buffer.from(png, 'base64'));
    await page.getByRole('img').waitFor();
    await submit.click();
    assert.match(await page.evaluate(() => window.result.image), /^data:image\/png;base64,/);
    assert.deepEqual(errors, []);
    console.log('PASS: local DOCX/PDF/TXT/PNG attachment preview, selection, cancellation, size and malformed input checks.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
