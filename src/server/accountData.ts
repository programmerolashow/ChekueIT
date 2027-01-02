/**
 * A person's own data: download it, or delete the account.
 *
 * Deleting removes everything personal and keeps only what others or the law
 * need: payments and invoices, the records of an organisation they worked in,
 * and the web address or number in a scam report (without the reporter's words
 * or screenshots). Those rows still point at the account, so its row stays as an
 * empty shell: no name, email, phone or country, and it can never be used again.
 */
import { db } from './db.ts';

/** ".invalid" can never be a real address, so this marks a deleted account and nothing else. */
const DELETED_DOMAIN = '@deleted.invalid';
export const DELETED_LIKE = `%${DELETED_DOMAIN}`;
export const isDeletedEmail = (email: unknown) => typeof email === 'string' && email.endsWith(DELETED_DOMAIN);

/** Never leaves the server, whatever table it is in: secrets, internal storage paths, staff notes, legal holds and what a payment cost us. */
const PRIVATE_COLUMN = /(_hash|_enc|_encrypted|_token|^token|secret\w*|storage_key|customer_code|moderator_note|review_note|reviewed_by|granted_by|created_by|developer_enabled_by|evidence_files|phone_google_id|dedupe_key|provider_id|legal_hold_at|fee_kobo|fee_checked_at)$/;
const KEEP = new Set(['sha256_hash']);

