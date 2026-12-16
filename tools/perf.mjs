// Time-to-ready for a spot with the CPU throttled like a phone. Usage: node tools/perf.mjs <hash> [rate]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const [hash = '#/at/37.73036,-119.57317', rate = '4'] = process.argv.slice(2);
const BASE = process.env.BASE || 'http://127.0.0.1:4287/halloo/';
const watchdog = setTimeout(() => { console.error('watchdog'); process.exit(3); }, 300000);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
await ctx.route(/^https:\/\/(s3\.amazonaws\.com|tiles\.openfreemap\.org|photon\.komoot\.io)\//, (route) => {
  const p = `tests/fixtures/net/${createHash('sha1').update(route.request().url()).digest('hex')}`;
  if (fs.existsSync(p)) { const m = JSON.parse(fs.readFileSync(p + '.json')); return route.fulfill({ status: m.status, headers: { 'content-type': m.type, 'access-control-allow-origin': '*' }, body: fs.readFileSync(p) }); }
  return route.continue();
});
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
const t0 = Date.now();
await page.goto(BASE + hash, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => ['ready', 'error'].includes(window.__halloo?.phase?.()), null, { timeout: 280000, polling: 500 });
const r = await page.evaluate(() => { const x = window.__halloo.result(); return { echo: x?.stats.ms, synth: x?.stats.synthMs }; });
const mem = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);
console.log(`throttle ${rate}x: ready after ${((Date.now() - t0) / 1000).toFixed(1)} s (worker echo ${Math.round(r.echo)} ms, synth ${Math.round(r.synth)} ms, main heap ${mem} MB)`);
await browser.close();
clearTimeout(watchdog);
