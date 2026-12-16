// Contact sheet: every curated place, phone-sized, mid-call. Writes scratch/contact/<id>.png
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const BASE = process.env.BASE || 'http://127.0.0.1:4287/halloo/';
const SCHEME = process.env.SCHEME || 'light';
const src = fs.readFileSync('src/lib/places.ts', 'utf8');
const ids = [...src.matchAll(/"id": "([^"]+)"|id: '([^']+)'/g)].map((m) => m[1] || m[2]);
const places = [...src.matchAll(/"lat": (-?[\d.]+), "lon": (-?[\d.]+)|lat: (-?[\d.]+),\s*lon: (-?[\d.]+)/g)].map((m) => [Number(m[1] ?? m[3]), Number(m[2] ?? m[4])]);
fs.mkdirSync('scratch/contact', { recursive: true });
const watchdog = setTimeout(() => process.exit(3), 900000);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (let i = 0; i < ids.length; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: SCHEME });
  await ctx.route(/^https:\/\/(s3\.amazonaws\.com|tiles\.openfreemap\.org|photon\.komoot\.io)\//, async (route) => {
    const p = `tests/fixtures/net/${createHash('sha1').update(route.request().url()).digest('hex')}`;
    if (fs.existsSync(p)) { const m = JSON.parse(fs.readFileSync(p + '.json')); return route.fulfill({ status: m.status, headers: { 'content-type': m.type, 'access-control-allow-origin': '*' }, body: fs.readFileSync(p) }); }
    try { const r = await route.fetch({ timeout: 20000 }); const body = await r.body(); fs.writeFileSync(p, body); fs.writeFileSync(p + '.json', JSON.stringify({ status: r.status(), type: r.headers()['content-type'] || 'application/octet-stream' })); return route.fulfill({ status: r.status(), headers: { 'content-type': r.headers()['content-type'] || 'application/octet-stream', 'access-control-allow-origin': '*' }, body }); } catch { return route.abort(); }
  });
  const page = await ctx.newPage();
  const [lat, lon] = places[i];
  await page.goto(`${BASE}#/at/${lat},${lon}?p=${ids[i]}`, { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForFunction(() => ['ready', 'error'].includes(window.__halloo?.phase?.()), null, { timeout: 120000, polling: 400 });
    await page.waitForTimeout(2200);
    const named = await page.evaluate(() => window.__halloo.named());
    const t = named.length ? named[Math.floor(named.length / 2)].t * 0.75 : 1;
    await page.evaluate((tt) => window.__halloo.setTime(tt), t);
    await page.waitForTimeout(600);
  } catch (e) { console.log(ids[i], 'not ready', e.message.split('\n')[0]); }
  await page.screenshot({ path: `scratch/contact/${String(i).padStart(2, '0')}-${ids[i]}-${SCHEME}.png` });
  console.log('shot', ids[i]);
  await ctx.close();
}
await browser.close();
clearTimeout(watchdog);