const own = (table: string, column: string, order = 'created_at') => `SELECT * FROM ${table} WHERE ${column} = $1 ORDER BY ${order}`;
/** Section name → its query. $1 is always the caller's id. */
export const SECTIONS: Array<[string, string]> = [
  ['account', 'SELECT * FROM app_users WHERE id = $1'],
  ['developer_profile', own('developer_profiles', 'user_id')],
  ['developer_identities', own('developer_identities', 'user_id')],
  ['developer_verification', own('developer_verifications', 'user_id')],
  ['developer_verification_history', own('developer_verification_events', 'user_id')],
  ['organisations', 'SELECT o.id, o.name, o.official_domain, m.member_role, m.added_at FROM organization_members m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY m.added_at'],
  ['organisation_applications', own('organization_applications', 'user_id')],
  ['organisation_application_files', 'SELECT d.application_id, d.kind, d.name, d.mime, d.size, d.created_at FROM organization_application_documents d JOIN organization_applications a ON a.id = d.application_id WHERE a.user_id = $1 ORDER BY d.created_at'],
  ['organisation_application_history', 'SELECT e.application_id, e.status, e.by_admin, e.message, e.created_at FROM organization_application_events e JOIN organization_applications a ON a.id = e.application_id WHERE a.user_id = $1 ORDER BY e.id'],
  ['organisation_representative', own('organization_representatives', 'user_id', 'updated_at')],
  ['organisation_review_replies', 'SELECT org_id, message, created_at FROM organization_review_replies WHERE author_id = $1 ORDER BY id'],
  ['organisation_invitations_received', 'SELECT org_id, email, member_role, status, created_at, expires_at, responded_at FROM organization_invites WHERE lower(email) = (SELECT lower(email) FROM app_users WHERE id = $1) ORDER BY created_at'],
  ['organisation_invitations_sent', 'SELECT org_id, email, member_role, status, created_at, expires_at, responded_at FROM organization_invites WHERE invited_by = $1 ORDER BY created_at'],
  ['organisation_qr_codes', 'SELECT org_id, kind, reference, created_at, withdrawn_at, CASE WHEN withdrawn_by = $1 THEN withdraw_reason END AS withdraw_reason FROM organization_qr_codes WHERE created_by = $1 OR withdrawn_by = $1 ORDER BY created_at'],
  ['organisation_transfers', 'SELECT org_id, CASE WHEN from_user = $1 THEN \'offered\' ELSE \'received\' END AS side, status, created_at, expires_at, responded_at FROM organization_transfers WHERE from_user = $1 OR to_user = $1 ORDER BY created_at'],
  ['link_batches', own('link_batches', 'created_by')],
  ['shared_links', 'SELECT s.id, s.reference_id, s.type, s.subject_title, s.created_at FROM shared_reports s JOIN verifications v ON v.reference_id = s.reference_id WHERE v.owner_id = $1 ORDER BY s.created_at'],
  ['agreement_analyses', own('agreement_analyses', 'owner_id')],
  ['security_checks', own('security_assessments', 'user_id')],
  ['sentry_messages', 'SELECT m.conversation_id, m.role, m.content, m.tool_results, m.created_at FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id WHERE c.user_id = $1 ORDER BY m.created_at'],
  ['community_reports', own('community_reports', 'reporter_id')],
  ['community_reporting_stopped', 'SELECT reason, created_at FROM community_reporter_bans WHERE user_id = $1'],
  ['result_feedback', own('result_feedback', 'user_id')],
  ['product_feedback', own('experience_feedback', 'user_id')],
  ['feedback_reminders', own('feedback_engagement', 'user_id')],
  ['support_requests', own('feedback', 'submitter_id')],
  // Named columns only: staff notes, assignments and escalations are not the person's data to download.
  ['complaints', 'SELECT id, reference, category, feature, subject, description, device, priority, status, created_at, resolved_at, closed_at FROM complaints WHERE user_id = $1 ORDER BY created_at'],
  ['complaint_messages', 'SELECT c.reference, m.from_staff, m.body, m.created_at FROM complaint_messages m JOIN complaints c ON c.id = m.complaint_id WHERE c.user_id = $1 ORDER BY m.id'],
  ['complaint_files', 'SELECT c.reference, a.name, a.mime, a.size, a.from_staff, a.created_at FROM complaint_attachments a JOIN complaints c ON c.id = a.complaint_id WHERE c.user_id = $1 AND a.customer_can_see ORDER BY a.created_at'],
  ['notifications', own('notifications', 'user_id')],
  ['subscription', own('subscriptions', 'user_id')],
  ['paddle_subscriptions', own('paddle_subscriptions', 'user_id')],
  ['payments', own('payments', 'user_id')],
  ['billing_details', own('billing_details', 'user_id', 'updated_at')],
  ['invoices', own('invoices', 'user_id', 'issued_at')],
  ['usage_totals', "SELECT subject, period, used, updated_at FROM usage_counters WHERE subject IN ('user:' || $1, 'sentry:' || $1, 'guard:' || $1) ORDER BY period, subject"],
  ['api_account', own('api_accounts', 'user_id', 'updated_at')],
  ['developer_alert_settings', own('developer_alert_prefs', 'user_id', 'updated_at')],
  ['developer_alerts_sent', own('developer_alert_log', 'user_id')],
  ['api_keys', own('api_keys', 'owner_id')],
  ['api_key_countries', 'SELECT p.key_id, p.country, p.requests, p.last_ip, p.first_seen_at, p.last_seen_at FROM api_key_places p JOIN api_keys k ON k.id = p.key_id WHERE k.owner_id = $1 ORDER BY p.first_seen_at'],
  ['api_terms_accepted', own('api_terms_acceptances', 'user_id', 'accepted_at')],
  ['webhook_endpoints', own('webhook_endpoints', 'owner_id')],
  ['browser_guard_devices', own('extension_devices', 'user_id')],
  ['emails_sent', own('email_log', 'user_id')],
  ['activity', own('audit_logs', 'actor_id')],
];
/** Rows that can be large, read a page at a time: section, table, the column that names the person. */
export const PAGED: Array<[string, string, string]> = [
  ['checks', 'verifications', 'owner_id'],
  ['api_checks', 'api_verifications', 'owner_id'],
  ['api_requests', 'api_requests', 'owner_id'],
  ['webhook_deliveries', 'webhook_deliveries', 'owner_id'],
  ['usage', 'usage_events', 'user_id'],
];
const PAGE = 100;

const clean = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([k]) => KEEP.has(k) || !PRIVATE_COLUMN.test(k)));

