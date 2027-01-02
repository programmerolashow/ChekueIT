/**
 * A developer's way in, in a real Chrome: the built site, the real Worker code
 * and the database in .env. Only Google, GitHub and GitLab are stood in for.
 *   npm run build && npm run test:developer-chrome   [-- folder for screenshots]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Before the Worker modules load: every address below is this test's own server.
Object.assign(process.env, { APP_URL: '', GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret', GITLAB_CLIENT_ID: 'gl-id', GITLAB_CLIENT_SECRET: 'gl-secret', GITHUB_CALLBACK_URL: '', GITLAB_CALLBACK_URL: '', GITLAB_BASE_URL: '' });
const { fetchWorker, finish, makeAdmin, sql, t, tidy, user, users } = await import('./lib/worker-harness.mts');
type User = Awaited<ReturnType<typeof user>>;

const shots = process.argv[2];
const root = path.resolve('dist/client');
const number = crypto.randomInt(10 ** 9, 10 ** 12);
let next = 0;
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!/^https:\/\/(github\.com|api\.github\.com|gitlab\.com)\//.test(url)) return real(input, init);
  if (/access_token$|oauth\/token$/.test(url)) return Response.json({ access_token: 'token' });
  if (/\/user$/.test(url)) return Response.json({ id: number + ++next, login: 'ada-dev', username: 'ada-dev', name: 'Ada', avatar_url: null, html_url: 'https://github.com/ada-dev', web_url: 'https://gitlab.com/ada-dev', type: 'User', state: 'active' });
  return new Response(null, { status: 204 });
}) as typeof fetch;

// ─── The site ───────────────────────────────────────────────────────────────
const people = new Map<string, User>();
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html', '.json': 'application/json' };
const site = http.createServer(async (req, res) => {
  const url = new URL(req.url!, origin);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const who = people.get(/(?:^|; )who=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '');
  const json = (v: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(v));
  if (url.pathname === '/api/public-config') return void json({ neonAuthUrl: `${origin}/auth`, supportEmail: null, googlePhone: false });
  if (url.pathname.startsWith('/auth/')) {
    if (!url.pathname.endsWith('/get-session') || !who) return void json(null);
    const [now, later] = [new Date(), new Date(Date.now() + 3_600_000)];
    res.setHeader('set-auth-jwt', who.token);
    return void json({ session: { id: 's', token: who.token, userId: who.id, expiresAt: later, createdAt: now, updatedAt: now }, user: { id: who.id, name: 'Ada Obi', email: `${who.id}@example.com`, emailVerified: true, createdAt: now, updatedAt: now } });
  }
  if (url.pathname.startsWith('/api/')) {
    const headers = new Headers(Object.entries(req.headers).filter(([k, v]) => typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) as Array<[string, string]>);
    const r = await fetchWorker(new Request(url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
    res.statusCode = r.status;
    r.headers.forEach((v, k) => k !== 'set-cookie' && res.setHeader(k, v));
    if (r.headers.getSetCookie().length) res.setHeader('set-cookie', r.headers.getSetCookie());
    return void res.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = path.join(root, url.pathname);
  const found = file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
  res.setHeader('content-type', TYPES[path.extname(found)] ?? 'application/octet-stream').end(fs.readFileSync(found));
});
await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;

// ─── Chrome ─────────────────────────────────────────────────────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chekueit-dev-'));
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-pipe', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const wait = new Map<number, (m: any) => void>();
const atProvider = new Map<string, (p: any) => void>();
let [seq, buf] = [0, ''];
(chrome.stdio[4] as NodeJS.ReadableStream).setEncoding('utf8').on('data', (d: string) => {
  const list = (buf + d).split('\0');
  buf = list.pop()!;
  for (const m of list.map((x) => JSON.parse(x))) {
    if (m.method === 'Fetch.requestPaused') atProvider.get(m.sessionId)?.(m.params);
    else wait.get(m.id)?.(m);
  }
});
const cdp = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((ok, no) => {
  wait.set(++seq, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
  (chrome.stdio[3] as NodeJS.WritableStream).write(`${JSON.stringify({ id: seq, method, params, sessionId })}\0`);
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One person in their own browser. */
async function open(u: User, hash = '', width = 1200, height = 850) {
  people.set(u.id, u);
  const { browserContextId } = await cdp('Target.createBrowserContext');
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId, width, height });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const page = { answer: 'yes' as 'yes' | 'cancel', went: [] as string[] };
  atProvider.set(sessionId, (p) => {
    const url = new URL(p.request.url);
    page.went.push(url.host);
    const q = new URLSearchParams({ state: url.searchParams.get('state')!, ...(page.answer === 'yes' ? { code: 'code' } : { error: 'access_denied' }) });
    void cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 302, responseHeaders: [{ name: 'location', value: `${url.searchParams.get('redirect_uri')}?${q}` }] }, sessionId);
  });
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://github.com/*' }, { urlPattern: 'https://gitlab.com/*' }] }, sessionId);
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
  await cdp('Network.setCookie', { name: 'who', value: u.id, url: origin }, sessionId);
  const ev = async (expression: string) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const text = () => ev('document.body.innerText') as Promise<string>;
  const until = async (what: string, check: () => Promise<unknown>) => {
    for (let i = 0; i < 80; i++) {
      if (await check().catch(() => false)) return;
      await sleep(200);
    }
    throw new Error(`waited for: ${what}\n  address ${await ev('location.hash')}\n  page: ${(await text()).replace(/\s+/g, ' ').slice(0, 500)}`);
  };
  const button = (label: string) => `[...document.querySelectorAll('button')].filter(b=>!b.disabled&&!b.closest('[inert]')&&b.getClientRects().length).find(b=>b.innerText.trim().startsWith(${JSON.stringify(label)}))`;
  return {
    page, ev, text,
    sees: (s: string) => until(`"${s}"`, async () => (await text()).includes(s)),
    gone: (s: string) => until(`no "${s}"`, async () => !(await text()).includes(s)),
    at: (h: string) => until(`address ${h}`, async () => (await ev('location.hash')) === h),
    has: (label: string) => ev(`Boolean(${button(label)})`) as Promise<boolean>,
    press: async (label: string) => { await until(`button "${label}"`, () => ev(`Boolean(${button(label)})`)); await ev(`${button(label)}.click()`); },
    /** Opens one of the lists and clicks an answer. */
    choose: async (id: string, label: string) => {
      await ev(`document.getElementById(${JSON.stringify(id)}).click()`);
      const option = `[...document.querySelectorAll('.dropdown-pop:not([data-closing]) [role=option]')].find(o=>o.innerText.trim()===${JSON.stringify(label)})`;
      await until(`answer "${label}"`, () => ev(`Boolean(${option})`));
      await ev(`${option}.click()`);
      await until(`"${label}" chosen`, async () => String(await ev(`document.getElementById(${JSON.stringify(id)}).innerText`)).includes(label));
    },
    load: async (h: string) => { await cdp('Page.navigate', { url: 'about:blank' }, sessionId); await cdp('Page.navigate', { url: `${origin}/${h}` }, sessionId); },
    hash: (h: string) => ev(`void (location.hash=${JSON.stringify(h)})`),
    size: (w: number, h2: number) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h2, deviceScaleFactor: 1, mobile: w < 600 }, sessionId),
    shot: async (name: string) => { if (shots) { await sleep(400); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', {}, sessionId)).data, 'base64')); } },
    start: () => cdp('Page.navigate', { url: `${origin}/${hash}` }, sessionId),
  };
}

