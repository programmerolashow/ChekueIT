/**
 * In-app notifications: the bell in the top bar.
 *
 * To everyone: scam alerts, sent only when a moderator confirms a scam (approving
 * a report alerts nobody), and announcements written by an administrator. To one
 * account: report outcomes, organisation reviews, billing and plan changes,
 * check limits and complaints.
 *
 * A scam alert names the confirmed link, number or account, with the moderator's
 * redacted summary only for reports the reporter made public. The reporter is
 * never mentioned.
 */
import crypto from 'node:crypto';
import { KIND_LABEL, REPORT_CATEGORY_LABEL } from '../types/community.ts';
import { displayIndicator, type IndicatorKind } from './community/indicators.ts';
import { db } from './db.ts';

const newId = () => `ntf_${crypto.randomBytes(10).toString('hex')}`;

const LIST_DAYS = 30;
const LIST_LIMIT = 30;

/**
 * Query that alerts every account when a moderator confirms a scam. Run it in
 * the same transaction as the confirmation: it does nothing unless that
 * transaction made the change. Confirming the same scam again moves its alert
 * back to the top as unread instead of adding a second one.
 */
export function announceConfirmedScam(indicatorId: string) {
  return db()`
    INSERT INTO notifications (id, kind, report_id, indicator_id)
    SELECT ${newId()}, 'scam_report', r.id, i.id
    FROM community_indicators i JOIN community_reports r ON r.indicator_id = i.id AND r.status = 'approved'
    LEFT JOIN notifications n ON n.report_id = r.id
    WHERE i.id = ${indicatorId} AND i.status = 'confirmed' AND i.reviewed_at = now()
    ORDER BY n.created_at DESC NULLS LAST, r.visibility = 'public' DESC, r.reviewed_at DESC LIMIT 1
    ON CONFLICT (report_id) DO UPDATE SET created_at = now(), indicator_id = EXCLUDED.indicator_id
    RETURNING id`;
}

export type PersonalKind = 'report_update' | 'organization' | 'billing' | 'usage' | 'support';

export interface PersonalNotification {
  kind: PersonalKind;
  title: string;
  body: string;
  /** App page a tap opens, with an optional section: 'support/cmp_…'. */
  page: string;
  /** For events that can run twice: the same key notifies once. */
  dedupeKey?: string;
}

/** Notifies one account. Never throws: a missed notification must not undo what it reports. */
export async function notifyUser(uid: string, n: PersonalNotification): Promise<void> {
  try {
    await db()`
      INSERT INTO notifications (id, kind, user_id, title, body, page, dedupe_key)
      VALUES (${newId()}, ${n.kind}, ${uid}, ${n.title.slice(0, 120)}, ${n.body.slice(0, 600)}, ${n.page}, ${n.dedupeKey ?? null})
      ON CONFLICT (dedupe_key) DO NOTHING`;
  } catch (err) {
    console.error(`[notifications] ${n.kind} failed:`, err);
  }
}

// ─── Announcements (administrators, to everyone) ────────────────────────────

export interface Announcement {
  id: string;
  title: string;
  body: string;
  sentBy: string | null;
  createdAtIso: string;
}

export async function sendAnnouncement(title: string, body: string, adminId: string): Promise<string> {
  const id = newId();
  await db()`INSERT INTO notifications (id, kind, title, body, created_by) VALUES (${id}, 'announcement', ${title}, ${body}, ${adminId})`;
  return id;
}

export async function listAnnouncements(): Promise<Announcement[]> {
  const rows = await db()`
    SELECT n.id, n.title, n.body, n.created_at, u.email FROM notifications n LEFT JOIN app_users u ON u.id = n.created_by
    WHERE n.kind = 'announcement' ORDER BY n.created_at DESC LIMIT 50`;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    body: String(r.body),
    sentBy: (r.email as string | null) ?? null,
    createdAtIso: new Date(r.created_at as string).toISOString(),
  }));
}

/** Removes an announcement from every account. Returns its title, or null if it was not found. */
export async function deleteAnnouncement(id: string): Promise<string | null> {
  const [r] = await db()`DELETE FROM notifications WHERE id = ${id} AND kind = 'announcement' RETURNING title`;
  return r ? String(r.title) : null;
}

// ─── Reading ────────────────────────────────────────────────────────────────

export interface NotificationOut {
  id: string;
  kind: 'scam_report' | 'announcement' | PersonalKind;
  title: string;
  body: string | null;
  /** Scam alerts only: the confirmed link, number or account. */
  subject: { label: string; value: string } | null;
  page: string | null;
  unread: boolean;
  createdAtIso: string;
}

export async function listNotifications(uid: string): Promise<{ items: NotificationOut[]; unread: number }> {
  const rows = await db()`
    SELECT n.id, n.kind, n.title, n.body, n.page, n.created_at, n.created_at > u.notifications_seen_at AS unread,
           r.category, CASE WHEN r.visibility = 'public' THEN r.public_summary END AS summary,
           i.kind AS subject_kind, i.value_normalized
    FROM app_users u
    JOIN notifications n ON (n.user_id IS NULL OR n.user_id = u.id) AND n.created_at > now() - make_interval(days => ${LIST_DAYS})
    LEFT JOIN community_reports r ON r.id = n.report_id
    LEFT JOIN community_indicators i ON i.id = r.indicator_id AND i.status = 'confirmed'
    WHERE u.id = ${uid} AND (n.kind <> 'scam_report' OR (r.status = 'approved' AND i.id IS NOT NULL))
    ORDER BY n.created_at DESC LIMIT ${LIST_LIMIT}`;
  const items = rows.map((r): NotificationOut => {
    const base = {
      id: String(r.id),
      kind: r.kind as NotificationOut['kind'],
      unread: r.unread === true,
      createdAtIso: new Date(r.created_at as string).toISOString(),
    };
    if (r.kind !== 'scam_report') return { ...base, title: String(r.title), body: String(r.body), subject: null, page: (r.page as string | null) ?? null };
    return {
      ...base,
      title: `Confirmed scam: ${(REPORT_CATEGORY_LABEL[String(r.category)] ?? 'reported scam').toLowerCase()}`,
      body: (r.summary as string | null) ?? 'Our moderators confirmed this is a scam. Do not open it, reply to it or send money.',
      subject: { label: KIND_LABEL[String(r.subject_kind)] ?? 'Reported', value: displayIndicator(r.subject_kind as IndicatorKind, String(r.value_normalized)) },
      page: 'community',
    };
  });
  return { items, unread: items.filter((i) => i.unread).length };
}

/** Marks this notification and everything older as read. Later ones stay unread. */
export async function markSeen(uid: string, notificationId: string): Promise<void> {
  await db()`
    UPDATE app_users u SET notifications_seen_at = GREATEST(u.notifications_seen_at, n.created_at)
    FROM notifications n WHERE u.id = ${uid} AND n.id = ${notificationId} AND (n.user_id IS NULL OR n.user_id = u.id)`;
}
