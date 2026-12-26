/**
 * Decides when to ask for feedback: after a person has finished work with
 * enough different features. Usage is read from records the server already
 * keeps when something succeeds, so past activity counts, repeats don't, and a
 * browser can't claim usage. Found features are kept, because old checks can
 * be deleted. Only an action that leaves no record of its own calls
 * recordFeature().
 */
import { db } from './db.ts';
import { getSettings, reminderHours } from './settings.ts';

export const FEATURES = [
  'link_check', 'qr_check', 'document_check', 'certificate_check', 'identity_check', 'sentry', 'agreement', 'community_report', 'browser_guard', 'security_check',
  'api_key', 'api_request', 'webhook', 'bulk_check', 'issued_document', 'issuer_profile', 'signing_key',
] as const;
export type Feature = (typeof FEATURES)[number];
export interface PromptRules { needed: number; hours: number[] }

/** Highest value the setting allows; nothing more needs to be found after this. */
const MAX_NEEDED = 3;

async function rulesFromSettings(): Promise<PromptRules> {
  const s = await getSettings();
  return { needed: s.feedback_prompt_features, hours: reminderHours(s.feedback_reminder_hours) };
}

export async function recordFeature(uid: string, feature: Feature): Promise<void> {
  await db()`
    INSERT INTO feedback_engagement (user_id, features) SELECT id, ARRAY[${feature}::text] FROM app_users WHERE id = ${uid}
    ON CONFLICT (user_id) DO UPDATE SET features = array_append(feedback_engagement.features, ${feature}::text), updated_at = now()
    WHERE NOT feedback_engagement.features @> ARRAY[${feature}::text]`;
}

/** Adds newly used features and returns whether to ask now. */
export async function shouldAsk(uid: string, rules?: PromptRules): Promise<boolean> {
  const { needed } = rules ?? (await rulesFromSettings());
  const sql = db();
  const [known] = await sql`SELECT cardinality(features) AS n, submitted_at FROM feedback_engagement WHERE user_id = ${uid}`;
  if (known?.submitted_at) return false;
  const find = sql`
    WITH used AS (
      SELECT array_remove(ARRAY[
        -- Links checked as part of a batch count as bulk checking only.
        CASE WHEN EXISTS (SELECT 1 FROM verifications v WHERE v.owner_id = ${uid} AND v.type = 'url' AND v.verification_status <> 'ANALYSIS FAILED'
          AND NOT EXISTS (SELECT 1 FROM link_batches b JOIN link_batch_items i ON i.batch_id = b.id WHERE b.created_by = ${uid} AND i.verification_id = v.id)) THEN 'link_check' END,
        CASE WHEN EXISTS (SELECT 1 FROM verifications WHERE owner_id = ${uid} AND type = 'qr' AND verification_status <> 'ANALYSIS FAILED') THEN 'qr_check' END,
        -- A document an issuer vouched for is a certificate check, not both.
        CASE WHEN EXISTS (SELECT 1 FROM verifications WHERE owner_id = ${uid} AND type = 'document' AND verification_status <> 'ANALYSIS FAILED'
          AND COALESCE(report_payload->'issuerVerification'->>'result', '') NOT IN ('issuer_confirmed', 'signature_valid')) THEN 'document_check' END,
        CASE WHEN EXISTS (SELECT 1 FROM verifications WHERE owner_id = ${uid} AND type = 'document' AND verification_status <> 'ANALYSIS FAILED'
          AND report_payload->'issuerVerification'->>'result' IN ('issuer_confirmed', 'signature_valid')) THEN 'certificate_check' END,
        -- A real conversation: Sentry ran a check, or the person wrote back.
        CASE WHEN EXISTS (SELECT 1 FROM assistant_conversations c JOIN assistant_messages m ON m.conversation_id = c.id WHERE c.user_id = ${uid}
          GROUP BY c.id HAVING count(*) FILTER (WHERE m.role = 'user') >= 2 OR bool_or(m.tool_results @> '[{"ok": true}]'::jsonb)) THEN 'sentry' END,
        CASE WHEN EXISTS (SELECT 1 FROM agreement_analyses WHERE owner_id = ${uid}) THEN 'agreement' END,
        CASE WHEN EXISTS (SELECT 1 FROM community_reports WHERE reporter_id = ${uid}) THEN 'community_report' END,
        CASE WHEN EXISTS (SELECT 1 FROM extension_devices WHERE user_id = ${uid} AND last_used_at IS NOT NULL) THEN 'browser_guard' END,
        CASE WHEN EXISTS (SELECT 1 FROM api_keys WHERE owner_id = ${uid}) THEN 'api_key' END,
        CASE WHEN EXISTS (SELECT 1 FROM api_requests WHERE owner_id = ${uid} AND status_code BETWEEN 200 AND 299) THEN 'api_request' END,
        CASE WHEN EXISTS (SELECT 1 FROM webhook_deliveries WHERE owner_id = ${uid} AND status = 'succeeded') THEN 'webhook' END,
        CASE WHEN EXISTS (SELECT 1 FROM link_batches b JOIN link_batch_items i ON i.batch_id = b.id WHERE b.created_by = ${uid} AND i.status = 'done') THEN 'bulk_check' END,
        CASE WHEN EXISTS (SELECT 1 FROM authoritative_records WHERE created_by = ${uid}) THEN 'issued_document' END,
        CASE WHEN EXISTS (SELECT 1 FROM issuer_profiles WHERE created_by = ${uid}) THEN 'issuer_profile' END,
        CASE WHEN EXISTS (SELECT 1 FROM issuer_signing_keys WHERE created_by = ${uid}) THEN 'signing_key' END
      ], NULL)::text[] AS features
    )
    INSERT INTO feedback_engagement (user_id, features) SELECT ${uid}, features FROM used
    ON CONFLICT (user_id) DO UPDATE SET updated_at = now(),
      features = ARRAY(SELECT DISTINCT x FROM unnest(feedback_engagement.features || EXCLUDED.features) x ORDER BY x)`;
  if (Number(known?.n ?? 0) < MAX_NEEDED) await find;
  const [row] = await sql`
    UPDATE feedback_engagement SET first_eligible_at = CASE WHEN cardinality(features) >= ${needed} THEN COALESCE(first_eligible_at, now()) ELSE first_eligible_at END
    WHERE user_id = ${uid}
    RETURNING submitted_at IS NULL AND cardinality(features) >= ${needed} AND COALESCE(next_reminder_at, '-infinity') <= now() AS ask`;
  return row?.ask === true;
}

