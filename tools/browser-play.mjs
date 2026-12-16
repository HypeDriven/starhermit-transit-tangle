// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3): Learn lesson 1 (all three on
// the phone) and Journey stage 1 won by presses on the vehicles' and queues'
// named targets (mouse on the desktop, a finger on the phones), with pause
// and the worker hint on the desktop. Screenshots go to --shots. Fails on
// console errors or warnings, the runtime's error screen, or a view that
// does not finish.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { plan } from './gen-plays.mjs';
const R = createRequire(import.meta.url)('../rules.js');
const COLORS = ['amber', 'blue', 'coral', 'green', 'violet'];

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const views = [
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];

const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
let failed = false;
for (const v of views) {
  const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: v.deviceScaleFactor });
  const page = await ctx.newPage();
  const cdp = v.hasTouch ? await ctx.newCDPSession(page) : null;
  const problems = [];
  const environment = /^No available adapters\.$|GL Driver Message/;
  page.on('console', (m) => {
    const platformRoute = /\/api\//.test(m.location()?.url ?? '');
    if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text()) && !platformRoute) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\//.test(r.url())) problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  const started = await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 240000 }).then(() => true, () => false);
  await page.waitForTimeout(4000);
  const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${v.name}-${name}.png`) }); } };
  const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByText(name, { exact: true })).first();
  /** A tap / click at window coordinates (CSS px). */
  const tapAt = async (x, y) => {
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.mouse.click(x, y);
    await page.waitForTimeout(250);
  };
  /** A press on a widget (or a table target): the mouse on the desktop, a finger on the phones. */
  const press = async (name) => {
    const el = find(name);
    await el.waitFor({ timeout: 240000 });
    const b = await el.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.mouse.click(x, y);
    await page.waitForTimeout(250);
  };
  let reached = false;
  const tapTarget = async (re) => {
    const target = page.getByRole('button', { name: re }).first();
    await target.waitFor({ timeout: 240000 });
    const bb = await target.boundingBox();
    await tapAt(bb.x + bb.width / 2, bb.y + bb.height / 2);
  };
  /** A round won by presses on the vehicles' and queues' named targets (main.ts handlePick). */
  const playRound = async (cfg) => {
    for (const { v: vi, q, s } of plan(cfg).moves) {
      await tapTarget(new RegExp(`^Vehicle ${vi + 1}: ${COLORS[s.v[vi].c - 1]}, ${s.v[vi].n} left`));
      await page.waitForTimeout(200);
      await tapTarget(new RegExp(`^Queue ${q + 1}:`));
      await page.waitForTimeout(400);
    }
    await page.getByText('All passengers away!').first().waitFor({ timeout: 240000 });
    await page.waitForTimeout(800);
  };
  try {
    await shot('title');
    await press('Play');
    const lessons = v.name === 'phone' ? 3 : 1;
    for (let l = 0; l < lessons; l++) {
      await page.getByText(`Lesson ${l + 1}:`, { exact: false }).first().waitFor({ timeout: 240000 });
      await page.waitForTimeout(800);
      await shot(`lesson-${l + 1}`);
      await playRound(R.tutorialConfig(l));
      await shot(`lesson-${l + 1}-won`);
      if (l < lessons - 1) await press('Next lesson');
    }
    await press('Menu');
    await page.waitForTimeout(800);
    if (v.name !== 'phone') {
      await press('Journey');
      await page.waitForTimeout(800);
      await shot('journey');
      await press('Stage 1');
      await page.waitForTimeout(3500);
      await shot('stage-1');
      if (v.name === 'desktop') {
        await page.keyboard.press('Escape');
        await find('Resume').waitFor({ timeout: 240000 });
        await page.waitForTimeout(400);
        await shot('pause');
        await press('Resume');
        await page.waitForTimeout(400);
        await page.keyboard.press('KeyH');
        await page.getByText('Try the', { exact: false }).first().waitFor({ timeout: 240000 });
        await shot('hint');
      }
      await playRound(R.journeyConfig(0));
      await shot('stage-1-won');
    }
    reached = true;
  } catch (e) { problems.push(`play: ${String(e.message || e).split('\n').slice(0, 4).join(' | ')}`); await shot('failed'); console.log('  page: ' + (await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '?')).replace(/\s+/g, ' '));
    console.log('  targets: ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].map((b) => { const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return `${(b.getAttribute('aria-label') || b.innerText || '').slice(0, 40)}@${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}x${Math.round(r.height)}${t === b || b.contains(t) ? '' : ' COVERED'}`; })).catch(() => '?'))); }
  const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
  const ok = started && state === 'running' && problems.length === 0 && reached;
  failed ||= !ok;
  console.log(`${ok ? 'ok' : 'not ok'} - ${v.name} played: started=${started} state=${state || '-'} played=${reached}`);
  for (const p of problems) console.log(`  ${p}`);
  await ctx.close();
}
await close();
server.close();
process.exit(failed ? 1 : 0);
