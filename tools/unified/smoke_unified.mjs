// Browser checks for the unified build: filer (tree, sorts, moons under their
// parent, Earth's eras by period, close on choice), ↺ resets, the 16-colour
// map and its legend, long-term change (apply, cancel, cache, OFF restores
// the original exactly, cleared on a world switch), 2D (wraps sideways, black
// beyond the poles, scale bar follows the zoom, view kept across switches).
// Phone-sized viewport. PREVIEW_URL for the published preview, VENDOR_DIR
// for local runs without the CDN.
import { chromium } from 'playwright';
import fs from 'node:fs';
const URL = process.env.PREVIEW_URL || 'http://127.0.0.1:8765/anti-kytera/viewer/';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
if (process.env.VENDOR_DIR) await page.route(/cdn\.jsdelivr\.net\/npm\/(three|ol)@[^/]+\/(.*)$/, (route) => {
  const [, pkg, rest] = route.request().url().match(/npm\/(three|ol)@[^/]+\/(.*)$/);
  const file = `${process.env.VENDOR_DIR}/node_modules/${pkg}/${rest}`;
  return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript' }) : route.abort();
});
const errors = [], log = (...a) => console.log(...a), results = {};
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
const ready = (id) => page.waitForFunction((x) => window.__akWorldId === x && document.getElementById('loading').classList.contains('hidden'), id, { timeout: 120000 });
const fail = (m) => { throw Error(m); };
const vis = (sel) => page.locator(sel).isVisible();
const pixel = (x, y) => page.evaluate(([x, y]) => { const c = document.querySelector('#map2d canvas'); const g = document.createElement('canvas'); g.width = c.width; g.height = c.height; const t = g.getContext('2d'); t.drawImage(c, 0, 0); const r = c.width / c.clientWidth; return [...t.getImageData(Math.round(x * r), Math.round(y * r), 1, 1).data]; }, [x, y]);
try {
  for (let n = 0; n < 20; n++) { const r = await page.goto(URL, { waitUntil: 'domcontentloaded' }); if (r?.ok()) break; await page.waitForTimeout(10000); }
  await ready('kasoku-sekai');
  log('ready');
  // ---------------- filer
  await page.locator('#filer-open').click();
  if (!(await vis('#filer'))) fail('filer did not open');
  const top = await page.$$eval('#filer-list .filer-row', (rows) => rows.map((r) => [parseInt(r.style.paddingLeft), r.querySelector('.filer-name').dataset.id]));
  log('filer rows (dist asc):', top.map(([p, id]) => `${p > 10 ? '  ' : ''}${id}`).join(' '));
  const topIds = top.filter(([p]) => p < 10).map(([, id]) => id);
  if (topIds.includes('moon') || topIds.includes('titan') || topIds.includes('charon')) fail('a moon is at the top level');
  if (!topIds.includes('saturn')) fail('土星 folder missing');
  const earthKids = top.filter(([p]) => p > 10 && p < 30).map(([, id]) => id);
  for (const k of ['moon', 'earth:past', 'kasoku-sekai', 'earth:future']) if (!earthKids.includes(k)) fail(`地球 lacks ${k}: ${earthKids}`);
  results.filerDistOrder = topIds;
  for (const key of ['size', 'name', 'dist']) for (const dir of [0, 1]) {
    await page.locator(`#filer-sort [data-sort="${key}"]`).click();
    if (dir) await page.locator('#filer-dir').click();
    const ids = await page.$$eval('#filer-list .filer-row', (rows) => rows.filter((r) => parseInt(r.style.paddingLeft) < 10).map((r) => r.querySelector('.filer-name').dataset.id));
    results[`filer ${key} ${dir ? 'desc' : 'asc'}`] = ids;
    log(`sort ${key} ${dir ? 'desc' : 'asc'}:`, ids.join(' '));
    if (dir) await page.locator('#filer-dir').click();
  }
  const facts = JSON.parse(fs.readFileSync(new globalThis.URL('../../anti-kytera/viewer/worlds/body-facts.json', import.meta.url)));
  const sizes = results['filer size asc'].map((id) => (facts.bodies[id] || facts.containers[id]).radiusKm);
  if (sizes.some((v, i) => i && v < sizes[i - 1])) fail('size ascending is not ascending');
  // open 過去 and check the period folders, then pick an era: the sheet closes
  await page.locator('.filer-name[data-id="earth:past"]').click();
  await page.waitForSelector('.filer-name[data-id^="period:"]', { timeout: 20000 });
  const periods = await page.$$eval('.filer-name[data-id^="period:"]', (b) => b.map((x) => x.dataset.id.slice(7)));
  log('periods:', periods.join(' '));
  results.periods = periods;
  if (periods[0] !== 'エディアカラ紀' || periods.at(-1) !== '新第三紀') fail('period order');
  await page.locator('.filer-name[data-id="period:白亜紀"]').click();
  await page.locator('.filer-name[data-id="earth-eras/p100"]').click();
  await ready('earth-eras/p100');
  if (await vis('#filer')) fail('filer did not close after a choice');
  log('nav label:', await page.locator('#filer-open').textContent());
  // ◀ ▶ step through time
  await page.locator('#era-next').click(); await ready('earth-eras/p095');
  await page.locator('#era-prev').click(); await ready('earth-eras/p100');
  // a moon from the tree: open 土星 > タイタン
  await page.locator('#filer-open').click();
  await page.locator('.filer-name[data-id="saturn"]').click();
  await page.locator('.filer-name[data-id="titan"]').click();
  await ready('titan');
  if (!/タイタン/.test(await page.locator('#filer-open').textContent())) fail('nav does not show タイタン');
  if (await vis('#era-prev')) fail('era step shown on Titan');
  // back to Earth
  await page.locator('#world-select').evaluate((el) => { el.value = 'kasoku-sekai'; el.dispatchEvent(new Event('change')); });
  await ready('kasoku-sekai');

  // ---------------- resets
  await page.locator('#sea-level-slider').evaluate((el) => { el.value = '-6'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.locator('#climate-temp-slider').evaluate((el) => { el.value = '4'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  log('moved:', await page.locator('#sea-level-readout').textContent(), await page.locator('#climate-temp-readout').textContent());
  await page.locator('#sea-reset').click(); await page.locator('#temp-reset').click();
  const after = [await page.locator('#sea-level-readout').textContent(), await page.locator('#climate-temp-readout').textContent()];
  log('after ↺:', after.join(' '));
  if (after[0] !== '±0m' || after[1] !== '14℃') fail('reset did not restore 0 m / 14 C');

  // ---------------- 16 colours
  await page.locator('[data-surface="climate16"]').click();
  await page.waitForFunction(() => /mm\/年/.test(document.getElementById('ak-readout').textContent));
  if (!(await vis('#legend16'))) fail('16-colour legend not shown');
  const cells = await page.locator('#legend16 i').count();
  if (cells < 16) fail(`legend has ${cells} swatches`);
  const legendText = await page.locator('#legend16').textContent();
  for (const w of ['0℃未満', '20℃以上', '250mm未満', '1000mm以上', '陸の氷', '海氷']) if (!legendText.includes(w)) fail(`legend lacks ${w}`);
  await page.locator('#legend16').click();
  if (!(await page.locator('#legend16').evaluate((e) => e.classList.contains('big')))) fail('legend does not enlarge');
  await page.locator('#legend16').click();
  for (const [lng, lat, want] of [[25, 23, '250mm未満'], [-60, -3, '1000mm以上']]) {
    await page.evaluate(([a, b]) => window.__ak.look(a, b, 2.5), [lng, lat]);
    await page.waitForFunction((w) => document.getElementById('ak-readout').textContent.includes(w), want, { timeout: 8000 }).catch(() => {});
    const t = await page.locator('#ak-readout').textContent();
    log('readout', lng, lat, t.replace(/\s+/g, ' ').slice(0, 120));
    if (!t.includes(want)) fail(`climate16 readout at ${lng},${lat} should say ${want}`);
  }

  // ---------------- long-term change
  const hashBed = () => page.evaluate(() => { let h = 0; const s = window.__akStagesForTest?.(); return h; });
  results.layout = await page.evaluate(() => { const h = innerHeight, r = (id) => document.getElementById(id)?.getBoundingClientRect();
    const t = r('sea-level-control'), b = r('bottom-controls'); return { viewport: h, topBottom: Math.round(t.bottom), bottomTop: Math.round(b.top), mapShare: +((b.top - t.bottom) / h).toFixed(3) }; });
  log('layout (panel closed):', JSON.stringify(results.layout));
  await page.locator('#evolve-open').click();
  if (!(await vis('#evolve-panel'))) fail('evolve panel did not open');
  results.evolvePanel = await page.evaluate(() => { const r = document.getElementById('evolve-panel').getBoundingClientRect(); return { height: Math.round(r.height), share: +(r.height / innerHeight).toFixed(3) }; });
  log('evolve panel:', JSON.stringify(results.evolvePanel));
  await page.screenshot({ path: process.env.SHOT || '/tmp/evolve-panel.png' });
  if (await page.locator('#evolve-apply').isEnabled()) fail('apply enabled with everything OFF');
  const REF = JSON.parse(fs.readFileSync(new globalThis.URL('./game_reference.json', import.meta.url)));
  for (const row of ['shore', 'land', 'ice']) if ((await page.locator(`#evolve-${row} button`).count()) !== 6) fail(`row ${row} lacks 6 levels`);
  if (!/目標/.test(await page.locator('#evolve-shore [data-level="5"]').getAttribute('title'))) fail('no target in the 極 detail');
  const setLv = async (row, lv) => page.locator(`#evolve-${row} [data-level="${lv}"]`).click();
  const applyWait = async (ms = 300000) => {
    const t = Date.now();
    await page.locator('#evolve-apply').click();
    await page.waitForFunction(() => window.__akEvolve && !document.getElementById('evolve-progress').offsetParent, null, { timeout: ms });
    return Date.now() - t;
  };
  // cancel: start the strongest coast run and stop it
  await setLv('shore', 5);
  await page.locator('#evolve-apply').click();
  await page.waitForSelector('#evolve-progress:not([hidden])');
  await page.waitForTimeout(800);
  await page.locator('#evolve-cancel').click();
  if (await page.evaluate(() => window.__akEvolve)) fail('cancel left a result');
  if (!(await page.evaluate(() => window.__ak.bedCheck()))) fail('cancel damaged the original bed');
  log('cancel:', await page.locator('#evolve-status').textContent());
  // individual and joint runs at 14 C / 0 m, checked against node's reference
  // results. Coastline only: the same bed, cell for cell (hash). With land
  // smoothing: Chromium's and node's V8 differ in the last bit of some powers
  // (0.37 ** 0.25), so the bed hash cannot match; the totals must agree to
  // 0.1% (another engine version differs by far more).
  const runs = {};
  const near = (ev, ref) => ['meanAbsDzLandM', 'erodedM3', 'creptM3', 'zoneMovedM3'].every((k) => Math.abs(ev.stats.coast[k] - ref[k]) <= 1e-3 * Math.max(1, Math.abs(ref[k])));
  const rel = (ev, ref) => ['meanAbsDzLandM', 'creptM3'].map((k) => `${k} ${ev.stats.coast[k].toPrecision(8)} / node ${ref[k].toPrecision(8)}`).join(', ');
  for (const [s, l] of [[2, 0], [2, 2]]) {
    await setLv('shore', s); await setLv('land', l); await setLv('ice', 0);
    const ms = await applyWait();
    const ev = await page.evaluate(() => window.__akEvolve);
    runs[`${s},${l}`] = { ms, workerMs: ev.stats.ms, bedHash: ev.bedHash, cached: ev.cached };
    const ref = REF.runs[`${s},${l}`];
    log(`shore ${s} land ${l}: ${ms} ms, hash ${ev.bedHash} (node ${ref.bedHash}); ${rel(ev, ref)}`);
    if (l ? !near(ev, ref) : ev.bedHash !== ref.bedHash) fail(`shore ${s} land ${l} differs from node's result`);
  }
  // land OFF again: back to the shore-only result (from cache: same key)
  await setLv('land', 0);
  await applyWait();
  if ((await page.evaluate(() => window.__akEvolve.bedHash)) !== REF.runs['2,0'].bedHash) fail('land OFF did not return to the shore-only result');
  // shore OFF, land on: recomputed from the original, equals node's land-only
  await setLv('shore', 0); await setLv('land', 2);
  runs['0,2'] = { ms: await applyWait() };
  { const ev = await page.evaluate(() => window.__akEvolve); runs['0,2'].bedHash = ev.bedHash;
    log(`land only: ${rel(ev, REF.runs['0,2'])}`);
    if (!near(ev, REF.runs['0,2']) || ev.stats.coast.zoneMovedM3 !== 0) fail('shore OFF (land only) differs from node'); }
  // re-apply the joint setting: the cached result, not a second pass on top
  await setLv('shore', 2);
  await applyWait();
  { const ev = await page.evaluate(() => window.__akEvolve);
    if (!ev.cached || ev.bedHash !== runs['2,2'].bedHash) fail('re-applying shore+land did not give the same result'); }
  results.gameRuns = runs; results.engineRef = REF.engineSha256;
  log('partial OFF ok; status:', (await page.locator('#evolve-status').textContent()).replace(/\n/g, ' | '));
  // all three together at -8 K: coast 弱 + land 弱 + ice 中
  await page.locator('#climate-temp-slider').evaluate((el) => { el.value = '6'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await setLv('shore', 2); await setLv('land', 2); await setLv('ice', 3);
  results.browserRunMs = await applyWait();
  const ev = await page.evaluate(() => window.__akEvolve);
  log(`all three: ${results.browserRunMs} ms (worker ${ev.stats.ms} ms): dSea ${ev.dSea.toFixed(1)} dTfb ${ev.dTfb.toFixed(2)} balance ${ev.stats.coast.balanceRelative}`);
  log('status:', (await page.locator('#evolve-status').textContent()).replace(/\n/g, ' | '));
  if (!(ev.dSea < 0)) fail('cold run did not lower the sea');
  if (!(ev.stats.coast.balanceRelative < 1e-9)) fail('sediment budget not closed');
  // same again: cached, identical
  let t0 = Date.now();
  await page.locator('#evolve-apply').click();
  await page.waitForFunction(() => window.__akEvolve?.cached, null, { timeout: 10000 });
  results.cachedMs = Date.now() - t0;
  log('cached re-apply', results.cachedMs, 'ms');
  // stale warning after a slider move
  await page.locator('#climate-temp-slider').evaluate((el) => { el.value = '8'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(400);
  if (!/変わりました/.test(await page.locator('#evolve-status').textContent())) fail('no stale-condition warning');
  // compare shows the original, OFF restores
  await page.locator('#evolve-compare').click();
  if (!/比較中/.test(await page.locator('#evolve-status').textContent())) fail('compare does not say so');
  await page.locator('#evolve-compare').click();
  await page.locator('#evolve-alloff').click();
  if (await page.evaluate(() => window.__akEvolve)) fail('全OFF left a result');
  const restored = await page.evaluate(() => window.__ak.bedCheck());
  log('restored bed equals original:', restored);
  if (!restored) fail('OFF did not restore the original bed exactly');
  // a result is cleared by a world switch
  await setLv('ice', 1);
  await page.locator('#evolve-apply').click();
  await page.waitForFunction(() => window.__akEvolve, null, { timeout: 120000 });
  await page.locator('#evolve-close').click();
  await page.locator('#world-select').evaluate((el) => { el.value = 'mars'; el.dispatchEvent(new Event('change')); }); await ready('mars');
  if (await page.evaluate(() => window.__akEvolve)) fail('result carried to Mars');
  await page.locator('#world-select').evaluate((el) => { el.value = 'kasoku-sekai'; el.dispatchEvent(new Event('change')); }); await ready('kasoku-sekai');
  if (!(await page.evaluate(() => window.__ak.bedCheck()))) fail('Earth came back processed');
  await page.locator('#temp-reset').click();

  // ---------------- 2D
  await page.locator('[data-surface="bed"]').click();
  await page.evaluate(() => window.__ak.look(170, 60, 2));
  await page.locator('#view-toggle').click();
  await page.waitForTimeout(2500);
  const v0 = await page.evaluate(() => window.__ak.view());
  log('2D view', JSON.stringify(v0));
  // black above the top edge of the world at low zoom
  await page.evaluate(() => window.__ak.look(0, 80, 1));
  await page.waitForTimeout(2500);
  const top2 = await pixel(200, 30), mid2 = await pixel(200, 600);
  log('2D pixel near top', top2, 'middle', mid2);
  if (top2[0] + top2[1] + top2[2] > 10) fail('not black beyond the pole');
  // sideways wrap: drag far east, still drawn
  for (let n = 0; n < 6; n++) { await page.mouse.move(350, 450); await page.mouse.down(); await page.mouse.move(50, 450, { steps: 4 }); await page.mouse.up(); }
  await page.waitForTimeout(2000);
  const wrapPx = await pixel(200, 450);
  log('after dragging east', JSON.stringify(await page.evaluate(() => window.__ak.view())), wrapPx);
  if (wrapPx[0] + wrapPx[1] + wrapPx[2] < 20) fail('map not drawn after wrapping');
  // scale bar follows zoom
  await page.evaluate(() => window.__ak.look(0, 0, 3)); await page.waitForTimeout(1500);
  const s3 = await page.evaluate(() => window.__akScale.metresPerPixel);
  await page.evaluate(() => window.__ak.look(0, 0, 5)); await page.waitForTimeout(1500);
  const s5 = await page.evaluate(() => window.__akScale.metresPerPixel);
  await page.evaluate(() => window.__ak.look(0, 60, 5)); await page.waitForTimeout(1500);
  const s5n = await page.evaluate(() => window.__akScale.metresPerPixel);
  log('2D m/px zoom3', s3.toFixed(0), 'zoom5', s5.toFixed(0), 'zoom5 at 60N', s5n.toFixed(0));
  if (!(Math.abs(s3 / s5 - 4) < 0.1)) fail('scale bar does not follow zoom');
  if (!(Math.abs(s5n / s5 - 0.5) < 0.05)) fail('scale bar does not follow latitude (cos 60 = 0.5)');
  // view kept across a stage change and a temperature change
  const vA = await page.evaluate(() => window.__ak.view());
  await page.locator('[data-surface="veg"]').click(); await page.waitForTimeout(800);
  await page.locator('#climate-temp-slider').evaluate((el) => { el.value = '16'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(800);
  const vB = await page.evaluate(() => window.__ak.view());
  if (Math.abs(vA.lng - vB.lng) > 1e-6 || Math.abs(vA.lat - vB.lat) > 1e-6 || Math.abs(vA.zoom - vB.zoom) > 1e-6) fail('2D view moved on a stage/temperature change');
  await page.locator('#temp-reset').click();
  await page.locator('#view-toggle').click();
  await page.waitForTimeout(800);
  // minimise
  await page.locator('#minimize').click();
  if (await vis('#sea-level-control') || !(await vis('#mini-open'))) fail('minimise');
  await page.locator('#mini-open').click();
  if (!(await vis('#sea-level-control'))) fail('restore after minimise');
  if (errors.length) fail(errors.join('\n'));
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
  log('unified smoke passed');
} catch (e) {
  await page.screenshot({ path: '/tmp/unified-failure.png' }).catch(() => {});
  console.error('FAILED:', e.message, errors);
  process.exitCode = 1;
} finally { await browser.close(); }
