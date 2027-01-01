/**
 * Issuer Verification Network engine.
 *
 * Order of strength (never inverted):
 *   authoritative (issuer's registry record) > cryptographic (signature from a
 *   registered key, content matching what was signed) > structural (rules and
 *   fields an approved profile defines). Structural matches are evidence only;
 *   they never make a document "verified" on their own.
 *
 * Only approved profiles of organisations ChekueIT has verified are used,
 * except in an organisation's own test run of its draft rules.
 */
import { compactVerify, decodeProtectedHeader, importJWK } from 'jose';
import type {
  IssuerCheck,
  IssuerDefinition,
  IssuerEvaluation,
  IssuerResult,
  SignatureStatus,
} from '../../types/issuer.ts';
import { ISSUER_RESULT_LABEL, SIGNED_QR_PREFIX } from '../../types/issuer.ts';
import type { AuthoritativeMatchInfo, ExtractedDocumentField } from '../../types/security.ts';
import { db, isDbConfigured } from '../db.ts';
import { nameMatches } from '../org.ts';
import { signedFingerprint } from '../../shared/qrCodes.ts';

export interface ActiveProfile {
  id: string;
  orgId: string;
  organizationName: string;
  name: string;
  documentCategory: string;
  version: number;
  definition: IssuerDefinition;
}

export interface SignedToken {
  status: SignatureStatus;
  kid?: string;
  alg?: string;
  orgId?: string;
  organizationName?: string;
  claims?: Record<string, string>;
}

export interface IssuerContext {
  token: SignedToken;
  profile: ActiveProfile | null;
  matchedBy: IssuerEvaluation['matchedBy'];
  claimedIssuer?: string;
  /** QR payloads that are issuer tokens; the caller skips URL analysis for them. */
  tokenPayloads: string[];
}

/* ---------------------------------------------------------------- helpers */

export const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function containsPhrase(haystack: string, phrase: string): boolean {
  const p = norm(phrase);
  return p.length >= 3 && ` ${norm(haystack)} `.includes(` ${p} `);
}

function rowToProfile(r: Record<string, unknown>, useDraft = false): ActiveProfile {
  return {
    id: String(r.id),
    orgId: String(r.org_id),
    organizationName: String(r.org_name ?? ''),
    name: String((useDraft ? null : r.approved_name) ?? r.name),
    documentCategory: String((useDraft ? null : r.approved_document_category) ?? r.document_category),
    version: Number(r.approved_version ?? 0),
    definition: (useDraft ? r.definition : r.approved_definition) as IssuerDefinition,
  };
}

/**
 * The approved copies of verified organisations' profiles (optionally for one
 * organisation). A copy stays in use while a newer draft is edited, reviewed or
 * turned down; only a suspension takes it out.
 */
export async function loadApprovedProfiles(orgId?: string): Promise<ActiveProfile[]> {
  if (!isDbConfigured()) return [];
  const sql = db();
  const rows = orgId
    ? await sql`
        SELECT p.*, COALESCE(o.display_name, o.name) AS org_name FROM issuer_profiles p JOIN organizations o ON o.id = p.org_id
        WHERE p.org_id = ${orgId} AND p.status <> 'suspended' AND p.approved_definition IS NOT NULL AND o.verification_status = 'verified'
        ORDER BY p.approved_at ASC LIMIT 50`
    : await sql`
        SELECT p.*, COALESCE(o.display_name, o.name) AS org_name FROM issuer_profiles p JOIN organizations o ON o.id = p.org_id
        WHERE p.status <> 'suspended' AND p.approved_definition IS NOT NULL AND o.verification_status = 'verified'
        ORDER BY p.approved_at ASC LIMIT 500`;
  return rows.map((r) => rowToProfile(r));
}

/** A draft profile for the owning organisation's own test run. */
export async function loadProfileForTest(profileId: string, orgId: string): Promise<ActiveProfile | null> {
  const sql = db();
  const rows = await sql`
    SELECT p.*, COALESCE(o.display_name, o.name) AS org_name FROM issuer_profiles p JOIN organizations o ON o.id = p.org_id
    WHERE p.id = ${profileId} AND p.org_id = ${orgId}`;
  return rows[0] ? rowToProfile(rows[0], true) : null;
}

