/**
 * Browser Guard in a real Chrome: the built extension, the built website and the
 * real Worker with the database in .env. Websites are served from this computer,
 * and accounts are throwaway.
 *   npm run build && npm run test:extension-chrome -- guard [folder for screenshots]
 *   npm run test:extension-chrome -- links [folder for screenshots]
 * guard: a paid plan, warnings, files, Sentry, and what happens when the plan ends.
 *   npm run test:extension-chrome -- page [folder for screenshots]
 * page: reading open pages for warning signs, with Chrome's permission given beforehand.
 *   npm run test:extension-chrome -- protect [folder for screenshots]
 * protect: link warnings, look-alikes, the way back, and confirmed scams staying blocked.
 *   npm run test:extension-chrome -- assist [folder for screenshots]
 * assist: downloads, the dashboard, and Sentry knowing what was found on the page.
 * links: a free account, checking links from everywhere, and what an upgrade adds.
 * CHROME_PATH runs the same in another browser built on Chromium, such as Edge.
 * Each part takes about a minute. Run them one after the other: they share a port and a build.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { asked, feeds } from './lib/guard-feeds.mts';
import { fetchRaw, finish, run, sql, t, tidy, user, type User } from './lib/worker-harness.mts';
import { normaliseIndicator } from '../src/server/community/indicators.ts';

const PORT = 4193;
const SITES = 4194;
const HOME = `http://localhost:${PORT}`;
const part = process.argv[2];
if (part !== 'guard' && part !== 'links' && part !== 'page' && part !== 'protect' && part !== 'assist') throw new Error('Say which part to run: guard, links, page, protect or assist.');
const shots = process.argv[3];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(120)) {
    const v = await f().catch(() => null);
    if (v) return v as NonNullable<T>;
  }
  throw new Error(`waited too long for: ${what}`);
}

const [paid, free] = (await Promise.all(['paid', 'free'].map(user))) as [User, User];
await sql`UPDATE app_users SET country = 'NG', timezone = 'Africa/Lagos', region_confirmed_at = now(), language_updated_at = now() WHERE id = ANY(${[paid.id, free.id]}::text[])`;
const [plan] = await sql`SELECT id FROM api_plans WHERE browser_guard AND audience = 'personal' AND active ORDER BY price_monthly_kobo LIMIT 1`;
const subscribe = (status: string, u: User = paid) => sql`
  INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end)
  VALUES (${`sub_${u.id.replace(/-/g, '').slice(0, 24)}`}, ${u.id}, ${plan!.id}, 'monthly', ${status}, now(), now() + interval '20 days')
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status`;
await subscribe('active');
const scam = `known-scam-${run}.com`;
const indicator = `cin_${crypto.randomBytes(10).toString('hex')}`;
await sql`INSERT INTO community_indicators (id, kind, value_normalized, value_hash, status, reviewed_at) VALUES (${indicator}, 'domain', ${scam}, ${normaliseIndicator('domain', scam).hash}, 'confirmed', now())`;

/** The plan's checks-a-minute limit applies here too, so earlier checks are moved back in time. */
const cool = () => sql`UPDATE usage_events SET created_at = created_at - interval '2 hours' WHERE user_id = ANY(${[paid.id, free.id]}::text[])`;

/* The website and its API. `who` is the person signed in there. */
let who: User = free;
let broken = '';
const sent: Array<{ path: string; body: string }> = [];
const dist = path.resolve('dist/client');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const website = http.createServer(async (q, s) => {
  const u = new URL(q.url!, HOME);
  if (u.pathname.startsWith('/fakeauth')) {
    const at = new Date();
    const email = `test-${who === paid ? 'paid' : 'free'}-${run}@example.com`;
    s.setHeader('content-type', 'application/json').setHeader('set-auth-jwt', who.token);
    return void s.end(JSON.stringify(u.pathname.endsWith('/token') ? { token: who.token } : { session: { id: 's', token: who.token, userId: who.id, expiresAt: new Date(Date.now() + 36e5), createdAt: at, updatedAt: at }, user: { id: who.id, name: 'Test', email, emailVerified: true, createdAt: at, updatedAt: at } }));
  }
  if (u.pathname.startsWith('/api/')) {
    const parts: Buffer[] = [];
    for await (const x of q) parts.push(x as Buffer);
    const body = Buffer.concat(parts).toString();
    if (u.pathname.startsWith('/api/extension')) sent.push({ path: u.pathname, body });
    if (broken && u.pathname.startsWith(broken)) return void s.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"Broken on purpose."}');
    const headers = Object.fromEntries(['authorization', 'accept', 'user-agent'].flatMap((k) => (q.headers[k] ? [[k, String(q.headers[k])]] : [])));
    let r = await fetchRaw(null, q.method!, q.url!, body ? JSON.parse(body) : undefined, headers);
    if (u.pathname === '/api/public-config' || u.pathname === '/api/extension/link/start') {
      const j = (await r.json()) as Record<string, string>;
      if (j.verifyUrl) j.verifyUrl = j.verifyUrl.replace(/^https?:\/\/[^/]+/, HOME);
      else j.neonAuthUrl = `${HOME}/fakeauth`;
      r = Response.json(j);
    }
    s.statusCode = r.status;
    s.setHeader('content-type', r.headers.get('content-type') ?? 'application/json');
    return void s.end(Buffer.from(await r.arrayBuffer()));
  }
  let f = path.join(dist, u.pathname);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
  s.setHeader('content-type', TYPES[path.extname(f)] ?? 'application/octet-stream').end(fs.readFileSync(f));
}).listen(PORT);
/* Every other website. /to?u= redirects; /qr shows a QR code. */
const QR_LINK = `http://qr-target-${run}.com/pay`;
const qrPng = await (async () => {
  const { default: QRCode } = await import('qrcode');
  return QRCode.toBuffer(QR_LINK, { width: 420, margin: 4 });
})();
/** Pages made for the reader. What is typed in them must never leave the browser. */
const qrScam = await import('qrcode').then(({ default: Q }) => Q.toDataURL(`https://${scam}/pay`, { width: 300, margin: 4 }));
const typed = `typed-secret-${run}`;
const PAGES: Record<string, string> = {
  '/bank': `<title>GTBank - Internet Banking</title><h1>Welcome back</h1><p>Your account has been suspended.</p><form action="http://collector-${run}.net/take"><input type="password" name="pwd" value="${typed}"><input name="cardNumber" value="${typed}"><input name="atmPin" value="${typed}"></form>`,
  '/links': `<title>Links</title><h1>Useful links</h1><p>private-text-${run}</p><a href="http://evil-${run}.net/x">https://gtbank.com/login</a> <a href="http://${scam}/">Prize</a> <a href="http://good-${run}.com/">A friend</a>`,
  '/code': `<title>Pay here</title><h1>Pay here</h1><img alt="QR code" src="/qr.png"><img src="${qrScam}">`,
  '/hover': `<title>Offers</title><body style="margin:40px;font:18px system-ui"><h1>Offers</h1><p><a id="scam" href="http://${scam}/win?ref=private-${run}">Claim your prize</a></p><p><a id="bank" href="http://gtbank-login-${run}.com/">GTBank</a></p><p><a id="lie" href="http://other-${run}.net/">https://gtbank.com/login</a></p><p><a id="fine" href="http://friend-${run}.com/">A friend</a></p><p><a id="home" href="/calm">Home</a></p>`,
  '/calm': '<title>Garden club</title><h1>Garden club</h1><p>We meet on Friday.</p>',
  '/late': '<title>App</title><div id="a">Loading</div><script>setTimeout(() => { history.pushState({}, "", "/late?step=2"); document.title = "PayPal"; document.getElementById("a").innerHTML = "<h1>PayPal</h1><input type=password>" }, 1500)</script>',
};
const sites = http.createServer((q, s) => {
  const u = new URL(q.url!, 'http://x');
  if (u.pathname === '/to') return void s.writeHead(302, { location: u.searchParams.get('u')! }).end();
  if (u.pathname === '/get') return void s.setHeader('content-type', 'application/octet-stream').setHeader('content-disposition', `attachment; filename="${u.searchParams.get('n')}"`).end(`file-text-${run}`);
  if (u.pathname === '/qr.png') return void s.setHeader('content-type', 'image/png').end(qrPng);
  const made = PAGES[u.pathname];
  if (made) return void s.setHeader('content-type', 'text/html').end(made);
  s.setHeader('content-type', 'text/html').end(`<title>${q.headers.host}</title><h1>Site ${q.headers.host}</h1><input type="password" value="typed-secret-${run}">${u.pathname === '/qr' ? '<img src="/qr.png">' : ''}`);
}).listen(SITES);

