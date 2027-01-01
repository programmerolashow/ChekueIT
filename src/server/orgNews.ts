/**
 * Decisions ChekueIT staff make about an organisation: kept in its own
 * activity, where the whole team sees them, and emailed to its owner. They are
 * signed "ChekueIT": which member of staff decided is only in the admin log.
 */
import crypto from 'node:crypto';
import { isDeletedEmail } from './accountData.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { organizationDecisionEmail, type OrgDecisionEmail } from './emailTemplates.ts';

export type OrgNews = OrgDecisionEmail | 'under_review' | 'account_approved' | 'still_suspended' | 'logo_approved' | 'logo_refused' | 'logo_taken_down';

const DETAILS: Record<OrgNews, (name: string, reason: string) => string> = {
  account_approved: () => 'ChekueIT approved the organisation account.',
  under_review: () => 'ChekueIT started its review.',
  verified: () => 'ChekueIT verified the organisation.',
  rejected: (_, r) => `ChekueIT did not verify the organisation. Reason: ${r}`,
  info_requested: (_, r) => `ChekueIT asked for more information: ${r}`,
  suspended: (_, r) => `ChekueIT suspended the organisation. Reason: ${r}`,
  still_suspended: (_, r) => `ChekueIT looked at the request and keeps the suspension. Reason: ${r}`,
  revoked: (_, r) => `ChekueIT removed the verified status. Reason: ${r}`,
  logo_approved: () => 'ChekueIT approved the logo. It is now on the public page.',
  logo_refused: (_, r) => `ChekueIT did not approve the logo. Reason: ${r}`,
  logo_taken_down: (_, r) => `ChekueIT took the logo off the public page. Reason: ${r}`,
  profile_approved: (n) => `ChekueIT approved the issuer profile ${n}.`,
  profile_rejected: (n, r) => `ChekueIT did not approve the issuer profile ${n}. Reason: ${r}`,
  profile_suspended: (n, r) => `ChekueIT suspended the issuer profile ${n}. Reason: ${r}`,
};
/** These have their own email, or the bell notification is enough. */
const NO_EMAIL: readonly OrgNews[] = ['under_review', 'account_approved', 'still_suspended', 'logo_approved', 'logo_refused', 'logo_taken_down'];

/** `name` is the organisation, or the issuer profile the decision is about. Failures are logged and never undo the decision. */
export async function tellOrganisation(i: { orgId: string; news: OrgNews; action: string; target: [type: string, id: string]; name: string; reason: string; appUrl: string }): Promise<void> {
  const sql = db();
  const id = `log_${crypto.randomBytes(8).toString('hex')}`;
  try {
    await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details, org_id)
      VALUES (${id}, 'chekueit', 'ChekueIT', ${i.action}, ${i.target[0]}, ${i.target[1]}, ${DETAILS[i.news](i.name, i.reason).slice(0, 600)}, ${i.orgId})`;
    if (NO_EMAIL.includes(i.news)) return;
    const [owner] = await sql`SELECT u.id, u.email, u.display_name FROM organizations o JOIN app_users u ON u.id = o.owner_id WHERE o.id = ${i.orgId}`;
    if (!owner || isDeletedEmail(owner.email)) return;
    const mail = organizationDecisionEmail({ event: i.news as OrgDecisionEmail, recipient: String(owner.display_name ?? ''), name: i.name, reason: i.reason, appUrl: i.appUrl });
    const r = await sendEmail({ dedupeKey: `org_decision:${id}`, kind: `org_decision_${i.news}`, userId: String(owner.id), to: String(owner.email), ...mail });
    if (r.status !== 'sent') console.warn(`[email] organisation decision ${r.status}: ${r.reason}`);
  } catch (err) {
    console.error('[organisation] decision notice failed:', err);
  }
}