/* ------------------------------------------------------- signed QR tokens */

export function isSignedQrPayload(p: string): boolean {
  return p.trim().startsWith(SIGNED_QR_PREFIX);
}

/**
 * Verifies CHKV1:<compact JWS>. The key is looked up by `kid`; it must be
 * registered, not revoked, and belong to an organisation ChekueIT has verified.
 * A retired key still counts: the issuer replaced it, and printed codes stay valid.
 */
export async function verifySignedToken(payload: string): Promise<SignedToken> {
  const jws = payload.trim().slice(SIGNED_QR_PREFIX.length);
  if (jws.length > 3000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jws)) return { status: 'malformed' };
  let header: { kid?: string; alg?: string };
  try {
    header = decodeProtectedHeader(jws) as { kid?: string; alg?: string };
  } catch {
    return { status: 'malformed' };
  }
  const kid = typeof header.kid === 'string' ? header.kid.slice(0, 64) : undefined;
  const alg = typeof header.alg === 'string' ? header.alg : undefined;
  if (!kid || (alg !== 'EdDSA' && alg !== 'ES256')) return { status: 'malformed', kid, alg };
  if (!isDbConfigured()) return { status: 'unknown_key', kid, alg };

  const sql = db();
  const rows = await sql`
    SELECT k.alg, k.public_jwk, k.status, k.org_id, COALESCE(o.display_name, o.name) AS org_name, o.verification_status
    FROM issuer_signing_keys k JOIN organizations o ON o.id = k.org_id WHERE k.kid = ${kid}`;
  const k = rows[0];
  if (!k || k.verification_status !== 'verified') return { status: 'unknown_key', kid, alg };
  const base = { kid, alg, orgId: String(k.org_id), organizationName: String(k.org_name) };
  if (k.status === 'revoked') return { status: 'revoked_key', ...base };
  if (k.alg !== alg) return { status: 'invalid', ...base };

  const claims: Record<string, string> = {};
  try {
    const key = await importJWK(k.public_jwk as Record<string, string>, alg);
    const { payload: bytes } = await compactVerify(jws, key, { algorithms: [alg] });
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    for (const [name, v] of Object.entries(parsed).slice(0, 30)) {
      if (['string', 'number', 'boolean'].includes(typeof v)) claims[name.slice(0, 40)] = String(v).slice(0, 200);
    }
  } catch {
    return { status: 'invalid', ...base };
  }
  // Outside the try: a database problem must not read as a forged code.
  // A withdrawn code and a revoked document mean the same to whoever checks: the issuer took it back.
  const [withdrawn] = await sql`SELECT 1 FROM organization_qr_codes WHERE org_id = ${base.orgId} AND kind = 'signed' AND fingerprint = ${await signedFingerprint(payload)} AND withdrawn_at IS NOT NULL`;
  return { status: withdrawn || (await documentRevoked(base.orgId, claims)) ? 'revoked_document' : 'valid', ...base, claims };
}

/**
 * Whether the issuer has withdrawn the document a genuine code belongs to. The
 * reference is the "ref" claim, or, for profiles that name it differently, any
 * signed value that is a reference in the issuer's register. One reference can
 * cover several people, so the signed name decides when there is one.
 */
async function documentRevoked(orgId: string, claims: Record<string, string>): Promise<boolean> {
  const { typ: _typ, prf: _prf, ...signed } = claims;
  const refs = (signed.ref ? [signed.ref] : Object.values(signed)).map((v) => v.trim().toLowerCase()).filter((v) => v.length >= 2);
  if (!refs.length) return false;
  const rows = await db()`SELECT status, recipient_name FROM authoritative_records WHERE org_id = ${orgId} AND lower(reference_number) = ANY(${refs}::text[]) LIMIT 200`;
  const named = rows.filter((r) => Object.values(signed).some((v) => nameMatches(v, String(r.recipient_name))));
  const about = named.length ? named : rows;
  return about.length > 0 && about.every((r) => r.status === 'revoked');
}

/**
 * Checks a signed code on its own, without the document it was printed on, and
 * counts the check for the issuer. No channel: not counted (sandbox).
 */
