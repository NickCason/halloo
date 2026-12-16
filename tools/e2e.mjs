// End-to-end checks of the real app, as a person uses it.
// Every map, terrain and search request is served from tests/fixtures/net (RECORD=1 captures them once).
// Usage: BASE=http://127.0.0.1:4287/halloo/ BROWSER=chromium|webkit node tools/e2e.mjs [test names...]
import { chromium, webkit, devices } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:4287/halloo/';
const RECORD = !!process.env.RECORD;
const NET = 'tests/fixtures/net';
const ENGINE = process.env.BROWSER || 'chromium';
const OUT = process.env.OUT || 'scratch/e2e';
fs.mkdirSync(NET, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const watchdog = setTimeout(() => {
  console.error('WATCHDOG: e2e took too long');
  process.exit(4);
}, Number(process.env.WATCHDOG || 420000));

let failures = 0;
const results = [];
function check(cond, msg) {
  if (!cond) throw new Error(`check failed: ${msg}`);
}

async function routeNet(ctx) {
  await ctx.route(/^https:\/\/(s3\.amazonaws\.com|elevation-tiles-prod\.s3\.amazonaws\.com|tiles\.openfreemap\.org|photon\.komoot\.io)\//, async (route) => {
    const url = route.request().url();
    const key = createHash('sha1').update(url).digest('hex');
    const p = `${NET}/${key}`;
    if (fs.existsSync(p)) {
      const meta = JSON.parse(fs.readFileSync(p + '.json', 'utf8'));
      return route.fulfill({ status: meta.status, headers: { 'content-type': meta.type, 'access-control-allow-origin': '*' }, body: fs.readFileSync(p) });
    }
    if (RECORD) {
      try {
        const resp = await route.fetch({ timeout: 20000 });
        const body = await resp.body();
        fs.writeFileSync(p, body);
        fs.writeFileSync(p + '.json', JSON.stringify({ status: resp.status(), type: resp.headers()['content-type'] || 'application/octet-stream', url }));
        return route.fulfill({ status: resp.status(), headers: { 'content-type': resp.headers()['content-type'] || 'application/octet-stream', 'access-control-allow-origin': '*' }, body });
      } catch {
        return route.abort();
      }
    }
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
  });
}

