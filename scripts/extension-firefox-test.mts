/**
 * Browser Guard in a real Firefox: the extension with Firefox's manifest, the real Worker and
 * the database in .env. The account is throwaway and other websites are stood in for here.
 *   npm run test:extension-firefox
 * Covers what differs from Chrome. Everything else is the same code, tested in Chrome.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import './lib/guard-feeds.mts';
import { fetchRaw, finish, run, sql, t, tidy, user } from './lib/worker-harness.mts';
import { normaliseIndicator } from '../src/server/community/indicators.ts';

const PORT = 4193;
const SITES = 4194;
const BIDI = 4195;
const HOME = `http://localhost:${PORT}`;
const ID = 'browser-guard@chekueit.digital';
const UUID = crypto.randomUUID();
const inside = `moz-extension://${UUID}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
  let why = '';
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    const v = await f().catch((e) => void (why = String(e).slice(0, 300)));
    if (v) return v as NonNullable<T>;
  }
  throw new Error(`waited too long for: ${what} ${why}`);
}

const paid = await user('paid');
const [plan] = await sql`SELECT id FROM api_plans WHERE browser_guard AND audience = 'personal' AND active ORDER BY price_monthly_kobo LIMIT 1`;
await sql`INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end)
  VALUES (${`sub_${paid.id.replace(/-/g, '').slice(0, 24)}`}, ${paid.id}, ${plan!.id}, 'monthly', 'active', now(), now() + interval '20 days')`;
/** The key a browser gets after approval. Approving it on the website is covered by the Chrome test. */
const key = `chkx_${crypto.randomBytes(32).toString('hex')}`;
await sql`INSERT INTO extension_devices (id, user_id, token_hash, device_name) VALUES (${`ext_${crypto.randomBytes(10).toString('hex')}`}, ${paid.id}, ${crypto.createHash('sha256').update(key).digest('hex')}, 'Firefox test')`;
const scam = `known-scam-${run}.com`;
const indicator = `cin_${crypto.randomBytes(10).toString('hex')}`;
await sql`INSERT INTO community_indicators (id, kind, value_normalized, value_hash, status, reviewed_at) VALUES (${indicator}, 'domain', ${scam}, ${normaliseIndicator('domain', scam).hash}, 'confirmed', now())`;

