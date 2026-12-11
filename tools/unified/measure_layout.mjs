// How much of the phone screen the controls cover: portrait 412x915 and
// landscape 915x412 (Pixel 7a-like CSS viewport), Earth, 植生 stage.
// Prints the height of every fixed overlay and the share of the screen left
// for the map (pixels covered by no visible overlay box).
import { chromium } from 'playwright';
import fs from 'node:fs';
const URL = process.env.PREVIEW_URL || 'http://127.0.0.1:8765/anti-kytera/viewer/';
const SEL = (process.env.SEL || '#sea-level-control,#bottom-controls,#scale-bar,#version-badge,#topbar,#bottombar,#ak-info,#legend16,#mini-open').split(',');
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const out = {};
for (const [name, vp] of [['portrait', { width: 412, height: 915 }], ['landscape', { width: 915, height: 412 }]]) {
  const page = await browser.newPage({ viewport: vp, isMobile: true, hasTouch: true });
  if (process.env.VENDOR_DIR) {
    await page.route(/cdn\.jsdelivr\.net\/npm\/(three|ol)@[^/]+\/(.*)$/, (route) => {
      const [, pkg, rest] = route.request().url().match(/npm\/(three|ol)@[^/]+\/(.*)$/);
      const file = `${process.env.VENDOR_DIR}/node_modules/${pkg}/${rest}`;
      return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript' }) : route.abort();
    });
  }
  await page.goto(URL);
  await page.waitForFunction(() => window.__akWorldId === 'kasoku-sekai' && document.getElementById('loading')?.classList.contains('hidden'), null, { timeout: 120000 });
  for (const stage of (process.env.STAGES || 'standard,veg').split(',')) {
    await page.locator(`[data-surface="${stage}"]`).first().click();
    await page.waitForTimeout(1500);
    const r = await page.evaluate((sels) => {
      const boxes = [];
      for (const s of sels) for (const el of document.querySelectorAll(s)) {
        if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
        const b = el.getBoundingClientRect();
        if (b.width && b.height && getComputedStyle(el).display !== 'none' && !el.hidden) boxes.push({ s, x: b.x, y: b.y, w: b.width, h: b.height });
      }
      const W = innerWidth, H = innerHeight;
      let covered = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (boxes.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) covered++;
      return { boxes: boxes.map((b) => `${b.s} ${Math.round(b.w)}x${Math.round(b.h)} @y${Math.round(b.y)}`), mapShare: 1 - covered / ((W / 2) * (H / 2)) };
    }, SEL);
    out[`${name}/${stage}`] = r;
    console.log(name, stage, 'map visible', (100 * r.mapShare).toFixed(1) + '%', '|', r.boxes.join(' ; '));
  }
  await page.close();
}
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
await browser.close();
