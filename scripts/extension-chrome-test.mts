/**
 * Browser Guard in a real Chrome: the built extension, the built website and the
 * real Worker with the database in .env. Websites are served from this computer,
 * and accounts are throwaway.
 *   npm run build && npm run test:extension-chrome [folder for screenshots]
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
import { fetchRaw, finish, run, sql, t, user, type User } from './lib/worker-harness.mts';
import { normaliseIndicator } from '../src/server/community/indicators.ts';

const PORT = 4193;
const SITES = 4194;
const HOME = `http://localhost:${PORT}`;
const shots = process.argv[2];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(120)) {
    const v = await f().catch(() => null);
    if (v) return v as NonNullable<T>;
  }
  throw new Error(`waited too long for: ${what}`);
}

const [paid, free] = (await Promise.all(['paid', 'free'].map(user))) as [User, User];
await sql`UPDATE app_users SET country = 'NG', timezone = 'Africa/Lagos', region_confirmed_at = now(), language_updated_at = now() WHERE id = ANY(${[paid.id, free.id]}::text[])`;
const [plan] = await sql`SELECT id FROM api_plans WHERE browser_guard AND audience = 'personal' AND active ORDER BY price_monthly_kobo LIMIT 1`;
const subscribe = (status: string) => sql`
  INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end)
  VALUES (${`sub_${paid.id.replace(/-/g, '').slice(0, 24)}`}, ${paid.id}, ${plan!.id}, 'monthly', ${status}, now(), now() + interval '20 days')
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status`;
await subscribe('active');
const scam = `known-scam-${run}.com`;
const indicator = `cin_${crypto.randomBytes(10).toString('hex')}`;
await sql`INSERT INTO community_indicators (id, kind, value_normalized, value_hash, status, reviewed_at) VALUES (${indicator}, 'domain', ${scam}, ${normaliseIndicator('domain', scam).hash}, 'confirmed', now())`;

/** The plan's checks-a-minute limit applies here too, so earlier checks are moved back in time. */
const cool = () => sql`UPDATE usage_events SET created_at = created_at - interval '2 hours' WHERE user_id = ${paid.id}`;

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
const sites = http.createServer((q, s) => {
  const u = new URL(q.url!, 'http://x');
  if (u.pathname === '/to') return void s.writeHead(302, { location: u.searchParams.get('u')! }).end();
  if (u.pathname === '/qr.png') return void s.setHeader('content-type', 'image/png').end(qrPng);
  s.setHeader('content-type', 'text/html').end(`<title>${q.headers.host}</title><h1>Site ${q.headers.host}</h1><input type="password" value="typed-secret-${run}">${u.pathname === '/qr' ? '<img src="/qr.png">' : ''}`);
}).listen(SITES);

