/** Shared document helpers for the web analysis route and the public API. */
import type { AuthoritativeMatchInfo } from '../types/security.ts';
import { db, isDbConfigured } from './db.ts';

export type DocumentMime = 'application/pdf' | 'image/png' | 'image/jpeg';

/** Identify PDF / PNG / JPEG by magic bytes. */
export function sniffDocumentType(b: Buffer): DocumentMime | null {
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

/**
 * Issuer-backed confirmation. Only records from organisations ChekueIT has
 * verified count; a revocation by a verified issuer always wins over an active
 * record. Matches from unverified organisations are reported, never trusted.
 */
export async function lookupAuthoritativeHash(sha256Hash: string): Promise<AuthoritativeMatchInfo> {
  if (!isDbConfigured()) return { matched: false };
  try {
    const sql = db();
    const rows = await sql`
      SELECT a.id, a.reference_number, a.issued_date, a.status, o.name AS org_name, o.verification_status
      FROM authoritative_records a JOIN organizations o ON o.id = a.org_id
      WHERE a.sha256_hash = ${sha256Hash}
      ORDER BY (o.verification_status = 'verified') DESC, (a.status = 'revoked') DESC, a.created_at ASC
      LIMIT 20`;
    const verified = rows.filter((r) => r.verification_status === 'verified');
    const unverifiedClaims = rows.length - verified.length;
    const r = verified[0];
    if (!r) return { matched: false, ...(unverifiedClaims ? { unverifiedIssuerClaims: unverifiedClaims } : {}) };
    return {
      matched: true,
      recordId: r.id,
      organizationName: r.org_name ?? undefined,
      issuerVerified: true,
      status: r.status === 'revoked' ? 'revoked' : 'active',
      referenceNumber: r.reference_number,
      issuedDate: r.issued_date,
      ...(unverifiedClaims ? { unverifiedIssuerClaims: unverifiedClaims } : {}),
    };
  } catch (err) {
    console.error('Authoritative hash lookup failed:', err);
    return { matched: false };
  }
}

