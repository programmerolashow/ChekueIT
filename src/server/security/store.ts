/** Reads a person's saved security checks: the Security centre, changes, what Sentry may use, and reminders. */
import { FRESH_DAYS, type AssessmentChange, type AssessmentKind, type RiskLevel, type SecurityAssessment, type SecurityOverview, type SecuritySummary } from '../../shared/networkSecurity.ts';
import type { SavedSecurity } from '../assistant/sentry.ts';
import { db } from '../db.ts';
import { notifyUser } from '../notifications.ts';
import { compareAssessments, type AssessmentResult } from './assess.ts';
import { buildOverview } from './overview.ts';

const iso = (v: unknown) => new Date(v as string).toISOString();
export const summaryOut = (r: Record<string, unknown>): SecuritySummary => ({
  id: String(r.id), kind: r.kind as AssessmentKind, subject: String(r.subject), level: r.level as RiskLevel,
  score: r.risk_score === null ? null : Number(r.risk_score), createdAtIso: iso(r.created_at),
});
const full = (r: Record<string, unknown>): SecurityAssessment => ({ ...(r.report as AssessmentResult), ...summaryOut(r) });

async function load(uid: string) {
  const sql = db();
  const [latest, [guard], [me]] = await Promise.all([
    sql`SELECT DISTINCT ON (kind) * FROM security_assessments WHERE user_id = ${uid} ORDER BY kind, created_at DESC`,
    sql`SELECT max(last_used_at) AS at FROM extension_devices WHERE user_id = ${uid} AND revoked_at IS NULL`,
    sql`SELECT security_reminders FROM app_users WHERE id = ${uid}`,
  ]);
  return { latest, overview: buildOverview({ latest: latest.map(summaryOut), guardLastUsedIso: guard?.at ? iso(guard.at) : null, reminders: me?.security_reminders === true }) };
}

export const loadOverview = async (uid: string): Promise<SecurityOverview> => (await load(uid)).overview;

/** Compared with the check before it of the same kind and the same network or device. Null when there is none. */
export async function loadChange(uid: string, a: SecurityAssessment): Promise<AssessmentChange | null> {
  const [r] = await db()`
    SELECT * FROM security_assessments
    WHERE user_id = ${uid} AND kind = ${a.kind} AND subject = ${a.subject} AND id <> ${a.id}
      AND created_at < (SELECT created_at FROM security_assessments WHERE id = ${a.id})
    ORDER BY created_at DESC LIMIT 1`;
  return r ? compareAssessments(a, full(r)) : null;
}

/** For Sentry. Titles only: network names and typed details stay out of what the AI is sent. */
export async function savedSecurityFor(uid: string): Promise<SavedSecurity> {
  const { latest, overview } = await load(uid);
  const checks = await Promise.all(latest.map(full).map(async (a) => {
    const area = overview.areas.find((x) => x.id === a.kind)!;
    const change = await loadChange(uid, a);
    return {
      label: area.label, status: area.status, level: a.level, checkedOn: a.createdAtIso.slice(0, 10), riskScore: a.score ?? -1,
      warnings: a.findings.filter((f) => f.severity === 'warning' || f.severity === 'danger').sort((x, y) => y.weight - x.weight).map((f) => f.title),
      actions: a.actions, added: change?.added ?? [], gone: change?.gone ?? [],
    };
  }));
  return { score: overview.score, checks, notChecked: overview.areas.filter((x) => x.status === 'not_assessed' && x.id !== 'browser').map((x) => x.label) };
}

/** Once a month, tells people who asked for it that a check is about to stop counting. Runs hourly. */
export async function remindSecurityChecks(onlyUsers: string[] | null = null, now = new Date()): Promise<void> {
  const month = now.toISOString().slice(0, 7);
  const rows = await db()`
    SELECT u.id FROM app_users u
    WHERE u.security_reminders AND (${onlyUsers}::text[] IS NULL OR u.id = ANY(${onlyUsers}::text[]))
      AND EXISTS (SELECT 1 FROM security_assessments s WHERE s.user_id = u.id GROUP BY s.kind HAVING max(s.created_at) < now() - make_interval(days => ${FRESH_DAYS - 2}::int))
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'security:' || u.id || ':' || ${month}::text)
    LIMIT 200`;
  await Promise.all(rows.map((r) => notifyUser(String(r.id), {
    kind: 'usage', page: 'security', dedupeKey: `security:${r.id}:${month}`,
    title: 'Time to repeat your security checks',
    body: `One or more of your security checks is about a month old. Checks count towards your score for ${FRESH_DAYS} days. You can turn this reminder off in the Security centre.`,
  })));
}