/* Chrome, driven over a pipe. */
execFileSync(process.execPath, ['scripts/build-extension.mjs', '--dev', `--port=${PORT}`, ...(part === 'page' || part === 'protect' || part === 'assist' ? ['--allowed'] : [])], { stdio: 'pipe' });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chekueit-guard-'));
// The stand-in websites have no certificates, and Chrome refuses plain http by default.
fs.mkdirSync(path.join(profile, 'Default'));
const saved = path.join(profile, 'saved');
fs.mkdirSync(saved);
fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ https_only_mode_enabled: false, https_first_balanced_mode_enabled: false, download: { default_directory: saved, prompt_for_download: false } }));
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`, `--host-resolver-rules=MAP * 127.0.0.1:${SITES}, EXCLUDE localhost`, '--window-size=1280,900', '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const toChrome = chrome.stdio[3] as NodeJS.WritableStream;
const wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
let seq = 0;
let buf = '';
const crashes: string[] = [];
(chrome.stdio[4] as NodeJS.ReadableStream).setEncoding('utf8').on('data', (d: string) => {
  const list = (buf + d).split('\0');
  buf = list.pop()!;
  for (const raw of list) {
    const m = JSON.parse(raw);
    if (m.method === 'Runtime.exceptionThrown') crashes.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    const w = wait.get(m.id);
    wait.delete(m.id);
    if (m.error) w?.no(new Error(m.error.message));
    else w?.ok(m.result);
  }
});
const cdp = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((ok, no) => {
  wait.set(++seq, { ok, no });
  toChrome.write(`${JSON.stringify({ id: seq, method, params, sessionId })}\0`);
});
const targets = async () => (await cdp('Target.getTargets', { filter: [{}] })).targetInfos as Array<{ targetId: string; type: string; url: string }>;
class Page {
  refused = '';
  constructor(readonly id: string, readonly s: string) {}
  static async attach(id: string) {
    const { sessionId } = await cdp('Target.attachToTarget', { targetId: id, flatten: true });
    await cdp('Runtime.enable', {}, sessionId);
    return new Page(id, sessionId);
  }
  static async open(url: string) {
    return Page.attach((await cdp('Target.createTarget', { url })).targetId);
  }
  async ev<T = any>(expression: string): Promise<T> {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, this.s);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async go(url: string) {
    const r = await cdp('Page.navigate', { url }, this.s);
    // Being stopped by the extension also ends the first navigation.
    if (r.errorText) this.refused = `${url}: ${r.errorText}`;
    if (r.errorText && r.errorText !== 'net::ERR_ABORTED') throw new Error(`${url}: ${r.errorText}`);
  }
  text = () => this.ev<string>('document.body.innerText');
  has = (s: string, ms?: number) => until(`"${s}" on the page`, async () => (await this.text()).includes(s), ms).catch(async (e) => {
    throw new Error(`${e.message}. The page says: ${(await this.text().catch(() => '?')).slice(0, 600) || (await this.ev<string>('location.href + document.documentElement.outerHTML').catch(String)).slice(0, 700)} ${crashes.join(' | ')}`);
  });
  click = (label: string) => until(`button "${label}"`, () => this.ev(`(() => { const b = [...document.querySelectorAll('button, a, [role=switch]')].find((x) => x.offsetParent !== null && !x.disabled && x.innerText.trim().startsWith(${JSON.stringify(label)})); b?.click(); return !!b })()`));
  type = (sel: string, v: string) => this.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor((e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement).prototype, 'value').set.call(e, ${JSON.stringify(v)}); e.dispatchEvent(new Event('input', { bubbles: true })) })()`);
  async shot(name: string, w: number, h: number) {
    if (!shots) return;
    for (const mode of ['light', 'dark']) {
      await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] }, this.s);
      await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, this.s).catch(() => undefined); // real popups and side panels keep their size
      await this.ev(`document.getElementById('still') ?? document.head.append(Object.assign(document.createElement('style'), { id: 'still', textContent: '*{transition:none!important}' }))`).catch(() => undefined);
      await sleep(600);
      const wide = await this.ev('document.documentElement.scrollWidth - innerWidth');
      if (wide > 0) console.log(`     ${name} is ${wide}px too wide`);
      fs.writeFileSync(path.join(shots, `${name}-${mode}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, this.s)).data, 'base64'));
    }
    await cdp('Emulation.clearDeviceMetricsOverride', {}, this.s).catch(() => undefined);
  }
  close = () => cdp('Target.closeTarget', { targetId: this.id }).catch(() => undefined);
}

let step = 'start';
let ended = false;
const stopAll = setTimeout(() => {
  console.error(`FAIL out of time during: ${step}`);
  closeChrome();
  void clean().then(finish);
}, 240_000);
/** With everything it started, or its files stay in use. */
function closeChrome() {
  if (chrome.exitCode !== null) return;
  if (process.platform !== 'win32') return void chrome.kill();
  try {
    execFileSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    chrome.kill();
  }
}
async function clean() {
  ended = true;
  clearTimeout(stopAll);
  closeChrome();
  website.close();
  sites.close();
  await tidy(async () => {
  await sql`DELETE FROM community_indicators WHERE id = ${indicator}`;
  await sql`DELETE FROM site_scans WHERE result->>'host' LIKE ${`%${run}%`}`;
  await sql`DELETE FROM usage_counters WHERE subject LIKE ANY(${[paid, free].map((u) => `%:${u.id}`)}::text[])`;
  await sql`DELETE FROM subscriptions WHERE user_id = ${free.id}`;
  await sql`DELETE FROM extension_link_codes WHERE user_id = ANY(${[paid.id, free.id]}::text[])`;
  });
  await sleep(2500); // Chrome lets go of its files
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    console.log(`Chrome still holds ${profile}. It can be deleted later.`);
  }
}
/** Each step builds on the one before, so the first failure ends the run. */
const check = (name: string, fn: () => Promise<void>) => {
  step = name;
  return t(name, async () => {
    let bad: unknown;
    await fn().catch((e) => (bad = e));
    if (!bad) return;
    setTimeout(() => void clean().then(finish), 0);
    await sleep(0);
    throw bad;
  }).then(() => (ended ? new Promise<void>(() => undefined) : undefined));
};

const { id: ext } = await cdp('Extensions.loadUnpacked', { path: path.resolve('extensions/browser-guard/dist-test') });
const inside = `chrome-extension://${ext}`;
const sw = await Page.attach((await until('the service worker', async () => (await targets()).find((x) => x.type === 'service_worker' && x.url.startsWith(inside)))).targetId);
const stored = (area: string, key: string) => sw.ev(`chrome.storage.${area}.get(${JSON.stringify(key)}).then((r) => r[${JSON.stringify(key)}])`);
const menu = (id: string) => sw.ev<boolean>(`new Promise((ok) => chrome.contextMenus.update(${JSON.stringify(id)}, {}, () => ok(!chrome.runtime.lastError)))`);
const tab = await Page.open('about:blank');
const level = (host: string) => until(`a result for ${host}`, async () => {
  const all = await sw.ev<Record<string, any>>('chrome.storage.session.get(null)');
  const v = Object.entries(all).find(([k, s]) => k.startsWith('tab:') && s.view.host === host)?.[1]?.view;
  return v && v.level !== 'checking' ? v : null;
});
const popupPage = () => Page.open(`${inside}/popup.html`);

await check('not connected: the popup offers to connect, and nothing is watched or sent', async () => {
  const p = await popupPage();
  await p.has('Connect ChekueIT Account');
  for (const s of ['ChekueIT Browser Protection', 'Your browser deserves better protection.', 'View Subscription Plans', 'Learn About Browser Protection']) assert.ok((await p.text()).includes(s), s);
  await p.shot('1-connect', 360, 560);
  await p.close();
  await tab.go(`http://${scam}/`);
  await tab.has('Site known-scam');
  assert.equal((await level(scam)).level, 'off');
  assert.equal(await menu('link'), false);
  assert.deepEqual(sent, []);
});
let panel!: Page;
/** Connects the extension as a person would: code in the popup, approval on the website. */
async function connect(u: User) {
  who = u;
  const p = await popupPage();
  await p.click('Connect ChekueIT Account');
  await p.has('Waiting for your approval');
  const code = (await stored('session', 'link')).userCode;
  const site = await Page.attach((await until('the ChekueIT tab', async () => (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`${HOME}/#/extension?code=`)))).targetId);
  await until('the code on the website', () => site.ev(`document.querySelector('#ext-code')?.value === ${JSON.stringify(code)}`), 30_000);
  if (u === free) await site.has('Paid plans add automatic website checks');
  await site.shot(`website-approve-${part}`, 1280, 900);
  await site.click('Connect this browser');
  await site.has('is approved');
  await until('the connection', () => stored('local', 'auth'));
  await p.has('What Browser Guard checks');
  await until('the secret to leave the address', async () => !(await site.ev<string>('location.hash')).includes('linked'), 9000);
  await site.close();
  return p;
}
if (part === 'links') await linksPart();
else if (part === 'page') await pagePart();
else if (part === 'protect') await protectPart();
else if (part === 'assist') await assistPart();
else await guardPart();

async function guardPart() {
await check('a subscriber connects through the website, and chooses what is checked', async () => {
  const p = await connect(paid);
  await p.shot('4-choice', 360, 640);
  await p.click('Turn on automatic website checks');
  await p.has('Verify This Website');
  await p.close();
  assert.equal(await until('the right-click menu', () => menu('link')), true);
  assert.equal(await until('the picture entry', () => menu('image')), true);
});
await check('a website: only its name is sent, and nothing known is not called safe', async () => {
  sent.length = 0;
  await tab.go(`http://plain-${run}.com/account/reset?token=private-${run}`);
  const v = await level(`plain-${run}.com`);
  assert.equal(v.level, 'none');
  const scans = sent.filter((x) => x.path.endsWith('/scan'));
  assert.deepEqual(scans.map((x) => JSON.parse(x.body)), [{ host: `plain-${run}.com` }]);
  assert.ok(!JSON.stringify(sent).includes('private-') && !JSON.stringify(sent).includes('typed-secret'));
});
await check('a confirmed scam is stopped on this device, and "Back to safety" returns', async () => {
  sent.length = 0;
  await tab.go(`http://${scam}/login?x=1`);
  await tab.has('ChekueIT stopped this website');
  await tab.has('moderators confirmed');
  assert.ok(!sent.some((x) => x.body.includes(scam)), 'nothing about it was sent');
  await tab.click('Back to safety');
  await tab.has('Site plain-');
});
await check('a website on a threat list is stopped after the quick check', async () => {
  await tab.go(`http://evil-${run}.com/`);
  await tab.has('ChekueIT stopped this website');
  await tab.has('Google Safe Browsing');
  await tab.has('Advisory provided by Google');
  await tab.shot('5-warning', 1100, 860);
  await tab.click('I understand the risk');
  await tab.click('Open it anyway');
  await tab.has(`Site evil-${run}`);
  await sleep(1200);
  assert.ok((await tab.text()).includes('Site evil-'), 'not stopped again');
});
await check('a look-alike reached through a redirect gets a warning, not a block', async () => {
  await tab.go(`http://plain-${run}.com/to?u=${encodeURIComponent(`http://gtbank-login-${run}.com/`)}`);
  const v = await level(`gtbank-login-${run}.com`);
  assert.equal(v.level, 'caution', JSON.stringify(v));
  if (!/You started/.test(v.reasons[0])) console.log('     ' + JSON.stringify(v));
  assert.match(v.reasons[0], new RegExp(`You started at plain-${run}.com and were sent to gtbank-login-${run}.com`));
  assert.ok((await tab.text()).includes('Site gtbank-login'));
  const badge = await sw.ev("chrome.tabs.query({}).then((l) => Promise.all(l.map((t) => chrome.action.getBadgeText({ tabId: t.id }))))");
  assert.ok(badge.includes('?'));
  // Also when the person moves on the moment a page opens.
  const missed: number[] = [];
  for (let i = 0; i < 8; i++) {
    await tab.go(`http://plain-${run}.com/`);
    await tab.go(`http://plain-${run}.com/to?u=${encodeURIComponent(`http://gtbank-login-${run}${i}.com/`)}`);
    if (!/You started/.test((await level(`gtbank-login-${run}${i}.com`)).reasons[0])) missed.push(i);
  }
  assert.deepEqual(missed, [], 'where it started is always known');
});
await check('when ChekueIT does not answer, the website is "could not tell"', async () => {
  broken = '/api/extension/scan';
  await tab.go(`http://silent-${run}.com/`);
  const v = await level(`silent-${run}.com`);
  broken = '';
  assert.deepEqual([v.level, Boolean(v.problem)], ['unknown', true]);
});
/* The real toolbar click: gives the extension this tab, as a person would. */
await check('the side panel opens from the popup and verifies the website', async () => {
  await tab.go(`http://gtbank-login-${run}.com/qr`);
  await level(`gtbank-login-${run}.com`);
  await cdp('Page.bringToFront', {}, tab.s);
  const target = (await targets()).find((x) => x.type === 'tab' && x.url.startsWith(`http://gtbank-login-${run}.com`));
  await cdp('Extensions.triggerAction', { id: ext, targetId: target!.targetId });
  const popup = await Page.attach((await until('the popup', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/popup.html`)))).targetId);
  await popup.has(`gtbank-login-${run}.com`);
  await popup.shot('6-popup', 360, 440);
  sent.length = 0;
  await popup.click('Verify This Website');
  panel = await Page.attach((await until('the side panel', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/panel.html`)))).targetId);
  await panel.has('Overview');
  await panel.has('What was found', 45_000);
  await panel.has('Saved to your history');
  await panel.shot('7-verify', 400, 900);
  assert.equal(sent.filter((x) => x.path.endsWith('/check')).length, 1);
  const [saved] = await sql`SELECT type, subject_title FROM verifications WHERE owner_id = ${paid.id}`;
  assert.deepEqual([saved!.type, String(saved!.subject_title).includes(run)], ['url', true]);
});
await check('QR codes on the page are read here and their link is checked', async () => {
  await cool();
  sent.length = 0;
  await panel.click('QR codes on this page');
  await panel.has('QR code: ', 60_000);
  assert.equal(JSON.parse(sent.find((x) => x.path.endsWith('/check'))!.body).url, QR_LINK);
  assert.ok(!sent.some((x) => x.body.length > 5000), 'the picture of the page was not sent');
});
await check('a receipt is checked as a document', async () => {
  const file = path.join(profile, 'receipt.png');
  await sharp({ create: { width: 600, height: 800, channels: 3, background: '#ffffff' } }).composite([{ input: Buffer.from('<svg width="600" height="800"><text x="40" y="100" font-size="30">Transfer receipt N5,000</text></svg>') }]).png().toFile(file);
  const choose = async () => {
    const doc = await cdp('DOM.getDocument', {}, panel.s);
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' }, panel.s);
    await cdp('DOM.setFileInputFiles', { files: [file], nodeId }, panel.s);
  };
  // First without the AI: the honest answer is that it could not be checked.
  await cool();
  await choose();
  await panel.has('busy right now', 30_000);
  assert.ok(!/Safe indicators|Verified|Low risk/i.test(await panel.text()));
  feeds.document = { detectedCategory: 'Payment receipt', ocrText: 'Transfer receipt N5,000', summary: 'A transfer receipt with a changed amount.', extractedFields: [{ label: 'Amount', value: 'N5,000', confidence: 'high' }], inconsistencies: [{ title: 'Amount looks edited', severity: 'high', description: 'The digits use another font.' }], editingIndicators: ['Different font in the amount'], embeddedUrls: [], forensicNotes: '', aiForensicNotes: '' };
  await cool();
  await choose();
  await panel.has('Amount looks edited', 60_000);
  await panel.has('Saved to your history');
  feeds.document = null;
});
await check('Sentry knows the page only after it is shared, and gets no query', async () => {
  await tab.go(`http://shop-${run}.com/pay?card=4111-${run}`);
  await level(`shop-${run}.com`);
  await panel.click('Sentry');
  sent.length = 0;
  await panel.type('textarea', 'How do I choose a strong password?');
  await panel.ev("document.querySelector('button[aria-label=Send]').click()");
  await until('the first question', async () => sent.find((x) => x.path.endsWith('/sentry/message')));
  assert.equal(JSON.parse(sent[0]!.body).page, undefined);
  await until('the first answer', () => panel.ev("!document.body.innerText.includes('Running the checks')"), 60_000);
  await panel.click("Share this page's address");
  await panel.has('not its content');
  sent.length = 0;
  await panel.type('textarea', 'Is this website legitimate?');
  await panel.ev("document.querySelector('button[aria-label=Send]').click()");
  await panel.has('Link check', 60_000);
  const m = sent.find((x) => x.path.endsWith('/sentry/message'))!;
  assert.equal(JSON.parse(m.body).page.url, `http://shop-${run}.com/pay`);
  assert.ok(!m.body.includes('4111') && !m.body.includes('typed-secret'));
  await panel.shot('8-sentry', 400, 900);
});
await check('right-click: a link is verified and selected text goes to Sentry', async () => {
  const click = (info: object) => sw.ev(`chrome.tabs.query({}).then((l) => chrome.contextMenus.onClicked.dispatch(${JSON.stringify(info)}, l[0]))`);
  sent.length = 0;
  await click({ menuItemId: 'text', selectionText: `You won N500,000, pay N5,000 to claim ${run}`, pageUrl: `http://shop-${run}.com/pay?card=4111-${run}` });
  const m = await until('the selected text', async () => sent.find((x) => x.path.endsWith('/sentry/message')));
  assert.ok(m.body.includes(`to claim ${run}`) && !m.body.includes('4111') && !JSON.parse(m.body).page);
  await cool();
  await click({ menuItemId: 'link', linkUrl: `http://linked-${run}.com/a` });
  await until('the link check', async () => sent.find((x) => x.path.endsWith('/check') && x.body.includes(`linked-${run}.com`)));
  await panel.has(`linked-${run}.com`, 60_000);
});
await check('activity, settings and account', async () => {
  await panel.click('Activity');
  await panel.has('You opened it');
  await panel.has('QR code');
  await panel.shot('9-activity', 400, 900);
  await panel.click('Settings');
  await panel.has('Automatic website checks');
  await panel.shot('10-settings', 400, 900);
  await panel.click('Right-click menu');
  await until('the menu to go', async () => !(await menu('link')));
  await panel.click(`Protect me on shop-${run}.com`);
  await until('the pause', async () => (await level(`shop-${run}.com`)).level === 'paused');
  await panel.click('Account');
  await panel.has('Renews on');
  await panel.shot('11-account', 400, 900);
});
await check('an ended subscription ends full protection, keeps the basics, and editing the browser does not bring it back', async () => {
  await subscribe('expired');
  await panel.click('Overview');
  sent.length = 0;
  await tab.go(`http://evil-later-${run}.com/`);
  await panel.has('Your subscription has ended');
  assert.ok(!(await panel.text()).includes('Document or receipt'));
  await panel.shot('12-basic', 400, 900);
  assert.equal((await level(`evil-later-${run}.com`)).level, 'unchecked', 'the server gave no answer about it');
  await tab.go(`http://${scam}/`);
  await tab.has('ChekueIT stopped this website');
  // Someone edits what the extension stores.
  await sw.ev("chrome.storage.local.get('snapshot').then((r) => { r.snapshot.data.access.allowed = true; r.snapshot.data.access.reason = 'active'; return chrome.storage.local.set(r) })");
  await until('the panel to believe it', async () => !(await panel.text()).includes('Your subscription has ended'));
  await tab.go(`http://evil-again-${run}.com/`);
  await panel.has('Your subscription has ended');
  assert.equal((await level(`evil-again-${run}.com`)).level, 'unchecked');
});
await check('paying again brings it back without connecting again', async () => {
  await subscribe('active');
  await panel.click('I have a plan now');
  await panel.has('Document or receipt');
});
await check('disconnecting ends the key on the server', async () => {
  const { token } = await stored('local', 'auth');
  await panel.click('Account');
  await panel.click('Disconnect this browser');
  await panel.click('Disconnect');
  await panel.has('Connect ChekueIT Account');
  assert.equal((await fetchRaw(null, 'GET', '/api/extension/me', undefined, { authorization: `Bearer ${token}` })).status, 401);
  assert.equal(await stored('local', 'auth'), undefined);
});
}

/* ------------------------------------------ assist: downloads, dashboard, Sentry */
async function assistPart() {
const site = (n: string) => `http://${n}-${run}.com`;
const set = (patch: object) => sw.ev(`chrome.storage.local.get('settings').then((r) => chrome.storage.local.set({ settings: { ...r.settings, ...${JSON.stringify(patch)} } }))`);
/** Clicks a link that downloads, on a website, as a person would. */
const get = async (n: string, name: string) => {
  await tab.go(`${site(n)}/calm`);
  await tab.has('Garden club');
  await tab.ev(`document.body.append(Object.assign(document.createElement('a'), { id: 'get', href: '/get?n=${encodeURIComponent(name)}', textContent: 'Get' })), document.getElementById('get').click()`);
};
const last = () => sw.ev<any>("chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }).then((l) => l[0] ?? null)");
/** Fully here and not held. Windows can take long to finish a file from a website that does not exist. */
const arrived = (d: any) => !!d && !d.paused && (d.state === 'complete' || (d.totalBytes > 0 && d.bytesReceived === d.totalBytes));
const question = async () => Page.attach((await until('the download question', async () => (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`${inside}/download.html`)))).targetId);
await check('downloads are left alone until the person turns checks on', async () => {
  const p = await connect(paid);
  await p.click('Only check when I ask');
  await p.has('Verify This Website');
  await p.close();
  await get('files', 'first.sh');
  await until('the file', async () => arrived(await last())).catch(async (e) => {
    throw new Error(`${e.message} ${JSON.stringify(await last())} ${await tab.ev('location.href')}`);
  });
  assert.ok(!(await targets()).some((x) => x.url.includes('download.html')));
});
await check('an ordinary file arrives without a question', async () => {
  await set({ downloadChecks: true });
  await get('files', 'report.pdf');
  await until('the file', async () => { const d = await last(); return d?.filename.endsWith('report.pdf') && arrived(d); });
  await sleep(500);
  assert.ok(!(await targets()).some((x) => x.url.includes('download.html')));
});
await check('a program named like a PDF is held, and deleted when the person says so', async () => {
  sent.length = 0;
  await get('files', 'receipt.pdf.sh');
  const q = await question();
  await q.has('Do you want to keep this file?');
  await q.has('It is named like a .pdf file, but it is a program (.sh).');
  await q.has('This is not a virus scan');
  await q.shot('d1-download', 1100, 760);
  await q.click('Delete the file');
  await q.has('The file was deleted');
  // Edge clears its empty placeholder just after it reports the download as cancelled.
  await until('the file to be gone', async () => !fs.readdirSync(saved).some((f) => f.includes('receipt')), 5000);
  await q.close();
  assert.ok(!sent.some((x) => /receipt|file-text/.test(x.body)), 'nothing about the file was sent');
});
await check('a held file is kept when the person says so', async () => {
  await get('files', 'setup.sh');
  const q = await question();
  await q.has('sent without encryption');
  await q.click('Keep it anyway');
  await q.has('You kept the file');
  await until('the file', async () => { const d = await last(); return d?.filename.endsWith('setup.sh') && arrived(d) && d.exists; });
  await q.close();
});
await check('a file from a confirmed scam is never kept', async () => {
  await sw.ev(`chrome.downloads.download({ url: 'http://${scam}/get?n=photo.png' }).catch(() => 0)`);
  const q = await question();
  await q.has('ChekueIT stopped this download');
  await q.has('moderators confirmed as a scam');
  assert.ok(!(await q.text()).includes('Keep it'));
  await until('it to be gone', async () => !fs.readdirSync(saved).some((f) => f.includes('photo')));
  await q.close();
});
await check('Sentry is told what was found on the page, as codes and never its text', async () => {
  await set({ pageChecks: true });
  await tab.go(`${site('quiet')}/bank`);
  await until('the page to be read', async () => Object.entries(await sw.ev<Record<string, any>>('chrome.storage.session.get(null)')).some(([k, v]) => k.startsWith('page:') && v.result?.level === 'caution'));
  await cdp('Page.bringToFront', {}, tab.s);
  const target = (await targets()).find((x) => x.type === 'tab' && x.url.startsWith(site('quiet')));
  await cdp('Extensions.triggerAction', { id: ext, targetId: target!.targetId });
  const popup = await Page.attach((await until('the popup', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/popup.html`)))).targetId);
  await popup.has(`quiet-${run}.com`);
  await popup.click('Open Browser Guard');
  panel = await Page.attach((await until('the side panel', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/panel.html`)))).targetId);
  await panel.has('On this page');
  await panel.click('Sentry');
  await panel.has('and the warning signs found with Sentry');
  sent.length = 0;
  await panel.click('What is suspicious on this page?');
  await panel.has('What Browser Guard saw on the page', 60_000);
  await panel.has('a card number together with a PIN');
  const m = JSON.parse(sent.find((x) => x.path.endsWith('/sentry/message'))!.body);
  assert.ok(m.page.signs.includes('imitation') && m.page.brand === 'GTBank');
  assert.ok(!/typed-secret|collector|has been suspended/.test(JSON.stringify(sent)));
  await panel.shot('d2-sentry', 400, 900);
});
await check('where a browser cannot open the panel beside the page, it opens in a tab and stays about that page', async () => {
  const id = await sw.ev<number>(`chrome.tabs.query({}).then((l) => l.find((t) => t.url?.includes('quiet-${run}')).id)`);
  const p = await Page.open(`${inside}/panel.html?for=${id}`);
  await p.has(`quiet-${run}.com`);
  await p.has('This page calls itself GTBank');
  await p.close();
});
await check('the dashboard counts what happened, and its details come with the plan', async () => {
  const d = await Page.open(`${inside}/dashboard.html`);
  await d.has('Warnings per day');
  await d.has('Websites with the most warnings');
  assert.equal(await d.ev("document.querySelectorAll('button[aria-label]')[29].getAttribute('aria-label').endsWith(': 3')"), true, 'keeping a file is not a warning');
  await d.has('Download stopped');
  await d.has('Found high risk');
  await d.ev("document.querySelectorAll('button[aria-label]')[29].focus()");
  await d.shot('d3-dashboard', 1100, 1500);
  await d.shot('d4-dashboard-narrow', 420, 1700);
  await subscribe('expired');
  await d.close();
  const basic = await Page.open(`${inside}/dashboard.html`);
  await basic.has('Your subscription has ended');
  assert.ok((await basic.text()).includes('Stopped') && !(await basic.text()).includes('Warnings per day'));
  await basic.close();
});
}