export async function checkSignedCode(payload: string, channel: 'qr' | 'api' | null): Promise<{ token: SignedToken; profileName: string | null }> {
  const token = await verifySignedToken(payload);
  const profile = token.status === 'valid' && token.orgId ? profileForToken(await loadApprovedProfiles(token.orgId), token) : null;
  if (channel) {
    await recordIssuerEvent({
      orgId: token.orgId,
      profileId: profile?.id,
      result: token.status === 'valid' ? 'signature_valid' : token.status === 'invalid' ? 'tampering_detected' : 'issuer_verification_failed',
    }, channel);
  }
  return { token, profileName: profile?.name ?? null };
}

/** The profile a signed code names, or else the organisation's first one. */
export function profileForToken(profiles: ActiveProfile[], token: SignedToken): ActiveProfile | null {
  const typ = token.claims?.typ ? norm(token.claims.typ) : '';
  return (
    profiles.find((p) => p.id === token.claims?.prf) ??
    profiles.find((p) => typ && (norm(p.documentCategory) === typ || norm(p.name) === typ)) ??
    profiles[0] ??
    null
  );
}

/* ----------------------------------------------------- context resolution */

/** Runs before AI analysis so the extractor can be told which fields to read. */
export async function resolveIssuerContext(input: {
  qrPayloads: string[];
  expectedIssuer?: string;
  testProfile?: ActiveProfile | null;
}): Promise<IssuerContext> {
  const tokenPayloads = input.qrPayloads.filter(isSignedQrPayload).slice(0, 2);
  let token: SignedToken = { status: 'absent' };
  for (const p of tokenPayloads) {
    token = await verifySignedToken(p);
    if (token.status === 'valid') break;
  }

  if (input.testProfile) {
    return { token, profile: input.testProfile, matchedBy: 'test', claimedIssuer: input.testProfile.organizationName, tokenPayloads };
  }

  // A token from a registered key identifies the organisation even when the signature fails.
  if (token.orgId) {
    const profiles = await loadApprovedProfiles(token.orgId);
    const profile = profileForToken(profiles, token);
    return { token, profile, matchedBy: 'signed_qr', claimedIssuer: token.organizationName, tokenPayloads };
  }

  if (input.expectedIssuer && norm(input.expectedIssuer).length >= 3) {
    const want = norm(input.expectedIssuer);
    const profiles = await loadApprovedProfiles();
    const profile =
      profiles.find((p) => [p.organizationName, ...p.definition.aliases].some((a) => norm(a) === want)) ??
      profiles.find((p) => [p.organizationName, ...p.definition.aliases].some((a) => containsPhrase(input.expectedIssuer!, a))) ??
      null;
    if (profile) return { token, profile, matchedBy: 'expected_issuer', claimedIssuer: input.expectedIssuer, tokenPayloads };
  }

  return { token, profile: null, matchedBy: 'none', claimedIssuer: input.expectedIssuer, tokenPayloads };
}

/**
 * After OCR: find an approved profile whose issuer name appears in the document
 * text. Many documents only mention a bank, so the kind of document must match
 * too: a letter is not a failed receipt.
 */
export async function matchProfileByText(ctx: IssuerContext, ocrText: string, sameKind: (profileCategory: string) => boolean): Promise<IssuerContext> {
  if (ctx.profile || !ocrText.trim()) return ctx;
  const profiles = await loadApprovedProfiles();
  const head = ocrText.slice(0, 6000);
  const profile = profiles.find((p) => sameKind(p.documentCategory) && [p.organizationName, ...p.definition.aliases].some((a) => containsPhrase(head, a)));
  return profile ? { ...ctx, profile, matchedBy: 'document_text', claimedIssuer: profile.organizationName } : ctx;
}

/** Field labels to ask the extractor for, so issuer rules can find them. */
export function promptFieldHints(ctx: IssuerContext): string[] {
  return ctx.profile ? ctx.profile.definition.fields.map((f) => f.label) : [];
}

/* ------------------------------------------------------------- evaluation */

