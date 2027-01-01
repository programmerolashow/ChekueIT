/**
 * What ChekueIT staff changed about somebody's account or plan, told to that
 * person: in the app, and by email where they might not be able to open it.
 * Failures are logged and never undo the change.
 */
import crypto from 'node:crypto';
import { isDeletedEmail } from './accountData.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { accountNewsEmail } from './emailTemplates.ts';
import { notifyUser } from './notifications.ts';

interface News {
  kind: 'support' | 'billing';
  title: string;
  body: string;
  page: string;
  /** Only for news the person wrote nothing to cause and has to know about. */
  email: boolean;
}

export const ACCOUNT_NEWS = {
  suspended: (reason: string): News => ({ kind: 'support', title: 'Your account was suspended', body: `You cannot use ChekueIT until we open your account again. Reason: ${reason}`, page: 'support', email: true }),
  restored: (): News => ({ kind: 'support', title: 'Your account is open again', body: 'You can sign in and use ChekueIT as before.', page: 'dashboard', email: true }),
  plan_suspended: (reason: string): News => ({ kind: 'billing', title: 'Your plan was suspended', body: `Your account uses the free limits until we restore the plan. Reason: ${reason}`, page: 'billing', email: true }),
  plan_restored: (): News => ({ kind: 'billing', title: 'Your plan is active again', body: 'You have the limits of your plan again.', page: 'billing', email: true }),
  plan_ended: (): News => ({ kind: 'billing', title: 'Your plan has ended', body: 'The suspension was lifted, but the paid period is over. Your account is on the free plan.', page: 'billing', email: true }),
  role_given: (role: string): News => ({ kind: 'support', title: 'Your administrator role changed', body: `Your role in ChekueIT Administration is now ${role}.`, page: 'admin', email: false }),
  role_removed: (): News => ({ kind: 'support', title: 'Your administrator role was removed', body: 'You can no longer open ChekueIT Administration. Your own account stays as it is.', page: 'dashboard', email: false }),
  refunded: (amount: string, reference: string): News => ({ kind: 'billing', title: 'We refunded your payment', body: `We sent back ${amount} of payment ${reference}. Your bank can take several days to show it.`, page: 'billing', email: true }),
};

/** `key` makes news that can arrive twice (a refund) count once. */
export async function tellAccount(uid: string, kind: keyof typeof ACCOUNT_NEWS, news: News, appUrl: string, key: string = crypto.randomUUID()): Promise<void> {
  try {
    await notifyUser(uid, { kind: news.kind, title: news.title, body: news.body, page: news.page, dedupeKey: `account_news:${kind}:${key}` });
    if (!news.email) return;
    const [u] = await db()`SELECT email, display_name FROM app_users WHERE id = ${uid}`;
    if (!u || isDeletedEmail(u.email)) return;
    await sendEmail({ dedupeKey: `account_news:${kind}:${key}`, kind: `account_${kind}`, userId: uid, to: String(u.email), ...accountNewsEmail({ name: String(u.display_name ?? ''), title: news.title, body: news.body, appUrl }) });
  } catch (err) {
    console.error(`[account] ${kind} notice failed:`, err);
  }
}