async function newPage(opts = {}) {
  const engine = ENGINE === 'webkit' ? webkit : chromium;
  const args =
    engine === chromium
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.cwd()}/tests/fixtures/call.wav`, '--autoplay-policy=no-user-gesture-required']
      : [];
  const browser = await engine.launch({ args });
  const device = opts.device ? devices[opts.device] : null;
  const ctx = await browser.newContext({
    ...(device ?? { viewport: { width: opts.w ?? 390, height: opts.h ?? 844 } }),
    deviceScaleFactor: device ? device.deviceScaleFactor : 1,
    colorScheme: opts.scheme ?? 'light',
    serviceWorkers: 'block',
    acceptDownloads: true,
    permissions: engine === chromium ? ['microphone', 'clipboard-read', 'clipboard-write'] : [],
  });
  await routeNet(ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|404|net::ERR/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return { browser, ctx, page, errors };
}

async function waitPhase(page, want, timeout = 90000) {
  await page.waitForFunction((w) => w.includes(window.__halloo?.phase?.()), Array.isArray(want) ? want : [want], { timeout, polling: 250 });
  return page.evaluate(() => window.__halloo.phase());
}

const TESTS = {
  async atlas() {
    const { browser, page, errors } = await newPage();
    try {
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.locator('h1', { hasText: 'Halloo' }).waitFor();
      const n = await page.locator('.places li').count();
      check(n >= 8, `places listed (${n})`);
      await page.fill('#q', 'Lauterbrunnen');
      await page.locator('.results button', { hasText: 'Lauterbrunnen' }).first().waitFor({ timeout: 10000 });
      await page.locator('.results button', { hasText: 'Lauterbrunnen' }).first().click();
      await page.locator('button.primary', { hasText: 'Stand here and call' }).waitFor();
      await page.screenshot({ path: `${OUT}/${ENGINE}-atlas-pin.png` });
      await page.locator('button.primary', { hasText: 'Stand here and call' }).click();
      await page.waitForFunction(() => location.hash.startsWith('#/at/'), null, { timeout: 5000 });
      const phase = await waitPhase(page, ['ready', 'error']);
      check(phase === 'ready', `listen view became ready from the atlas (${phase})`);
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async callSample() {
    const { browser, page, errors } = await newPage();
    try {
      await page.goto(BASE + '#/at/37.73036,-119.57317', { waitUntil: 'domcontentloaded' });
      const phase = await waitPhase(page, ['ready', 'error']);
      check(phase === 'ready', `ready (${phase})`);
      const named = await page.evaluate(() => window.__halloo.named());
      check(named.length > 0, 'echoes found at Glacier Point');
      await page.getByRole('radio', { name: 'Clap' }).click();
      await page.locator('button.call').click();
      await waitPhase(page, 'playing', 20000);
      await page.waitForTimeout(1500);
      const t = await page.evaluate(() => window.__halloo.elapsed());
      check(t > 0.5 && t < 6, `playback clock runs (${t})`);
      await page.screenshot({ path: `${OUT}/${ENGINE}-playing.png` });
      await page.locator('button.call').click();
      await waitPhase(page, 'ready', 5000);
      // and it stays stopped (the stopping press must not start a new call)
      await page.waitForTimeout(1200);
      check((await page.evaluate(() => window.__halloo.phase())) === 'ready', 'stays stopped after Stop');
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async voice() {
    if (ENGINE !== 'chromium') return 'skipped (fake microphone is Chromium-only)';
    const { browser, page, errors } = await newPage();
    try {
      await page.goto(BASE + '#/at/37.73036,-119.57317', { waitUntil: 'domcontentloaded' });
      check((await waitPhase(page, ['ready', 'error'])) === 'ready', 'ready');
      await page.getByRole('radio', { name: 'Your voice' }).click();
      const box = await page.locator('button.call').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await waitPhase(page, 'recording', 8000);
      await page.waitForTimeout(2600);
      await page.mouse.up();
      const ph = await waitPhase(page, ['playing', 'ready'], 15000);
      const note = await page.locator('.note[role=alert]').count();
      check(ph === 'playing' && note === 0, `the recorded call plays (${ph}, notes ${note})`);
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async live() {
    if (ENGINE !== 'chromium') return 'skipped (fake microphone is Chromium-only)';
    const { browser, page, errors } = await newPage();
    try {
      await page.goto(BASE + '#/at/37.73036,-119.57317', { waitUntil: 'domcontentloaded' });
      check((await waitPhase(page, ['ready', 'error'])) === 'ready', 'ready');
      await page.getByRole('radio', { name: 'Your voice' }).click();
      await page.getByLabel(/Live/).check();
      await page.locator('button.call').click();
      await waitPhase(page, 'live', 8000);
      // the fake microphone plays a call on a loop: the wave must start from it
      await page.waitForFunction(() => window.__halloo.elapsed() > 0.2, null, { timeout: 12000, polling: 200 });
      await page.screenshot({ path: `${OUT}/${ENGINE}-live.png` });
      await page.locator('button.call').click();
      await waitPhase(page, 'ready', 5000);
      await page.waitForTimeout(1200);
      check((await page.evaluate(() => window.__halloo.phase())) === 'ready', 'live stays stopped after Stop');
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async details() {
    const { browser, page, errors } = await newPage({ w: 1280, h: 800 });
    try {
      await page.goto(BASE + '#/at/40.74845,-73.98451', { waitUntil: 'domcontentloaded' });
      check((await waitPhase(page, ['ready', 'error'])) === 'ready', 'ready in Manhattan');
      await page.locator('button.call').click();
      await waitPhase(page, 'playing', 20000);
      await page.getByRole('button', { name: 'Details' }).click();
      const items = await page.locator('.echoes li').count();
      check(items >= 3, `echo list (${items})`);
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.getByRole('button', { name: 'Save the last call' }).click()]);
      check(/\.wav$/.test(dl.suggestedFilename()), `saved a wav (${dl.suggestedFilename()})`);
      await page.getByLabel(/Bring up faint echoes/).uncheck();
      await page.screenshot({ path: `${OUT}/${ENGINE}-details.png` });
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async about() {
    const { browser, page, errors } = await newPage();
    try {
      await page.goto(BASE + '#/about', { waitUntil: 'domcontentloaded' });
      await page.locator('h1', { hasText: 'How Halloo works' }).waitFor();
      await page.screenshot({ path: `${OUT}/${ENGINE}-about.png`, fullPage: false });
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await browser.close();
    }
  },

  async axe() {
    const { browser, page } = await newPage();
    const report = [];
    try {
      for (const [name, hash, waitFn] of [
        ['atlas', '', () => page.locator('h1', { hasText: 'Halloo' }).waitFor()],
        ['about', '#/about', () => page.locator('h1', { hasText: 'How Halloo works' }).waitFor()],
        ['listen', '#/at/37.73036,-119.57317', () => waitPhase(page, ['ready', 'error'])],
      ]) {
        await page.goto(BASE + hash, { waitUntil: 'domcontentloaded' });
        await waitFn();
        await page.waitForTimeout(800);
        const r = await new AxeBuilder({ page }).disableRules(['region']).analyze();
        for (const v of r.violations) report.push(`${name}: ${v.id} (${v.impact}) ${v.nodes.length}x ${v.help} :: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' ; ')}`);
      }
      check(report.length === 0, `axe violations:\n  ${report.join('\n  ')}`);
    } finally {
      await browser.close();
    }
  },

  async iphone() {
    if (ENGINE !== 'webkit') return 'skipped (WebKit only)';
    const { browser, page, errors } = await newPage({ device: 'iPhone 13' });
    try {
      await page.goto(BASE + '#/at/37.73036,-119.57317', { waitUntil: 'domcontentloaded' });
      const phase = await waitPhase(page, ['ready', 'error'], 150000);
      check(phase === 'ready', `ready on iPhone (${phase})`);
      await page.screenshot({ path: `${OUT}/webkit-iphone-listen.png` });
      await page.getByRole('radio', { name: 'Clap' }).tap();
      await page.locator('button.call').tap();
      await waitPhase(page, 'playing', 20000);
      check(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
    } finally {
      await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
    }
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TESTS);
for (const n of names) {
  const t0 = Date.now();
  try {
    const note = await TESTS[n]();
    results.push(`ok   ${n} (${((Date.now() - t0) / 1000).toFixed(1)} s)${note ? ' ' + note : ''}`);
  } catch (e) {
    failures++;
    results.push(`FAIL ${n} (${((Date.now() - t0) / 1000).toFixed(1)} s): ${e.message.split('\n').slice(0, 8).join('\n')}`);
  }
  console.log(results[results.length - 1]);
}
clearTimeout(watchdog);
process.exitCode = failures ? 1 : 0;
process.stderr.write('', () => process.stdout.write('', () => process.exit(failures ? 1 : 0)));
