/** Warnings for developers: API quota at 50%, 80% and 100%, and failing webhooks. Each goes out once. */
import type { ApiEnvironment } from './apiPlatform.ts';
import { publicOrigin } from './config.ts';
import { db } from './db.ts';
import { sendEmail } from './email.ts';
import { developerAlertEmail } from './emailTemplates.ts';
import { notifyUser } from './notifications.ts';
import { lagosDay } from './usage.ts';

export interface AlertPrefs { quotaApp: boolean; quotaEmail: boolean; webhookApp: boolean; webhookEmail: boolean }
export const DEFAULT_ALERTS: AlertPrefs = { quotaApp: true, quotaEmail: false, webhookApp: true, webhookEmail: false };

export async function alertPrefs(uid: string): Promise<AlertPrefs> {
  const [r] = await db()`SELECT * FROM developer_alert_prefs WHERE user_id = ${uid}`;
  return r ? { quotaApp: r.quota_app, quotaEmail: r.quota_email, webhookApp: r.webhook_app, webhookEmail: r.webhook_email } : { ...DEFAULT_ALERTS };
}

export async function saveAlertPrefs(uid: string, p: AlertPrefs): Promise<void> {
  await db()`
    INSERT INTO developer_alert_prefs (user_id, quota_app, quota_email, webhook_app, webhook_email)
    VALUES (${uid}, ${p.quotaApp}, ${p.quotaEmail}, ${p.webhookApp}, ${p.webhookEmail})
    ON CONFLICT (user_id) DO UPDATE SET quota_app = excluded.quota_app, quota_email = excluded.quota_email,
      webhook_app = excluded.webhook_app, webhook_email = excluded.webhook_email, updated_at = now()`;
}

/** Never throws: a missed alert must not fail the request or delivery it is about. */
async function send(uid: string, topic: 'quota' | 'webhook', key: string, title: string, body: string): Promise<void> {
  try {
    const prefs = await alertPrefs(uid);
    const app = topic === 'quota' ? prefs.quotaApp : prefs.webhookApp;
    const email = topic === 'quota' ? prefs.quotaEmail : prefs.webhookEmail;
    if (!app && !email) return;
    const isNew = await db()`INSERT INTO developer_alert_log (dedupe_key, user_id) VALUES (${key}, ${uid}) ON CONFLICT DO NOTHING RETURNING dedupe_key`;
    if (!isNew.length) return;
    if (app) await notifyUser(uid, { kind: 'usage', title, body, page: 'integrations', dedupeKey: key });
    if (email) {
      const [u] = await db()`SELECT email FROM app_users WHERE id = ${uid}`;
      if (u?.email) await sendEmail({ dedupeKey: key, kind: 'developer_alert', userId: uid, to: String(u.email), ...developerAlertEmail({ title, body, appUrl: publicOrigin() }) });
    }
  } catch (err) {
    console.error('[developer alerts] failed:', err);
  }
}

/** Which threshold has been reached, if any. */
export function quotaLevel(used: number, quota: number): 50 | 80 | 100 | null {
  if (quota <= 0) return null;
  return used >= quota ? 100 : used >= Math.ceil(quota * 0.8) ? 80 : used >= Math.ceil(quota * 0.5) ? 50 : null;
}

export async function alertQuota(uid: string, env: ApiEnvironment, used: number, quota: number, resetsAt: Date): Promise<void> {
  const level = quotaLevel(used, quota);
  if (!level) return;
  const period = resetsAt.toISOString().slice(0, 10);
  const n = (x: number) => x.toLocaleString('en-US');
  await send(
    uid, 'quota', `dev_quota:${uid}:${env}:${period}:${level}:${quota}`,
    level === 100 ? `Your ${env} API quota is used up` : `You've used ${level}% of your ${env} API quota`,
    `${n(used)} of ${n(quota)} ${env} API requests used this month. ${level === 100 ? 'New verification requests are refused until' : 'The quota resets on'} ${lagosDay(resetsAt)}${level === 100 ? ', or until you move to a larger plan' : ''}.`
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return 'your endpoint';
  }
};

/** At most one a day per endpoint. */
export const alertDeliveryFailed = (uid: string, endpointId: string, url: string, event: string, attempts: number) =>
  send(uid, 'webhook', `dev_hook_fail:${endpointId}:${new Date().toISOString().slice(0, 10)}`, 'A webhook could not be delivered',
    `${event} was not accepted by ${hostOf(url)} after ${attempts} attempts. Open the endpoint to see the error and send it again.`);

export const alertEndpointDisabled = (uid: string, endpointId: string, url: string) =>
  send(uid, 'webhook', `dev_hook_off:${endpointId}:${Date.now()}`, 'A webhook endpoint was turned off',
    `${hostOf(url)} failed too many times in a row, so ChekueIT stopped sending events to it. Fix the endpoint, then enable it again.`);
