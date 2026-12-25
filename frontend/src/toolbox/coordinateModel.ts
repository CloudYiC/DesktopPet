/** WGS 84: angles in decimal degrees, ellipsoidal height and linear coordinates in metres. */
export type Geodetic = { latitude: number; longitude: number; height: number };
export type Ecef = { x: number; y: number; z: number };
export type Enu = { east: number; north: number; up: number };

const RAD = Math.PI / 180;
const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);

// Keep the ambiguous region around Earth's centre out of the inverse transform.
const MIN_HEIGHT = -6_000_000;
const MAX_HEIGHT = 1_000_000_000;

function checkedHeight(h: number, tolerance = 0): number {
  if (!Number.isFinite(h) || h < MIN_HEIGHT - tolerance || h > MAX_HEIGHT + tolerance) {
    throw new Error('椭球高超出范围（−6000000 至 1000000000 米），请检查坐标和单位。');
  }
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, h));
}

function angles({ latitude, longitude }: Geodetic) {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) throw new Error('纬度应在 −90° 到 90° 之间。');
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) throw new Error('经度应在 −180° 到 180° 之间。');
  return {
    sinLat: Math.sin(latitude * RAD), cosLat: Math.abs(latitude) === 90 ? 0 : Math.cos(latitude * RAD),
    sinLon: Math.sin(longitude * RAD), cosLon: Math.cos(longitude * RAD),
  };
}

function primeVerticalRadius(sinLat: number) {
  return A / Math.sqrt(1 - E2 * sinLat * sinLat);
}

export function geodeticToEcef(point: Geodetic): Ecef {
  const { sinLat, cosLat, sinLon, cosLon } = angles(point);
  const height = checkedHeight(point.height);
  const n = primeVerticalRadius(sinLat);
  const p = (n + height) * cosLat;
  return { x: p * cosLon, y: p * sinLon, z: (n * (1 - E2) + height) * sinLat };
}

export function ecefToGeodetic({ x, y, z }: Ecef): Geodetic {
  if (![x, y, z].every(Number.isFinite)) throw new Error('地心坐标必须是有限数值。');
  const p = Math.hypot(x, y);
  const radius = Math.hypot(p, z);
  if (radius < A * (1 - F) + MIN_HEIGHT - 1e-6) throw new Error('坐标过于接近地心，请检查 XYZ 数值和单位。');

  // Solve for geodetic latitude without dividing by cos(latitude) near a pole.
  let lat = Math.atan2(z, p * (1 - E2));
  for (let i = 0; i < 20; i++) {
    const s = Math.sin(lat);
    const next = Math.atan2(z + E2 * primeVerticalRadius(s) * s, p);
    if (Math.abs(next - lat) < 1e-15) break;
    lat = next;
  }
  const s = Math.sin(lat);
  // Project onto the local normal; allow sub-micrometre rounding at the domain limits.
  const h = p * Math.cos(lat) + z * s - A * Math.sqrt(1 - E2 * s * s);
  return {
    latitude: lat / RAD,
    longitude: p === 0 ? 0 : Math.atan2(y, x) / RAD, // Longitude is arbitrary on the polar axis.
    height: checkedHeight(h, 1e-6),
  };
}

// ECEF displacement projected onto the origin's tangent plane and ellipsoid normal.
// https://gssc.esa.int/navipedia/index.php/Transformations_between_ECEF_and_ENU_coordinates
export function geodeticToEnu(point: Geodetic, origin: Geodetic): Enu {
  const target = geodeticToEcef(point);
  const start = geodeticToEcef(origin);
  const { sinLat, cosLat, sinLon, cosLon } = angles(origin);
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const dz = target.z - start.z;
  const radial = cosLon * dx + sinLon * dy;
  return {
    east: -sinLon * dx + cosLon * dy,
    north: -sinLat * radial + cosLat * dz,
    up: cosLat * radial + sinLat * dz,
  };
}

export function enuToGeodetic({ east, north, up }: Enu, origin: Geodetic): Geodetic {
  if (![east, north, up].every(Number.isFinite)) throw new Error('东、北、天坐标必须是有限数值。');
  const start = geodeticToEcef(origin);
  const { sinLat, cosLat, sinLon, cosLon } = angles(origin);
  const radial = cosLat * up - sinLat * north;
  return ecefToGeodetic({
    x: start.x + cosLon * radial - sinLon * east,
    y: start.y + sinLon * radial + cosLon * east,
    z: start.z + sinLat * up + cosLat * north,
  });
}
