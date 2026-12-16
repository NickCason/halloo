// Social preview: the Yosemite scene mid-call, with the name. Writes public/og.png (1200x630).
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const BASE = process.env.BASE || 'http://127.0.0.1:4287/halloo/';
const watchdog = setTimeout(() => process.exit(3), 200000);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
await ctx.route(/^https:\/\/(s3\.amazonaws\.com|tiles\.openfreemap\.org|photon\.komoot\.io)\//, (route) => {
  const p = `tests/fixtures/net/${createHash('sha1').update(route.request().url()).digest('hex')}`;
  if (fs.existsSync(p)) { const m = JSON.parse(fs.readFileSync(p + '.json')); return route.fulfill({ status: m.status, headers: { 'content-type': m.type, 'access-control-allow-origin': '*' }, body: fs.readFileSync(p) }); }
  return route.continue();
});
const page = await ctx.newPage();
await page.goto(BASE + (process.env.HASH || '#/at/37.73036,-119.57317'), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__halloo?.phase?.() === 'ready', null, { timeout: 150000, polling: 400 });
await page.waitForTimeout(2600);
await page.addStyleTag({ content: '.dock,.bar,.credit,.tag{display:none!important}' });
await page.evaluate(([b, d, p]) => window.__halloo.view(b, d, p), [Number(process.env.B || 52), Number(process.env.D || 3400), Number(process.env.P || 30)]);
await page.waitForTimeout(500);
await page.evaluate((t) => window.__halloo.setTime(t), Number(process.env.T || 5.2));
await page.addStyleTag({ content: `.dock,.bar,.credit,.tag{display:none!important}
  .og{position:absolute;left:56px;top:48px;color:var(--ink);text-shadow:0 0 18px var(--paper),0 0 3px var(--paper)}
  .og h1{font-family:var(--serif);font-weight:400;font-size:112px;line-height:1;margin:0}
  .og p{font-family:var(--serif);font-size:34px;margin:10px 0 0;max-width:720px;line-height:1.2}` });
await page.evaluate(() => { const d = document.createElement('div'); d.className = 'og'; d.innerHTML = '<h1>Halloo</h1><p>Call out anywhere on Earth and hear the land answer.</p>'; document.querySelector('.listen').appendChild(d); });
await page.waitForTimeout(800);
await page.screenshot({ path: process.env.OUT || 'public/og.png' });
await browser.close();
clearTimeout(watchdog);
