/**
 * Network & device security (signed-in users; each person sees only their own).
 *
 *   GET    /api/data/security/overview          Personal Security Centre
 *   GET    /api/data/security/assessments       my history (latest 100)
 *   GET    /api/data/security/assessments/:id   one full report
 *   DELETE /api/data/security/assessments/:id   delete one of mine
 *   POST   /api/data/security/wifi              assess a Wi-Fi network
 *   POST   /api/data/security/device            assess device exposure
 *
 * Not metered: nothing here calls a paid service. The API and analysis rate
 * limits apply (index.ts), plus a daily cap on saved assessments.
 */
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { db } from '../server/db.ts';
import { recordFeature } from '../server/feedbackEngagement.ts';
import { assessDevice, assessWifi, parseDeviceInput, parseWifiInput, SecurityInputError, type AssessmentResult } from '../server/security/assess.ts';
import { buildOverview } from '../server/security/overview.ts';
import type { AssessmentKind, RiskLevel, SecurityAssessment, SecuritySummary } from '../shared/networkSecurity.ts';
import { optionalAuth, requireFeature, requireUser, type DataEnv } from './dataRoutes.ts';

const PER_DAY = 50;
const iso = (v: unknown) => new Date(v as string).toISOString();
const summaryOut = (r: Record<string, unknown>): SecuritySummary => ({
  id: String(r.id), kind: r.kind as AssessmentKind, subject: String(r.subject), level: r.level as RiskLevel,
  score: r.risk_score === null ? null : Number(r.risk_score), createdAtIso: iso(r.created_at),
});

export const securityData = new Hono<DataEnv>();
securityData.use('*', optionalAuth, requireUser, requireFeature('verify'));

securityData.get('/overview', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [latest, [guard]] = await Promise.all([
    sql`SELECT DISTINCT ON (kind) id, kind, subject, level, risk_score, created_at FROM security_assessments WHERE user_id = ${me.uid} ORDER BY kind, created_at DESC`,
    sql`SELECT max(last_used_at) AS at FROM extension_devices WHERE user_id = ${me.uid} AND revoked_at IS NULL`,
  ]);
  const of = (k: AssessmentKind) => { const r = latest.find((x) => x.kind === k); return r ? summaryOut(r) : null; };
  return c.json({ overview: buildOverview({ wifi: of('wifi'), device: of('device_exposure'), guardLastUsedIso: guard?.at ? iso(guard.at) : null }) });
});

securityData.get('/assessments', async (c) => {
  const rows = await db()`SELECT id, kind, subject, level, risk_score, created_at FROM security_assessments WHERE user_id = ${c.get('caller')!.uid} ORDER BY created_at DESC LIMIT 100`;
  return c.json({ assessments: rows.map(summaryOut) });
});

securityData.get('/assessments/:id', async (c) => {
  const [r] = await db()`SELECT * FROM security_assessments WHERE id = ${c.req.param('id')} AND user_id = ${c.get('caller')!.uid}`;
  if (!r) return c.json({ error: 'Assessment not found.' }, 404);
  return c.json({ assessment: { ...(r.report as AssessmentResult), ...summaryOut(r) } satisfies SecurityAssessment });
});

securityData.delete('/assessments/:id', async (c) => {
  const rows = await db()`DELETE FROM security_assessments WHERE id = ${c.req.param('id')} AND user_id = ${c.get('caller')!.uid} RETURNING id`;
  return rows.length ? c.json({ ok: true }) : c.json({ error: 'Assessment not found.' }, 404);
});

async function run(c: Context<DataEnv>, assess: (body: Record<string, unknown> | null) => AssessmentResult) {
  const me = c.get('caller')!;
  let result: AssessmentResult;
  try {
    result = assess((await c.req.json().catch(() => null)) as Record<string, unknown> | null);
  } catch (e) {
    if (e instanceof SecurityInputError) return c.json({ error: e.message }, 400);
    throw e;
  }
  const sql = db();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM security_assessments WHERE user_id = ${me.uid} AND created_at > now() - interval '24 hours'`;
  if (n >= PER_DAY) return c.json({ error: `You can save up to ${PER_DAY} security checks a day. Please try again tomorrow.` }, 429);
  const id = `nsa_${crypto.randomBytes(10).toString('hex')}`;
  const [r] = await sql`
    INSERT INTO security_assessments (id, user_id, kind, subject, level, risk_score, report)
    VALUES (${id}, ${me.uid}, ${result.kind}, ${result.subject}, ${result.level}, ${result.score}, ${JSON.stringify(result)}::jsonb)
    RETURNING created_at`;
  await recordFeature(me.uid, 'security_check').catch((e) => console.error('[feedback] could not note usage:', e));
  return c.json({ assessment: { ...result, id, createdAtIso: iso(r.created_at) } satisfies SecurityAssessment });
}

securityData.post('/wifi', (c) => run(c, (b) => {
  const cf = (c.req.raw as { cf?: { tlsVersion?: unknown } }).cf;
  return assessWifi(parseWifiInput(b), { tlsVersion: typeof cf?.tlsVersion === 'string' && /^TLSv1\.[23]$/.test(cf.tlsVersion) ? cf.tlsVersion : undefined });
}));
securityData.post('/device', (c) => run(c, (b) => assessDevice(parseDeviceInput(b))));