export function findFieldValue(
  field: { label: string; aliases: string[] },
  extracted: ExtractedDocumentField[],
  ocrText: string
): string | null {
  const names = [field.label, ...field.aliases].map(norm).filter(Boolean);
  const exact = extracted.find((f) => names.includes(norm(f.label)));
  if (exact?.value?.trim()) return exact.value.trim().slice(0, 200);
  const loose = extracted.find((f) => names.some((n) => norm(f.label).includes(n) || n.includes(norm(f.label))));
  if (loose?.value?.trim()) return loose.value.trim().slice(0, 200);
  // Fallback: "Label: value" on one line of the OCR text.
  for (const line of ocrText.split(/\r?\n/).slice(0, 400)) {
    const m = line.match(/^\s*([^:]{1,60})[:\-–]\s*(.{1,200})$/);
    if (m && names.includes(norm(m[1]))) return m[2].trim();
  }
  return null;
}

const isAmountKey = (key: string) => /amount|total|fee|value|sum/.test(key);

/** Compares a value printed on the document with the value the issuer signed. */
export function sameValue(key: string, printed: string, signed: string): boolean {
  if (isAmountKey(key)) {
    const a = Number(printed.replace(/[^\d.]/g, '').replace(/\.(?=.*\.)/g, ''));
    const b = Number(signed.replace(/[^\d.]/g, '').replace(/\.(?=.*\.)/g, ''));
    if (Number.isFinite(a) && Number.isFinite(b) && printed.match(/\d/) && signed.match(/\d/)) return Math.abs(a - b) < 0.005;
  }
  return norm(printed).replace(/ /g, '') === norm(signed).replace(/ /g, '');
}

