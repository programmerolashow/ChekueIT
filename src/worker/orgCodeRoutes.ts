/** An organisation's own QR codes (saved, searched, withdrawn) and the proof that it controls its website. */
import crypto from 'node:crypto';
import type { Context, Hono } from 'hono';
import { db } from '../server/db.ts';
import type { OrgAction } from '../server/org.ts';
import { lookUpProof, proofHost, proofValue } from '../server/websiteProof.ts';
import { linkFingerprint } from '../shared/qrCodes.ts';
import type { Caller, DataEnv } from './dataRoutes.ts';

const PAGE = 50;
const MAX_CODES = 1000;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export interface Tools {
  access: (c: Context<DataEnv>, action: OrgAction) => Promise<{ orgId: string; role: string; status: string; me: Caller } | Response>;
  orgAudit: (me: Caller, orgId: string, action: string, targetType: string, targetId: string, details: string) => Promise<void>;
}

const codeOut = (r: Record<string, unknown>) => ({
  id: r.id, kind: r.kind, reference: r.reference, kid: r.kid ?? null, createdAtIso: iso(r.created_at), createdBy: r.creator ?? null,
  withdrawnAtIso: iso(r.withdrawn_at), withdrawReason: r.withdraw_reason ?? null,
});

export function addCodeRoutes(app: Hono<DataEnv>, { access, orgAudit }: Tools) {
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  app.get('/:orgId/codes', async (c) => {
    const a = await access(c, 'read');
    if (a instanceof Response) return a;
    const q = (c.req.query('q') ?? '').trim().slice(0, 128);
    const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    const status = ['active', 'withdrawn'].includes(c.req.query('status') ?? '') ? c.req.query('status')! : null;
    const kind = ['link', 'signed'].includes(c.req.query('kind') ?? '') ? c.req.query('kind')! : null;
    const page = Math.max(0, Math.min(2000, Number(c.req.query('page')) || 0));
    const rows = await db()`
      SELECT q.*, u.email AS creator, count(*) OVER()::int AS total FROM organization_qr_codes q LEFT JOIN app_users u ON u.id = q.created_by
      WHERE q.org_id = ${a.orgId} AND (${like}::text IS NULL OR q.reference ILIKE ${like}) AND (${kind}::text IS NULL OR q.kind = ${kind})
        AND (${status}::text IS NULL OR (q.withdrawn_at IS NULL) = (${status} = 'active'))
      ORDER BY q.created_at DESC, q.id LIMIT ${PAGE} OFFSET ${page * PAGE}`;
    return c.json({ codes: rows.map(codeOut), total: rows[0]?.total ?? 0, pageSize: PAGE });
  });

  /** Saved before the code is handed out, so every code that exists can be withdrawn. */
  app.post('/:orgId/codes', async (c) => {
    const a = await access(c, 'register');
    if (a instanceof Response) return a;
    if (a.status !== 'verified') return c.json({ error: 'Codes work once ChekueIT has verified your organisation.' }, 409);
    const b = await body(c);
    const list = Array.isArray(b.codes) ? (b.codes as Array<Record<string, unknown> | null>) : [];
    if (b.kind !== 'link' && b.kind !== 'signed') return c.json({ error: 'kind must be link or signed.' }, 400);
    if (!list.length || list.length > MAX_CODES) return c.json({ error: `Send 1 to ${MAX_CODES} codes at a time.` }, 400);
    const signed = b.kind === 'signed';
    const sql = db();
    const kid = signed && typeof b.kid === 'string' ? b.kid : null;
    if (signed && !(await sql`SELECT 1 FROM issuer_signing_keys WHERE org_id = ${a.orgId} AND kid = ${kid} AND status = 'active'`).length) return c.json({ error: 'This key is not an active key of your organisation.' }, 409);
    const rows: Array<{ id: string; reference: string; fingerprint: string }> = [];
    for (const x of list) {
      const reference = typeof x?.reference === 'string' ? x.reference.trim() : '';
      if (reference.length < (signed ? 1 : 2) || reference.length > 128) return c.json({ error: 'Every code needs a reference of 2 to 128 characters.' }, 400);
      const fingerprint = signed ? (typeof x?.fingerprint === 'string' ? x.fingerprint : '') : await linkFingerprint(reference);
      if (!/^[a-f0-9]{64}$/.test(fingerprint)) return c.json({ error: 'A signed code needs its fingerprint.' }, 400);
      rows.push({ id: `qrc_${crypto.randomBytes(10).toString('hex')}`, reference, fingerprint });
    }
    const [, withdrawn] = await sql.transaction([
      sql`INSERT INTO organization_qr_codes (id, org_id, kind, reference, fingerprint, kid, created_by)
        SELECT r.id, ${a.orgId}, ${b.kind}, r.reference, r.fingerprint, ${kid}, ${a.me.uid} FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id text, reference text, fingerprint text)
        ON CONFLICT (org_id, kind, fingerprint) DO NOTHING`,
      sql`SELECT reference FROM organization_qr_codes WHERE org_id = ${a.orgId} AND kind = ${b.kind} AND fingerprint = ANY(${rows.map((r) => r.fingerprint)}::text[]) AND withdrawn_at IS NOT NULL LIMIT 5`,
    ]);
    if (withdrawn!.length) return c.json({ error: `The code for ${withdrawn!.map((r) => r.reference).join(', ')} was withdrawn. Bring it back first, or use another reference.`, code: 'withdrawn' }, 409);
    await orgAudit(a.me, a.orgId, 'ORG_QR_CODES_CREATED', 'organization', a.orgId, rows.length === 1 ? `Made a QR code for ${rows[0]!.reference}.` : `Made ${rows.length} QR codes.`);
    return c.json({ ok: true }, 201);
  });

  app.patch('/:orgId/codes/:id', async (c) => {
    const a = await access(c, 'revoke');
    if (a instanceof Response) return a;
    const b = await body(c);
    if (typeof b.withdrawn !== 'boolean') return c.json({ error: 'Send withdrawn: true or false.' }, 400);
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 300) : '';
    if (b.withdrawn && reason.length < 5) return c.json({ error: 'Give a reason of at least 5 characters.' }, 400);
    const [r] = b.withdrawn
      ? await db()`UPDATE organization_qr_codes SET withdrawn_at = now(), withdrawn_by = ${a.me.uid}, withdraw_reason = ${reason} WHERE id = ${c.req.param('id')} AND org_id = ${a.orgId} AND withdrawn_at IS NULL RETURNING reference`
      : await db()`UPDATE organization_qr_codes SET withdrawn_at = NULL, withdrawn_by = NULL, withdraw_reason = NULL WHERE id = ${c.req.param('id')} AND org_id = ${a.orgId} AND withdrawn_at IS NOT NULL RETURNING reference`;
    if (!r) return c.json({ error: 'This code was not found or has already changed. Reload the page.' }, 409);
    await orgAudit(a.me, a.orgId, b.withdrawn ? 'ORG_QR_CODE_WITHDRAWN' : 'ORG_QR_CODE_RESTORED', 'organization', a.orgId, b.withdrawn ? `Withdrew the QR code for ${r.reference}. Reason: ${reason}` : `Brought back the QR code for ${r.reference}.`);
    return c.json({ ok: true });
  });

  // ─── Website proof ────────────────────────────────────────────────────────

  const proofOut = (o: Record<string, unknown>) => {
    const domain = (o.official_domain as string | null) || null;
    return {
      domain,
      recordName: domain && proofHost(domain),
      recordValue: domain && proofValue(String(o.website_proof_token)),
      provedAtIso: domain && o.website_proved_domain === domain ? iso(o.website_proved_at) : null,
    };
  };

  app.get('/:orgId/website-proof', async (c) => {
    const a = await access(c, 'edit_settings');
    if (a instanceof Response) return a;
    const [o] = await db()`SELECT * FROM organizations WHERE id = ${a.orgId}`;
    return c.json(proofOut(o!));
  });

  app.post('/:orgId/website-proof', async (c) => {
    const a = await access(c, 'edit_settings');
    if (a instanceof Response) return a;
    const sql = db();
    const [o] = await sql`SELECT * FROM organizations WHERE id = ${a.orgId}`;
    const domain = o!.official_domain as string | null;
    if (!domain) return c.json({ error: 'Save your official domain first.' }, 409);
    const found = await lookUpProof(domain, String(o!.website_proof_token));
    if (found === 'unavailable') return c.json({ error: 'We could not look up your domain just now. Nothing changed. Try again in a few minutes.' }, 503);
    if (found !== 'found') {
      // A record that is gone no longer proves anything.
      const gone = await sql`UPDATE organizations SET website_proved_domain = NULL, website_proved_at = NULL WHERE id = ${a.orgId} AND website_proved_at IS NOT NULL RETURNING id`;
      if (gone.length) await orgAudit(a.me, a.orgId, 'ORG_WEBSITE_PROOF_LOST', 'organization', a.orgId, `The record that proves control of ${domain} is gone.`);
      return c.json({ error: found === 'missing' ? 'We found no such record yet. A new record can take up to a day to appear.' : 'There is a record at that name, but with another value. Copy the value again.' }, 409);
    }
    const [saved] = await sql`UPDATE organizations SET website_proved_domain = ${domain}, website_proved_at = now() WHERE id = ${a.orgId} AND official_domain = ${domain} RETURNING *`;
    if (!saved) return c.json({ error: 'The official domain just changed. Reload and try again.' }, 409);
    await orgAudit(a.me, a.orgId, 'ORG_WEBSITE_PROVED', 'organization', a.orgId, `Proved control of ${domain}.`);
    return c.json(proofOut(saved));
  });
}
