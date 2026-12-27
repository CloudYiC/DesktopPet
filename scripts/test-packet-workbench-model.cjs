#!/usr/bin/env node
'use strict';

/**
 * Pure model regression checks, without a browser or native desktop host.
 * Run from any directory: node scripts/test-packet-workbench-model.cjs
 * TypeScript is loaded from the frontend's existing development dependencies;
 * source modules are compiled only in memory, with no generated files.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');

const projectRoot = path.resolve(__dirname, '..');
const ts = require(path.join(projectRoot, 'frontend/node_modules/typescript'));

function loadTypeScript(relativePath) {
  const filename = path.join(projectRoot, relativePath);
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(compiled.outputText, filename);
  return loaded.exports;
}

const model = loadTypeScript('shared/packet-inspector/workbenchModel.ts');
const parser = loadTypeScript('shared/packet-inspector/packetParser.ts');
const { UDP_HEX } = require('./packet-fixture.cjs');
const normalized = parser.normalizeHexInput(UDP_HEX);
const sample = parser.inspectPacket(normalized.bytes, 'auto');

test('a mismatched IP version is never presented as a parsed IP header', () => {
  const serial = [0xfe, 1, 0, 0x4a, ...Array(47).fill(0)];
  for (const mode of ['ipv4', 'ipv6']) {
    const result = parser.inspectPacket(serial, model.resolvePacketMode(mode, serial));
    assert.deepEqual(result.layers.map(layer => layer.id), ['raw']);
    assert.deepEqual(result.bytes, serial);
  }
  assert.equal(model.resolvePacketMode('ipv4', sample.bytes), 'raw');
  assert.equal(model.resolvePacketMode('ipv4', sample.bytes.slice(14)), 'ipv4');
  assert.equal(model.resolvePacketMode('ipv6', [0x60, 0]), 'ipv6');
  for (const mode of ['auto', 'raw', 'ethernet', 'tcp', 'udp']) {
    assert.equal(model.resolvePacketMode(mode, serial), mode);
  }
});

test('ASCII keeps one cell per byte, including spaces and non-printable placeholders', () => {
  assert.equal([0, 31, 32, 65, 126, 127, 153, 254].map(model.asciiCell).join(''), '·· A~···');
  assert.equal([0x78, 0x99, 0x72, 0x77, 0x47, 0x2a, 0x5e].map(model.asciiCell).join(''), 'x·rwG*^');
});

test('Wireshark dump offsets and ASCII columns still work without a sample button', () => {
  const dump = UDP_HEX.match(/(?:[0-9A-F]{2} ?){1,16}/g).map((line, i) =>
    (i * 16).toString(16).padStart(4, '0') + '  ' + line.trim() + '  ....').join('\n');
  assert.deepEqual(parser.normalizeHexInput(dump).bytes, normalized.bytes);
});

function customField(overrides = {}) {
  return {
    id: 'test-field', name: '消息类型', offset: 0, length: 1,
    type: 'uint', endian: 'big', ...overrides,
  };
}

test('UDP example contains 66 bytes with 42 header bytes and 24 unknown payload bytes', () => {
  assert.equal(normalized.bytes.length, 66);
  assert.equal(normalized.hex.length, 132);
  assert.equal(sample.byteCount, 66);
  assert.deepEqual(sample.layers.map((layer) => layer.id), ['ethernet', 'ipv4', 'udp', 'payload']);
  assert.deepEqual(sample.layers.map(({ offset, length }) => ({ offset, length })), [
    { offset: 0, length: 14 }, { offset: 14, length: 20 },
    { offset: 34, length: 8 }, { offset: 42, length: 24 },
  ]);
  assert.equal(model.layerLabel(sample.layers[3]), '未解析载荷');
});

test('initial selection points to the actual UDP source-port bytes', () => {
  const selection = model.initialSelection(sample);
  assert.equal(selection.layer, 'udp');
  assert.deepEqual(selection.range, { offset: 34, length: 2 });
  assert.equal(model.integerValue(sample.bytes.slice(34, 36), 'big'), '24576');
  const fieldIndex = Number(selection.key.split(':')[1]);
  assert.equal(model.fieldLabel(sample.fields[fieldIndex]), '源端口');
});

test('raw selection integers remain distinct from standard protocol bit-field values', () => {
  const versionField = sample.fields.find((field) => field.layer === 'ipv4' && field.offset === 14 && field.length === 1);
  assert.ok(versionField, 'IPv4 version/IHL field is present');
  const bytes = sample.bytes.slice(versionField.offset, versionField.offset + versionField.length);
  assert.equal(model.hexBytes(bytes), '45');
  assert.equal(model.integerValue(bytes, 'big'), '69');
  assert.equal(model.integerValue(bytes, 'little'), '69');
  assert.match(versionField.value, /^IPv4 \/ 20 字节$/);
  assert.equal(bytes[0] >> 4, 4);
});

test('range bounds accept the last byte and reject empty, fractional and unsafe ranges', () => {
  assert.equal(model.rangeInPacket({ offset: 65, length: 1 }, 66), true);
  assert.equal(model.rangeInPacket({ offset: 0, length: 65536 }, 65536), true);
  for (const range of [
    { offset: -1, length: 1 }, { offset: 0, length: 0 },
    { offset: 66, length: 1 }, { offset: 65, length: 2 },
    { offset: 0.5, length: 1 }, { offset: 0, length: 1.5 },
    { offset: NaN, length: 1 }, { offset: Infinity, length: 1 },
    { offset: Number.MAX_SAFE_INTEGER + 1, length: 1 },
  ]) assert.equal(model.rangeInPacket(range, 66), false);
  assert.equal(model.rangeInPacket({ offset: 0, length: 1 }, 0), false);
});

test('offset navigation distinguishes decimal from prefixed hexadecimal and rejects invalid input', () => {
  assert.equal(model.parseOffset('34', 66), 34);
  assert.equal(model.parseOffset(' 0x0022 ', 66), 34);
  assert.equal(model.parseOffset('0XFFFF', 65536), 65535);
  assert.equal(model.parseOffset('0', 1), 0);
  for (const value of ['', '22h', 'FF', '-1', '+1', '1.5', '1e1', '0x', 'NaN']) {
    assert.throws(() => model.parseOffset(value, 66), /请输入十进制偏移/);
  }
  for (const value of ['66', '0x42', '9007199254740992']) {
    assert.throws(() => model.parseOffset(value, 66), /偏移范围/);
  }
  assert.throws(() => model.parseOffset('0', 0), /请先分析报文/);
});

test('64-bit unsigned and signed integers preserve precision and honor byte order', () => {
  assert.equal(model.integerValue(Array(8).fill(255), 'big'), '18446744073709551615');
  assert.equal(model.integerValue(Array(8).fill(255), 'big', true), '-1');
  assert.equal(model.integerValue([128, 0, 0, 0, 0, 0, 0, 0], 'big', true), '-9223372036854775808');
  assert.equal(model.integerValue([0, 0, 0, 0, 0, 0, 0, 128], 'little', true), '-9223372036854775808');
  assert.equal(model.integerValue([127, 255, 255, 255, 255, 255, 255, 255], 'big', true), '9223372036854775807');
  assert.equal(model.integerValue([1, 2], 'big'), '258');
  assert.equal(model.integerValue([1, 2], 'little'), '513');
  assert.equal(model.integerValue([], 'big'), '—');
  assert.equal(model.integerValue(Array(9).fill(1), 'big'), '—');
});

test('IEEE 754 selections preserve sign, precision, subnormals and exceptional values in both byte orders', () => {
  for (const [hex, expected] of [
    ['3f800000', '1'], ['c0200000', '-2.5'], ['3dcccccd', '0.10000000149011612'],
    ['00000001', '1.401298464324817e-45'], ['80000000', '-0'], ['00000000', '0'],
    ['7f800000', 'Infinity'], ['ff800000', '-Infinity'], ['7fc00000', 'NaN'],
    ['3ff0000000000001', '1.0000000000000002'], ['c004000000000000', '-2.5'],
    ['0000000000000001', '5e-324'], ['8000000000000000', '-0'],
    ['7ff0000000000000', 'Infinity'], ['fff0000000000000', '-Infinity'], ['7ff8000000000000', 'NaN'],
  ]) {
    const bytes = [...Buffer.from(hex, 'hex')];
    assert.equal(model.floatValue(bytes, 'big'), expected, hex);
    assert.equal(model.floatValue(bytes.slice().reverse(), 'little'), expected, hex);
  }
  for (const length of [0, 1, 2, 3, 5, 6, 7, 9, 16]) {
    assert.equal(model.floatValue(Array(length).fill(0), 'little'), '—');
  }
});

test('synthetic raw serial readings at saved offsets decode against each new frame', () => {
  const fields = [
    customField({ id: 'status', name: '状态', offset: 2, length: 2, type: 'int', endian: 'little' }),
    customField({ id: 'roll', name: '横滚', offset: 4, length: 4, type: 'float32', endian: 'little' }),
    customField({ id: 'heading', name: '航向', offset: 8, length: 8, type: 'float64', endian: 'little' }),
  ];
  const saved = model.readCustomFields(JSON.stringify(fields));
  assert.deepEqual(saved, fields);
  const serial = parser.normalizeHexInput('AA 55 FE FF 00 00 20 C0 00 00 00 00 00 88 66 40');
  const { bytes } = parser.inspectPacket(serial.bytes, 'raw');
  assert.deepEqual(saved.map(field => model.fieldValue(field, bytes)), ['-2', '-2.5', '180.25']);
  assert.equal(model.fieldValue(saved[2], bytes.slice(0, 15)), '超出当前报文');
  assert.equal(model.fieldValue(saved[2], Array(16).fill(0)), '0');
  assert.equal(model.fieldValue({ ...saved[1], endian: 'big' }, bytes.slice().fill(0, 4, 8)), '0');
  assert.equal(model.fieldValue(customField({ type: 'float32', length: 4 }), [0x40, 0x20, 0, 0]), '2.5');
});

test('wrong field widths are rejected instead of reinterpreting a Float as a Double or vice versa', () => {
  for (const type of ['uint', 'int']) {
    for (const length of [0, -1, 1.5, 9, NaN]) assert.ok(model.fieldLengthError(type, length));
    for (const length of [1, 2, 3, 4, 5, 6, 7, 8]) assert.equal(model.fieldLengthError(type, length), '');
  }
  for (const [type, width] of [['float32', 4], ['float64', 8]]) {
    assert.equal(model.fieldLengthError(type, width), '');
    for (const length of [1, 3, 4, 5, 7, 8, 9].filter(n => n !== width)) {
      const field = customField({ type, length });
      const error = model.fieldLengthError(type, length);
      assert.ok(error.includes(width + ' 字节'));
      assert.equal(model.fieldValue(field, Array(9).fill(0)), error);
      assert.deepEqual(model.readCustomFields(JSON.stringify([field])), []);
    }
  }
});

test('legacy v1 Hex, unsigned integer and string templates survive a storage round trip', () => {
  assert.equal(model.CUSTOM_FIELDS_KEY, 'cloudyi.packet-inspector.custom-fields.v1');
  const templates = ['hex', 'uint', 'string'].map((type) => customField({ id: type, type }));
  assert.deepEqual(model.readCustomFields(JSON.stringify(templates)), templates);
  const legacyText = customField({ type: 'string', length: 5 });
  assert.equal(model.fieldValue(legacyText, [0xe4, 0xbe, 0x9d, 0, 65]), '依·A');
});

test('invalid persisted schema entries are ignored without losing valid entries', () => {
  const valid = customField();
  const invalid = [
    null, false, 'field', {}, customField({ offset: -1 }),
    customField({ length: 0 }), customField({ length: 9, type: 'int' }),
    customField({ offset: 65536 }), customField({ type: 'float' }),
    customField({ endian: 'middle' }), customField({ offset: 0.5 }),
  ];
  assert.deepEqual(model.readCustomFields(JSON.stringify([valid, ...invalid])), [valid]);
  for (const raw of [null, '', '{broken', '{}', 'null', '42']) {
    assert.deepEqual(model.readCustomFields(raw), []);
  }
});

test('a saved field outside a shorter packet remains available and displays an explicit boundary message', () => {
  const saved = customField({ offset: 42, length: 2 });
  const [restored] = model.readCustomFields(JSON.stringify([saved]));
  assert.deepEqual(restored, saved);
  assert.equal(model.rangeInPacket(restored, 24), false);
  assert.equal(model.fieldValue(restored, Array(24).fill(0)), '超出当前报文');
  // Correcting the range makes the same saved schema usable again.
  assert.equal(model.fieldValue({ ...restored, offset: 0 }, [1, 2]), '258');
});

test('custom Hex, ASCII, UTF-8 and signed fields render their requested interpretation', () => {
  assert.equal(model.fieldValue(customField({ type: 'hex', length: 3 }), [0, 171, 255]), '00 AB FF');
  assert.equal(model.fieldValue(customField({ type: 'ascii', length: 4 }), [65, 0, 127, 255]), 'A···');
  assert.equal(model.fieldValue(customField({ type: 'utf8', length: 3 }), [0xe4, 0xbe, 0x9d]), '依');
  assert.equal(model.fieldValue(customField({ type: 'int', length: 2, endian: 'little' }), [0, 128]), '-32768');
});

test('full-size raw packets and templates retain bytes beyond the former 8 KiB display limit', () => {
  const packet = parser.normalizeHexInput('AB'.repeat(65536));
  const analysis = parser.inspectPacket(packet.bytes, 'raw');
  const field = customField({ type: 'hex', length: 65536 });
  assert.equal(analysis.bytes.length, 65536);
  assert.equal(model.parseOffset('0xFFFF', analysis.bytes.length), 65535);
  assert.deepEqual(model.readCustomFields(JSON.stringify([field])), [field]);
  assert.equal(model.fieldValue(field, analysis.bytes).length, 65536 * 3 - 1);
  assert.equal(model.fieldValue({ ...field, offset: 65535, length: 1 }, analysis.bytes), 'AB');
  assert.throws(() => parser.normalizeHexInput('AB'.repeat(65537)), /最多分析 65536 字节/);
});

test('layer matching respects field boundaries and does not assign a cross-layer range', () => {
  assert.equal(model.layerAt(sample, { offset: 34, length: 2 }).id, 'udp');
  assert.equal(model.layerAt(sample, { offset: 42, length: 24 }).id, 'payload');
  assert.equal(model.layerAt(sample, { offset: 33, length: 2 }), undefined);
  assert.equal(model.isPayload({ id: 'raw' }), true);
  assert.equal(model.isPayload({ id: 'trailing' }), true);
  assert.equal(model.isPayload({ id: 'udp' }), false);
});
