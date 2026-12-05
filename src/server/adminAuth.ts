/**
 * Admin step-up authentication and network allowlist.
 *
 * - Passwords: PBKDF2-SHA256 via WebCrypto (100k iterations, the Workers
 *   maximum), random 16-byte salt, stored as
 *   `pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>`. Never logged or returned.
 * - Admin sessions: 32 random bytes handed to the browser once; only the
 *   SHA-256 is stored. Bound to the user and the IP that unlocked it.
 * - IP allowlist: exact IPv4/IPv6 addresses or IPv4 CIDR ranges.
 */
import { isIPv4, parseIpv6 } from './ip.ts';

const ITERATIONS = 100_000;
export const ADMIN_SESSION_MINUTES = 30;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 12;

const enc = new TextEncoder();

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2-sha256$${ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

/** Constant-time comparison of a password against a stored hash. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, saltB64, hashB64] = stored.split('$');
  const iterations = Number(iter);
  if (scheme !== 'pbkdf2-sha256' || !Number.isInteger(iterations) || iterations < 10_000 || !saltB64 || !hashB64) return false;
  const expected = unb64(hashB64);
  const actual = await derive(password, unb64(saltB64), iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 200) return 'Password is too long.';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) return 'Mix at least three of: lowercase, uppercase, numbers, symbols.';
  return null;
}

export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* --------------------------------------------------------------- IPs */

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}

/** Normalises an IP for comparison (IPv6 to full lowercase hex; IPv4-mapped IPv6 to IPv4). */
export function normaliseIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (isIPv4(s)) return s;
  const v6 = parseIpv6(s);
  if (!v6) return null;
  const mapped = v6.slice(0, 10).every((b) => b === 0) && v6[10] === 0xff && v6[11] === 0xff;
  if (mapped) return `${v6[12]}.${v6[13]}.${v6[14]}.${v6[15]}`;
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((v6[i] << 8) | v6[i + 1]).toString(16));
  return groups.join(':');
}

/** Validates an allowlist entry and returns its canonical form, or null. */
export function canonicalEntry(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const cidr = /^(.+)\/(\d{1,2})$/.exec(s);
  if (cidr) {
    if (!isIPv4(cidr[1])) return null;
    const bits = Number(cidr[2]);
    if (bits < 8 || bits > 32) return null;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    const net = (ipv4ToInt(cidr[1]) & mask) >>> 0;
    return `${[24, 16, 8, 0].map((sh) => (net >>> sh) & 255).join('.')}/${bits}`;
  }
  return normaliseIp(s);
}

export function ipMatches(ip: string | null, entries: string[]): boolean {
  const n = normaliseIp(ip);
  if (!n) return false;
  return entries.some((e) => {
    const cidr = /^(.+)\/(\d{1,2})$/.exec(e);
    if (!cidr) return e === n;
    if (!isIPv4(n)) return false;
    const bits = Number(cidr[2]);
    const mask = (~0 << (32 - bits)) >>> 0;
    return ((ipv4ToInt(n) & mask) >>> 0) === ((ipv4ToInt(cidr[1]) & mask) >>> 0);
  });
}
