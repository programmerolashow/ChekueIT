/**
 * Runs the real Worker in this process against the database in .env, with
 * throwaway accounts. Sign-in tokens are signed here and checked against a key
 * server on localhost, so no real account is used. Call finish() at the end.
 */
import 'dotenv/config';
import './steady-net.mts';
import './no-live-payments.mts';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

delete process.env.RESEND_API_KEY; // tests never send email

/** Private files, kept in memory. */
export const files = new Map<string, { bytes: Uint8Array; type?: string }>();
(globalThis as Record<string, unknown>).__testEnv = {
  EVIDENCE_BUCKET: {
    put: async (k: string, bytes: Uint8Array, o?: { httpMetadata?: { contentType?: string } }) => void files.set(k, { bytes, type: o?.httpMetadata?.contentType }),
    get: async (k: string) => (files.has(k) ? { body: files.get(k)!.bytes, httpMetadata: { contentType: files.get(k)!.type } } : null),
    head: async (k: string) => (files.has(k) ? { key: k } : null),
    delete: async (k: string) => void files.delete(k),
  },
};

// "cloudflare:workers" only exists inside Workers; here its env has only the file store above.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'cloudflare:workers' ? { url: 'data:text/javascript,export const env = globalThis.__testEnv', format: 'module', shortCircuit: true } : next(specifier, context),
});

const { publicKey, privateKey } = await generateKeyPair('EdDSA');
const jwk = { ...(await exportJWK(publicKey)), alg: 'EdDSA', kid: 'test' };
const keys = createServer((_, res) => res.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] })));
await new Promise<void>((r) => keys.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
process.env.NEON_AUTH_BASE_URL = origin; // read when the Worker modules load, below

const { db } = await import('../../src/server/db.ts');
const { API_TERMS_VERSION } = await import('../../src/shared/apiTerms.ts');
const { sha256Hex } = await import('../../src/server/adminAuth.ts');
const worker = (await import('../../src/worker/index.ts')).default;
export const sql = db();

export const run = crypto.randomBytes(4).toString('hex');
export const users: string[] = [];
export type User = { id: string; token: string; session?: string };

export async function user(name: string): Promise<User> {
  const id = crypto.randomUUID();
  const email = `test-${name}-${run}@example.com`;
  users.push(id);
  // A phone number on file, so the phone step doesn't apply.
  await sql`INSERT INTO app_users (id, email, display_name, phone, onboarding_completed_at) VALUES (${id}, ${email}, ${`Test ${name}`}, '+2348030000000', now())`;
  await sql`INSERT INTO api_terms_acceptances (user_id, version) VALUES (${id}, ${API_TERMS_VERSION})`;
  // A developer identity on file too; developer-identity-test.mts covers accounts without one.
  await sql`INSERT INTO developer_verifications (user_id, status) VALUES (${id}, 'verified')`;
  const token = await new SignJWT({ email, name: `Test ${name}`, emailVerified: true })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'test' }).setSubject(id).setIssuer(origin).setAudience(origin).setIssuedAt().setExpirationTime('10m').sign(privateKey);
  return { id, token };
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} };
/** A request as a browser would send it. */
export const fetchWorker = (r: Request) => (worker.fetch as unknown as (r: Request, e: unknown, c: unknown) => Promise<Response>)(r, {}, ctx);
export async function fetchRaw(u: User | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return (worker.fetch as unknown as (r: Request, e: unknown, c: unknown) => Promise<Response>)(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(u ? { authorization: `Bearer ${u.token}` } : {}),
        ...(u?.session ? { 'x-admin-session': u.session } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), {}, ctx);
}
export async function call(u: User | null, method: string, path: string, body?: unknown) {
  const res = await fetchRaw(u, method, path, body);
  return { status: res.status, json: (await res.json()) as any };
}
/** Gives a role to an account that signed in with Google. */
export async function giveRole(u: User, role: string) {
  await sql`INSERT INTO admin_roles (user_id, role) VALUES (${u.id}, ${role})`;
  await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${u.id}, 'Test', ${`${u.id}@example.com`}, true, now(), now())`;
  await sql`INSERT INTO neon_auth.account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${`test${u.id.slice(0, 8)}`}, 'google', ${u.id}, now(), now())`;
}
/** An admin with Administration already unlocked. */
export async function makeAdmin(u: User, role: string) {
  await giveRole(u, role);
  u.session = crypto.randomBytes(32).toString('hex');
  await sql`INSERT INTO admin_sessions (token_hash, user_id, expires_at) VALUES (${await sha256Hex(u.session)}, ${u.id}, now() + interval '10 minutes')`;
}

let failed = 0;
let ran = 0;
export async function t(name: string, fn: () => Promise<void>) {
  ran++;
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}

/** Cleaning up again is harmless, so a dropped connection gets more tries. Checks themselves are never repeated. */
export async function tidy(fn: () => Promise<unknown>): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      return void (await fn());
    } catch (e) {
      if (n === 4) return console.error(`Could not clean up: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, n * 2000));
    }
  }
}

/** Deletes the test accounts and exits. The admin audit log is append-only and keeps its entries. */
export async function finish(): Promise<never> {
  await tidy(async () => {
  await sql`DELETE FROM admin_roles WHERE user_id = ANY(${users})`; // first: roles also point at whoever gave them
  await sql`DELETE FROM app_users WHERE id = ANY(${users})`;
  await sql`DELETE FROM neon_auth.account WHERE "userId"::text = ANY(${users})`;
  await sql`DELETE FROM neon_auth."user" WHERE id::text = ANY(${users})`;
  });
  keys.close();
  if (!ran) {
    failed++; // an error before the first check must not look like a pass
    console.error('FAIL no check ran: setup stopped with an error');
  }
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
}
