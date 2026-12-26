/**
 * Report retention: deletes saved reports, agreement analyses and security checks older than
 * their owner's chosen period (app_users.retention_days, set in Settings).
 *
 * - Runs hourly in small batches, so a backlog never holds the database.
 * - Owners get one notice a month when reports are within a week of deletion.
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
  const [reports, agreements, security] = await Promise.all([
    sql`DELETE FROM verifications WHERE id IN (
          SELECT v.id FROM verifications v JOIN app_users u ON u.id = v.owner_id
          WHERE v.created_at < now() - make_interval(days => u.retention_days)
            AND (${onlyUsers}::text[] IS NULL OR u.id = ANY(${onlyUsers}::text[]))
          ORDER BY v.created_at LIMIT ${BATCH}) RETURNING id`,
    sql`DELETE FROM agreement_analyses WHERE id IN (
          SELECT a.id FROM agreement_analyses a JOIN app_users u ON u.id = a.owner_id
          WHERE a.created_at < now() - make_interval(days => u.retention_days)
            AND (${onlyUsers}::text[] IS NULL OR u.id = ANY(${onlyUsers}::text[]))
          ORDER BY a.created_at LIMIT ${BATCH}) RETURNING id`,
    sql`DELETE FROM security_assessments WHERE id IN (
          SELECT s.id FROM security_assessments s JOIN app_users u ON u.id = s.user_id
          WHERE s.created_at < now() - make_interval(days => u.retention_days)
            AND (${onlyUsers}::text[] IS NULL OR u.id = ANY(${onlyUsers}::text[]))
          ORDER BY s.created_at LIMIT ${BATCH}) RETURNING id`,
  ]);
  return { reports: reports.length, agreements: agreements.length, security: security.length };
}

/** Tells owners whose reports will be deleted within a week. */
export async function warnBeforeDeletion(onlyUsers: string[] | null = null, now = new Date()): Promise<void> {
  const month = now.toISOString().slice(0, 7);
  const rows = await db()`
    SELECT u.id, u.retention_days, count(*)::int AS n FROM app_users u
    JOIN (SELECT owner_id, created_at FROM verifications UNION ALL SELECT owner_id, created_at FROM agreement_analyses
          UNION ALL SELECT user_id, created_at FROM security_assessments) r ON r.owner_id = u.id
    WHERE r.created_at < now() - make_interval(days => u.retention_days - ${NOTICE_DAYS}::int)
      AND (${onlyUsers}::text[] IS NULL OR u.id = ANY(${onlyUsers}::text[]))
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'retention:' || u.id || ':' || ${month}::text)
    GROUP BY u.id LIMIT 200`;
  await Promise.all(rows.map((r) => notifyUser(String(r.id), {
    kind: 'usage',
    title: 'Old reports will be deleted soon',
    body: `${r.n} saved report${r.n === 1 ? '' : 's'} will be deleted within a week, because your account keeps reports for ${r.retention_days} days. Download what you need, or choose a longer period in Settings.`,
    page: 'settings',
    dedupeKey: `retention:${r.id}:${month}`,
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
