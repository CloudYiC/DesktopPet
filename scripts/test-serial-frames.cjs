#!/usr/bin/env node
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'frontend/node_modules/typescript'));
const file = path.join(root, 'frontend/src/toolbox/serialFrames.ts');
const loaded = new Module(file, module);
loaded._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, file);
const { SerialFramer, validateFrameRule, modbusCrcHex, checkModbusCrc } = loaded.exports;
const fixed = size => ({ mode: 'fixed', size, delimiter: '' });
const terminated = delimiter => ({ mode: 'delimiter', delimiter, size: 0 });

test('only the active rule is validated and byte counts are bounded', () => {
  for (const rule of [fixed(1), fixed(65536), terminated('00'), terminated('A0 '.repeat(16))]) {
    assert.equal(validateFrameRule(rule), '');
  }
  for (const rule of [fixed(0), fixed(65537), fixed(1.5), fixed(NaN), terminated(''), terminated(' '),
    terminated('GG'), terminated('123'), terminated('AA '.repeat(17)), { mode: 'unknown' }]) {
    assert.ok(validateFrameRule(rule));
    assert.throws(() => new SerialFramer(rule));
  }
});

test('raw chunks stay intact; invalid HEX cannot corrupt pending bytes', () => {
  const raw = new SerialFramer({ mode: 'raw', size: 0, delimiter: '' });
  assert.deepEqual(raw.push(''), []);
  assert.deepEqual(raw.push('0133aA'), ['0133aA']);
  assert.equal(raw.flush(), '');
  const framer = new SerialFramer(fixed(2));
  framer.push('ff');
  for (const bad of ['0', 'gg', '01 ', 'a\n']) assert.throws(() => framer.push(bad));
  assert.deepEqual(framer.push('01'), ['ff01']);
});

test('fixed-length RX combines split frames, unpacks bursts and flushes only the tail', () => {
  const framer = new SerialFramer(fixed(3));
  assert.deepEqual(framer.push('00ff'), []);
  assert.equal(framer.pendingBytes, 2);
  assert.deepEqual(framer.push('0102030405060708'), ['00ff01', '020304', '050607']);
  assert.equal(framer.pendingBytes, 1);
  assert.equal(framer.flush(), '08');
  assert.equal(framer.flush(), '');
  assert.deepEqual(framer.push('091011'), ['091011']);
  assert.equal(new SerialFramer(fixed(1)).push('ab'.repeat(16384)).length, 16384);
});

test('delimiter is byte-aligned, inclusive and independent of native read boundaries', () => {
  const hex = 'f0d0a00D0a0D0A00000d0Aff';
  for (let width = 2; width <= hex.length; width += 2) {
    const framer = new SerialFramer(terminated('0D \t0a'));
    const frames = [];
    for (let i = 0; i < hex.length; i += width) frames.push(...framer.push(hex.slice(i, i + width)));
    assert.deepEqual(frames, ['f0d0a00D0a', '0D0A', '00000d0A']);
    assert.equal(framer.flush(), 'ff');
  }
  const repeat = new SerialFramer(terminated('AA AA AB'));
  repeat.push('AAAA');
  assert.deepEqual(repeat.push('AAAB'), ['AAAAAAAB']);
  repeat.push('AAAA');
  assert.equal(repeat.flush(), 'AAAA');
  assert.deepEqual(repeat.push('AB'), [], 'flush must break the old match');
});

test('64 KiB delimiter limit never drops bytes or mislabels the re-synchronisation tail', () => {
  const framer = new SerialFramer(terminated('0d0a'));
  const exact = '11'.repeat(65534) + '0d0a';
  assert.deepEqual(framer.push(exact), [exact]);
  assert.equal(framer.isPartial(0), false);
  for (let i = 0; i < 65535; ++i) framer.push('ff');
  assert.equal(framer.pendingBytes, 65535);
  assert.deepEqual(framer.push('0d'), ['ff'.repeat(65535) + '0d']);
  assert.equal(framer.isPartial(0), true);
  assert.equal(framer.pendingBytes, 0);
  assert.deepEqual(framer.push('0a220d0a'), ['0a', '220d0a']);
  assert.equal(framer.isPartial(0), true);
  assert.equal(framer.isPartial(1), false);
  const burst = 'aa'.repeat(140000) + '0d0a12340d0aff';
  const pieces = framer.push(burst);
  assert.deepEqual(pieces.map((_, i) => framer.isPartial(i)), [true, true, true, false]);
  assert.equal(pieces.join('') + framer.flush(), burst);
  framer.push('ff'.repeat(65536));
  framer.flush();
  framer.push('0d0a');
  assert.equal(framer.isPartial(0), false);
});

test('CRC-16/MODBUS matches the native vector cdc5, sends low byte first and rejects damage', () => {
  assert.equal(modbusCrcHex('01030000000a'), 'c5cd');
  assert.equal(modbusCrcHex(Buffer.from('123456789').toString('hex')), '374b');
  assert.equal(checkModbusCrc('01030000000AC5CD'), true);
  for (const frame of ['', 'ff', 'ffff', 'zz0011', '01030000000acdc5', '01030000000bc5cd']) {
    assert.equal(checkModbusCrc(frame), false);
  }
  assert.throws(() => modbusCrcHex('bad'));
  const body = 'aabb'.repeat(32767);
  assert.equal(checkModbusCrc(body + modbusCrcHex(body)), true);
});
