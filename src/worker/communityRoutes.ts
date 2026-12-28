/**
 * Community Scam Reporting Network.
 *
 *   POST /api/data/community/reports                 submit a report (signed-in, verified email)
 *   GET  /api/data/community/reports                 my reports and their review status
 *   GET  /api/data/community/reports/:id/evidence/:n my own evidence image
 *   GET  /api/community/dashboard                    public aggregates (no personal data)
 *
 * Moderation lives in adminRoutes.ts (/api/admin/community/*, threats.manage).
 * Nothing a user submits is used as threat intelligence until a moderator
 * confirms the indicator; corroboration (several distinct reporters) only
 * prioritises the review queue.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { CORROBORATION_THRESHOLD, displayIndicator, type IndicatorKind } from '../server/community/indicators.ts';
import { CommunityInputError, parseReportInput } from '../server/community/reportInput.ts';
import { optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';
import { EVIDENCE_MAX_BYTES, evidenceBucket, readEvidence, sniffImage } from './evidenceStore.ts';

const REPORTS_PER_DAY = 10;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const hex = (n: number) => crypto.randomBytes(n).toString('hex');
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export const communityData = new Hono<DataEnv>();
communityData.use('*', optionalAuth, requireUser);

communityData.post('/reports', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [ban] = await sql`SELECT reason FROM community_reporter_bans WHERE user_id = ${me.uid}`;
  if (ban) return c.json({ error: 'Your account can no longer submit community reports. Contact support if you think this is a mistake.' }, 403);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM community_reports WHERE reporter_id = ${me.uid} AND created_at > now() - interval '24 hours'`;
  if (n >= REPORTS_PER_DAY) return c.json({ error: `You can submit up to ${REPORTS_PER_DAY} reports a day. Thank you for helping; please try again tomorrow.` }, 429);

  let input: ReturnType<typeof parseReportInput>;
  try {
    const [who] = await db()`SELECT country FROM app_users WHERE id = ${c.get('caller')!.uid}`;
    input = parseReportInput((await c.req.json().catch(() => null)) as Record<string, unknown> | null, who?.country as string | null);
  } catch (e) {
    if (e instanceof CommunityInputError) return c.json({ error: e.message }, 400);
    throw e;
  }

  // Decode and validate images before anything is written.
  const images: Array<{ bytes: Uint8Array; mime: string; sha256: string }> = [];
  for (const f of input.files) {
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(Buffer.from(f.base64, 'base64'));
    } catch {
      return c.json({ error: 'A screenshot could not be read.' }, 400);
    }
    if (!bytes.length || bytes.length > EVIDENCE_MAX_BYTES) return c.json({ error: 'Each screenshot must be under 3 MB.' }, 400);
    const mime = sniffImage(bytes);
    if (!mime) return c.json({ error: 'Screenshots must be PNG, JPEG or WebP images.' }, 400);
    images.push({ bytes, mime, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  const bucket = evidenceBucket();
  if (images.length && !bucket) return c.json({ error: 'Screenshot uploads are not available right now. Paste the text instead, or try again later.' }, 503);

  // Same reporter, same identifier, within 30 days: point them to the first report.
  let indicatorId: string | null = null;
  if (input.indicator) {
    const [dup] = await sql`
      SELECT r.id FROM community_reports r JOIN community_indicators i ON i.id = r.indicator_id
      WHERE r.reporter_id = ${me.uid} AND i.kind = ${input.indicator.kind} AND i.value_hash = ${input.indicator.hash}
        AND r.created_at > now() - interval '30 days' LIMIT 1`;
    if (dup) return c.json({ error: 'You already reported this in the last 30 days. You can follow it in My reports.', existingId: dup.id }, 409);
    const [ind] = await sql`
      INSERT INTO community_indicators (id, kind, value_normalized, value_hash, top_category)
      VALUES (${`cin_${hex(10)}`}, ${input.indicator.kind}, ${input.indicator.normalized}, ${input.indicator.hash}, ${input.category})
      ON CONFLICT (kind, value_hash) DO UPDATE SET last_reported_at = now()
      RETURNING id`;
    indicatorId = String(ind.id);
  }

  const id = `crp_${hex(10)}`;
  const files: Array<{ key: string; mime: string; size: number; sha256: string }> = [];
  for (const [i, img] of images.entries()) {
    const key = `community/${id}/${i}.${EXT[img.mime]}`;
    await bucket!.put(key, img.bytes, { httpMetadata: { contentType: img.mime }, customMetadata: { reporter: me.uid, sha256: img.sha256 } });
    files.push({ key, mime: img.mime, size: img.bytes.length, sha256: img.sha256 });
  }

  try {
    await sql`
      INSERT INTO community_reports (id, reporter_id, category, indicator_id, subject_kind, subject_value, description, evidence_text, evidence_files, visibility)
      VALUES (${id}, ${me.uid}, ${input.category}, ${indicatorId}, ${input.subjectKind ?? null}, ${input.subject ?? null}, ${input.description},
              ${input.evidenceText ?? null}, ${JSON.stringify(files)}::jsonb, ${input.visibility})`;
  } catch (e) {
    if (bucket) await Promise.all(files.map((f) => bucket.delete(f.key).catch(() => {})));
    throw e;
  }

  let indicator: { status: string; reporters: number } | null = null;
  if (indicatorId) {
    // Counts come from the reports themselves, so they cannot be inflated by retries.
    const [row] = await sql`
      UPDATE community_indicators i SET
        report_count = s.reports,
        distinct_reporters = s.reporters,
        top_category = s.top_category,
        status = CASE WHEN i.status = 'unreviewed' AND s.reporters >= ${CORROBORATION_THRESHOLD} THEN 'corroborated' ELSE i.status END
      FROM (
        SELECT count(*)::int AS reports, count(DISTINCT reporter_id)::int AS reporters,
               mode() WITHIN GROUP (ORDER BY category) AS top_category
        FROM community_reports WHERE indicator_id = ${indicatorId} AND status NOT IN ('rejected', 'duplicate')
      ) s
      WHERE i.id = ${indicatorId}
      RETURNING i.status, i.distinct_reporters`;
    indicator = { status: String(row.status), reporters: Number(row.distinct_reporters) };
  }

  return c.json({
    report: { id, status: 'submitted', category: input.category, visibility: input.visibility, evidenceFiles: files.length },
    indicator,
    message:
      indicator && indicator.reporters > 1
        ? `Thank you. ${indicator.reporters} people have now reported this. A moderator will review it before it is used to warn others.`
        : 'Thank you. A moderator will review your report before it is used to warn others.',
  }, 201);
});

communityData.get('/reports', async (c) => {
  const me = c.get('caller')!;
  const rows = await db()`
    SELECT r.id, r.category, r.subject_kind, r.subject_value, r.description, r.visibility, r.status, r.moderator_note,
           jsonb_array_length(r.evidence_files) AS files, r.created_at, r.reviewed_at,
           i.status AS indicator_status, i.distinct_reporters
    FROM community_reports r LEFT JOIN community_indicators i ON i.id = r.indicator_id
    WHERE r.reporter_id = ${me.uid} ORDER BY r.created_at DESC LIMIT 100`;
  return c.json({
    reports: rows.map((r) => ({
      id: r.id,
      category: r.category,
      subjectKind: r.subject_kind,
      subject: r.subject_value,
      description: r.description,
      visibility: r.visibility,
      status: r.status,
      moderatorNote: r.moderator_note,
      evidenceFiles: Number(r.files),
      indicatorStatus: r.indicator_status ?? null,
      reporters: r.distinct_reporters ?? null,
      createdAtIso: iso(r.created_at),
      reviewedAtIso: iso(r.reviewed_at),
    })),
  });
});

communityData.get('/reports/:id/evidence/:n', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const n = Number(c.req.param('n'));
  if (!/^crp_[a-f0-9]{20}$/.test(id) || !Number.isInteger(n) || n < 0 || n > 2) return c.json({ error: 'Not found.' }, 404);
  const [r] = await db()`SELECT evidence_files FROM community_reports WHERE id = ${id} AND reporter_id = ${me.uid}`;
  const key = (r?.evidence_files as Array<{ key: string }> | undefined)?.[n]?.key;
  const res = key ? await readEvidence(key) : null;
  return res ?? c.json({ error: 'Not found.' }, 404);
});

/** Public dashboard: aggregates and confirmed indicators only. No reporter, no private report, no unconfirmed identifier. */
export const communityPublic = new Hono();

