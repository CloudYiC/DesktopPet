#!/usr/bin/env node
/** Synthetic native pages; no COM device, host or browser is used. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'frontend/node_modules/typescript'));
function load(name) {
  const file = path.join(root, 'frontend/src/toolbox', name + '.ts');
  const loaded = new Module(file, module);
  loaded.require = id => id === './serialFrames' ? load('serialFrames') : require(id);
  loaded._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, file);
  return loaded.exports;
}
const { SerialStream, appendRecords, defaultRule } = load('serialStream');
const fixed = size => ({ ...defaultRule, mode: 'fixed', size });
const delimited = { ...defaultRule, mode: 'delimiter', delimiter: '0D 0a', crc: true };
const event = (id, dataHex, kind = 'rx', streamGap = false) => ({
  id, dataHex, kind, streamGap, byteLength: dataHex.length / 2, timestamp: id, message: kind + id,
});
const page = (events, state = 'open') => ({ events, snapshot: { state } });
const good = '01030000000ac5cd';

test('CRC excludes the configured delimiter but the log retains it; TX does not affect the pending RX', () => {
  const s = new SerialStream(delimited);
  const [tx] = s.poll(page([event(1, good + '0d'), event(2, '410d0a', 'tx')]));
  assert.equal(tx.kind, 'tx');
  assert.equal(tx.crc, undefined);
  assert.equal(s.pending, 9);
  const rows = s.poll(page([event(3, '0a' + '01030000000bc5cd0d0a')]));
  assert.deepEqual(rows.map(r => [r.dataHex, r.byteLength, r.crc]), [
    [good + '0d0a', 10, 'ok'], ['01030000000bc5cd0d0a', 10, 'bad'],
  ]);
  assert.deepEqual([s.frames, s.crcErrors, s.fragments, s.pending], [2, 1, 0, 0]);
});

test('terminal 128-event pages wait for continuation; only a drained queue flushes the tail once', () => {
  for (const state of ['stopped', 'error']) {
    const s = new SerialStream(fixed(3));
    const rows = s.poll(page(Array.from({ length: 128 }, (_, i) => event(i + 1, '11')), state));
    assert.equal(rows.length, 42);
    assert.equal(s.pending, 2);
    assert.equal(s.fragments, 0);
    const tail = s.poll(page([event(129, '223344')], state));
    assert.deepEqual(tail.map(r => [r.dataHex, r.partial]), [['111122', false], ['3344', true]]);
    assert.deepEqual(s.poll(page([], state)), []);
    assert.deepEqual([s.frames, s.fragments, s.pending], [43, 1, 0]);
  }
});

test('clear discards partials; a stream gap and rule change retain separate unverified fragments', () => {
  const s = new SerialStream(delimited);
  s.poll(page([event(1, 'ff0d')]));
  assert.deepEqual(s.flush(true), []);
  assert.equal(s.pending, 0);
  const rows = s.poll(page([event(2, 'aa'), event(3, '', 'status', true), event(4, good + '0d0abb')]));
  assert.deepEqual(rows.map(r => [r.kind, r.dataHex, r.crc]), [
    ['rx', 'aa', undefined], ['status', '', undefined], ['rx', good + '0d0a', 'ok'],
  ]);
  assert.equal(rows[0].partial, true);
  const [tail] = s.setRule(fixed(2));
  assert.deepEqual([tail.dataHex, tail.partial, tail.crc], ['bb', true, undefined]);
  assert.deepEqual([s.fragments, s.frames, s.crcErrors, s.pending], [2, 1, 0, 0]);
  assert.equal(s.poll(page([event(5, 'abcd')]))[0].dataHex, 'abcd');
});

test('raw UTF-8 is continuous per direction but never crosses clear, gaps or a frame boundary', () => {
  const s = new SerialStream(defaultRule);
  const payload = Buffer.from('云依').toString('hex');
  const begin = payload.slice(0, 4), end = payload.slice(4);
  assert.deepEqual(s.poll(page([event(1, begin), event(2, '41', 'tx')])).map(r => r.text), ['', 'A']);
  assert.equal(s.poll(page([event(3, end)]))[0].text, '云依');
  s.poll(page([event(4, begin)]));
  s.flush(true);
  assert.equal(s.poll(page([event(5, end)]))[0].text, '�依');
  s.poll(page([event(6, begin)]));
  assert.equal(s.poll(page([event(7, end, 'rx', true)]))[0].text, '�依');
  s.setRule(fixed(2));
  assert.equal(s.poll(page([event(8, payload)]))[0].text, '�');
});

test('native ids de-duplicate reads, not rows; all frames from a coalesced read have unique keys', () => {
  const s = new SerialStream(fixed(2));
  const first = s.poll(page([event(1, '01020304050607'), event(1, '01020304050607')]));
  const second = s.poll(page([event(1, 'ff'), event(2, '08'), event(3, 'aabb')]));
  const rows = [...first, ...second];
  assert.deepEqual(rows.map(r => r.dataHex), ['0102', '0304', '0506', '0708', 'aabb']);
  assert.equal(new Set(rows.map(r => r.rowKey)).size, rows.length);
  assert.equal(s.frames, 5);
  assert.equal(s.pending, 0);
});

test('one-byte frame bursts count every byte, bounding decoded rows and retained log size', () => {
  const s = new SerialStream(fixed(1));
  const rows = s.poll(page([event(1, '11'.repeat(16384)), event(2, '22'.repeat(16383) + '33')]));
  assert.equal(s.frames, 32768);
  assert.equal(rows.length, 1500);
  assert.equal(rows[0].dataHex, '22');
  assert.equal(rows.at(-1).dataHex, '33');
  assert.equal(new Set(rows.map(r => r.rowKey)).size, 1500);
  const history = appendRecords(rows, s.poll(page([event(3, '44')])));
  assert.equal(history.length, 1500);
  assert.equal(history.at(-1).dataHex, '44');
  const large = Array.from({ length: 32 }, (_, i) => ({ dataHex: '00'.repeat(65536), text: '', rowKey: i }));
  const bounded = appendRecords(history, large);
  assert.equal(bounded.length, 16);
  assert.equal(bounded[0].rowKey, 16);
  assert.equal(bounded.at(-1).rowKey, 31);
});
