// Phone-width smoke test for the Earth eras (anti-kytera/viewer, js/earth-eras.js).
//   PREVIEW_URL=... node tools/smoke_earth_eras.mjs        (VENDOR_DIR for local runs, as smoke_expanded.mjs)
// Checks: the 年代 rows appear only for Earth; past and every future scenario
// load; all seven stages, 標準 and 標高色 draw with era notes; sea level and mean
// temperature move the stages; 2D works and stays 2D across an era switch;
// repeated switching leaves one canvas; other bodies hide the rows.
import { chromium } from 'playwright';
import fs from 'node:fs';

const URL = process.env.PREVIEW_URL || 'http://127.0.0.1:8765/anti-kytera/viewer/';
const SHOTS = process.env.SHOT_DIR || '';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-precise-memory-info'] });
const page = await browser.newPage({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
const errors = [];
if (process.env.VENDOR_DIR) {
  await page.route(/cdn\.jsdelivr\.net\/npm\/(three|ol)@[^/]+\/(.*)$/, (route) => {
    const [, pkg, rest] = route.request().url().match(/npm\/(three|ol)@[^/]+\/(.*)$/);
    const file = `${process.env.VENDOR_DIR}/node_modules/${pkg}/${rest}`;
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript' }) : route.abort();
  });
  await page.route(/tile\.openstreetmap\.org/, (r) => r.abort());
}
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|tile\.openstreetmap|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); });
const ready = (id) => page.waitForFunction((x) => window.__akWorldId === x && document.getElementById('loading')?.classList.contains('hidden'), id, { timeout: 120000 });
const visible = (sel) => page.locator(sel).isVisible();
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const results = [];
const log = (...a) => { console.log(...a); results.push(a.join(' ')); };
const timed = async (label, fn) => { const t = Date.now(); await fn(); const ms = Date.now() - t; log(label, `${ms} ms`); return ms; };

async function stagesAll(tag) {
  for (const s of ['standard', 'elevation', 'bed', 'sea', 't2m', 'hum', 'precip', 'ice', 'veg']) {
    await page.locator(`[data-surface="${s}"]`).click();
    await page.waitForTimeout(150);
    const score = await page.locator('#ak-score').textContent();
    if (!score) throw Error(`${tag} ${s}: empty score line`);
  }
  await page.locator('#note-toggle').click();
  const note = await page.locator('#ak-note').textContent();
  await page.locator('#note-toggle').click();
  return note;
}

