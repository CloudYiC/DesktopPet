#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');
const frontend = path.resolve(__dirname, '../frontend');
const ts = require(path.join(frontend, 'node_modules/typescript'));

function load(name) {
  const filename = path.join(frontend, 'src/toolbox', name + '.ts');
  const loaded = new Module(filename, module);
  loaded.require = id => {
    assert.equal(id, './packetSenderModel', 'UDP classification must not perform I/O');
    return load('packetSenderModel');
  };
  loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
  return loaded.exports;
}
const { classifyUdpDestination: classify, subnetBroadcast } = load('udpDestination');
const auto = '0.0.0.0';
const lan = { index: 1, name: 'LAN', address: '192.168.1.18', loopback: false, prefixLength: 24 };
const wlan = { ...lan, index: 2, name: 'WLAN', address: '192.168.1.42' };
const broad = { ...lan, index: 3, address: '192.168.2.1', prefixLength: 16 };
const loopback = { ...lan, address: '127.0.0.1', prefixLength: 8, loopback: true };

test('a broadcast is derived from the prefix, not the last octet', () => {
  assert.equal(subnetBroadcast(lan), '192.168.1.255');
  assert.equal(subnetBroadcast(broad), '192.168.255.255');
  assert.equal(subnetBroadcast({ ...lan, prefixLength: 23 }), '192.168.1.255');
  assert.equal(subnetBroadcast({ ...lan, prefixLength: 25 }), '192.168.1.127');
  assert.equal(subnetBroadcast({ ...lan, prefixLength: 30 }), '192.168.1.19');
  assert.equal(subnetBroadcast({ ...lan, prefixLength: undefined, mask: '255.255.255.240' }), '192.168.1.31');
  assert.equal(classify('192.168.1.255', broad.address, [broad]).kind, 'unicast');
  assert.equal(classify('192.168.1.255', auto, []).kind, 'unicast');
});

test('incomplete, contradictory and point-to-point interface data cannot invent a subnet broadcast', () => {
  for (const prefixLength of [undefined, 0, -1, 24.5, 31, 32, 33]) {
    assert.equal(subnetBroadcast({ ...lan, prefixLength }), '');
  }
  for (const mask of ['255.0.255.0', '255.255.255.254', '255.255.255.255', '255.256.0.0']) {
    assert.equal(subnetBroadcast({ ...lan, mask, prefixLength: undefined }), '');
  }
  assert.equal(subnetBroadcast({ ...lan, mask: '255.255.0.0' }), '');
  assert.equal(subnetBroadcast(loopback), '');
  assert.equal(subnetBroadcast({ ...lan, address: '127.0.0.1' }), '');
  assert.equal(subnetBroadcast({ ...lan, address: '224.20.20.20' }), '');
});

test('all matching adapters are available but only an explicit match approves subnet broadcast', () => {
  const adapters = [broad, lan, loopback, wlan];
  for (const address of [auto, '', broad.address, loopback.address, '192.168.1.99', lan.address, wlan.address]) {
    const result = classify('192.168.1.255', address, adapters);
    assert.equal(result.kind, 'subnet-broadcast');
    assert.equal(result.isBroadcast, true);
    assert.deepEqual(result.matchingAdapters, [lan, wlan]);
    assert.equal(result.error === '', [lan.address, wlan.address].includes(address));
  }
});

test('duplicate source IPv4 on different interfaces blocks broadcast regardless of the masks', () => {
  const adapters = [lan, { ...broad, address: lan.address }];
  for (const host of ['192.168.1.255', '255.255.255.255']) {
    assert.match(classify(host, lan.address, adapters).error, /多张网卡/);
  }
});

test('limited broadcast requires a current, explicit non-loopback adapter even without a subnet broadcast', () => {
  const point = { ...lan, prefixLength: 31 };
  for (const address of [auto, loopback.address, '192.168.1.99', point.address]) {
    const result = classify('255.255.255.255', address, [point, loopback]);
    assert.equal(result.kind, 'limited-broadcast');
    assert.equal(result.isBroadcast, true);
    assert.deepEqual(result.matchingAdapters, [point]);
    assert.equal(result.error === '', address === point.address);
  }
  assert.ok(classify('255.255.255.255', lan.address, []).error);
});

test('ordinary IPv4, multicast, DNS and invalid input are distinct and do not enable broadcasts', () => {
  for (const [kind, targets] of [
    ['unicast', ['127.0.0.1', '192.168.1.7', '223.255.255.255', '240.0.0.0']],
    ['multicast', ['224.0.0.0', ' 224.20.20.20 ', '239.255.255.255']],
    ['hostname', ['localhost', 'dev-01.local.', 'device.example']],
    ['invalid', ['', auto, '01.1.1.1', '1.2.3', '224.999.1.1', '::1', 'http://host', 'a..b', 'host:9000']],
  ]) {
    for (const target of targets) {
      const result = classify(target, auto, [lan]);
      assert.equal(result.kind, kind, target);
      assert.equal(result.isBroadcast, false);
      assert.equal(!!result.error, kind === 'invalid', target);
    }
  }
});
