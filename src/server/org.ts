/** Organisation workspace rules: who may do what, and what a valid record looks like. */

export type OrgRole = 'owner' | 'analyst' | 'viewer';
export type OrgAction = 'read' | 'register' | 'revoke' | 'manage_team' | 'edit_settings' | 'run_batches';

/** Platform administrators have no role here: they work in Administration, behind its own sign-in. */
const ALLOWED: Record<OrgRole, readonly OrgAction[]> = {
  owner: ['read', 'register', 'revoke', 'manage_team', 'edit_settings', 'run_batches'],
  analyst: ['read', 'register', 'run_batches'],
  viewer: ['read'],
};

export function orgCan(role: OrgRole | null, action: OrgAction): boolean {
  return role !== null && ALLOWED[role].includes(action);
}

export interface RecordInput {
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
}

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : '');

export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function validateRecord(raw: unknown): { ok: true; value: RecordInput } | { ok: false; error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const value: RecordInput = {
    referenceNumber: text(b.referenceNumber),
    sha256Hash: text(b.sha256Hash).toLowerCase(),
    documentCategory: text(b.documentCategory),
    recipientName: text(b.recipientName),
    issuedDate: text(b.issuedDate),
  };
  const bad = (error: string) => ({ ok: false as const, error });
  if (value.referenceNumber.length < 2 || value.referenceNumber.length > 128) return bad('Reference number must be 2 to 128 characters.');
  if (!/^[0-9a-f]{64}$/.test(value.sha256Hash)) return bad('The file fingerprint (SHA-256) must be 64 hexadecimal characters.');
  if (value.documentCategory.length < 2 || value.documentCategory.length > 100) return bad('Document type must be 2 to 100 characters.');
  if (value.recipientName.length < 1 || value.recipientName.length > 140) return bad('Recipient name must be 1 to 140 characters.');
  if (!isRealDate(value.issuedDate)) return bad('Issue date must be a real date written as YYYY-MM-DD.');
  return { ok: true, value };
}

/** Once a review has started to rely on them, identity details change only through ChekueIT. */
export const LOCKED_STATUSES = ['verified', 'suspended', 'revoked'];
/** ChekueIT closed the organisation: its members may look and export, nothing else. */
export const CLOSED_STATUSES = ['suspended', 'revoked'];
export const CLOSED_TEXT = 'This organisation is suspended. You can still view and export its records, but not change anything. Its owner can ask ChekueIT in Settings to lift the suspension.';
export const LOCKED_FIELDS = ['name', 'displayName', 'officialDomain', 'website', 'registrationNumber', 'region'] as const;
/** Who may hold an API key that belongs to the organisation. */
export const KEY_ROLES = ['owner', 'analyst'];
/** States where the organisation can answer the reviewer and go back in the queue. */
export const REPLY_STATUSES = ['info_requested', 'rejected'];

const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

/** True when every word typed is in the registered name and at least two were typed (or the name has one). */
export function nameMatches(typed: string, registered: string): boolean {
  const a = words(typed);
  const b = new Set(words(registered));
  return a.length >= Math.min(2, b.size) && a.length > 0 && a.every((w) => b.has(w));
}
