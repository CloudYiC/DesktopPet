import {
  ecefToGeodetic, enuToGeodetic, geodeticToEcef, geodeticToEnu,
  type Ecef, type Enu, type Geodetic,
} from './coordinateModel';

export const modes = { geo: '经纬度', ecef: '地心 XYZ', enu: '东北天' };
export type Mode = keyof typeof modes;
export type Draft = [string, string, string];
export const empty: Draft = ['', '', ''];
export const labels = {
  geo: ['经度', '纬度', '椭球高'],
  ecef: ['X', 'Y', 'Z'],
  enu: ['东 E', '北 N', '天 U'],
};
export function unit(mode: Mode, index: number) {
  return mode === 'geo' && index < 2 ? '°' : 'm';
}

export function decimal(value: number, digits: number) {
  const text = value.toFixed(digits);
  return Number(text) === 0 ? (0).toFixed(digits) : text;
}

export interface Conversion {
  geo?: Geodetic;
  ecef?: Ecef;
  enu?: Enu;
  angles?: [number, number];
  pointError?: string;
  originError?: string;
  pointEstimated?: boolean;
  originEstimated?: boolean;
}

function read(text: string, label: string) {
  const value = text.trim();
  if (!value) return undefined;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
    throw new Error(label + '应为有效数字。');
  }
  return Number(value);
}

function parseGeo(draft: Draft, assumeHeight: boolean) {
  const [longitude, latitude, height] = draft.map((value, i) => read(value, labels.geo[i]));
  if (longitude !== undefined && Math.abs(longitude) > 180) throw new Error('经度范围为 −180° 到 180°。');
  if (latitude !== undefined && Math.abs(latitude) > 90) throw new Error('纬度范围为 −90° 到 90°。');
  if (longitude === undefined || latitude === undefined) return {};
  const angles: [number, number] = [longitude, latitude];
  if (height === undefined && !assumeHeight) return { angles };
  const geo = { longitude, latitude, height: height ?? 0 };
  const ecef = geodeticToEcef(geo);
  return { angles, geo, ecef, estimated: height === undefined };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '请检查输入范围。';
}

// A missing or invalid reference must never suppress a valid absolute position.
export function convert(mode: Mode, point: Draft, origin: Draft, assumeHeight: boolean): Conversion {
  const result: Conversion = {};
  let reference: Geodetic | undefined;
  try {
    const parsed = parseGeo(origin, assumeHeight);
    reference = parsed.geo;
    result.originEstimated = parsed.estimated;
    if (parsed.angles && !reference) result.originError = '请补充原点椭球高，或选择按 0 m 估算。';
  } catch (error) {
    result.originError = message(error);
  }
  try {
    if (mode === 'geo') {
      const parsed = parseGeo(point, assumeHeight);
      result.angles = parsed.angles;
      result.geo = parsed.geo;
      result.ecef = parsed.ecef;
      result.pointEstimated = parsed.estimated;
    } else {
      const [a, b, c] = point.map((value, i) => read(value, labels[mode][i]));
      if (a === undefined || b === undefined || c === undefined) return result;
      if (mode === 'ecef') {
        const xyz = { x: a, y: b, z: c };
        result.geo = ecefToGeodetic(xyz);
        result.ecef = xyz;
      } else if (reference) {
        const offset = { east: a, north: b, up: c };
        result.geo = enuToGeodetic(offset, reference);
        result.ecef = geodeticToEcef(result.geo);
        result.enu = offset;
        result.pointEstimated = result.originEstimated;
      } else return result;
    }
    if (result.geo && reference && !result.enu) result.enu = geodeticToEnu(result.geo, reference);
  } catch (error) {
    return { pointError: message(error), originError: result.originError };
  }
  return result;
}

export function values(mode: Mode, result: Conversion): (number | undefined)[] | undefined {
  if (mode === 'geo') {
    const p = result.geo;
    return p ? [p.longitude, p.latitude, p.height] : result.angles && [...result.angles, undefined];
  }
  if (mode === 'ecef') {
    const p = result.ecef;
    return p && [p.x, p.y, p.z];
  }
  const p = result.enu;
  return p && [p.east, p.north, p.up];
}

export function asDraft(mode: Mode, result: Conversion): Draft | undefined {
  const data = values(mode, result);
  if (!data || result.pointEstimated || (mode === 'enu' && result.originEstimated)) return;
  // Keep more digits than the display when switching input frames.
  return data.map((v, i) => v === undefined ? '' : String(Number(decimal(v, unit(mode, i) === '°' ? 12 : 7)))) as Draft;
}