/* Chrome, driven over a pipe. */
execFileSync(process.execPath, ['scripts/build-extension.mjs', '--dev', `--port=${PORT}`], { stdio: 'pipe' });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chekueit-guard-'));
// The stand-in websites have no certificates, and Chrome refuses plain http by default.
fs.mkdirSync(path.join(profile, 'Default'));
fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ https_only_mode_enabled: false, https_first_balanced_mode_enabled: false }));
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
  chrome.kill();
  void clean().then(finish);
}, 170_000);
async function clean() {
  ended = true;
  clearTimeout(stopAll);
  chrome.kill();
  website.close();
  sites.close();
  await sql`DELETE FROM community_indicators WHERE id = ${indicator}`;
  await sql`DELETE FROM site_scans WHERE result->>'host' LIKE ${`%${run}%`}`;
  await sql`DELETE FROM usage_counters WHERE subject LIKE ANY(${[paid, free].map((u) => `%:${u.id}`)}::text[])`;
  await sql`DELETE FROM extension_link_codes WHERE user_id = ANY(${[paid.id, free.id]}::text[])`;
  await sleep(800); // Chrome lets go of its files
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
await check('a free account is refused on the website', async () => {
  const p = await popupPage();
  await p.click('Connect ChekueIT Account');
  const site = await Page.attach((await until('the ChekueIT tab', async () => (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`${HOME}/#/extension?code=`)))).targetId);
  await site.has('Browser Guard is part of the paid plans', 30_000);
  await site.shot('2-website-locked', 1280, 800);
  assert.equal(await stored('local', 'auth'), undefined);
  await site.close();
  await p.click('Cancel');
  await p.close();
});
await check('a subscriber connects through the website, and chooses what is checked', async () => {
  who = paid;
  const p = await popupPage();
  await p.click('Connect ChekueIT Account');
  await p.has('Waiting for your approval');
  const code = (await stored('session', 'link')).userCode;
  const site = await Page.attach((await until('the ChekueIT tab', async () => (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`${HOME}/#/extension?code=`)))).targetId);
  await until('the code on the website', () => site.ev(`document.querySelector('#ext-code')?.value === ${JSON.stringify(code)}`), 30_000);
  await site.shot('3-website-approve', 1280, 900);
  await site.click('Connect this browser');
  await site.has('is approved');
  await until('the connection', () => stored('local', 'auth'));
  await p.has('What Browser Guard checks');
  await p.shot('4-choice', 360, 640);
  await until('the secret to leave the address', async () => !(await site.ev<string>('location.hash')).includes('linked'), 9000);
  await p.click('Turn on automatic website checks');
  await p.has('Verify This Website');
  await p.close();
  await site.close();
  assert.equal(await until('the right-click menu', () => menu('link')), true);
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
  assert.match(v.reasons[0], new RegExp(`You started at plain-${run}.com and were sent to gtbank-login-${run}.com`));
  assert.ok((await tab.text()).includes('Site gtbank-login'));
  const badge = await sw.ev("chrome.tabs.query({}).then((l) => Promise.all(l.map((t) => chrome.action.getBadgeText({ tabId: t.id }))))");
  assert.ok(badge.includes('?'));
});
await check('when ChekueIT does not answer, the website is "could not tell"', async () => {
  broken = '/api/extension/scan';
  await tab.go(`http://silent-${run}.com/`);
  const v = await level(`silent-${run}.com`);
  broken = '';
  assert.deepEqual([v.level, Boolean(v.problem)], ['unknown', true]);
});
/* The real toolbar click: gives the extension this tab, as a person would. */
let panel!: Page;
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
await check('an ended subscription locks everything, and editing the browser does not unlock it', async () => {
  await subscribe('expired');
  await panel.click('Overview');
  await panel.type('input[aria-label="Link to check"]', 'example.com');
  await panel.click('Check');
  await panel.has('Your subscription has ended');
  await panel.shot('12-locked', 400, 720);
  assert.equal(await stored('local', 'blocklist'), undefined);
  await tab.go(`http://${scam}/`);
  await tab.has('Site known-scam');
  // Someone edits what the extension stores.
  await sw.ev("chrome.storage.local.get('snapshot').then((r) => { r.snapshot.data.access.allowed = true; r.snapshot.data.access.reason = 'active'; return chrome.storage.local.set(r) })");
  await until('the panel to believe it', async () => !(await panel.text()).includes('Your subscription has ended'));
  sent.length = 0;
  await tab.go(`http://evil-again-${run}.com/`);
  await panel.has('Your subscription has ended');
  assert.equal(await stored('local', 'blocklist'), undefined, 'the server gave nothing');
});
await check('paying again brings it back without connecting again', async () => {
  await subscribe('active');
  await panel.click('I have a plan now');
  await panel.has('Verify This Website');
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
await check('no page of the extension reported an error, and no website was contacted from here', async () => {
  // The two right-clicks above were simulated, and Chrome opens the panel only for a real one.
  assert.deepEqual(crashes.filter((e) => !e.includes('may only be called in response to a user gesture')), []);
  assert.ok(crashes.length <= 2, String(crashes));
  assert.ok(asked.length > 0);
});
await clean();
await finish();