const sent: string[] = [];
const api = http.createServer(async (q, s) => {
  const parts: Buffer[] = [];
  for await (const x of q) parts.push(x as Buffer);
  const body = Buffer.concat(parts).toString();
  sent.push(`${q.url} ${body}`);
  const headers = Object.fromEntries(['authorization', 'accept', 'user-agent'].flatMap((k) => (q.headers[k] ? [[k, String(q.headers[k])]] : [])));
  const r = await fetchRaw(null, q.method!, q.url!, body ? JSON.parse(body) : undefined, headers);
  s.statusCode = r.status;
  s.setHeader('content-type', r.headers.get('content-type') ?? 'application/json').end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT);
const PAGES: Record<string, string> = {
  '/bank': '<title>GTBank - Internet Banking</title><h1>Welcome back</h1><form><input type="password"><input name="cardNumber"><input name="atmPin"></form>',
  '/links': `<title>Offers</title><h1>Offers</h1><a id="scam" href="http://${scam}/">Claim your prize</a>`,
};
/** Firefox reaches every website through this as its proxy. */
const sites = http.createServer((q, s) => {
  const u = new URL(q.url!, 'http://x');
  if (u.pathname === '/get') return void s.setHeader('content-type', 'application/octet-stream').setHeader('content-disposition', `attachment; filename="${u.searchParams.get('n')}"`).end('x');
  s.setHeader('content-type', 'text/html').end(PAGES[u.pathname] ?? `<title>${u.host}</title><h1>Site ${u.host}</h1>`);
}).listen(SITES);

execFileSync(process.execPath, ['scripts/build-extension.mjs', '--dev', `--port=${PORT}`, '--allowed', '--firefox'], { stdio: 'pipe' });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chekueit-guard-ff-'));
const saved = path.join(profile, 'saved');
fs.mkdirSync(saved);
const prefs: Record<string, unknown> = {
  'extensions.webextensions.uuids': JSON.stringify({ [ID]: UUID }), 'remote.prefs.recommended': true,
  'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': SITES, 'network.proxy.no_proxies_on': 'localhost',
  'dom.security.https_first': false, 'dom.security.https_only_mode': false, 'browser.download.folderList': 2, 'browser.download.dir': saved, 'browser.download.useDownloadDir': true, 'browser.download.always_ask_before_handling_new_types': false,
  'dom.block_download_insecure': false, 'browser.safebrowsing.downloads.enabled': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
const firefox = spawn(process.env.FIREFOX_PATH ?? 'C:/Program Files/Mozilla Firefox/firefox.exe', ['--headless', '--no-remote', '--remote-allow-system-access', '--profile', profile, `--remote-debugging-port=${BIDI}`, 'about:blank'], { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });

let ended = false;
const stopAll = setTimeout(() => {
  console.error('FAIL out of time');
  void clean().then(finish);
}, 200_000);
async function clean() {
  ended = true;
  clearTimeout(stopAll);
  if (firefox.exitCode === null) {
    try {
      execFileSync('taskkill', ['/PID', String(firefox.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      firefox.kill();
    }
  }
  api.close();
  sites.close();
  await tidy(async () => {
    await sql`DELETE FROM community_indicators WHERE id = ${indicator}`;
    await sql`DELETE FROM site_scans WHERE result->>'host' LIKE ${`%${run}%`}`;
    await sql`DELETE FROM usage_counters WHERE subject LIKE ${`%:${paid.id}`}`;
  });
  await sleep(2500);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    console.log(`Firefox still holds ${profile}. It can be deleted later.`);
  }
}
const check = (name: string, fn: () => Promise<void>) => t(name, async () => {
  let bad: unknown;
  await fn().catch((e) => (bad = e));
  if (!bad) return;
  setTimeout(() => void clean().then(finish), 0);
  throw bad;
}).then(() => (ended ? new Promise<void>(() => undefined) : sleep(10)).then(() => (ended ? new Promise<void>(() => undefined) : undefined)));

let ws!: WebSocket;
let seq = 0;
const wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
const bidi = (method: string, params: object = {}) => new Promise<any>((ok, no) => {
  wait.set(++seq, { ok, no });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const ev = async <T = any>(context: string, expression: string): Promise<T> => {
  const r = await bidi('script.evaluate', { expression: `Promise.resolve(${expression}).then((v) => JSON.stringify(v ?? null))`, target: { context }, awaitPromise: true, userActivation: true });
  if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
  return JSON.parse(r.result.value);
};
const open = async (url: string) => {
  if (url.startsWith(inside)) {
    // Since Firefox 162 a remote-controlled tab may not open an extension's pages, so the browser window opens them, as a click on the toolbar does.
    const [win] = (await bidi('browsingContext.getTree', { 'moz:scope': 'chrome' })).contexts;
    const list = async () => (await bidi('browsingContext.getTree')).contexts as Array<{ context: string; url: string }>;
    const before = new Set((await list()).map((c) => c.context));
    await ev(win.context, `void gBrowser.addTab(${JSON.stringify(url)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })`);
    return until(url, async () => (await list()).find((c) => !before.has(c.context) && c.url.startsWith(url))?.context);
  }
  const { context } = await bidi('browsingContext.create', { type: 'tab' });
  await bidi('browsingContext.navigate', { context, url, wait: 'none' });
  return context as string;
};
const text = (c: string) => ev<string>(c, 'document.body.innerText');
const has = (c: string, s: string, ms?: number) => until(`"${s}"`, async () => (await text(c)).includes(s), ms).catch(async (e) => {
  throw new Error(`${e.message} The page says: ${(await text(c).catch(String)).slice(0, 500)}`);
});
const click = (c: string, label: string) => until(`button "${label}"`, () => ev(c, `(() => { const b = [...document.querySelectorAll('button, [role=switch]')].find((x) => !x.disabled && x.innerText.trim().startsWith(${JSON.stringify(label)})); b?.click(); return !!b })()`));
let inner = '';
const settings = (patch: object) => ev(inner, `browser.storage.local.get('settings').then((r) => browser.storage.local.set({ settings: { ...r.settings, ...${JSON.stringify(patch)} } }))`);
let tab = '';
const go = (url: string) => bidi('browsingContext.navigate', { context: tab, url, wait: 'none' });

await check('Firefox accepts the extension and runs it', async () => {
  await until('Firefox', async () => {
    const s = new WebSocket(`ws://127.0.0.1:${BIDI}/session`);
    await new Promise((ok, no) => { s.onopen = ok; s.onerror = no; });
    ws = s;
    return true;
  }, 60_000);
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    const w = wait.get(m.id);
    wait.delete(m.id);
    if (m.type === 'error') w?.no(new Error(m.message));
    else w?.ok(m.result);
  };
  await bidi('session.new', { capabilities: {} });
  const { extension } = await bidi('webExtension.install', { extensionData: { type: 'path', path: path.resolve('extensions/browser-guard/dist-test') } });
  assert.equal(extension, ID);
  inner = await open(`${inside}/popup.html`);
  await has(inner, 'Connect ChekueIT Account');
  assert.equal(await ev(inner, "typeof browser.sidebarAction.open"), 'function');
});
await check('connected: the plan is read from the server, and the panel works', async () => {
  await ev(inner, `browser.storage.local.set({ auth: { token: ${JSON.stringify(key)} }, consentAt: Date.now() })`);
  await has(inner, 'Verify This Website');
  const panel = await open(`${inside}/panel.html`);
  await has(panel, 'Full protection').catch(() => undefined);
  await click(panel, 'Settings');
  await has(panel, 'Link warnings');
  await click(panel, 'Account');
  await has(panel, 'Renews on');
  await bidi('browsingContext.close', { context: panel });
});
await check('a confirmed scam is stopped, stays blocked, and the way back is an empty tab', async () => {
  await until('the list', () => ev(inner, "browser.storage.local.get('blocklist').then((r) => r.blocklist?.hashes.length > 0)"), 5000).catch(() => undefined);
  tab = await open('about:blank');
  await go(`http://${scam}/login`);
  await has(tab, 'ChekueIT stopped this website');
  await has(tab, 'so it stays blocked');
  await click(tab, 'Back to safety');
  await until('an empty tab', async () => (await ev(tab, 'location.href')) === 'about:blank');
  assert.ok(!sent.some((x) => x.includes(scam)));
});
await check('a page is read on the device and marked', async () => {
  await settings({ pageChecks: true, linkHover: true, downloadChecks: true });
  sent.length = 0;
  await go(`http://quiet-${run}.com/bank`);
  const page = await until('the page to be read', () => ev(inner, "browser.storage.session.get(null).then((all) => Object.entries(all).find(([k, v]) => k.startsWith('page:') && v.result)?.[1])"));
  assert.equal(page.result.findings.some((f: { code: string }) => f.code === 'imitation'), true, JSON.stringify(page.result));
  assert.ok(!sent.some((x) => /GTBank|password/.test(x)));
});
await check('a link to a scam gets a warning before it is opened', async () => {
  await until('the link script', () => ev(inner, "browser.scripting.getRegisteredContentScripts().then((l) => l.length === 1)"));
  await go(`http://shop-${run}.com/links`);
  await has(tab, 'Offers');
  await until('the warning', async () => {
    await ev(tab, "(() => { const a = document.getElementById('scam'); a.blur(); a.focus() })()");
    await sleep(700);
    return ev(tab, "!!document.querySelector('html > [role=tooltip]')");
  });
  assert.equal(await ev(tab, "document.querySelector('html > [role=tooltip]').shadowRoot"), null);
});
await check('a program named like a PDF is held and can be deleted', async () => {
  await ev(tab, "(() => { document.body.append(Object.assign(document.createElement('a'), { id: 'get', href: '/get?n=receipt.pdf.sh', textContent: 'Get' })); document.getElementById('get').click() })()");
  const q = await until('the download question', async () => (await bidi('browsingContext.getTree')).contexts.find((c: { url: string }) => c.url.startsWith(`${inside}/download.html`))?.context as string | undefined);
  await has(q, 'It is named like a .pdf file');
  await click(q, 'Delete the file');
  await has(q, 'The file was deleted');
  await until('it to be gone', async () => !fs.readdirSync(saved).some((f) => f.includes('receipt')));
});
await clean();
await finish();