/** The download, piece by piece, so a long history never has to fit in memory. */
export async function* exportAccount(uid: string): AsyncGenerator<string> {
  const sql = db();
  yield `{\n"about": ${JSON.stringify('Everything ChekueIT holds about this account. Times are in UTC. Passwords, keys and secrets are left out.')},\n"created_at": ${JSON.stringify(new Date().toISOString())}`;
  for (const [name, query] of SECTIONS) {
    const rows = await sql.query(query, [uid]);
    yield `,\n${JSON.stringify(name)}: ${JSON.stringify(rows.map(clean), null, 1)}`;
  }
  for (const [name, table, column] of PAGED) {
    yield `,\n${JSON.stringify(name)}: [`;
    let after = '';
    for (let first = true; ; ) {
      const rows = await sql.query(`SELECT * FROM ${table} WHERE ${column} = $1 AND id > $2 ORDER BY id LIMIT ${PAGE}`, [uid, after]);
      for (const r of rows) {
        yield `${first ? '' : ','}\n${JSON.stringify(clean(r))}`;
        first = false;
      }
      if (rows.length < PAGE) break;
      after = String(rows[rows.length - 1]!.id);
    }
    yield ']';
  }
  yield '\n}\n';
}

/** Why this account cannot be deleted by its owner right now, or null. */
export async function deletionBlocker(uid: string): Promise<{ code: string; message: string } | null> {
  const [r] = await db()`
    SELECT EXISTS (SELECT 1 FROM admin_roles WHERE user_id = ${uid}) AS staff,
           EXISTS (SELECT 1 FROM organizations WHERE owner_id = ${uid}) AS owner,
           EXISTS (SELECT 1 FROM payments WHERE user_id = ${uid} AND status = 'pending' AND created_at > now() - interval '1 hour') AS paying`;
  if (r!.staff) return { code: 'staff_account', message: 'This account has an administrator role. Ask a Super Admin to remove the role first.' };
  if (r!.owner) return { code: 'owns_organisation', message: 'You own an organisation on ChekueIT. Contact support to close it or move it to someone else, then delete your account.' };
  if (r!.paying) return { code: 'payment_in_progress', message: 'You started a payment less than an hour ago. Wait until it has finished, then try again.' };
  return null;
}

/** Private files to remove: report screenshots, application documents and complaint files. */
export async function accountFiles(uid: string): Promise<string[]> {
  const rows = await db()`
    SELECT f->>'key' AS key FROM community_reports, jsonb_array_elements(evidence_files) f WHERE reporter_id = ${uid}
    UNION ALL
    SELECT d.storage_key FROM organization_application_documents d JOIN organization_applications a ON a.id = d.application_id WHERE a.user_id = ${uid}
    UNION ALL
    SELECT f.storage_key FROM complaint_attachments f JOIN complaints c ON c.id = f.complaint_id WHERE c.user_id = ${uid}`;
  return rows.map((r) => String(r.key)).filter((k) => k && k !== 'null');
}