/* ------------------------------------------ protect: links, look-alikes, the way back */
async function protectPart() {
const site = (n: string) => `http://${n}-${run}.com`;
const set = (patch: object) => sw.ev(`chrome.storage.local.get('settings').then((r) => chrome.storage.local.set({ settings: { ...r.settings, ...${JSON.stringify(patch)} } }))`);
/** The words of the warning, which the page itself cannot read. */
const tip = async () => {
  const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, tab.s);
  const html = root.children?.find((n: any) => n.nodeName === 'HTML');
  const words = (n: any): string => (n.nodeName === '#text' ? `${n.nodeValue} ` : '') + [...(n.shadowRoots ?? []), ...(n.children ?? [])].map(words).join('');
  const box = html?.children?.find((n: any) => n.attributes?.includes('tooltip'));
  return box ? words(box) : '';
};
const point = async (id: string) => {
  const { x, y } = await tab.ev<{ x: number; y: number }>(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2 } })()`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, tab.s);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, tab.s);
};
await check('links are left alone until the person turns warnings on', async () => {
  const p = await connect(paid);
  await p.click('Only check when I ask');
  await p.has('Verify This Website');
  await p.close();
  await tab.go(`${site('shop')}/hover`);
  await tab.has('Offers');
  await point('scam');
  await sleep(900);
  assert.equal(await tip(), '');
  assert.equal((await sw.ev<unknown[]>('chrome.scripting.getRegisteredContentScripts()')).length, 0);
});
await check('pointing at a link warns before it is opened, and sends nothing', async () => {
  await set({ linkHover: true });
  await until('the link script', () => sw.ev("chrome.scripting.getRegisteredContentScripts().then((l) => l[0]?.excludeMatches?.includes('*://mail.google.com/*'))"));
  sent.length = 0;
  await tab.go(`${site('shop')}/hover`);
  await tab.has('Offers');
  await point('scam');
  assert.match(await until('the scam warning', tip), /do not open this link .*moderators confirmed/);
  await tab.shot('n1-hover-scam', 900, 520);
  await point('bank');
  assert.match(await until('the look-alike warning', async () => ((await tip()).includes('GTBank') ? tip() : null)), /be careful .*Official website: gtbank\.com/);
  await tab.shot('n2-hover-lookalike', 900, 520);
  await point('lie');
  await until('the misleading link', async () => (await tip()).includes(`The link says gtbank.com, but opens other-${run}.net`));
  await tab.ev("dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  assert.equal(await tip(), '', 'Escape closes it');
  for (const id of ['fine', 'home']) {
    await point(id);
    await sleep(900);
    assert.equal(await tip(), '', id);
  }
  await tab.ev("document.getElementById('scam').focus()");
  await until('the warning for the keyboard', async () => (await tip()).includes('do not open'));
  assert.equal(await tab.ev("document.querySelector('[role=tooltip]').shadowRoot"), null, 'the page cannot read it');
  assert.deepEqual(sent, []);
});
await check('a confirmed scam cannot be opened, whatever the settings say', async () => {
  await set({ phishingWarnings: false, pausedSites: [scam] });
  await sw.ev(`chrome.storage.session.set({ allow: [${JSON.stringify(scam)}] })`);
  await tab.ev("document.getElementById('scam').click()");
  await tab.has('ChekueIT stopped this website');
  await tab.has('so it stays blocked');
  assert.ok(!/I understand the risk|Continue to this website/.test(await tab.text()));
  const id = await tab.ev<number>('chrome.tabs.getCurrent().then((t) => t.id)');
  const r = await tab.ev<{ ok: boolean }>(`chrome.runtime.sendMessage({ type: 'open-anyway', tabId: ${id} })`);
  assert.equal(r.ok, false);
  await tab.shot('n3-confirmed', 1100, 860);
  await set({ phishingWarnings: true, pausedSites: [] });
  await sw.ev("chrome.storage.session.remove('allow')");
});
await check('"Back to safety" returns once, and does not go round in circles', async () => {
  await tab.click('Back to safety');
  await tab.has('Offers');
  await tab.ev(`location.href = 'http://${scam}/again'`);
  await tab.has('ChekueIT stopped this website');
  const here = await tab.ev<number>('chrome.tabs.getCurrent().then((t) => t.id)');
  await tab.click('Back to safety');
  // Edge fetches its new tab page from Microsoft, which cannot be reached here: what counts is which page it opened.
  const opened = async () => {
    const h = await cdp('Page.getNavigationHistory', {}, tab.s);
    return `${h.entries[h.currentIndex].userTypedURL} ${h.entries[h.currentIndex].url}`;
  };
  await until('an empty tab', async () => /(^| )(chrome|edge):\/\/(newtab|new-tab-page)|ntp\.msn\.com/.test(await opened()) && (await tab.ev('document.readyState')) === 'complete').catch(async (e) => {
    throw new Error(`${e.message}: ${await opened()}`);
  });
  // The way out works: from here the person can go anywhere.
  await sw.ev(`chrome.tabs.update(${here}, { url: ${JSON.stringify(`${site('shop')}/calm`)} })`);
  await tab.has("Garden club");
});
await check('a look-alike pauses first when asked to, and the person decides', async () => {
  await set({ askLookalikes: true });
  await tab.go(`${site('gtbank-login')}/`);
  await tab.has('Is this the website you want?');
  await tab.has('The official GTBank website');
  await tab.shot('n4-lookalike', 1100, 860);
  await tab.click('Back to safety');
  await tab.has('Garden club');
  await tab.go(`${site('shop')}/to?u=${encodeURIComponent(`${site('gtbank-login')}/`)}`);
  await tab.has('Is this the website you want?');
  await tab.has(`You started at shop-${run}.com`);
  await tab.click('Continue to this website');
  await tab.has('Site gtbank-login');
  await sleep(1000);
  assert.ok((await tab.text()).includes('Site gtbank-login'), 'asked once');
});
await check('without the plan, link warnings and pauses stop', async () => {
  await subscribe('expired');
  await sw.ev("chrome.storage.session.remove('guardRules')");
  const p = await popupPage();
  await sw.ev(`chrome.storage.local.get('snapshot').then((r) => chrome.storage.local.set({ snapshot: { ...r.snapshot, at: Date.now() - 20 * 60_000 } }))`);
  await tab.go(`${site('shop')}/calm`);
  await until('the link script to go', async () => !(await sw.ev<unknown[]>('chrome.scripting.getRegisteredContentScripts()')).length);
  await p.close();
});
}

/* ------------------------------------------------------- page: reading pages */
async function pagePart() {
const pageOf = (url: string) => until(`the page ${url} to be read`, async () => {
  const all = await sw.ev<Record<string, any>>('chrome.storage.session.get(null)');
  return Object.entries(all).find(([k, s]) => k.startsWith('page:') && s.url.startsWith(url))?.[1];
}).catch(async (e) => {
  // Says why, instead of only that nothing came.
  const now = await sw.ev("Promise.all([chrome.storage.session.get(null), chrome.storage.local.get(['settings', 'snapshot']), chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }), chrome.tabs.query({})]).then(([m, l, may, tabs]) => JSON.stringify({ may, settings: l.settings, access: l.snapshot?.data.access.allowed, age: Date.now() - l.snapshot?.at, tabs: tabs.map((t) => [t.id, t.url, t.status]), memory: Object.fromEntries(Object.entries(m).filter(([k]) => /^(tab|page):/.test(k)).map(([k, v]) => [k, v.url, v.status ?? v.view?.level])) }))");
  throw new Error(e.message + ' ' + now);
});
const noPage = async () => assert.deepEqual(Object.keys(await sw.ev<object>('chrome.storage.session.get(null)')).filter((k) => k.startsWith('page:')), []);
const badge = () => sw.ev<string[]>("chrome.tabs.query({}).then((l) => Promise.all(l.map((t) => chrome.action.getBadgeText({ tabId: t.id }))))");
const site = (n: string) => `http://${n}-${run}.com`;
/** Nothing read from a page may reach ChekueIT. */
const nothingSent = () => assert.ok(!sent.some((x) => /typed-secret|private-text|collector|GTBank|Garden/.test(x.body)), JSON.stringify(sent));

