import { chromium } from 'playwright';

const URL = process.env.PREVIEW_URL || 'http://127.0.0.1:8765/anti-kytera/viewer/';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
const errors = [];
// Local runs: serve three.js and OpenLayers from an npm install (VENDOR_DIR,
// holding node_modules/three and node_modules/ol) instead of jsdelivr.
if (process.env.VENDOR_DIR) {
  const fs = await import('node:fs');
  await page.route(/cdn\.jsdelivr\.net\/npm\/(three|ol)@[^/]+\/(.*)$/, (route) => {
    const [, pkg, rest] = route.request().url().match(/npm\/(three|ol)@[^/]+\/(.*)$/);
    const file = `${process.env.VENDOR_DIR}/node_modules/${pkg}/${rest}`;
    const type = file.endsWith('.css') ? 'text/css' : 'text/javascript';
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: type }) : route.abort();
  });
}
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', r => {
  if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  if (/fields\.bin|photo\.jpg|display\.json/.test(r.url())) console.log('Asset', r.status(), r.url().split('/').slice(-3).join('/'));
});
const ready = async id => page.waitForFunction(x =>
  window.__akWorldId === x && document.getElementById('loading')?.classList.contains('hidden'), id, { timeout: 90000 });
try {
  // A fresh Pages deployment normally takes a little longer than the
  // publisher's push. Wait for its exact URL, not an old or cached build.
  for (let n = 0; n < 20; n++) {
    const r = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (r?.ok()) break;
    if (n === 19) throw Error(`preview unavailable: ${r?.status()}`);
    errors.length = 0;
    await page.waitForTimeout(10000);
  }
  await ready('kasoku-sekai');
  console.log('Ready Earth');
  // Every body the page offers, in picker order, then back to Earth.
  const ids = await page.evaluate(() => [...document.querySelectorAll('#world-select option')].map(o => o.value));
  const outer = new Set(await page.evaluate(async () => {
    const idx = await (await fetch('./worlds/index.json')).json();
    const out = [];
    for (const w of idx.worlds) {
      const c = await (await fetch(w.config)).json();
      if (c.terrain?.processing?.observedField) out.push(w.id);
    }
    return out;
  }));
  console.log('Bodies:', ids.join(' '), '| with observed field:', [...outer].join(' '));
  for (const id of [...ids.filter(x => x !== 'kasoku-sekai'), 'kasoku-sekai']) {
    console.log('Switching to', id);
    await page.locator('#world-select').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, id);
    await ready(id);
    console.log('Ready', id);
    await page.locator('[data-surface="standard"]').click();
    if (id === 'kasoku-sekai') {
      await page.locator('[data-surface="elevation"]').click();
      await page.waitForFunction(() => document.querySelector('#ak-score')?.textContent.includes('標高色'));
    }
    for (const stage of ['bed', 'sea', 't2m', 'hum', 'precip', 'ice', 'climate16', 'veg']) {
      await page.locator(`[data-surface="${stage}"]`).click();
      await page.waitForFunction((st) => document.querySelector('#ak-readout')?.textContent.includes(st === 'climate16' ? 'mm/年' : '教師'), stage);
    }
    // bodies with unobserved terrain say so in the readout and the score line
    if (outer.has(id)) {
      const t = await page.locator('#ak-readout').textContent();
      if (!/地形( 未観測|\s*観測データ)/.test(t)) throw Error(`${id} readout lacks observed/placeholder terrain`);
      console.log(id, 'readout:', t.replace(/\s+/g, ' ').slice(0, 160));
    }
    await page.locator('[data-veg-style="simple"]').click();
    // The mean temperature carries over between bodies, so Earth reached after
    // another body is already off its base conditions (条件変更後).
    if (!/簡略5区分|条件変更後|教師なし/.test(await page.locator('#ak-score').textContent()))
      throw Error(`${id} simple vegetation or teacher label missing`);
    await page.locator('#sea-level-slider').evaluate(el => { el.value = '10'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#climate-temp-slider').evaluate(el => { el.value = '18'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    if (await page.locator('#ak-condition').isHidden()) throw Error(`${id} missing slider notice`);
    await page.locator('#view-toggle').click();
    await page.waitForFunction(() => document.querySelector('#view-toggle')?.textContent.includes('3D'));
    await page.locator('[data-surface="standard"]').evaluate(el => el.click());
    await page.waitForTimeout(300);
    await page.screenshot({ path: `/tmp/${id}-expanded.png` });
    await page.locator('#view-toggle').click();
  }
  if (errors.length) throw Error(errors.join('\n'));
  console.log(`Phone-width preview passed: ${ids.length} bodies, image/elevation, seven stages, simple vegetation, 2D/3D, sliders.`);
} catch (error) {
  await page.screenshot({ path: '/tmp/expanded-failure.png', timeout: 10000 }).catch(() => {});
    console.error('World:', await page.locator('#world-select').inputValue().catch(() => '?'),
    'loading:', await page.locator('#loading').textContent().catch(() => '?'),
    'status:', await page.evaluate(() => ({ ready: window.__akWorldId, body: document.body.innerText.slice(0, 400),
      resources: performance.getEntriesByType('resource').slice(-15).map(x => x.name) })).catch(() => '?'), errors);
  throw error;
} finally { await browser.close(); }