const ONE_MORE = 'One more step to access your Developer account';
const VERIFIED = 'Developer identity verified!';
try {
  const [fresh, old, staff, plain, sam] = (await Promise.all(['fresh', 'old', 'staff', 'plain', 'sam'].map(user))) as [User, User, User, User, User];
  await sql`DELETE FROM developer_verifications WHERE user_id = ANY(${users})`;
  await sql`UPDATE app_users SET region_confirmed_at = now(), language_updated_at = now(), country = 'NG', account_type = 'personal' WHERE id = ANY(${users})`;
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ANY(${[old.id, staff.id]})`;
  await sql`UPDATE app_users SET onboarding_completed_at = NULL, account_type = NULL WHERE id = ${fresh.id}`;
  await makeAdmin(staff, 'SUPPORT_ADMIN');
  for (const u of [fresh, old, staff, plain, sam]) {
    await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${u.id}, 'Test', ${`${u.id}@example.com`}, true, now(), now()) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO neon_auth.session (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${crypto.randomUUID()}, ${u.id}, now() + interval '1 hour', now(), now())`;
  }
  const answers = async (b: Awaited<ReturnType<typeof open>>) => {
    await b.choose('ob-person.region', 'Lagos');
    await b.choose('ob-developer.developerType', 'Independent developer');
    await b.choose('ob-developer.primaryRole', 'Backend developer');
    await b.choose('ob-developer.primaryTechnology', 'Python');
    await b.choose('ob-developer.expectedUsage', 'Testing / experimenting');
    await b.ev(`document.getElementById('ob-developer.intents').querySelector('button').click()`);
  };

  await Promise.all([
    t('new user: account type, GitHub, the questions, the Developers page', async () => {
      const b = await open(fresh);
      await b.start();
      await b.sees('How do you intend to use ChekueIT?');
      await b.ev(`[...document.querySelectorAll('[role=radio]')].find(r=>r.innerText.includes('Developer')).click()`);
      await b.press('Continue');
      await b.sees('Connect your developer account');
      await b.sees('Continue with GitLab');
      await b.shot('1-new-connect');
      await b.size(360, 740);
      await b.shot('1-new-connect-phone');
      await b.size(1200, 850);
      b.page.answer = 'cancel';
      await b.press('Continue with GitHub');
      await b.sees('You cancelled. Nothing was connected.');
      await b.sees('Connect your developer account'); // still in the setup, same step
      b.page.answer = 'yes';
      await b.press('Continue with GitHub');
      await b.sees(VERIFIED);
      await b.sees('Your GitHub account has been successfully connected.');
      assert.ok(!(await b.text()).includes('How do you intend to use ChekueIT?'), 'the account type is not asked again');
      await b.shot('2-new-questions');
      await answers(b);
      await b.press('Review');
      await b.ev(`[...document.querySelectorAll('[role=dialog] button')].at(-1).click()`);
      await b.sees('Get started');
      assert.match(await b.ev('location.hash'), /^#\/integrations/);
      assert.deepEqual(b.page.went, ['github.com', 'github.com']);
    }),
    t('existing developer: blocked at any address, cancels, connects, lands where they were going; loses access with the last account', async () => {
      const b = await open(old, '#/integrations/keys');
      await b.start();
      await b.sees(ONE_MORE);
      await b.sees('Connect your preferred developer account to continue.');
      await b.sees('Continue with GitLab');
      await b.shot('3-existing');
      await b.size(390, 780);
      await b.shot('4-existing-phone');
      await b.size(1200, 850);
      for (const no of ['Do this later', 'Skip', 'Close', 'Not now', 'Administration', 'Cancel']) assert.equal(await b.has(no), false, no);
      await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      for (const h of ['#/dashboard', '#/integrations/playground', '#/settings', '#/integrations/keys']) {
        await b.hash(h);
        await sleep(300);
        assert.ok((await b.text()).includes(ONE_MORE), h);
        assert.equal(await b.ev(`Boolean(document.querySelector('#main')?.closest('[inert]'))`), true, `${h}: the page behind is out of reach`);
      }
      // What someone could change in the browser changes nothing.
      await b.ev(`localStorage.setItem('chekueit_profile', JSON.stringify({developerVerified:true,accountType:'personal'})); sessionStorage.setItem('chekueit_identity_return', JSON.stringify({to:'#/integrations/keys',setup:false}))`);
      await b.load('#/integrations/identity/connected');
      await b.sees(ONE_MORE);
      b.page.answer = 'cancel';
      await b.hash('#/integrations/keys');
      await b.press('Continue with GitLab');
      await b.sees('You cancelled. Nothing was connected.');
      await b.sees(ONE_MORE);
      await b.hash('#/integrations/keys');
      b.page.answer = 'yes';
      await b.press('Continue with GitLab');
      await b.sees(VERIFIED);
      await b.at('#/integrations/keys');
      await b.gone(ONE_MORE);
      await b.shot('5-connected');
      await b.load('#/integrations');
      await b.sees('Get started');
      assert.ok(!(await b.text()).includes(ONE_MORE), 'not asked again');
      // A second account, then away with both.
      await b.hash('#/integrations/identity');
      await b.press('Continue with GitHub');
      await b.sees('Your account is connected and your developer identity is verified.');
      for (const left of [1, 0]) {
        await b.press('Disconnect');
        await sleep(400);
        await b.ev(`[...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find(x=>x.innerText.trim()==='Disconnect').click()`);
        if (left) { await sleep(1500); assert.ok(!(await b.text()).includes('Verify your developer identity again'), 'one account is enough'); }
      }
      await b.sees('Verify your developer identity again');
    }),
    t('staff with a Developer account: blocked too, but Administration stays within reach', async () => {
      const b = await open(staff);
      await b.start();
      await b.sees(ONE_MORE);
      await b.press('Administration');
      await b.at('#/admin');
      await b.gone(ONE_MORE);
      await b.hash('#/integrations');
      await b.sees(ONE_MORE);
    }),
    t('personal account: never asked; asked when they change to Developer, and the change continues', async () => {
      const b = await open(plain);
      await b.start();
      await b.sees('Verification activity for your account.');
      await sleep(1500);
      assert.ok(!(await b.text()).includes(ONE_MORE));
      await b.hash('#/settings');
      await b.press('Change account type');
      await b.ev(`[...document.querySelectorAll('[role=dialog] [role=radio]')].find(r=>r.innerText.includes('Developer')).click()`);
      await b.press('Continue');
      await b.press('Continue with GitHub');
      await b.sees(VERIFIED);
      await answers(b);
      await b.press('Review');
      await b.ev(`[...document.querySelectorAll('[role=dialog] button')].at(-1).click()`);
      await b.sees('Get started');
    }),
    t('personal account with developer tools on: only the Identity section until connected, no blocking screen', async () => {
      await sql`UPDATE app_users SET developer_enabled = true WHERE id = ${sam.id}`;
      const b = await open(sam, '#/integrations/keys');
      await b.start();
      await b.sees('Developer Identity & Verification');
      const now = await b.text();
      assert.ok(!now.includes(ONE_MORE) && !now.includes('Playground'));
    }),
  ]);
} finally {
  await tidy(async () => {
    await sql`DELETE FROM admin_sessions WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM admin_roles WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM neon_auth."user" WHERE id::text = ANY(${users})`;
    await sql`DELETE FROM app_users WHERE id = ANY(${users})`;
  });
  await Promise.race([cdp('Browser.close').catch(() => chrome.kill()), sleep(3000)]);
  site.close();
  await sleep(500);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.log(`(left ${dir}: Chrome still holds it)`); }
}
finish();
