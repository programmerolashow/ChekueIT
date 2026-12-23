/**
 * Contract tests: the OpenAPI spec (src/shared/openapi.ts) vs the real API.
 *
 *   npm run test:contract                       static checks only
 *   CHEKUEIT_BASE_URL=http://localhost:3000 CHEKUEIT_TEST_KEY=chk_test_… npm run test:contract
 *                                               + live checks against a running deployment
 *
 * Static: every route the Worker serves is documented and every documented
 * route exists; error codes and statuses match the server.
 * Live: responses (success and error) validate against the spec's schemas.
 * Live checks use a TEST key only and run at most two URL verifications. They
 * make more than 10 requests a minute, so the key must be on a paid plan.
 */
import { ERROR_STATUS } from '../src/server/apiPlatform.ts';
import { ERROR_CODES, openApiSpec, specOperations } from '../src/shared/openapi.ts';
import { v1 } from '../src/worker/publicApi.ts';

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
}

/* ------------------------------------------------------------- Static */

const toSpecPath = (p: string) => p.replace(/:([a-zA-Z_]+)/g, '{$1}');
const served = new Set(
  v1.routes
    .filter((r) => r.method !== 'ALL' && !r.path.endsWith('*'))
    .map((r) => `${r.method} ${toSpecPath(r.path)}`),
);
const documented = new Set(specOperations().map((o) => `${o.method} ${o.path}`));
for (const r of served) check(`served route is documented: ${r}`, documented.has(r));
for (const d of documented) check(`documented route is served: ${d}`, served.has(d));

for (const [code, status] of Object.entries(ERROR_STATUS)) {
  const doc = ERROR_CODES.find((e) => e.code === code);
  check(`error code documented: ${code}`, !!doc && doc.status === status, doc ? `documented ${doc.status}, server ${status}` : 'missing');
}
for (const e of ERROR_CODES) check(`documented error code exists: ${e.code}`, e.code in ERROR_STATUS);

/* ------------------------------------------------- Minimal schema check */

type S = Record<string, any>;
function resolve(s: S): S {
  if (s.$ref) return resolve(s.$ref.split('/').slice(1).reduce((o: any, k: string) => o[k], openApiSpec));
  return s;
}
function validate(value: unknown, schema: S, path = '$'): string[] {
  const s = resolve(schema);
  if (s.allOf) return s.allOf.flatMap((x: S) => validate(value, x, path));
  if (s.oneOf) return s.oneOf.some((x: S) => validate(value, x, path).length === 0) ? [] : [`${path}: matches none of oneOf`];
  if ('const' in s && value !== s.const) return [`${path}: expected ${JSON.stringify(s.const)}, got ${JSON.stringify(value)}`];
  if (s.enum && !s.enum.includes(value)) return [`${path}: ${JSON.stringify(value)} not in enum`];
  const types: string[] = s.type ? (Array.isArray(s.type) ? s.type : [s.type]) : [];
  if (types.length) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const ok = types.some((t) => t === actual || (t === 'integer' && Number.isInteger(value)) || (t === 'number' && typeof value === 'number'));
    if (!ok) return [`${path}: expected ${types.join('|')}, got ${actual}`];
  }
  if (value === null) return [];
  if (typeof value === 'string' && s.pattern && !new RegExp(s.pattern).test(value)) return [`${path}: "${value}" does not match ${s.pattern}`];
  const errs: string[] = [];
  if (Array.isArray(value) && s.items) value.forEach((v, i) => errs.push(...validate(v, s.items, `${path}[${i}]`)));
  if (value && typeof value === 'object' && !Array.isArray(value) && s.properties) {
    for (const r of s.required ?? []) if (!(r in (value as object))) errs.push(`${path}.${r}: missing`);
    for (const [k, sub] of Object.entries(s.properties as Record<string, S>)) {
      if (k in (value as object)) errs.push(...validate((value as any)[k], sub, `${path}.${k}`));
    }
  }
  return errs;
}

