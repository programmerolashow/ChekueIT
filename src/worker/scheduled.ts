/**
 * Cron trigger (every minute, see wrangler.jsonc):
 * - delivers due webhook retries;
 * - runs queued async document jobs and fails jobs stuck past their timeout;
 * - every 15 minutes, records service health for /status and tells administrators about problems;
 * - prunes expired idempotency keys, old health rows and remembered website checks;
 * - hourly, deletes reports past their owner's retention period, after a week's notice;
 * - hourly, reminds people who asked to repeat their security checks;
 * - hourly, closes complaints resolved long enough ago and reminds support of ones left waiting;
 * - every 5 minutes, runs the billing cycle (renewals, cancellations, expiries);
 * - every 5 minutes, checks whether exchange rates or regional prices are due (once a day).
 */
import { db, isDbConfigured } from '../server/db.ts';
import { runComplaintTimers } from '../server/complaints.ts';
import { recordServiceHealth } from '../server/serviceHealth.ts';
import { recordAppError, runOpsAlerts } from '../server/opsAlerts.ts';
import { deleteExpiredReports, deleteOldRequestLogs, warnBeforeDeletion } from '../server/retention.ts';
import { remindSecurityChecks } from '../server/security/store.ts';
import { processDueDeliveries } from '../server/webhooks.ts';
import { failTimedOutJobs, processQueuedJobs } from './publicApi.ts';
import { runPricing } from '../server/billing/pricing.ts';
import { runBillingCycle } from '../server/billing/service.ts';

export async function runScheduledMaintenance(now = new Date()): Promise<void> {
  if (!isDbConfigured()) return;
  const sql = db();
  const tasks: Promise<unknown>[] = [
    processDueDeliveries(),
    processQueuedJobs(),
    failTimedOutJobs(),
  ];
  // Every 15 min: probes count against provider free tiers (VirusTotal: 500/day).
  if (now.getUTCMinutes() % 15 === 0) tasks.push(recordServiceHealth().then(runOpsAlerts));
  if (now.getUTCMinutes() % 5 === 0) {
    tasks.push(
      runBillingCycle().then((counts) => {
        if (Object.keys(counts).length) console.log('[cron] billing:', JSON.stringify(counts));
      })
    );
    tasks.push(
      runPricing(now).then((did) => {
        if (did.length) console.log('[cron] regional prices:', did.join(', '));
      })
    );
  }
  if (now.getUTCMinutes() === 0) {
    // Files are deleted when a job starts or times out; this catches anything left behind.
    tasks.push(sql`DELETE FROM api_job_inputs i USING api_verifications v WHERE v.id = i.verification_id AND v.status <> 'queued'`);
    tasks.push(sql`DELETE FROM api_idempotency WHERE created_at < now() - interval '24 hours'`);
    tasks.push(sql`DELETE FROM service_checks WHERE checked_at < now() - interval '90 days'`);
    tasks.push(sql`DELETE FROM developer_oauth_states WHERE expires_at < now()`);
    tasks.push(sql`DELETE FROM site_scans WHERE expires_at < now()`);
    tasks.push(warnBeforeDeletion());
    tasks.push(
      deleteOldRequestLogs().then((n) => {
        if (n) console.log('[cron] request log entries deleted:', n);
      })
    );
    tasks.push(remindSecurityChecks());
    tasks.push(
      runComplaintTimers().then((n) => {
        if (n.closed) console.log('[cron] complaints:', JSON.stringify(n));
      })
    );
    tasks.push(
      deleteExpiredReports().then((n) => {
        if (n.reports || n.agreements || n.security) console.log('[cron] retention:', JSON.stringify(n));
      })
    );
  }
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status !== 'rejected') continue;
    console.error('[cron] task failed:', r.reason);
    await recordAppError(); // a job that fails every minute raises the alert about errors
  }
}