export function evaluateIssuer(input: {
  ctx: IssuerContext;
  ocrText: string;
  extractedFields: ExtractedDocumentField[];
  authMatch: AuthoritativeMatchInfo;
}): IssuerEvaluation | null {
  const { ctx, ocrText, extractedFields, authMatch } = input;
  const { token, profile } = ctx;

  // Nothing to say: no claimed issuer, no profile, no issuer token.
  if (!profile && token.status === 'absent' && !ctx.claimedIssuer) return null;

  const signature = { status: token.status, kid: token.kid, alg: token.alg, claims: token.claims };
  const checks: IssuerCheck[] = [];
  const verified: string[] = [];
  const notVerified: string[] = [];

  // The issuer's key is known, but it has no approved profile to compare the page with.
  if (!profile && token.orgId) {
    const genuine = token.status === 'valid';
    const result: IssuerResult = genuine ? 'inconclusive' : token.status === 'invalid' ? 'tampering_detected' : 'issuer_verification_failed';
    return {
      result,
      headline: ISSUER_RESULT_LABEL[result],
      explanation: genuine
        ? `The code on this document was signed by ${token.organizationName}, but the printed details could not be compared with it. Compare them yourself with the signed details.`
        : signatureDetail(token),
      matchedBy: 'signed_qr',
      claimedIssuer: ctx.claimedIssuer,
      orgId: token.orgId,
      organizationName: token.organizationName,
      signature,
      checks: [{ id: 'sig', label: 'Issuer signature', layer: 'cryptographic', outcome: genuine ? 'pass' : 'fail', severity: genuine ? 'info' : 'critical', detail: signatureDetail(token) }],
      verified: genuine ? [`The verification code was signed with ${token.organizationName}'s registered key (${token.kid}).`] : [],
      notVerified: [genuine ? 'That the printed details match the signed ones.' : 'That the document is still valid.'],
    };
  }
  if (!profile) {
    // A token whose key ChekueIT does not know proves nothing, and is a warning sign if it imitates our format.
    const unknownToken = token.status !== 'absent';
    return {
      result: unknownToken ? 'suspicious_indicators' : 'inconclusive',
      headline: unknownToken ? 'Unrecognised verification code' : 'No issuer profile available',
      explanation: unknownToken
        ? 'The document carries a ChekueIT-style signed code, but it was not signed by any key registered to a verified issuer. Treat the code as unproven.'
        : ctx.claimedIssuer ? `"${ctx.claimedIssuer}" has not published an approved verification profile on ChekueIT. The generic checks below still apply; a missing profile is not a sign of fraud.` : 'This issuer has not published an approved verification profile on ChekueIT. The generic checks below still apply; a missing profile is not a sign of fraud.',
      matchedBy: 'none',
      claimedIssuer: ctx.claimedIssuer,
      signature,
      checks: unknownToken
        ? [{ id: 'sig', label: 'Issuer signature', layer: 'cryptographic', outcome: 'fail', severity: 'warning', detail: signatureDetail(token) }]
        : [],
      verified: [],
      notVerified: ['That the document comes from the claimed issuer.'],
    };
  }

  const def = profile.definition;
  const variant = def.variants.find((v) => containsPhrase(ocrText, v.marker))?.name;

  // 1. Fields defined by the profile.
  const values: Record<string, string | null> = {};
  for (const f of def.fields) {
    const v = findFieldValue(f, extractedFields, ocrText);
    values[f.key] = v;
    if (f.required) {
      checks.push({
        id: `field_${f.key}`,
        label: `Required field: ${f.label}`,
        layer: 'structural',
        outcome: v ? 'pass' : 'fail',
        severity: 'warning',
        detail: v ? `Found "${v}".` : `"${f.label}" could not be found on the document.`,
      });
    }
  }

  // 2. Profile rules.
  for (const r of def.rules) {
    if (r.kind === 'signed_qr_required') continue; // handled with the signature
    let outcome: IssuerCheck['outcome'] = 'not_checked';
    let detail = '';
    let label = r.description || '';
    if (r.kind === 'field_pattern' || r.kind === 'value_in_list') {
      const f = def.fields.find((x) => x.key === r.field);
      const v = values[r.field];
      label ||= r.kind === 'field_pattern' ? `${f?.label ?? r.field} format` : `${f?.label ?? r.field} accepted value`;
      if (!v) {
        detail = `${f?.label ?? r.field} was not found, so this rule could not be checked.`;
      } else if (r.kind === 'field_pattern') {
        let ok = false;
        try {
          ok = new RegExp(`^(?:${r.pattern})$`).test(v.slice(0, 200));
        } catch {
          ok = false;
        }
        outcome = ok ? 'pass' : 'fail';
        detail = ok ? `"${v}" has the issuer's format.` : `"${v}" does not have the format this issuer uses.`;
      } else {
        const ok = r.values.some((a) => norm(a) === norm(v));
        outcome = ok ? 'pass' : 'fail';
        detail = ok ? `"${v}" is an accepted value.` : `"${v}" is not one of the values this issuer uses.`;
      }
    } else if (r.kind === 'text_present') {
      label ||= `Issuer wording present`;
      const ok = containsPhrase(ocrText, r.text);
      outcome = ok ? 'pass' : 'fail';
      detail = ok ? `Found "${r.text}".` : `Expected wording "${r.text}" is missing.`;
    }
    checks.push({ id: r.id, label, layer: 'structural', outcome, severity: r.severity, detail });
  }

  // 3. Signature and signed content.
  const signedFields = def.fields.filter((f) => f.signedClaim);
  const requireSig = def.rules.find((r) => r.kind === 'signed_qr_required');
  let contentMismatch: string[] = [];
  if (token.status === 'absent') {
    checks.push({
      id: 'sig',
      label: 'Issuer signature',
      layer: 'cryptographic',
      outcome: requireSig ? 'fail' : 'not_checked',
      severity: requireSig ? requireSig.severity : 'info',
      detail: requireSig
        ? `${profile.organizationName} signs every document of this type, but no signed verification code was found.`
        : 'This document type is not signed by the issuer.',
    });
  } else {
    const sameOrg = token.orgId === profile.orgId;
    const ok = token.status === 'valid' && sameOrg;
    checks.push({
      id: 'sig',
      label: 'Issuer signature',
      layer: 'cryptographic',
      outcome: ok ? 'pass' : 'fail',
      severity: 'critical',
      detail: token.status === 'valid' && !sameOrg
        ? `The code was signed by ${token.organizationName}, not by ${profile.organizationName}.`
        : signatureDetail(token),
    });
    if (ok) {
      for (const f of signedFields) {
        const signedValue = token.claims?.[f.signedClaim!];
        const printed = values[f.key];
        if (signedValue == null) {
          checks.push({ id: `claim_${f.key}`, label: `Signed ${f.label}`, layer: 'cryptographic', outcome: 'not_checked', severity: 'warning', detail: `The signed code does not include ${f.label}.` });
        } else if (!printed) {
          checks.push({ id: `claim_${f.key}`, label: `Signed ${f.label}`, layer: 'cryptographic', outcome: 'not_checked', severity: 'warning', detail: `The issuer signed "${signedValue}", but ${f.label} could not be read from the document to compare.` });
        } else {
          const match = sameValue(f.key, printed, signedValue);
          if (!match) contentMismatch.push(`${f.label}: document shows "${printed}", issuer signed "${signedValue}"`);
          checks.push({
            id: `claim_${f.key}`,
            label: `Signed ${f.label}`,
            layer: 'cryptographic',
            outcome: match ? 'pass' : 'fail',
            severity: 'critical',
            detail: match ? `Matches the signed value "${signedValue}".` : `Document shows "${printed}", but the issuer signed "${signedValue}".`,
          });
        }
      }
    }
  }

  // 4. Issuer registry (exact file fingerprint).
  const ownRecord = authMatch.matched && (authMatch.orgId ? authMatch.orgId === profile.orgId : authMatch.organizationName === profile.organizationName);
  const registryHit = ownRecord && authMatch.status === 'active';
  if (ownRecord) {
    checks.push({
      id: 'registry',
      label: 'Issuer registry record',
      layer: 'authoritative',
      outcome: authMatch.status === 'active' ? 'pass' : 'fail',
      severity: 'critical',
      detail: authMatch.status === 'active'
        ? `This exact file is registered by ${profile.organizationName} (reference ${authMatch.referenceNumber}).`
        : `${profile.organizationName} has revoked this document (reference ${authMatch.referenceNumber}).`,
    });
  }

  // 5. Combine, strongest evidence first.
  const failed = (sev: string[]) => checks.filter((c) => c.outcome === 'fail' && c.layer === 'structural' && sev.includes(c.severity));
  const criticalStructural = failed(['critical']);
  const warningStructural = failed(['warning']);
  const sigCheck = checks.find((c) => c.id === 'sig')!;
  const sigValid = sigCheck.outcome === 'pass';
  const claimsChecked = checks.filter((c) => c.id.startsWith('claim_') && c.outcome === 'pass').length;
  // Values the issuer signed that could not be compared with the document. An
  // unreadable amount may be a changed amount, so all of them must be compared.
  const unread = signedFields.filter((f) => token.claims?.[f.signedClaim!] != null && !values[f.key]).map((f) => f.label);

  let result: IssuerResult;
  if (ownRecord && authMatch.status === 'revoked') {
    result = 'issuer_verification_failed';
  } else if (token.status === 'invalid' || (sigValid && contentMismatch.length)) {
    result = 'tampering_detected';
  } else if (registryHit) {
    result = 'issuer_confirmed';
  } else if (token.status === 'revoked_key' || (token.status !== 'absent' && !sigValid) || (sigCheck.outcome === 'fail' && requireSig?.severity === 'critical') || criticalStructural.length) {
    result = 'issuer_verification_failed';
  } else if (sigValid && claimsChecked > 0 && !unread.length) {
    result = 'signature_valid';
  } else if (sigValid && unread.length) {
    result = 'inconclusive';
  } else if (warningStructural.length || (sigCheck.outcome === 'fail')) {
    result = 'suspicious_indicators';
  } else if (checks.some((c) => c.layer === 'structural' && c.outcome === 'pass')) {
    result = 'pattern_matched';
  } else {
    result = 'inconclusive';
  }

  // Plain statements of what was and was not established.
  if (registryHit) verified.push(`${profile.organizationName} has a registry record for this exact file.`);
  if (sigValid) verified.push(`The verification code was signed with ${profile.organizationName}'s registered key (${token.kid}).`);
  if (sigValid && claimsChecked) verified.push(`${claimsChecked} signed value(s) match what is printed on the document.`);
  if (checks.some((c) => c.layer === 'structural' && c.outcome === 'pass')) {
    verified.push(`The layout and fields are consistent with ${profile.organizationName}'s approved profile "${profile.name}".`);
  }
  if (sigValid && unread.length) notVerified.push(`These signed details could not be read from the document, so they were not compared: ${unread.join(', ')}.`);
  if (!registryHit && !sigValid) notVerified.push('No cryptographic or registry proof that the issuer produced this document.');
  if (sigValid && !registryHit) notVerified.push('The issuer\'s own records were not queried for this transaction.');
  notVerified.push('Values that the issuer did not sign were read by OCR and can be edited without breaking a signature.');

  const explanation = {
    issuer_confirmed: `${profile.organizationName} has registered this exact file in ChekueIT's issuer registry.`,
    signature_valid: `The document's verification code was signed by ${profile.organizationName}, and the signed details match the document.`,
    pattern_matched: `The document matches ${profile.organizationName}'s approved document profile. This shows consistency with the issuer's format, not proof that the issuer produced it.`,
    inconclusive: `An approved profile exists for ${profile.organizationName}, but the document did not give enough to check it against.`,
    suspicious_indicators: `Some details do not match how ${profile.organizationName} says its documents look. Confirm with the issuer before relying on it.`,
    tampering_detected: contentMismatch.length
      ? `The issuer's signature is genuine, but the document was changed after signing: ${contentMismatch.join('; ')}.`
      : `The verification code's signature does not verify against ${profile.organizationName}'s registered key: the code or its contents were altered.`,
    issuer_verification_failed: token.status === 'revoked_document' ? signatureDetail(token) : `The document fails ${profile.organizationName}'s own verification requirements.`,
  }[result];

  return {
    result,
    headline: ISSUER_RESULT_LABEL[result],
    explanation,
    matchedBy: ctx.matchedBy,
    claimedIssuer: ctx.claimedIssuer,
    profileId: profile.id,
    profileName: profile.name,
    profileVersion: profile.version,
    orgId: profile.orgId,
    organizationName: profile.organizationName,
    documentCategory: profile.documentCategory,
    ...(variant ? { variant } : {}),
    signature,
    checks,
    verified,
    notVerified,
  };
}