function responseSchema(method: string, path: string, status: number): S | null {
  const op = (openApiSpec.paths as any)[path]?.[method.toLowerCase()];
  const r = op?.responses?.[String(status)];
  if (!r) return null;
  const resolved = r.$ref ? resolve(r) : r;
  return resolved.content?.['application/json']?.schema ?? null;
}

/* --------------------------------------------------------------- Live */

const rawBase = process.env.CHEKUEIT_BASE_URL?.replace(/\/$/, '');
const key = process.env.CHEKUEIT_TEST_KEY;
// CHEKUEIT_BASE_URL=inprocess runs the Worker in this process (uses DATABASE_URL from the environment).
const inprocess = rawBase === 'inprocess';
const base = inprocess ? 'http://inprocess.local' : rawBase;
const pending: Promise<unknown>[] = [];
let workerFetch: ((r: Request, env: unknown, ctx: unknown) => Promise<Response>) | null = null;
async function doFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!inprocess) return fetch(url, init);
  if (!workerFetch) workerFetch = (await import('../src/worker/index.ts')).default.fetch as never;
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} };
  return workerFetch!(new Request(url, init), { ASSETS: { fetch: () => new Response('', { status: 404 }) } }, ctx);
}

async function call(method: string, specPath: string, url: string, opts: { body?: unknown; auth?: string | null } = {}) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = opts.auth === undefined ? key : opts.auth;
  if (auth) headers.Authorization = `Bearer ${auth}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await doFetch(`${base}/api/v1${url}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => null);
  const schema = responseSchema(method, specPath, res.status);
  const errs = schema ? validate(json, schema) : [`status ${res.status} is not documented for ${method} ${specPath}`];
  check(`${method} ${url} -> ${res.status} matches spec`, errs.length === 0, errs.slice(0, 5).join('\n      '));
  if (res.headers.get('x-request-id') === null && specPath !== '/openapi.json') check(`${method} ${url} has X-Request-Id`, false);
  return { status: res.status, json: json as any };
}

if (base && key) {
  if (!/^chk_test_[a-f0-9]{48}$/.test(key)) {
    check('CHEKUEIT_TEST_KEY is a test key', false, 'Refusing to run live checks with a non-test key.');
  } else {
    console.log(`\nLive checks against ${base}`);
    await call('GET', '/', '/', { auth: null });
    const spec = await doFetch(`${base}/api/v1/openapi.json`).then((r) => r.json());
    check('served openapi.json equals the source spec', JSON.stringify(spec) === JSON.stringify(openApiSpec));
    await call('GET', '/account', '/account', { auth: null });
    await call('GET', '/account', '/account', { auth: 'chk_test_' + '0'.repeat(48) });
    await call('GET', '/account', '/account');
    await call('GET', '/usage', '/usage');
    await call('GET', '/usage/history', '/usage/history?days=7');
    await call('GET', '/verifications', '/verifications?limit=2');
    await call('GET', '/verifications/{id}', '/verifications/ver_000000000000000000000000');
    await call('POST', '/verify/url', '/verify/url', { body: {} });
    const sync = await call('POST', '/verify/url', '/verify/url', { body: { url: 'https://example.com', metadata: { contract_test: 'true' } } });
    if (sync.json?.data?.id) await call('GET', '/verify/url/{id}', `/verify/url/${sync.json.data.id}`);
    const queued = await call('POST', '/verify/url', '/verify/url', { body: { url: 'https://example.org', async: true } });
    check('async returns 202', queued.status === 202);
    await call('POST', '/issuers/verify-document', '/issuers/verify-document', { body: { sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' } });
    await call('GET', '/webhooks', '/webhooks');
    await call('GET', '/webhooks/{id}', '/webhooks/whk_000000000000000000000000');
    const missing = await doFetch(`${base}/api/v1/nope`, { headers: { Authorization: `Bearer ${key}` } });
    const missingJson = await missing.json();
    check('unknown route -> 404 envelope', missing.status === 404 && validate(missingJson, { $ref: '#/components/schemas/ErrorEnvelope' }).length === 0);
  }
} else {
  console.log('\nLive checks skipped (set CHEKUEIT_BASE_URL and CHEKUEIT_TEST_KEY).');
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
