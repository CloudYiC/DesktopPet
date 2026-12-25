#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'frontend/node_modules/typescript'));
const filename = path.join(root, 'frontend/src/toolbox/coordinateModel.ts');
const loaded = new Module(filename, module);
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { geodeticToEcef, ecefToGeodetic, geodeticToEnu, enuToGeodetic } = loaded.exports;

const origin = { latitude: 0, longitude: 0, height: 0 };
function close(actual, expected, epsilon = 1e-6) {
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Math.abs(actual[key] - value) <= epsilon, key + ': ' + actual[key] + ' ≠ ' + value);
  }
}

test('WGS 84 ellipsoid axes and polar longitude convention', () => {
  close(geodeticToEcef(origin), { x: 6378137, y: 0, z: 0 });
  close(geodeticToEcef({ ...origin, longitude: 90 }), { x: 0, y: 6378137, z: 0 });
  for (const sign of [-1, 1]) {
    const pole = { latitude: sign * 90, longitude: 135, height: 3 };
    const ecef = geodeticToEcef(pole);
    close(ecef, { x: 0, y: 0, z: sign * 6356755.314245179 });
    close(ecefToGeodetic(ecef), { ...pole, longitude: 0 });
  }
});

test('matches public PROJ cart and topocentric examples to a millimetre', () => {
  // PROJ examples default to GRS80; its difference from WGS 84 is below this tolerance.
  // https://proj.org/en/stable/operations/conversions/cart.html
  const point = { latitude: 45.3935192042, longitude: 17.7562015132, height: 133.12 };
  close(geodeticToEcef(point), { x: 4272922.1553, y: 1368283.0597, z: 4518261.3501 }, 0.001);
  // https://proj.org/en/stable/operations/conversions/topocentric.html
  const start = { latitude: 55, longitude: 5, height: 200 };
  const target = { latitude: 53.80939444, longitude: 2.12955, height: 73 };
  const enu = { east: -189013.869, north: -128642.040, up: -4220.171 };
  close(geodeticToEnu(target, start), enu, 0.001);
  close(geodeticToEcef(enuToGeodetic(enu, start)), geodeticToEcef(target), 0.001);
});

test('ENU signs, pure height changes, and short crossings of the date line', () => {
  const start = { latitude: -33.6, longitude: 153.2, height: -30 };
  close(geodeticToEnu(start, start), { east: 0, north: 0, up: 0 });
  close(geodeticToEnu({ ...start, height: 10 }, start), { east: 0, north: 0, up: 40 });
  const dateLine = geodeticToEnu({ ...origin, longitude: -179.999 }, { ...origin, longitude: 179.999 });
  close(dateLine, { east: 222.638982, north: 0, up: -0.003886 });
  const dx = enuToGeodetic({ east: -10, north: 2, up: 3 }, origin);
  close(geodeticToEcef(dx), { x: 6378140, y: -10, z: 2 });
});

test('round trips preserve near-pole, below-ellipsoid and orbital positions', () => {
  const start = { latitude: 30, longitude: 115, height: 30 };
  for (const latitude of [-89.99999999, -55, 0, 32.091, 89.99999999]) {
    for (const longitude of [-180, -116.39, 0, 148.15, 180]) {
      for (const height of [-6000000, -414, 0, 1234.567, 35786000, 1000000000]) {
        const point = { latitude, longitude, height };
        const ecef = geodeticToEcef(point);
        const inverse = ecefToGeodetic(ecef);
        close(inverse, { latitude, longitude }, 1e-10);
        close(inverse, { height });
        // Longitude at a pole and ±180° wrapping are best compared in Cartesian space.
        close(geodeticToEcef(enuToGeodetic(geodeticToEnu(point, start), start)), ecef, 2e-6);
      }
    }
  }
});

test('invalid inputs, overflow and points near the geocentre do not produce plausible results', () => {
  for (const patch of [{ latitude: -90.001 }, { longitude: 181 }, { height: -6378137 }, { height: 1e20 },
    { latitude: NaN }, { longitude: Infinity }, { height: null }]) {
    assert.throws(() => geodeticToEcef({ ...origin, ...patch }));
    assert.throws(() => geodeticToEnu(origin, { ...origin, ...patch }));
  }
  for (const x of [0, 0.001, -100, NaN, Infinity, Number.MAX_VALUE]) {
    assert.throws(() => ecefToGeodetic({ x, y: 0, z: 0 }));
  }
  assert.throws(() => ecefToGeodetic({ x: 6378137, y: null, z: 0 }));
  for (const up of [NaN, Infinity, -6378137, Number.MAX_VALUE]) {
    assert.throws(() => enuToGeodetic({ east: 0, north: 0, up }, origin));
  }
});
