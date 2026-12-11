// Run with playwright importable (e.g. from a directory holding it) and the repo served on URL.
// Part of the Anti-KyTerra scale-bar verification; see anti-kytera/viewer/SCALE.md.
// Scale-bar accuracy: for every body, in 3D and 2D, compare the bar's
// metres-per-pixel with a measurement made independently -- two ground points
// a known distance apart on the body's real shape (computed here, not by the
// app), projected to the screen by the app's own camera / map.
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
const errors = []; page.on('pageerror', e => errors.push(e.message));
const D = Math.PI / 180;
// independent shape: reference ellipsoid (or sphere) + height
function shapeOf(c) {
  const p = c.terrain?.processing || {};
  let e = p.referenceEllipsoidMetres === 'fit' ? p.fittedEllipsoidMetres : p.referenceEllipsoidMetres;
  if (Array.isArray(e) && e.length === 2) e = [e[0], e[0], e[1]];
  return Array.isArray(e) && e.length === 3 ? e : [c.body.radiusMetres, c.body.radiusMetres, c.body.radiusMetres];
}
function pt([a, b, c], lng, lat, h) {
  const x = Math.cos(lat * D) * Math.cos(lng * D), y = Math.cos(lat * D) * Math.sin(lng * D), z = Math.sin(lat * D);
  const r = 1 / Math.sqrt(x * x / a / a + y * y / b / b + z * z / c / c) + h;
  return [r * x, r * y, r * z];
}
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const ready = id => page.waitForFunction(x => window.__akWorldId === x && document.getElementById('loading')?.classList.contains('hidden'), id, { timeout: 120000 });
const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
await page.goto(URL); await ready('kasoku-sekai');
const ids = (await page.evaluate(() => [...document.querySelectorAll('#world-select option')].map(o => o.value))).filter(i => !process.env.ONLY || process.env.ONLY.split(' ').includes(i));
const rows = []; let worst = 0;
async function measure(id, cfg, mode, lng, lat, zoom) {
  await page.evaluate(([a, b, z]) => window.__ak.look(a, b, z), [lng, lat, zoom]); await settle();
  const v = await page.evaluate(() => window.__ak.view());
  const s = await page.evaluate(() => window.__akScale);
  const hidden = await page.evaluate(() => document.getElementById('scale-bar').hidden);
  const shape = shapeOf(cfg);
  const h = await page.evaluate(([a, b]) => window.__ak.height(a, b), [v.lng, v.lat]);
  // ground step east, about 12 px long by the bar's own claim
  const want = s.metresPerPixel * 12;
  const perDeg = dist(pt(shape, v.lng - .005, v.lat, h), pt(shape, v.lng + .005, v.lat, h)) / .01;
  const dl = want / perDeg;
  const ground = dist(pt(shape, v.lng - dl / 2, v.lat, h), pt(shape, v.lng + dl / 2, v.lat, h));
  const [p, q] = await page.evaluate(([a, b, d, hh]) => [window.__ak.project(a - d / 2, b, hh), window.__ak.project(a + d / 2, b, hh)], [v.lng, v.lat, dl, h]);
  const px = Math.hypot(q.x - p.x, q.y - p.y);
  const meas = ground / px;
  const err = (s.metresPerPixel / meas - 1) * 100;
  const shownErr = ((s.metres / s.pixels) / meas - 1) * 100;
  worst = Math.max(worst, Math.abs(err));
  rows.push([id, mode, v.lng.toFixed(1), v.lat.toFixed(1), v.zoom.toFixed(2), s.text, s.pixels, meas.toFixed(1), err.toFixed(2) + '%', shownErr.toFixed(2) + '%', hidden ? 'HIDDEN' : '']);
}
for (const id of ids) {
  if (id !== await page.evaluate(() => window.__akWorldId)) { await page.evaluate((x) => window.__ak.go(x), id); await ready(id); }
  const cfg = await page.evaluate(() => window.__ak.config());
  if (await page.evaluate(() => window.__ak.mode()) !== '3d') await page.click('#view-toggle');
  for (const [lng, lat, z] of [[0, 0, 2], [60, 45, 3], [-120, -70, 4], [150, 10, 5]]) await measure(id, cfg, '3d', lng, lat, z);
  // sliders must not move the bar
  const before = await page.evaluate(() => window.__akScale.metresPerPixel);
  await page.evaluate(() => { for (const [i, v] of [['sea-level-slider', 30], ['climate-temp-slider', 20]]) { const e = document.getElementById(i); if (!e) continue; e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); } });
  await page.waitForTimeout(1500); await settle();
  const after = await page.evaluate(() => window.__akScale.metresPerPixel);
  rows.push([id, 'sliders', '', '', '', '', '', '', (Math.abs(after / before - 1) * 100).toFixed(4) + '% change', '', '']);
  await page.evaluate(() => { for (const [i, v] of [['sea-level-slider', 0], ['climate-temp-slider', 14]]) { const e = document.getElementById(i); if (!e) continue; e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); } });
  if (!(await page.evaluate(() => document.getElementById('view-toggle').hidden))) {
    await page.click('#view-toggle'); await page.waitForTimeout(800);
    for (const [lng, lat, z] of [[0, 0, 2], [60, 45, 4], [-120, -70, 6], [150, 10, 8]]) await measure(id, cfg, '2d', lng, lat, z);
    await page.click('#view-toggle'); await page.waitForTimeout(500);
  }
}
console.log(['body', 'mode', 'lng', 'lat', 'zoom', 'bar', 'px', 'measured m/px', 'err(mpp)', 'err(shown)', ''].join('\t'));
for (const r of rows) console.log(r.join('\t'));
console.log('worst |err| %', worst.toFixed(3), 'errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
