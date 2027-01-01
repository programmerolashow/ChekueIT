/**
 * Public issuer pages (/api/issuers/*), no sign-in. Only organisations
 * ChekueIT has verified appear, with reviewed details only. A certificate check
 * never returns a name: the visitor types one and gets a yes or no.
 */
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { recordIssuerEvent } from '../server/issuer/engine.ts';
import { nameMatches } from '../server/org.ts';
import { linkFingerprint } from '../shared/qrCodes.ts';
import { logoResponse } from './logoStore.ts';

export const issuersPublic = new Hono();
const ID = /^[a-zA-Z0-9_-]{1,128}$/;

const publicOrg = (r: Record<string, unknown>) => ({
  id: r.id, name: r.display_name || r.name, legalName: r.name, officialDomain: r.official_domain ?? null, category: r.account_category ?? 'business',
  region: r.region ?? null, certificateCheck: r.public_check === true,
  description: r.description ?? null, websiteProved: Boolean(r.website_proved_at) && r.website_proved_domain === r.official_domain,
  logo: r.logo_id ? `/api/issuers/${encodeURIComponent(String(r.id))}/logo/${r.logo_id}` : null,
});

issuersPublic.get('/', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  if (q.length < 3) return c.json({ error: 'Type at least 3 characters.' }, 400);
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = await db()`SELECT * FROM organizations WHERE verification_status = 'verified'
      AND (name ILIKE ${like} OR display_name ILIKE ${like} OR official_domain ILIKE ${like})
    ORDER BY COALESCE(display_name, name), id LIMIT 10`;
  return c.json({ issuers: rows.map(publicOrg) });
});

async function verifiedOrg(id: string) {
  if (!ID.test(id)) return null;
  const [r] = await db()`SELECT * FROM organizations WHERE id = ${id} AND verification_status = 'verified'`;
  return r ?? null;
}
const NOT_VERIFIED = { error: 'ChekueIT has no verified organisation at this address.', code: 'not_verified' };

issuersPublic.get('/:id', async (c) => {
  const o = await verifiedOrg(c.req.param('id'));
  if (!o) return c.json(NOT_VERIFIED, 404);
  const types = await db()`SELECT DISTINCT COALESCE(approved_document_category, document_category) AS document_category FROM issuer_profiles
    WHERE org_id = ${o.id} AND status <> 'suspended' AND approved_definition IS NOT NULL ORDER BY 1 LIMIT 20`;
  return c.json({ issuer: publicOrg(o), documentTypes: types.map((t) => t.document_category) });
});

/** Only the approved logo of an organisation that is verified now. The address changes with the logo. */
issuersPublic.get('/:id/logo/:logoId', async (c) => {
  const o = await verifiedOrg(c.req.param('id'));
  const found = o && o.logo_id === c.req.param('logoId') ? await logoResponse(String(o.id), o.logo_id) : null;
  return found ?? c.json({ error: 'Not found.' }, 404);
});

issuersPublic.post('/:id/check', async (c) => {
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const reference = typeof b.reference === 'string' ? b.reference.trim().slice(0, 128) : '';
  const name = typeof b.recipientName === 'string' ? b.recipientName.trim().slice(0, 140) : '';
  if (reference.length < 2) return c.json({ error: 'Enter the reference number printed on the certificate.' }, 400);
  const o = await verifiedOrg(c.req.param('id'));
  if (!o) return c.json(NOT_VERIFIED, 404);
  if (o.public_check !== true) return c.json({ error: 'This organisation does not offer certificate checks by reference.', code: 'check_off' }, 403);
  const [withdrawn] = await db()`SELECT withdrawn_at FROM organization_qr_codes WHERE org_id = ${o.id} AND kind = 'link' AND fingerprint = ${await linkFingerprint(reference)} AND withdrawn_at IS NOT NULL`;
  if (withdrawn) {
    await recordIssuerEvent({ orgId: String(o.id), result: 'issuer_verification_failed' }, 'public');
    return c.json({ result: 'code_withdrawn', withdrawnOn: new Date(withdrawn.withdrawn_at as string).toISOString().slice(0, 10) });
  }
  const rows = await db()`SELECT document_category, recipient_name, issued_date, status, revoked_at FROM authoritative_records
    WHERE org_id = ${o.id} AND lower(reference_number) = lower(${reference}) ORDER BY (status = 'active') DESC, created_at DESC LIMIT 20`;
  const orgId = String(o.id);
  if (!rows.length) {
    await recordIssuerEvent({ orgId, result: 'inconclusive' }, 'public');
    return c.json({ result: 'not_found' });
  }
  // One reference can cover several files. With a name, the record for that person answers.
  const named = name ? rows.find((r) => nameMatches(name, String(r.recipient_name))) : undefined;
  const r = named ?? rows[0];
  await recordIssuerEvent({ orgId, result: r.status === 'active' ? 'issuer_confirmed' : 'issuer_verification_failed' }, 'public');
  return c.json({
    result: r.status === 'active' ? 'active' : 'revoked',
    documentType: r.document_category,
    issuedDate: r.issued_date,
    revokedOn: r.revoked_at ? new Date(r.revoked_at as string).toISOString().slice(0, 10) : null,
    nameMatch: name ? Boolean(named) : null,
  });
});
