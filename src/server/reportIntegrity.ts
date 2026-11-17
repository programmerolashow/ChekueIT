import crypto from 'node:crypto';

/**
 * Server-side report integrity.
 *
 * Every report produced by the analysis endpoints is signed with an HMAC over a
 * canonical (key-sorted) JSON encoding of the payload. Canonical encoding makes
 * the signature survive storage round-trips that reorder object keys
 * (Firestore maps, localStorage). Only reports carrying a valid signature can be
 * published as public share links, so a client can no longer fabricate a
 * "VERIFIED" report and distribute it under the ChekueIT domain.
 */

export const SIGNATURE_FIELD = 'serverSignature';

let cachedSecret: Buffer | null = null;

function getSigningSecret(): Buffer {
  if (cachedSecret) return cachedSecret;
  const configured = process.env.REPORT_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 32) {
    cachedSecret = Buffer.from(configured, 'utf8');
  } else {
    console.warn(
      '[reportIntegrity] REPORT_SIGNING_SECRET is missing or shorter than 32 chars. ' +
        'Using an ephemeral secret: reports signed before a restart can no longer be shared.'
    );
    cachedSecret = crypto.randomBytes(48);
  }
  return cachedSecret;
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    // JSON.stringify drops undefined; normalise to null so arrays keep positions.
    return value === undefined ? 'null' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v)).join(',')}]`;
  }
  const entries = Object.keys(value as Record<string, unknown>)
    .filter((k) => k !== SIGNATURE_FIELD && (value as Record<string, unknown>)[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalize((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

function computeSignature(report: Record<string, unknown>): string {
  // Round-trip through JSON first so the signed form matches what storage keeps
  // (undefined fields removed, Dates stringified).
  const normalized = JSON.parse(JSON.stringify(report)) as Record<string, unknown>;
  return crypto.createHmac('sha256', getSigningSecret()).update(canonicalize(normalized)).digest('base64url');
}

export function signReport<T extends object>(report: T): T & { serverSignature: string } {
  const unsigned = { ...(report as Record<string, unknown>) };
  delete unsigned[SIGNATURE_FIELD];
  return { ...(unsigned as T), serverSignature: computeSignature(unsigned) };
}

export function verifyReportSignature(report: unknown): boolean {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return false;
  const provided = (report as Record<string, unknown>)[SIGNATURE_FIELD];
  if (typeof provided !== 'string' || provided.length < 16) return false;
  const expected = computeSignature(report as Record<string, unknown>);
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
