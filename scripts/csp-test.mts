/**
 * Loads the built site in Chrome under the exact headers it is published with
 * and fails on anything the content security policy blocks.
 *   npm run build && npm run test:csp   [-- folder with the build]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'dist/client');
const root = fs.existsSync(path.join(dist, 'client')) ? path.join(dist, 'client') : dist;
const csp = /Content-Security-Policy: (.+)/.exec(fs.readFileSync(path.join(root, '_headers'), 'utf8'))![1].trim();
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
for (const [, js] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  const hash = crypto.createHash('sha256').update(js).digest('base64');
  assert.ok(csp.includes(`'sha256-${hash}'`), `public/_headers must allow the inline script in index.html: 'sha256-${hash}'`);
}

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const site = http.createServer((req, res) => {
  const p = new URL(req.url!, 'http://x').pathname;
  res.setHeader('content-security-policy', csp);
  if (p.startsWith('/api/')) return void res.setHeader('content-type', 'application/json').end(p === '/api/public-config' ? '{"neonAuthUrl":"https://csp-test.neonauth.eu.aws.neon.tech/neondb/auth","supportEmail":null,"googlePhone":false}' : p === '/api/status' ? '{"overall":"unknown","generatedAt":"2027-01-01T00:00:00Z","components":[],"incidents":[]}' : '{"plans":[]}');
  const file = path.join(root, p);
  const found = file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
  res.setHeader('content-type', TYPES[path.extname(found)] ?? 'application/octet-stream').end(fs.readFileSync(found));
});
await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chekueit-csp-'));
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const wait = new Map<number, (m: any) => void>();
let seq = 0;
let buf = '';
(chrome.stdio[4] as NodeJS.ReadableStream).setEncoding('utf8').on('data', (d: string) => {
  const list = (buf + d).split('\0');
  buf = list.pop()!;
  for (const m of list.map((x) => JSON.parse(x))) wait.get(m.id)?.(m);
});
const cdp = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((ok, no) => {
  wait.set(++seq, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result)));
  (chrome.stdio[3] as NodeJS.WritableStream).write(`${JSON.stringify({ id: seq, method, params, sessionId })}\0`);
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
async function visit(where: string, act = '0') {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const ev = async (expression: string) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await cdp('Page.enable', {}, sessionId);
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__csp=[];addEventListener('securitypolicyviolation',e=>__csp.push(e.effectiveDirective+' blocked '+e.blockedURI+' '+(e.sourceFile||'')+' '+(e.sample||'')))` }, sessionId);
  await cdp('Page.navigate', { url: origin + where }, sessionId);
  let words = 0;
  for (let i = 0; i < 40 && words < 40; i++) {
    await sleep(250);
    words = await ev('(document.getElementById("root")?.innerText ?? "").length').catch(() => 0);
  }
  await sleep(1500);
  const extra = await ev(act).catch((e) => `error: ${e.message}`);
  await sleep(300);
  // zod asks once whether eval is allowed, inside try/catch, and does without it.
  const blocked: string[] = (await ev('window.__csp')).filter((b: string) => !/^script-src blocked eval \S*\/assets\/index-/.test(b));
  const ok = words >= 40 && !blocked.length && !String(extra).startsWith('error');
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${where}${act === '0' ? '' : ' (with actions)'}${ok ? '' : `: ${words} characters shown; ${blocked.join(' | ')} ${extra || ''}`}`);
  await cdp('Target.closeTarget', { targetId });
}

const assets = fs.readdirSync(path.join(root, 'assets'));
// The worker itself: a small .js file with a similar name only holds its address.
const pdfWorker = assets.find((f) => /^pdf\.worker.*\.mjs$/.test(f));
await Promise.all(['/', '/developers', '/issuers', '/status', '/privacy'].map((p) => visit(p)));
// What the pages do later: PDF worker, QR pictures and downloads from memory, WebAssembly, the sign-in service.
await visit('/', `(async () => {
  const w = new Worker(${JSON.stringify(`/assets/${pdfWorker}`)}, { type: 'module' });
  await new Promise((ok, no) => { w.onerror = (e) => no(new Error('pdf worker ' + e.message)); w.onmessage = ok; setTimeout(ok, 1000); });
  await (await fetch('data:image/png;base64,AAAA')).blob();
  const i = new Image(); i.src = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' })); await i.decode().catch(() => {});
  await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  await fetch('https://csp-test.neonauth.eu.aws.neon.tech/x', { mode: 'no-cors' }).catch(() => {});
  document.documentElement.style.setProperty('--x', '1');
})()`);
// The policy must really be on: the same page must refuse a script from elsewhere.
{
  const before = failed;
  await visit('/', `(() => { const s = document.createElement('script'); s.textContent = 'window.__ran = 1'; document.head.append(s); if (window.__ran) throw new Error('an inline script ran'); })()`);
  const refused = failed === before + 1;
  failed = refused ? before : before + 1;
  console.log(`${refused ? 'ok  ' : 'FAIL'} an injected script is refused (the line above reports it)`);
}
const gone = new Promise((r) => chrome.once('exit', r));
await cdp('Browser.close').catch(() => chrome.kill());
await Promise.race([gone, sleep(5000)]);
site.close();
assert.ok(pdfWorker, 'the PDF worker is in the build');
try {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
} catch {
  console.log(`(left ${profile}: Chrome still holds it)`);
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
