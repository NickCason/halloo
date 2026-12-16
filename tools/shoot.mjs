// Usage: node tools/shoot.mjs <url> <out.png> [width] [height] [waitMs] [scheme]
import { chromium, webkit } from 'playwright';
const [url, out, w = '390', h = '844', waitMs = '6000', scheme = 'light'] = process.argv.slice(2);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const watchdog = setTimeout(() => { console.error('watchdog: giving up'); process.exit(3); }, Number(waitMs) + 60000);
const browser = await engine.launch({ args: engine === chromium ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] : [] });
const ctx = await browser.newContext({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: Number(process.env.DPR || 1), colorScheme: scheme });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(Number(waitMs));
if (process.env.CLICK) { for (const sel of process.env.CLICK.split('||')) { try { await page.click(sel, { timeout: 5000 }); await page.waitForTimeout(Number(process.env.CLICK_WAIT || 1500)); } catch (e) { logs.push('click failed ' + sel + ' ' + e.message); } } }
await page.screenshot({ path: out });
console.log(logs.slice(-25).join('\n'));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
clearTimeout(watchdog);
process.exitCode = 0;
process.stderr.write('', () => process.stdout.write('', () => process.exit(0)));
