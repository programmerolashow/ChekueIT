/**
 * Report retention: deletes saved reports, agreement analyses and security checks
 * that are older than their owner's account keeps them.
 *
 * - How long: report_keep_days() in the database. As long as the plan shows them
 *   (at least 90 days), or the period the person chose in Settings.
 * - Runs hourly in small batches, so a backlog never holds the database.
 * - Owners get one notice a month when reports are within a week of deletion.
 *   When the plan decides, nothing goes until a notice about that same period is
 *   a week old: a plan that ends never empties a history without warning.
 * - Share links are separate copies made on purpose, and link batches keep only
 *   their result line; neither is touched.
 */
import { db } from './db.ts';
import { notifyUser } from './notifications.ts';

const BATCH = 1000;
const NOTICE_DAYS = 7;

/** `onlyUsers` narrows the run to some accounts (tests). */
export async function deleteExpiredReports(onlyUsers: string[] | null = null): Promise<{ reports: number; agreements: number; security: number }> {
  const sql = db();
  const owners = await sql`
    WITH keep AS MATERIALIZED (
      SELECT id, retention_days IS NOT NULL AS chosen, report_keep_days(id) AS days FROM app_users
      WHERE ${onlyUsers}::text[] IS NULL OR id = ANY(${onlyUsers}::text[]))
    SELECT id, days FROM keep k WHERE days IS NOT NULL AND (chosen OR EXISTS (
      SELECT 1 FROM notifications n WHERE n.user_id = k.id AND n.dedupe_key LIKE 'retention:' || k.id || ':' || k.days || ':%'
        AND n.created_at BETWEEN now() - interval '45 days' AND now() - make_interval(days => ${NOTICE_DAYS}::int)))`;
  if (!owners.length) return { reports: 0, agreements: 0, security: 0 };
  const ids = owners.map((o) => String(o.id));
  const days = owners.map((o) => Number(o.days));
  const [reports, agreements, security] = await Promise.all([
    sql`DELETE FROM verifications WHERE id IN (
          SELECT v.id FROM verifications v JOIN unnest(${ids}::text[], ${days}::int[]) AS k(uid, days) ON k.uid = v.owner_id
          WHERE v.created_at < now() - make_interval(days => k.days) ORDER BY v.created_at LIMIT ${BATCH}) RETURNING id`,
    sql`DELETE FROM agreement_analyses WHERE id IN (
          SELECT a.id FROM agreement_analyses a JOIN unnest(${ids}::text[], ${days}::int[]) AS k(uid, days) ON k.uid = a.owner_id
          WHERE a.created_at < now() - make_interval(days => k.days) ORDER BY a.created_at LIMIT ${BATCH}) RETURNING id`,
    sql`DELETE FROM security_assessments WHERE id IN (
          SELECT s.id FROM security_assessments s JOIN unnest(${ids}::text[], ${days}::int[]) AS k(uid, days) ON k.uid = s.user_id
          WHERE s.created_at < now() - make_interval(days => k.days) ORDER BY s.created_at LIMIT ${BATCH}) RETURNING id`,
  ]);
  return { reports: reports.length, agreements: agreements.length, security: security.length };
}

/** How long the API request log is kept: a month can be compared with the same month a year before. */
export const REQUEST_LOG_MONTHS = 13;

/** Deletes old entries of the API request log, except for accounts under a legal hold. `onlyUsers` is for tests. */
export async function deleteOldRequestLogs(onlyUsers: string[] | null = null): Promise<number> {
  const rows = await db()`
    DELETE FROM api_requests WHERE id IN (
      SELECT r.id FROM api_requests r
      WHERE r.created_at < now() - make_interval(months => ${REQUEST_LOG_MONTHS}::int) AND (${onlyUsers}::text[] IS NULL OR r.owner_id = ANY(${onlyUsers}::text[]))
        AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.id = r.owner_id AND u.legal_hold_at IS NOT NULL)
      ORDER BY r.created_at LIMIT ${BATCH * 5}) RETURNING 1`;
  return rows.length;
}

/** Tells owners whose reports will be deleted within a week. */
export async function warnBeforeDeletion(onlyUsers: string[] | null = null, now = new Date()): Promise<void> {
  const month = now.toISOString().slice(0, 7);
  const rows = await db()`
    WITH keep AS MATERIALIZED (
      SELECT id, report_keep_days(id) AS days FROM app_users WHERE ${onlyUsers}::text[] IS NULL OR id = ANY(${onlyUsers}::text[]))
    SELECT u.id, u.days, count(*)::int AS n FROM keep u
    JOIN (SELECT owner_id, created_at FROM verifications UNION ALL SELECT owner_id, created_at FROM agreement_analyses
          UNION ALL SELECT user_id, created_at FROM security_assessments) r ON r.owner_id = u.id
    WHERE u.days IS NOT NULL AND r.created_at < now() - make_interval(days => u.days - ${NOTICE_DAYS}::int)
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'retention:' || u.id || ':' || u.days || ':' || ${month}::text)
    GROUP BY u.id, u.days LIMIT 200`;
  await Promise.all(rows.map((r) => notifyUser(String(r.id), {
    kind: 'usage',
    title: 'Old reports will be deleted soon',
    body: `${r.n} saved report${r.n === 1 ? '' : 's'} will be deleted within a week, because your account keeps reports for ${r.days} days. Download what you need, or choose a longer period in Settings.`,
    page: 'settings',
    dedupeKey: `retention:${r.id}:${r.days}:${month}`,
  })));
}

/** How many saved reports a period of `days` would delete now. */
export async function reportsOlderThan(uid: string, days: number): Promise<number> {
  const [r] = await db()`
    SELECT (SELECT count(*) FROM verifications WHERE owner_id = ${uid} AND created_at < now() - make_interval(days => ${days}::int))
         + (SELECT count(*) FROM agreement_analyses WHERE owner_id = ${uid} AND created_at < now() - make_interval(days => ${days}::int))
         + (SELECT count(*) FROM security_assessments WHERE user_id = ${uid} AND created_at < now() - make_interval(days => ${days}::int)) AS n`;
  return Number(r.n);
}