await check('pages are not read until the person turns it on', async () => {
  const p = await connect(paid);
  await p.click('Only check when I ask');
  await p.has('Verify This Website');
  await p.close();
  sent.length = 0;
  await tab.go(`${site('quiet')}/bank`);
  await level(`quiet-${run}.com`);
  await sleep(2000);
  await noPage();
  assert.ok(!sent.some((x) => x.path.endsWith('/page-rules')));
});
await check('asked for once: the side panel reads this page', async () => {
  await cdp('Page.bringToFront', {}, tab.s);
  const target = (await targets()).find((x) => x.type === 'tab' && x.url.startsWith(site('quiet')));
  await cdp('Extensions.triggerAction', { id: ext, targetId: target!.targetId });
  const popup = await Page.attach((await until('the popup', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/popup.html`)))).targetId);
  await popup.has(`quiet-${run}.com`);
  await popup.click('Open Browser Guard');
  panel = await Page.attach((await until('the side panel', async () => (await targets()).find((x) => x.type !== 'tab' && x.url.startsWith(`${inside}/panel.html`)))).targetId);
  await panel.has('On this page');
  await panel.has('Browser Guard can read every page');
  await panel.click('Check this page');
  await panel.has('This page calls itself GTBank and asks for a password, a card number and a PIN');
  await panel.has('suspicion, not proof');
  await panel.has('Shops never need your card PIN');
  await panel.has('says your account is blocked');
  await panel.has(`goes to another website, collector-${run}.net`);
  await panel.has('The official GTBank website');
  await panel.shot('p1-imitation', 400, 1100);
  assert.ok((await badge()).includes('?'));
  nothingSent();
  assert.ok(!JSON.stringify(await sw.ev('chrome.storage.session.get(null)')).includes(typed), 'what was typed is not even kept in memory');
});
await check('turned on: every page is read, and the mark follows it', async () => {
  await panel.click('Settings');
  await panel.click('Read pages for warning signs');
  await until('the setting', async () => (await stored('local', 'settings'))?.pageChecks === true);
  await panel.shot('p2-settings', 400, 1000);
  await panel.click('Overview');
  sent.length = 0;
  await tab.go(`${site('calm')}/calm`);
  const from = Date.now();
  assert.equal((await pageOf(site('calm'))).result.level, 'none');
  console.log(`     a page was read ${Date.now() - from} ms after it was opened`);
  await panel.has('Nothing on the page looked wrong. That does not prove the website is honest.');
  assert.ok(!(await badge()).includes('?'));
  await tab.go(`${site('fake')}/bank`);
  assert.equal((await pageOf(site('fake'))).result.level, 'caution');
  await until('the mark', async () => (await badge()).includes('?'));
  await until('the warning in the list', async () => (await stored('local', 'events'))[0].host === `fake-${run}.com`); // written just after the mark
  nothingSent();
});
await check('misleading and confirmed scam links are listed', async () => {
  await tab.go(`${site('list')}/links`);
  const r = (await pageOf(site('list'))).result;
  assert.deepEqual(r.links.map((l: any) => [l.host, l.confirmed]), [[scam, true], [`evil-${run}.net`, false]]);
  await panel.has(`The link says gtbank.com, but opens evil-${run}.net.`);
  await panel.shot('p3-links', 400, 1000);
  nothingSent();
});
await check('QR codes in pictures are read on this device', async () => {
  await tab.go(`${site('code')}/code`);
  const p = await pageOf(site('code'));
  assert.deepEqual(p.qr.map((q: any) => [q.host, q.confirmed]).sort(), [[scam, true], [`qr-target-${run}.com`, false]].sort());
  assert.equal(p.result.level, 'caution');
  await panel.has(`Opens qr-target-${run}.com`);
  await panel.shot('p4-qr', 400, 1000);
  assert.ok(!sent.some((x) => x.path.endsWith('/check')), 'a code is checked only when asked');
});
await check('a page that changes after loading is read again', async () => {
  await tab.go(`${site('late')}/late`);
  const p = await until('the second look', async () => {
    const x = await pageOf(site('late'));
    return x.result.level === 'caution' ? x : null;
  });
  assert.equal(p.result.findings[0].code, 'imitation');
});
await check('mail, paused and official websites are not read', async () => {
  await tab.go(`http://webmail.example-${run}.com/bank`);
  assert.equal((await pageOf('http://webmail.')).status, 'private');
  await panel.has('does not read mail or chat');
  await tab.go('http://gtbank.com/bank');
  await level('gtbank.com');
  await sleep(1800);
  await noPage();
  await sw.ev(`chrome.storage.local.get('settings').then((r) => { r.settings.pausedSites = ['paused-${run}.com']; return chrome.storage.local.set(r) })`);
  await tab.go(`${site('paused')}/bank`);
  await level(`paused-${run}.com`);
  await sleep(1800);
  await noPage();
});
await check('when the plan ends, the server refuses the rules and pages are no longer read', async () => {
  await subscribe('expired');
  await sw.ev("chrome.storage.session.remove('guardRules')");
  await tab.go(`${site('ended')}/bank`);
  await sleep(2500);
  await noPage();
  const p = await popupPage(); // looks up the account again
  await p.has('Full protection');
  await p.close();
  await panel.has('Your subscription has ended');
  assert.ok(!(await panel.text()).includes('On this page'));
  // Someone edits what the extension stores: still no rules.
  await sw.ev("chrome.storage.local.get('snapshot').then((r) => { r.snapshot.data.access.allowed = true; r.snapshot.data.access.reason = 'active'; return chrome.storage.local.set(r) })");
  await tab.go(`${site('edited')}/bank`);
  await sleep(2500);
  await noPage();
});
}

/* ------------------------------------------------ links: the free account */
async function linksPart() {
const checks = () => sent.filter((x) => x.path.endsWith('/check')).map((x) => JSON.parse(x.body).url as string);
const checkPage = async () => Page.attach((await until('the check page', async () => (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`${inside}/check.html`)))).targetId);
const type = (text: string) => sw.ev<{ first: string; more: Array<{ content: string; description: string }> }>(`new Promise((ok) => {
  const real = chrome.omnibox.setDefaultSuggestion.bind(chrome.omnibox); let first = '';
  chrome.omnibox.setDefaultSuggestion = (d) => { first = d.description; return real(d); };
  chrome.omnibox.onInputChanged.dispatch(${JSON.stringify(text)}, (more) => { chrome.omnibox.setDefaultSuggestion = real; ok({ first, more }); });
})`);
await check('a free account connects and gets the basics', async () => {
  const p = await connect(free);
  assert.ok(!(await p.text()).includes('Sent only if you turn it on'), 'nothing is offered that the plan does not have');
  await p.click('Continue');
  await p.has('Verify This Website');
  await p.has('Full protection');
  assert.ok(!(await p.text()).includes('Scan QR codes'));
  await p.shot('l1-popup-free', 360, 640);
  await p.close();
  assert.equal(await until('the right-click menu', () => menu('link')), true);
  assert.equal(await menu('image'), false);
});
await check('free: a confirmed scam is stopped, and no website is sent anywhere', async () => {
  sent.length = 0;
  await tab.go(`http://${scam}/`);
  await tab.has('ChekueIT stopped this website');
  await tab.go(`http://plain-${run}.com/`);
  assert.equal((await level(`plain-${run}.com`)).level, 'unchecked');
  assert.ok(!sent.some((x) => x.path.endsWith('/scan') || x.body.includes(run)), JSON.stringify(sent));
});
await check('address bar: warning signs appear while typing and nothing is sent', async () => {
  sent.length = 0;
  const like = await type(`gtbank-login-${run}.com/reset?token=private`);
  assert.match(like.first, /Looks like GTBank, but is not its website/);
  assert.equal(like.more[0]?.content, 'gtbank.com');
  assert.match((await type(scam)).first, /Confirmed scam/);
  assert.match((await type('https://gtbank.com@evil.top/')).first, /evil\.top/);
  assert.match((await type('javascript:alert(1)')).first, /Only web links/);
  assert.match((await type('<b>&"x')).first, /not a (valid )?link/);
  assert.ok(!/<b>/.test((await type('example.com/<b>&')).first), 'typed text never becomes markup');
  assert.equal((await type('')).more[0]?.content, 'this website');
  assert.deepEqual(checks(), []);
});
await check('address bar: Enter opens the result page, and one check is used even after a reload', async () => {
  sent.length = 0;
  await sw.ev(`chrome.omnibox.onInputEntered.dispatch('gtbank-login-${run}.com/pay', 'newForegroundTab')`);
  const c = await checkPage();
  await c.has('Link check');
  await c.has('imitating GTBank');
  await c.has('What was found', 45_000);
  assert.ok(!(await c.text()).includes('No verified official destination'), 'does not contradict the official website shown above');
  await c.has('Saved to your history');
  assert.deepEqual(checks(), [`gtbank-login-${run}.com/pay`]);
  await c.shot('l2-check', 1000, 1300);
  await cdp('Page.reload', {}, c.s);
  await sleep(1500);
  await c.has('What was found');
  assert.equal(checks().length, 1);
  await c.close();
});
await check('popup: a pasted link is read at once, then checked on its own page', async () => {
  await cool();
  sent.length = 0;
  const p = await popupPage();
  await p.has('Verify This Website');
  await p.type('input[aria-label="Link to check"]', 'javascript:alert(1)');
  await p.has('Only web links');
  assert.equal(await p.ev("[...document.querySelectorAll('button')].find((b) => b.innerText === 'Check').disabled"), true);
  await p.type('input[aria-label="Link to check"]', 'http://8.8.8.8/login');
  await p.has('uses a number instead of a name');
  assert.deepEqual(checks(), []);
  await p.shot('l3-popup-signs', 360, 700);
  await p.click('Check');
  const c = await checkPage();
  await c.has('What was found', 45_000);
  assert.deepEqual(checks(), ['http://8.8.8.8/login']);
  await c.close();
});
await check('the plan limit and a failed check are said plainly, and can be tried again', async () => {
  // The free plan allows one check a minute.
  await sw.ev(`chrome.omnibox.onInputEntered.dispatch('second-${run}.com', 'newForegroundTab')`);
  const c = await checkPage();
  await c.has('Check again', 30_000);
  const said = await c.text();
  assert.ok(!/What was found|No known|Safe indicators/i.test(said), said);
  await cool();
  broken = '/api/extension/check';
  await c.click('Check again');
  await c.has('Broken on purpose', 30_000);
  broken = '';
  await c.click('Check again');
  await c.has('Saved to your history', 45_000);
  await c.close();
});
await check('right-click on a link written as text, and the keyboard shortcut', async () => {
  const names = await sw.ev<Array<{ name: string; shortcut: string }>>('chrome.commands.getAll()');
  assert.deepEqual(names.map((n) => n.name).sort(), ['_execute_action', 'verify-page']);
  await sw.ev(`chrome.tabs.query({}).then((l) => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'text', selectionText: ' hxxps://written-${run}[.]com/a ' }, l[0]))`);
  await until('the link task', async () => (await stored('session', 'task'))?.url === `https://written-${run}.com/a`);
  await sw.ev(`chrome.tabs.query({}).then((l) => chrome.commands.onCommand.dispatch('verify-page', { ...l.find((t) => t.id !== undefined), url: 'http://shortcut-${run}.com/' }))`);
  await until('the page task', async () => (await stored('session', 'task'))?.url === `http://shortcut-${run}.com/`);
  await sw.ev("chrome.storage.session.remove('task')");
});
await check('a website cannot open the result page or start a check', async () => {
  sent.length = 0;
  await tab.go(`http://plain-${run}.com/`);
  await tab.has('Site plain-');
  await tab.ev(`void window.open('${inside}/check.html#00000000-0000-4000-8000-000000000000')`);
  await sleep(1000);
  const opened = (await targets()).filter((x) => x.type === 'page' && x.url.startsWith(`${inside}/check.html`));
  for (const o of opened) assert.ok(!(await (await Page.attach(o.targetId)).text()).includes('Link check'), 'blocked by Chrome');
  assert.deepEqual(checks(), []);
});
await check('a paid plan adds full protection without connecting again', async () => {
  await subscribe('active', free);
  const p = await popupPage();
  await p.has('Scan QR codes');
  assert.ok(!(await p.text()).includes('Full protection'));
  await p.close();
  assert.equal(await until('the picture entry', () => menu('image')), true);
});
}

await check('no page of the extension reported an error, and no website was contacted from here', async () => {
  // The right-clicks and the shortcut were simulated, and Chrome opens the panel only for a real one.
  assert.deepEqual(crashes.filter((e) => !e.includes('may only be called in response to a user gesture')), []);
  assert.ok(crashes.length <= 2, String(crashes));
  assert.equal(asked.length > 0, part !== 'page' && part !== 'protect', 'only checks ask a source');
});
await clean();
await finish();