function signatureDetail(t: SignedToken): string {
  switch (t.status) {
    case 'valid':
      return `Valid signature from ${t.organizationName} (key ${t.kid}).`;
    case 'invalid':
      return `The signature does not verify against ${t.organizationName}'s registered key ${t.kid}. The code or its contents were altered.`;
    case 'revoked_key':
      return `Signed with key ${t.kid}, which ${t.organizationName} has revoked.`;
    case 'revoked_document':
      return `The code is genuine, but ${t.organizationName} has revoked this document.`;
    case 'unknown_key':
      return `Signed with key "${t.kid}", which is not registered to any issuer ChekueIT has verified.`;
    case 'malformed':
      return 'The verification code is not a valid signed token.';
    default:
      return 'No signed verification code found.';
  }
}

/** Records the outcome for the issuer's analytics. No document content is stored. */
export async function recordIssuerEvent(
  ev: Pick<IssuerEvaluation, 'orgId' | 'profileId' | 'result'> | null | undefined,
  channel: 'app' | 'api' | 'test' | 'qr' | 'public',
): Promise<void> {
  if (!ev?.orgId || !isDbConfigured()) return;
  try {
    await db()`INSERT INTO issuer_verification_events (org_id, profile_id, result, channel) VALUES (${ev.orgId}, ${ev.profileId ?? null}, ${ev.result}, ${channel})`;
  } catch (err) {
    console.error('[issuer] event insert failed:', err);
  }
}

/**
 * Records a document check. A file found in an issuer's register belongs to that
 * issuer even when no profile or signed code took part.
 */
export async function recordDocumentCheck(ev: IssuerEvaluation | null | undefined, match: AuthoritativeMatchInfo, channel: 'app' | 'api' | 'test'): Promise<void> {
  if (ev?.orgId || !match.matched) return recordIssuerEvent(ev, channel);
  return recordIssuerEvent({ orgId: match.orgId, result: match.status === 'active' ? 'issuer_confirmed' : 'issuer_verification_failed' }, channel);
}