try {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await ready('kasoku-sekai');
  if (!(await visible('#era-row'))) throw Error('era row hidden on Earth');
  if (await visible('#era-step-row')) throw Error('era slider shown for the present');
  log('Earth: era row visible, present selected');
  const index = await page.evaluate(async () => (await fetch('./worlds/earth-eras/index.json')).json());

  // ---- past
  if (index.past.length) {
    await timed('past first load', async () => { await page.locator('#era-kind [data-kind="past"]').click(); await ready(index.past[0].id); });
    if ((await page.locator('#world-select').inputValue()) !== 'kasoku-sekai') throw Error('天体 list does not read 地球 on an era');
    const n = await stagesAll('past');
    if (!/PaleoDEM|Scotese/.test(n)) throw Error('past note lacks its source');
    await shot('past-first');
    // slider to a representative age (Pangaea ~250 Ma) and the oldest
    for (const target of [250, 100, 540]) {
      const i = index.past.findIndex((e) => -e.myr === target);
      if (i < 0) continue;
      await timed(`past ${target} Ma`, async () => {
        await page.locator('#era-slider').evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }, i);
        await ready(index.past[i].id);
      });
      await page.locator('[data-surface="veg"]').click();
      await shot(`past-${target}-veg`);
    }
    // ◀ ▶ taps settle into one load
    const before = await page.evaluate(() => window.__akWorldId);
    await page.locator('#era-prev').click(); await page.locator('#era-prev').click(); await page.locator('#era-prev').click();
    await page.waitForFunction((b) => window.__akWorldId && window.__akWorldId !== b && document.getElementById('loading').classList.contains('hidden'), before, { timeout: 120000 });
    log('past ◀×3 ->', await page.evaluate(() => window.__akWorldId), '|', (await page.locator('#era-readout').textContent()).slice(0, 60));
  } else log('past: none in index (skipped)');

  // ---- future: every scenario and every published grid
  await page.locator('#era-kind [data-kind="future"]').click();
  const options = await page.locator('#era-scenario option').evaluateAll((os) => os.map((o) => o.value));
  for (const opt of options) {
    await page.locator('#era-scenario').selectOption(opt);
    const s = index.future.find((f) => f.id === opt);
    const list = s ? s.eras : index.future.flatMap((f) => f.published).filter((e) => e.id === opt);
    const last = list.at(-1);
    if (s && list.length > 1) {
      await page.locator('#era-slider').evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }, list.length - 1);
    }
    await timed(`future ${opt} -> ${last.id}`, () => ready(last.id));
    const n = await stagesAll(opt);
    if (!/Davies|Way/.test(n)) throw Error(`${opt} note lacks its source`);
    if (!/確定|選択肢/.test(await page.locator('#era-readout').textContent())) throw Error('future readout does not say it is a scenario');
    await shot(`future-${opt}-veg`);
  }

  // ---- sea level and temperature on an era
  await page.locator('[data-surface="sea"]').click();
  const sea0 = await page.locator('#ak-score').textContent();
  await page.locator('#sea-level-slider').evaluate((el) => { el.value = '-6'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => /陸の面積/.test(document.getElementById('ak-score').textContent), null, { timeout: 30000 });
  const seaLow = await page.locator('#ak-score').textContent();
  log('sea -120 m:', seaLow.slice(0, 40), '| base:', sea0.slice(0, 30));
  await page.locator('#climate-temp-slider').evaluate((el) => { el.value = '6'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.locator('[data-surface="ice"]').click();
  await page.waitForTimeout(800);
  log('6 C ice:', (await page.locator('#ak-score').textContent()).slice(0, 60));
  await shot('future-cold-ice');

  // ---- 2D, and an era switch while in 2D stays in 2D
  await page.evaluate(() => document.getElementById('view-toggle').click());
  await page.waitForFunction(() => window.__ak.mode() === '2d');
  await page.waitForTimeout(1500);
  await shot('future-2d');
  const cur = await page.evaluate(() => window.__akWorldId);
  const other = options.find((o) => !cur.includes(o)) || options[0];
  await page.locator('#era-scenario').selectOption(other);
  await page.waitForFunction((c) => window.__akWorldId && window.__akWorldId !== c && document.getElementById('loading').classList.contains('hidden'), cur, { timeout: 120000 });
  if (await page.evaluate(() => window.__ak.mode()) !== '2d') throw Error('era switch left 2D');
  if ((await page.locator('#sea-level-slider').inputValue()) !== '-6') throw Error('era switch reset the sea level');
  log('2D kept across era switch, sea level kept');
  await page.waitForTimeout(1500);
  await shot('future-2d-switched');
  await page.evaluate(() => document.getElementById('view-toggle').click());
  await page.waitForFunction(() => window.__ak.mode() === '3d');

  // ---- repeated switching: one canvas, heap
  const ids = [];
  for (let k = 0; k < 8; k++) {
    await page.locator('#era-scenario').selectOption(options[k % options.length]);
    await page.waitForTimeout(400);
    await page.waitForFunction(() => document.getElementById('loading').classList.contains('hidden'), null, { timeout: 120000 });
    ids.push(await page.evaluate(() => window.__akWorldId));
  }
  const canvases = await page.evaluate(() => document.querySelectorAll('#app canvas').length);
  const heap = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);
  log('after 8 switches:', 'canvases', canvases, 'heap MB', heap);
  if (canvases !== 1) throw Error(`canvases ${canvases}`);

  // ---- present again, then another body hides the rows
  await page.locator('#era-kind [data-kind="present"]').click();
  await ready('kasoku-sekai');
  await page.selectOption('#world-select', 'mars');
  await ready('mars');
  if (await visible('#era-row')) throw Error('era row shown on Mars');
  await page.selectOption('#world-select', 'kasoku-sekai');
  await ready('kasoku-sekai');
  if (!(await visible('#era-row'))) throw Error('era row hidden after returning to Earth');
  log('Mars hides the era rows; Earth shows them again');
  if (errors.length) throw Error(`page errors: ${errors.slice(0, 5).join(' | ')}`);
  log('PASS');
} catch (e) {
  log('FAIL', e.message, errors.slice(0, 5).join(' | '));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/fail.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (process.env.RESULT_FILE) fs.writeFileSync(process.env.RESULT_FILE, results.join('\n') + '\n');
  await browser.close();
}