communityPublic.get('/dashboard', async (c) => {
  const sql = db();
  const [[totals], byCategory, trend, confirmed, recent] = await Promise.all([
    sql`SELECT
          (SELECT count(*)::int FROM community_reports WHERE status <> 'rejected') AS reports,
          (SELECT count(*)::int FROM community_reports WHERE status IN ('submitted', 'escalated')) AS awaiting_review,
          (SELECT count(*)::int FROM community_indicators WHERE status = 'confirmed') AS confirmed_indicators,
          (SELECT count(*)::int FROM community_indicators WHERE status = 'corroborated') AS corroborated_indicators,
          (SELECT count(DISTINCT reporter_id)::int FROM community_reports WHERE created_at > now() - interval '30 days') AS contributors_30d,
          (SELECT count(*)::int FROM community_reports WHERE created_at > now() - interval '30 days' AND status <> 'rejected') AS reports_30d`,
    sql`SELECT category, count(*)::int AS n FROM community_reports
        WHERE created_at > now() - interval '30 days' AND status <> 'rejected' GROUP BY category ORDER BY n DESC`,
    sql`SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, count(*)::int AS n FROM community_reports
        WHERE created_at > now() - interval '12 weeks' AND status <> 'rejected' GROUP BY 1 ORDER BY 1`,
    sql`SELECT kind, value_normalized, top_category, distinct_reporters, reviewed_at FROM community_indicators
        WHERE status = 'confirmed' ORDER BY reviewed_at DESC NULLS LAST LIMIT 20`,
    sql`SELECT category, public_summary, reviewed_at FROM community_reports
        WHERE status = 'approved' AND visibility = 'public' AND public_summary IS NOT NULL ORDER BY reviewed_at DESC LIMIT 10`,
  ]);
  c.header('Cache-Control', 'public, max-age=60');
  return c.json({
    totals: {
      reports: totals.reports,
      awaitingReview: totals.awaiting_review,
      confirmedIndicators: totals.confirmed_indicators,
      corroboratedIndicators: totals.corroborated_indicators,
      contributors30d: totals.contributors_30d,
      reports30d: totals.reports_30d,
    },
    byCategory: byCategory.map((r) => ({ category: r.category, count: r.n })),
    weekly: trend.map((r) => ({ week: r.week, count: r.n })),
    confirmed: confirmed.map((r) => ({
      kind: r.kind,
      value: displayIndicator(r.kind as IndicatorKind, String(r.value_normalized)),
      category: r.top_category,
      reporters: r.distinct_reporters,
      confirmedAtIso: iso(r.reviewed_at),
    })),
    recent: recent.map((r) => ({ category: r.category, summary: r.public_summary, atIso: iso(r.reviewed_at) })),
  });
});