/** All or nothing. Call deletionBlocker and remove accountFiles first. */
export async function deleteAccount(uid: string, email: string): Promise<void> {
  const sql = db();
  const shell = `${uid}${DELETED_DOMAIN}`;
  await sql.transaction([
    // Links the person shared stop working too.
    sql`DELETE FROM shared_reports WHERE reference_id IN (SELECT reference_id FROM verifications WHERE owner_id = ${uid} AND org_id IS NULL)`,
    sql`DELETE FROM result_feedback WHERE user_id = ${uid}`,
    sql`DELETE FROM verifications WHERE owner_id = ${uid} AND org_id IS NULL`,
    sql`DELETE FROM agreement_analyses WHERE owner_id = ${uid}`,
    sql`DELETE FROM security_assessments WHERE user_id = ${uid}`,
    sql`DELETE FROM assistant_conversations WHERE user_id = ${uid}`,
    sql`UPDATE community_reports SET evidence_text = NULL, evidence_files = '[]'::jsonb, updated_at = now(),
          description = 'The person who sent this report deleted their account.' WHERE reporter_id = ${uid}`,
    // With their messages, files, staff notes and history.
    sql`DELETE FROM complaints WHERE user_id = ${uid}`,
    sql`DELETE FROM notifications WHERE user_id = ${uid}`,
    sql`DELETE FROM feedback WHERE submitter_id = ${uid}`,
    sql`DELETE FROM experience_feedback WHERE user_id = ${uid}`,
    sql`DELETE FROM feedback_engagement WHERE user_id = ${uid}`,
    // Developer tools: keys and webhooks stop at once.
    sql`DELETE FROM api_idempotency WHERE key_id IN (SELECT id FROM api_keys WHERE owner_id = ${uid})`,
    sql`DELETE FROM api_verifications WHERE owner_id = ${uid}`,
    // A legal hold keeps the log until staff lift it, which then deletes it.
    sql`DELETE FROM api_requests WHERE owner_id = ${uid} AND NOT EXISTS (SELECT 1 FROM app_users WHERE id = ${uid} AND legal_hold_at IS NOT NULL)`,
    sql`DELETE FROM webhook_endpoints WHERE owner_id = ${uid}`,
    sql`DELETE FROM api_keys WHERE owner_id = ${uid}`,
    sql`DELETE FROM api_accounts WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_alert_log WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_alert_prefs WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_profiles WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_identities WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_verifications WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_verification_events WHERE user_id = ${uid}`,
    sql`DELETE FROM developer_oauth_states WHERE user_id = ${uid}`,
    sql`DELETE FROM api_terms_acceptances WHERE user_id = ${uid}`,
    sql`DELETE FROM extension_devices WHERE user_id = ${uid}`,
    sql`DELETE FROM extension_link_codes WHERE user_id = ${uid}`,
    // Organisations they belonged to or applied for.
    sql`DELETE FROM organization_applications WHERE user_id = ${uid}`,
    sql`DELETE FROM organization_representatives WHERE user_id = ${uid}`,
    sql`DELETE FROM organization_transfers WHERE from_user = ${uid} OR to_user = ${uid}`,
    sql`DELETE FROM organization_members WHERE user_id = ${uid}`,
    // Invitations to them and from them: those name other people, who never had a say in it.
    sql`DELETE FROM email_log WHERE dedupe_key IN (SELECT 'org_invite:' || id FROM organization_invites WHERE invited_by = ${uid})`,
    sql`DELETE FROM organization_invites WHERE lower(email) = ${email.toLowerCase()} OR invited_by = ${uid}`,
    sql`UPDATE audit_logs SET details = regexp_replace(details, '[^[:space:]]+@[^[:space:]]+', '[removed]', 'g') WHERE actor_id = ${uid} AND org_id IS NOT NULL AND action = 'ORG_MEMBER_INVITED'`,
    // An organisation's activity can name them too, in what others did.
    sql`UPDATE audit_logs SET details = replace(replace(details, ${email}, '[removed]'), ${email.toLowerCase()}, '[removed]') WHERE strpos(lower(details), ${email.toLowerCase()}) > 0`,
    // The saved card goes with the subscription, so nothing can be charged again. Payments and invoices stay.
    sql`DELETE FROM subscriptions WHERE user_id = ${uid}`,
    sql`DELETE FROM billing_details WHERE user_id = ${uid}`,
    sql`DELETE FROM usage_events WHERE user_id = ${uid}`,
    sql`DELETE FROM usage_counters WHERE subject = ANY(${['user', 'sentry', 'guard'].map((k) => `${k}:${uid}`)}::text[])`,
    // Invitations are emailed to an address, not to an account.
    sql`DELETE FROM email_log WHERE user_id = ${uid} OR lower(to_email) = ${email.toLowerCase()}`,
    sql`DELETE FROM audit_logs WHERE actor_id = ${uid} AND org_id IS NULL`,
    sql`UPDATE audit_logs SET actor_email = ${shell} WHERE actor_id = ${uid}`,
    sql`UPDATE app_users SET email = ${shell}, display_name = 'Deleted account', role = 'user', org_id = NULL, status = 'suspended',
          suspended_reason = 'Deleted by its owner', first_name = NULL, last_name = NULL, phone = NULL, phone_source = NULL,
          phone_google_id = NULL, phone_linked_at = NULL, country = NULL, region = NULL, timezone = NULL, preferred_currency = NULL,
          preferred_language = 'en', language_updated_at = NULL, developer_enabled = false, security_reminders = false,
          last_seen_at = NULL, updated_at = now() WHERE id = ${uid}`,
    // The sign-in itself, with its sessions and Google link.
    sql`DELETE FROM neon_auth."user" WHERE id::text = ${uid}`,
  ]);
}