/**
 * Claims the right to show the question. Of two tabs or devices asking at once
 * only one gets true. The reminder is set here too, so leaving without an
 * answer also waits.
 */
export async function claimPrompt(uid: string, rules?: PromptRules): Promise<boolean> {
  const { needed, hours } = rules ?? (await rulesFromSettings());
  const rows = await db()`
    UPDATE feedback_engagement SET last_shown_at = now(), shown_count = shown_count + 1, updated_at = now(),
      next_reminder_at = now() + make_interval(hours => (${hours}::int[])[LEAST(dismissal_count + 1, ${hours.length}::int)])
    WHERE user_id = ${uid} AND submitted_at IS NULL AND cardinality(features) >= ${needed} AND COALESCE(next_reminder_at, '-infinity') <= now()
    RETURNING 1`;
  return rows.length > 0;
}

/** "Not Now". Counted once per showing, however often it is sent. */
export async function dismissPrompt(uid: string, rules?: PromptRules): Promise<void> {
  const { hours } = rules ?? (await rulesFromSettings());
  await db()`
    UPDATE feedback_engagement SET dismissal_count = dismissal_count + 1, last_dismissed_at = now(), updated_at = now(),
      next_reminder_at = now() + make_interval(hours => (${hours}::int[])[LEAST(dismissal_count + 1, ${hours.length}::int)])
    WHERE user_id = ${uid} AND submitted_at IS NULL AND last_shown_at IS NOT NULL AND COALESCE(last_dismissed_at, '-infinity') < last_shown_at`;
}

/** Totals only, for administrators. */
export async function promptStats() {
  const rows = await db()`
    SELECT COALESCE(u.account_type, CASE WHEN u.role = 'business' THEN 'business' ELSE 'personal' END) AS type,
      count(*) FILTER (WHERE e.first_eligible_at IS NOT NULL)::int AS eligible,
      sum(e.shown_count)::int AS displays,
      count(*) FILTER (WHERE e.shown_count > 0)::int AS shown,
      count(*) FILTER (WHERE e.dismissal_count > 0)::int AS dismissed,
      count(*) FILTER (WHERE e.shown_count > 0 AND e.submitted_at IS NOT NULL)::int AS submitted,
      count(*) FILTER (WHERE e.submitted_at >= e.first_eligible_at)::int AS timed,
      COALESCE(sum(extract(epoch FROM e.submitted_at - e.first_eligible_at)) FILTER (WHERE e.submitted_at >= e.first_eligible_at), 0)::float AS seconds
    FROM feedback_engagement e JOIN app_users u ON u.id = e.user_id GROUP BY 1`;
  const sum = (k: string) => rows.reduce((n, r) => n + Number(r[k]), 0);
  const timed = sum('timed');
  return {
    eligible: sum('eligible'), displays: sum('displays'), shown: sum('shown'), dismissed: sum('dismissed'), submitted: sum('submitted'),
    averageHours: timed ? Math.round((sum('seconds') / timed / 3600) * 10) / 10 : null,
    byType: rows.map((r) => ({ accountType: String(r.type), eligible: Number(r.eligible), shown: Number(r.shown), submitted: Number(r.submitted) })),
  };
}
