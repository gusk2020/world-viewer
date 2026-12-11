// The distance scale bar: how many metres of real ground one screen pixel
// spans, for whichever body is showing, in 3D and in 2D.
//
// Every body is drawn at radius 1 with its relief exaggerated, and some are
// drawn as a sphere although they are a flattened or elongated ellipsoid (the
// heights are stored above that ellipsoid; see tools/prepare_outer_dem.py).
// So "one world unit = body.radiusMetres" is only right on a round body at
// zero height. The real ground under the screen centre is found here from
// the body's own shape (its reference ellipsoid when it has one, else its
// reference sphere, plus the local height), and the scale is the ratio of a
// small step on that real surface to the same step on the drawn one -- taken
// along the screen's horizontal, because the bar is horizontal.
//
// Plain functions, no three.js and no DOM, so the test can check them
// against distances it works out on its own.

const DEG = Math.PI / 180;
const WEB_MERCATOR_RADIUS = 6378137;   // the sphere OpenLayers' EPSG:3857 resolution is measured on

// The body's reference shape: a triaxial ellipsoid [a, b, c] in metres
// (a toward longitude 0, b toward 90 E, c the spin axis), or null for a
// sphere of radius body.radiusMetres. Read from the same config fields the
// terrain pipeline used to remove that shape from the heights.
export function bodyShape(config) {
  const p = config.terrain?.processing || {};
  let ell = p.referenceEllipsoidMetres === "fit" ? p.fittedEllipsoidMetres : p.referenceEllipsoidMetres;
  if (Array.isArray(ell) && ell.length === 2) ell = [ell[0], ell[0], ell[1]];
  if (!Array.isArray(ell) || ell.length !== 3) ell = null;
  return { radius: config.body.radiusMetres, ellipsoid: ell };
}

// Reference radius (metres) in the direction of planetocentric lng/lat.
export function referenceRadius(shape, lng, lat) {
  if (!shape.ellipsoid) return shape.radius;
  const [a, b, c] = shape.ellipsoid;
  const cp = Math.cos(lat * DEG), x = cp * Math.cos(lng * DEG), y = cp * Math.sin(lng * DEG), z = Math.sin(lat * DEG);
  return 1 / Math.sqrt((x * x) / (a * a) + (y * y) / (b * b) + (z * z) / (c * c));
}

// Body-fixed position in metres of the ground at lng/lat, `height` metres
// above the reference shape.
export function surfacePoint(shape, lng, lat, height = 0) {
  const r = referenceRadius(shape, lng, lat) + height;
  const cp = Math.cos(lat * DEG);
  return [r * cp * Math.cos(lng * DEG), r * cp * Math.sin(lng * DEG), r * Math.sin(lat * DEG)];
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

// 2D (Web Mercator): ground metres per screen pixel, east-west, at latitude
// `lat`. `resolution` is OpenLayers' map units per pixel, which are metres
// on its own 6378137 m sphere; one pixel is therefore resolution/6378137
// radians of longitude on any body. Mercator is conformal, so at the centre
// the north-south scale is the same, but it changes with latitude across the
// screen -- the bar is only right at the centre's latitude, and says so.
export function metresPerPixel2D(shape, lng, lat, height, resolution) {
  const dLng = 0.01;
  const ground = dist(surfacePoint(shape, lng - dLng / 2, lat, height), surfacePoint(shape, lng + dLng / 2, lat, height));
  return (ground / (dLng * DEG)) * (resolution / WEB_MERCATOR_RADIUS);
}

// A round length close to `targetPixels` long: 1, 2 or 5 times a power of
// ten, in m below 1 km and km above.
export function niceScale(metresPerPixel, targetPixels = 96) {
  const target = metresPerPixel * targetPixels;
  const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
  const metres = [1, 2, 5, 10].reduce((best, step) =>
    Math.abs(step * magnitude - target) < Math.abs(best * magnitude - target) ? step : best) * magnitude;
  return {
    metres,
    pixels: Math.round(metres / metresPerPixel),
    text: metres >= 1000 ? `${Math.round(metres / 1000).toLocaleString("en-US")} km` : `${Math.round(metres)} m`,
  };
}
