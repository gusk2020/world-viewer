// Browser (Web Worker) time of each long-term-change strength, phone-sized
// page. PREVIEW_URL for the published preview, VENDOR_DIR for local runs.
// Earth, the Moon and Mercury (BODIES); coastline 微..極 alone, land smoothing
// 微..極 alone, ice 中/強/極 alone at 6 C (EVOLVE.md section 9).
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
const errors = [], out = [];
page.on('pageerror', (e) => errors.push(e.message));
const ready = (id) => page.waitForFunction((x) => window.__akWorldId === x && document.getElementById('loading').classList.contains('hidden'), id, { timeout: 180000 });
let code = 0;
try {
  for (let n = 0; n < 20; n++) { const r = await page.goto(URL, { waitUntil: 'domcontentloaded' }); if (r?.ok()) break; await page.waitForTimeout(10000); }
  await ready('kasoku-sekai');
  for (const id of (process.env.BODIES || 'kasoku-sekai,moon,mercury').split(',')) {
    if (id !== 'kasoku-sekai') { await page.evaluate((x) => window.__ak.go(x), id); await ready(id); }
    await page.locator('#evolve-open').click();
    for (const [kind, temp, levels] of [['shore', null, [1, 2, 3, 4, 5]], ['land', null, [1, 2, 3, 4, 5]], ['ice', '6', [3, 4, 5]]]) {
      if (temp) await page.locator('#climate-temp-slider').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }, temp);
      for (const L of levels) {
        await page.locator('#evolve-alloff').click();
        await page.locator(`#evolve-${kind} [data-level="${L}"]`).click();
        const t0 = Date.now();
        await page.locator('#evolve-apply').click();
        await page.waitForFunction(() => window.__akEvolve && !document.getElementById('evolve-progress').offsetParent, null, { timeout: 300000 });
        const ev = await page.evaluate(() => window.__akEvolve);
        const line = `${id} ${kind} L${L}: total ${Date.now() - t0} ms, worker ${ev.stats.ms} ms, dSea ${ev.dSea.toFixed(1)}`;
        out.push(line); console.log(line);
      }
      await page.locator('#evolve-alloff').click();
    }
    await page.locator('#evolve-close').click();
  }
  if (errors.length) { console.log('page errors:', errors); code = 1; }
} catch (e) { console.log('FAILED:', e.message); code = 1; }
await browser.close();
if (process.env.OUT) fs.writeFileSync(process.env.OUT, out.join('\n') + '\n');
process.exit(code);
