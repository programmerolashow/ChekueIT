/**
 * Tells administrators when ChekueIT itself has a problem: a service that fails
 * two checks in a row (about 15 minutes), when it is back, and when requests
 * start failing. Built on service_checks. If the whole site or the database is
 * down nothing here can run: .github/workflows/uptime.yml watches from outside.
 */
import { SITE_URL } from '../shared/site.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { opsAlertEmail } from './emailTemplates.ts';
import { notifyUser } from './notifications.ts';
import { COMPONENTS } from './serviceHealth.ts';

/** Failed requests are kept as checks of their own; /status never shows them. */
const ERRORS = 'app:errors';
export const ERROR_LIMIT = 10;

/** Call when a request ends in a server error. Never throws. */
export async function recordAppError(): Promise<void> {
  try {
    await db()`INSERT INTO service_checks (component, status) VALUES (${ERRORS}, 'down')`;
  } catch (err) {
    console.error('[ops] could not record an error:', err);
  }
}

export interface OpsAlert { key: string; title: string; body: string }

/** What is worth telling right now. The same problem always has the same key, so it is told once. */
export async function currentAlerts(components: ReadonlyArray<{ id: string; name: string }> = COMPONENTS, errorsAs = ERRORS): Promise<OpsAlert[]> {
  const sql = db();
  const alerts: OpsAlert[] = [];
  for (const c of components) {
    const rows = await sql`
      SELECT status, checked_at FROM service_checks
      WHERE component = ${c.id} AND checked_at > now() - interval '1 day' ORDER BY checked_at DESC LIMIT 100`;
    const down = rows.map((r) => r.status === 'down');
    const at = (i: number) => new Date(String(rows[i].checked_at)).toISOString();
    if (down[0] && down[1]) {
      let first = 1;
      while (down[first + 1]) first++;
      // Past the oldest row read, the start is unknown: one reminder a day.
      const start = first + 1 < rows.length ? at(first) : at(0).slice(0, 10);
      alerts.push({ key: `ops:down:${c.id}:${start}`, title: `${c.name} is down`, body: `${c.name} has failed its last ${first + 1} checks. People may not be able to use it. Open Administration, Integrations to see which service is failing.` });
    } else if (rows.length > 2 && !down[0] && down[1] && down[2]) {
      alerts.push({ key: `ops:up:${c.id}:${at(0)}`, title: `${c.name} is working again`, body: `${c.name} passed its latest check.` });
    }
  }
  const [e] = await sql`SELECT count(*)::int AS n FROM service_checks WHERE component = ${errorsAs} AND checked_at > now() - interval '15 minutes'`;
  if (Number(e.n) >= ERROR_LIMIT) {
    alerts.push({ key: `ops:errors:${errorsAs}:${new Date().toISOString().slice(0, 13)}`, title: 'Errors are rising', body: `${e.n} requests failed with a server error in the last 15 minutes. The details are in the Cloudflare logs of the Worker.` });
  }
  return alerts;
}

/** Money that waits for an answer: nothing is lost, but someone has to look. */
export async function billingAlerts(): Promise<OpsAlert[]> {
  const sql = db();
  const day = new Date().toISOString().slice(0, 10);
  const [[events], [renewals]] = await Promise.all([
    sql`SELECT count(*)::int AS n FROM billing_events WHERE outcome IS NULL AND received_at BETWEEN now() - interval '7 days' AND now() - interval '30 minutes'`,
    sql`SELECT count(*)::int AS n FROM payments WHERE status = 'pending' AND initiated_by = 'system' AND created_at BETWEEN now() - interval '7 days' AND now() - interval '2 hours'`,
  ]);
  const alerts: OpsAlert[] = [];
  if (Number(events.n)) alerts.push({ key: `ops:billing_events:${day}`, title: 'Payment events were not finished', body: `${events.n} events from a payment company have no result yet. Compare the payments in Administration, Billing with the company's dashboard.` });
  if (Number(renewals.n)) alerts.push({ key: `ops:renewals:${day}`, title: 'Renewals are waiting for an answer', body: `${renewals.n} automatic renewals have been pending for more than two hours. Check them in the payment company's dashboard before charging again.` });
  return alerts;
}

/** In-app and email, to the administrators who look after the platform. */
export async function tellAdministrators(a: OpsAlert, only?: string[]): Promise<number> {
  const admins = await db()`
    SELECT u.id, u.email FROM admin_roles r JOIN app_users u ON u.id = r.user_id
    WHERE r.role = ANY(${a.key.startsWith('ops:billing_events') || a.key.startsWith('ops:renewals') ? ['SUPER_ADMIN', 'ADMIN', 'BILLING_ADMIN'] : ['SUPER_ADMIN', 'ADMIN', 'SECURITY_ADMIN']}::text[]) AND u.status <> 'suspended'
      AND (${only ?? null}::text[] IS NULL OR u.id = ANY(${only ?? null}::text[]))`;
  for (const u of admins) {
    const key = `${a.key}:${u.id}`;
    await notifyUser(String(u.id), { kind: 'usage', title: a.title, body: a.body, page: 'admin', dedupeKey: key });
    const { subject, html, text } = opsAlertEmail({ title: a.title, body: a.body, appUrl: SITE_URL });
    await sendEmail({ dedupeKey: key, kind: 'ops_alert', userId: String(u.id), to: String(u.email), subject, html, text }).catch((err) => console.error('[ops] email failed:', err));
  }
  return admins.length;
}

export async function runOpsAlerts(): Promise<void> {
  // Problems with payments must not hide problems with services, or the other way round.
  const found = await Promise.allSettled([currentAlerts(), billingAlerts()]);
  for (const r of found) {
    if (r.status === 'rejected') console.error('[ops] could not look for problems:', r.reason);
    else for (const a of r.value) await tellAdministrators(a);
  }
}
