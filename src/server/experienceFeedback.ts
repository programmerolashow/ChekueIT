/**
 * Ratings and feedback about ChekueIT itself (bug reports and support requests
 * use the older `feedback` table). People see only their own; administrators
 * with user_feedback.read see all of them.
 */
import crypto from 'node:crypto';
import type { AccountType } from '../shared/onboarding.ts';
import type { FeedbackInput, FeedbackRow, MyFeedback } from '../shared/experienceFeedback.ts';
import { db } from './db.ts';
import { shouldAsk } from './feedbackEngagement.ts';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
export const FEEDBACK_ID = /^xfb_[a-f0-9]{20}$/;

export async function accountTypeOf(uid: string): Promise<AccountType> {
  const [u] = await db()`SELECT account_type, role FROM app_users WHERE id = ${uid}`;
  return (u?.account_type as AccountType | null) ?? (u?.role === 'business' ? 'business' : 'personal');
}

/** Whether to ask about a single result: at most once a week, and never while the rating question is due. */
export async function myFeedback(uid: string): Promise<MyFeedback> {
  const sql = db();
  const [accountType, askRating, [s], mine] = await Promise.all([
    accountTypeOf(uid),
    shouldAsk(uid),
    sql`SELECT
          NOT EXISTS (SELECT 1 FROM experience_feedback WHERE user_id = u.id AND (created_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date) AS can_submit,
          COALESCE(u.result_prompted_at, '-infinity') < now() - interval '7 days' AS ask_result
        FROM app_users u WHERE u.id = ${uid}`,
    sql`SELECT id, overall_rating, created_at FROM experience_feedback WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 5`,
  ]);
  return {
    accountType,
    canSubmit: s?.can_submit === true,
    askRating,
    askResult: s?.ask_result === true && !askRating,
    mine: mine.map((r) => ({ id: String(r.id), overallRating: Number(r.overall_rating), createdAtIso: iso(r.created_at) })),
  };
}

/** Null when this person already sent feedback today. Saving also ends the requests for a rating, in one step. */
export async function saveFeedback(uid: string, type: AccountType, f: FeedbackInput): Promise<string | null> {
  const id = `xfb_${crypto.randomBytes(10).toString('hex')}`;
  const [row] = await db()`
    WITH saved AS (
    INSERT INTO experience_feedback (id, user_id, account_type, overall_rating, expectation_level, ease_of_use, helpfulness, recommendation,
      favourite_features, improvement_suggestions, requested_features, category_responses, additional_comments)
    VALUES (${id}, ${uid}, ${type}, ${f.overallRating}, ${f.expectationLevel}, ${f.easeOfUse}, ${f.helpfulness}, ${f.recommendation},
      ${f.favouriteFeatures}, ${f.improvementSuggestions}, ${f.requestedFeatures}, ${JSON.stringify(f.categoryResponses)}::jsonb, ${f.additionalComments})
    ON CONFLICT DO NOTHING RETURNING id), done AS (
    INSERT INTO feedback_engagement (user_id, submitted_at) SELECT ${uid}, now() FROM saved
    ON CONFLICT (user_id) DO UPDATE SET submitted_at = COALESCE(feedback_engagement.submitted_at, now()), updated_at = now())
    SELECT id FROM saved`;
  return row ? id : null;
}

export async function markResultAsked(uid: string): Promise<void> {
  await db()`UPDATE app_users SET result_prompted_at = now() WHERE id = ${uid}`;
}

/** Only for the caller's own check. Answering again updates the answer. */
export async function saveResultFeedback(uid: string, verificationId: string, helpful: boolean, comment: string | null): Promise<boolean> {
  const rows = await db()`
    INSERT INTO result_feedback (user_id, verification_id, helpful, comment)
    SELECT ${uid}, v.id, ${helpful}, ${comment}::text FROM verifications v WHERE v.id = ${verificationId} AND v.owner_id = ${uid}
    ON CONFLICT (verification_id, user_id) DO UPDATE SET helpful = EXCLUDED.helpful, comment = COALESCE(EXCLUDED.comment, result_feedback.comment)
    RETURNING 1`;
  return rows.length > 0;
}

// ─── Administration ─────────────────────────────────────────────────────────

export interface FeedbackFilter { type: string | null; ratings: number[]; from: string | null; to: string | null; like: string | null; status: string | null }

export function feedbackOut(r: Row): FeedbackRow & { id: string; status: string; email: string | null } {
  return {
    id: String(r.id), status: String(r.status), email: (r.email as string | null) ?? null,
    accountType: r.account_type as AccountType, overallRating: Number(r.overall_rating),
    expectationLevel: (r.expectation_level as string | null) ?? null, easeOfUse: (r.ease_of_use as string | null) ?? null,
    helpfulness: (r.helpfulness as string | null) ?? null, recommendation: (r.recommendation as string | null) ?? null,
    favouriteFeatures: (r.favourite_features as string | null) ?? null, improvementSuggestions: (r.improvement_suggestions as string | null) ?? null,
    requestedFeatures: (r.requested_features as string | null) ?? null, additionalComments: (r.additional_comments as string | null) ?? null,
    categoryResponses: (r.category_responses as FeedbackInput['categoryResponses']) ?? {}, createdAtIso: iso(r.created_at),
  };
}

export async function listFeedback(f: FeedbackFilter, limit: number, offset: number): Promise<{ rows: Row[]; total: number }> {
  const rows = await db()`
    SELECT e.*, u.email, count(*) OVER() AS total FROM experience_feedback e LEFT JOIN app_users u ON u.id = e.user_id
    WHERE (${f.type}::text IS NULL OR e.account_type = ${f.type}) AND e.overall_rating = ANY(${f.ratings}::int[])
      AND (${f.status}::text IS NULL OR e.status = ${f.status})
      AND (${f.from}::date IS NULL OR e.created_at >= ${f.from}::date) AND (${f.to}::date IS NULL OR e.created_at < ${f.to}::date + 1)
      AND (${f.like}::text IS NULL OR lower(concat_ws(' ', e.favourite_features, e.improvement_suggestions, e.requested_features, e.additional_comments, e.category_responses::text)) LIKE ${f.like})
    ORDER BY e.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return { rows, total: rows.length ? Number(rows[0].total) : 0 };
}

export async function resultFeedback(from: string | null, to: string | null) {
  const sql = db();
  const [[n], comments] = await Promise.all([
    sql`SELECT count(*) FILTER (WHERE helpful)::int AS yes, count(*) FILTER (WHERE NOT helpful)::int AS no FROM result_feedback
        WHERE (${from}::date IS NULL OR created_at >= ${from}::date) AND (${to}::date IS NULL OR created_at < ${to}::date + 1)`,
    sql`SELECT f.helpful, f.comment, f.created_at, v.type FROM result_feedback f JOIN verifications v ON v.id = f.verification_id
        WHERE f.comment IS NOT NULL AND (${from}::date IS NULL OR f.created_at >= ${from}::date) AND (${to}::date IS NULL OR f.created_at < ${to}::date + 1)
        ORDER BY f.created_at DESC LIMIT 20`,
  ]);
  return { yes: Number(n.yes), no: Number(n.no), comments: comments.map((c) => ({ helpful: c.helpful === true, comment: String(c.comment), type: String(c.type), createdAtIso: iso(c.created_at) })) };
}
