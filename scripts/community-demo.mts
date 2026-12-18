/**
 * Hackathon demo data for the Community Scam Reporting Network.
 *
 * Creates three FICTIONAL reporter accounts (emails on the reserved
 * .invalid domain; they cannot sign in) and a few reports from them, so a
 * moderator can show grouping, corroboration, approval and confirmation
 * without reviewing their own report. Everything is labelled [DEMO].
 *
 *   npx tsx scripts/community-demo.mts seed   --confirm-host=<db host>
 *   npx tsx scripts/community-demo.mts unseed --confirm-host=<db host>
 *
 * Uses DATABASE_URL from .env. Run it against the hackathon Neon branch only:
 * the command refuses to run unless --confirm-host matches the database host.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { normaliseIndicator, type IndicatorKind } from '../src/server/community/indicators.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set.');
const host = new URL(url).hostname;
const confirm = process.argv.find((a) => a.startsWith('--confirm-host='))?.split('=')[1];
if (confirm !== host) {
  console.error(`Refusing to run. DATABASE_URL points at ${host}.\nIf that is the hackathon branch, re-run with --confirm-host=${host}`);
  process.exit(1);
}
const sql = neon(url);
const hex = (n: number) => crypto.randomBytes(n).toString('hex');

const REPORTERS = [1, 2, 3].map((i) => ({ id: `demo_reporter_${i}`, email: `demo-reporter-${i}@chekueit-demo.invalid`, name: `[DEMO] Reporter ${i}` }));

const REPORTS: Array<{ by: number; category: string; kind: IndicatorKind; subject: string; description: string; visibility: 'public' | 'private' }> = [
  { by: 0, category: 'fake_website', kind: 'url', subject: 'https://gtbank-verify.com/login', description: '[DEMO] SMS said my GTBank account was restricted and linked to this page asking for my internet banking password and OTP.', visibility: 'public' },
  { by: 1, category: 'suspicious_url', kind: 'url', subject: 'http://www.gtbank-verify.com/login/', description: '[DEMO] Same "account blocked" message on WhatsApp with this link. The page copied the GTBank logo.', visibility: 'public' },
  { by: 2, category: 'fake_website', kind: 'url', subject: 'gtbank-verify.com/login?ref=sms', description: '[DEMO] Received this in a text. It asked for my BVN and card PIN.', visibility: 'private' },
  { by: 0, category: 'phone_number', kind: 'phone', subject: '0809 000 0001', description: '[DEMO] Caller said they were from my bank\'s fraud desk and asked me to read out the OTP sent to my phone.', visibility: 'public' },
  { by: 1, category: 'fake_job', kind: 'email', subject: 'hr.recruitment.kobokash@gmail.com', description: '[DEMO] Offered a remote job and asked for a ₦15,000 "training fee" before onboarding.', visibility: 'public' },
];

async function seed() {
  for (const r of REPORTERS) {
    await sql`INSERT INTO app_users (id, email, display_name, role, account_type, onboarding_completed_at)
              VALUES (${r.id}, ${r.email}, ${r.name}, 'user', 'personal', now()) ON CONFLICT (id) DO NOTHING`;
  }
  const touched = new Set<string>();
  for (const rep of REPORTS) {
    const ind = normaliseIndicator(rep.kind, rep.subject);
    const [i] = await sql`
      INSERT INTO community_indicators (id, kind, value_normalized, value_hash, top_category)
      VALUES (${`cin_${hex(10)}`}, ${ind.kind}, ${ind.normalized}, ${ind.hash}, ${rep.category})
      ON CONFLICT (kind, value_hash) DO UPDATE SET last_reported_at = now() RETURNING id`;
    await sql`
      INSERT INTO community_reports (id, reporter_id, category, indicator_id, subject_kind, subject_value, description, visibility)
      VALUES (${`crp_${hex(10)}`}, ${REPORTERS[rep.by].id}, ${rep.category}, ${i.id}, ${ind.kind}, ${rep.subject}, ${rep.description}, ${rep.visibility})`;
    touched.add(String(i.id));
  }
  for (const id of touched) {
    await sql`
      UPDATE community_indicators i SET report_count = s.reports, distinct_reporters = s.reporters,
        status = CASE WHEN i.status = 'unreviewed' AND s.reporters >= 3 THEN 'corroborated' ELSE i.status END
      FROM (SELECT count(*)::int AS reports, count(DISTINCT reporter_id)::int AS reporters FROM community_reports
            WHERE indicator_id = ${id} AND status NOT IN ('rejected', 'duplicate')) s
      WHERE i.id = ${id}`;
  }
  const rows = await sql`SELECT kind, value_normalized, status, report_count, distinct_reporters FROM community_indicators WHERE id = ANY(${[...touched]})`;
  console.table(rows);
}

async function unseed() {
  const ids = REPORTERS.map((r) => r.id);
  const inds = await sql`SELECT DISTINCT indicator_id FROM community_reports WHERE reporter_id = ANY(${ids}) AND indicator_id IS NOT NULL`;
  await sql`DELETE FROM community_reports WHERE reporter_id = ANY(${ids})`;
  // Remove indicators no real report points at any more.
  await sql`DELETE FROM community_indicators i WHERE i.id = ANY(${inds.map((r) => r.indicator_id)})
            AND NOT EXISTS (SELECT 1 FROM community_reports r WHERE r.indicator_id = i.id)`;
  await sql`DELETE FROM community_reporter_bans WHERE user_id = ANY(${ids})`;
  await sql`DELETE FROM app_users u WHERE u.id = ANY(${ids})
            AND NOT EXISTS (SELECT 1 FROM admin_audit_logs a WHERE a.target_id = u.id)`;
  console.log('Demo community data removed (demo users referenced by the audit trail are kept, as that log is append-only).');
}

const cmd = process.argv[2];
if (cmd === 'seed') await seed();
else if (cmd === 'unseed') await unseed();
else console.log('Usage: seed | unseed  --confirm-host=<db host>');
