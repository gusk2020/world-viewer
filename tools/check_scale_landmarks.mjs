// Run with playwright importable (e.g. from a directory holding it) and the repo served on URL.
// Part of the Anti-KyTerra scale-bar verification; see anti-kytera/viewer/SCALE.md.
// Known ground distances measured with the bar: two named places on screen,
// their pixel separation times the bar's metres-per-pixel, against the
// published separation (Earth: WGS84 geodesics; others: IAU gazetteer
// centres on the body's sphere/ellipsoid via the great circle).
import { chromium } from 'playwright';
import fs from 'node:fs';
const URL = process.env.URL || 'http://127.0.0.1:8765/anti-kytera/viewer/';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
await page.route(/cdn\.jsdelivr\.net\/npm\/(three|ol)@[^/]+\/(.*)$/, (route) => {
  const [, pkg, rest] = route.request().url().match(/npm\/(three|ol)@[^/]+\/(.*)$/);
  const file = `${process.cwd()}/node_modules/${pkg}/${rest}`;
  return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript' }) : route.abort();
});
const ready = id => page.waitForFunction(x => window.__akWorldId === x && document.getElementById('loading')?.classList.contains('hidden'), id, { timeout: 120000 });
const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
// [body, A, B, published distance km, source]
const CASES = [
  ['kasoku-sekai', ['Tokyo Station', 139.7671, 35.6812], ['Osaka Station', 135.4959, 34.7025], 'wgs84', 'WGS84 ellipsoid geodesic (Vincenty, computed here)'],
  ['kasoku-sekai', ['London (Charing Cross)', -0.1246, 51.5073], ['Paris (Notre-Dame)', 2.3499, 48.8530], 'wgs84', 'WGS84 ellipsoid geodesic (Vincenty, computed here)'],
  ['dione', ['Mezentius', 177.0, 19.16], ['Tiburtus', 170.27, 29.11], null, 'IAU gazetteer centres, great circle on the body radius'],
  ['rhea', ['Tane', 302.6, -12.5], ['Ligoupup', 313.8, -14.5], null, 'IAU gazetteer centres, great circle on the body radius'],
  ['tethys', ['Salmoneus', 24.82, -1.77], ['Achilles', 35.62, 0.6], null, 'IAU gazetteer centres, great circle on the body radius'],
  ['mimas', ['Lot', 128.4, -31.46], ['Merlin', 140.99, -38.43], null, 'IAU gazetteer centres, great circle on the body radius'],
];
function vincenty([, L1, B1], [, L2, B2]) {
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), D = Math.PI / 180;
  const U1 = Math.atan((1 - f) * Math.tan(B1 * D)), U2 = Math.atan((1 - f) * Math.tan(B2 * D)), L = (L2 - L1) * D;
  let l = L, sS, cS, s, sA, c2A, c2M;
  for (let i = 0; i < 200; i++) {
    const sl = Math.sin(l), cl = Math.cos(l);
    sS = Math.hypot(Math.cos(U2) * sl, Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * cl);
    cS = Math.sin(U1) * Math.sin(U2) + Math.cos(U1) * Math.cos(U2) * cl; s = Math.atan2(sS, cS);
    sA = Math.cos(U1) * Math.cos(U2) * sl / sS; c2A = 1 - sA * sA; c2M = cS - 2 * Math.sin(U1) * Math.sin(U2) / c2A;
    const C = f / 16 * c2A * (4 + f * (4 - 3 * c2A)), lp = l;
    l = L + (1 - C) * f * sA * (s + C * sS * (c2M + C * cS * (-1 + 2 * c2M * c2M)));
    if (Math.abs(l - lp) < 1e-12) break;
  }
  const u2 = c2A * (a * a - b * b) / (b * b), A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))), Bc = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = Bc * sS * (c2M + Bc / 4 * (cS * (-1 + 2 * c2M * c2M) - Bc / 6 * c2M * (-3 + 4 * sS * sS) * (-3 + 4 * c2M * c2M)));
  return b * A * (s - dS) / 1000;
}
function gc(R, [, lo1, la1], [, lo2, la2]) {
  const D = Math.PI / 180;
  const c = Math.sin(la1 * D) * Math.sin(la2 * D) + Math.cos(la1 * D) * Math.cos(la2 * D) * Math.cos((lo2 - lo1) * D);
  return R * Math.acos(Math.min(1, Math.max(-1, c))) / 1000;
}
await page.goto(URL); await ready('kasoku-sekai');
for (const [body, A, B, km, src] of CASES.filter(c => c[4])) {
  if (body !== await page.evaluate(() => window.__akWorldId)) { await page.evaluate((x) => window.__ak.go(x), body); await ready(body); }
  const cfg = await page.evaluate(() => window.__ak.config());
  const lng = l => ((l + 540) % 360) - 180;
  const truth = km === 'wgs84' ? vincenty(A, B) : gc(cfg.body.radiusMetres, A, B);
  for (const mode of ['3d', '2d']) {
    if (await page.evaluate(() => window.__ak.mode()) !== mode) { await page.click('#view-toggle'); await page.waitForTimeout(800); }
    // look at the midpoint, zoomed so both fit
    const mid = [lng((lng(A[1]) + lng(B[1])) / 2 + (Math.abs(lng(A[1]) - lng(B[1])) > 180 ? 180 : 0)), (A[2] + B[2]) / 2];
    await page.evaluate(([a, b, z]) => window.__ak.look(a, b, z), [mid[0], mid[1], mode === '3d' ? (body === 'kasoku-sekai' ? 3.2 : 2.2) : (body === 'kasoku-sekai' ? 5 : 3)]);
    await settle();
    const s = await page.evaluate(() => window.__akScale);
    const [p, q] = await page.evaluate(([a, b]) => [window.__ak.project(a[1], a[2], window.__ak.height(a[1], a[2])), window.__ak.project(b[1], b[2], window.__ak.height(b[1], b[2]))], [[0, lng(A[1]), A[2]], [0, lng(B[1]), B[2]]]);
    const px = Math.hypot(q.x - p.x, q.y - p.y);
    const est = px * s.metresPerPixel / 1000;
    console.log(`${body} ${mode}: ${A[0]} - ${B[0]}: bar-estimate ${est.toFixed(1)} km vs published ${truth.toFixed(1)} km (${((est / truth - 1) * 100).toFixed(1)}%) [${src}] bar ${s.text}`);
  }
  if (await page.evaluate(() => window.__ak.mode()) !== '3d') { await page.click('#view-toggle'); await page.waitForTimeout(500); }
}
await browser.close();
