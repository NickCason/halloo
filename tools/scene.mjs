// Usage: node tools/scene.mjs <hash> <out-prefix> [w] [h] [t1,t2,...]  (waits for phase ready)
import { chromium, webkit } from 'playwright';
const [hash, prefix, w = '390', h = '844', times = '-1'] = process.argv.slice(2);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const watchdog = setTimeout(() => { console.error('watchdog'); process.exit(3); }, 170000);
const browser = await engine.launch({ args: engine === chromium ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] });
const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: Number(process.env.DPR || 1), colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() !== 'debug') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const base = process.env.BASE || 'http://127.0.0.1:5287/halloo/';
const t0 = Date.now();
await page.goto(base + hash, { waitUntil: 'domcontentloaded' });
try {
  await page.waitForFunction(() => (window).__halloo?.phase?.() === 'ready' || (window).__halloo?.phase?.() === 'error', null, { timeout: 120000, polling: 500 });
} catch { logs.push('never ready'); }
const phase = await page.evaluate(() => (window).__halloo?.phase?.());
const info = await page.evaluate(() => { const r = (window).__halloo?.result?.(); return r ? { events: r.events.length, stats: r.stats, peakDb: r.peakDb } : null; });
console.log('phase', phase, 'after', ((Date.now() - t0) / 1000).toFixed(1), 's', JSON.stringify(info));
await page.waitForTimeout(2500);
for (const t of times.split(',').map(Number)) {
  await page.evaluate((tt) => (window).__halloo?.setTime(tt), t);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${prefix}-${t}.png` });
}
console.log(logs.slice(-15).join('\n'));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
clearTimeout(watchdog);
process.stderr.write('', () => process.stdout.write('', () => process.exit(0)));
