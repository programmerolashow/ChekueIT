/**
 * Plan administration: validation for creating and editing rows in api_plans.
 * A plan sets both the in-app check limit and the developer API limits, so
 * billing can attach a price to one row later.
 */

export interface PlanInput {
  name: string;
  description: string | null;
  appMonthlyChecks: number | null; // null = unlimited
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  ratePerMinute: number;
  maxUploadMb: number;
  maxKeys: number;
  maxWebhooks: number;
  active: boolean;
}

export const PLAN_ID = /^[a-z0-9_]{2,32}$/;

const INT_FIELDS: Array<{ key: keyof PlanInput; label: string; min: number; max: number }> = [
  { key: 'liveMonthlyQuota', label: 'Live API requests per month', min: 0, max: 100_000_000 },
  { key: 'testMonthlyQuota', label: 'Sandbox API requests per month', min: 0, max: 100_000_000 },
  { key: 'ratePerMinute', label: 'API requests per minute', min: 1, max: 10_000 },
  { key: 'maxUploadMb', label: 'Upload limit (MB)', min: 1, max: 10 },
  { key: 'maxKeys', label: 'API keys', min: 1, max: 500 },
  { key: 'maxWebhooks', label: 'Webhooks', min: 0, max: 100 },
];

export function validatePlan(raw: unknown): { ok: true; value: PlanInput } | { ok: false; field: string; error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (name.length < 2 || name.length > 60) return { ok: false, field: 'name', error: 'Name must be 2 to 60 characters.' };

  const description = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : null;
  if (description && description.length > 300) return { ok: false, field: 'description', error: 'Description must be 300 characters or fewer.' };

  let appMonthlyChecks: number | null;
  if (b.appMonthlyChecks === null || b.appMonthlyChecks === '' || b.appMonthlyChecks === undefined) appMonthlyChecks = null;
  else {
    const n = Number(b.appMonthlyChecks);
    if (!Number.isInteger(n) || n < 0 || n > 10_000_000) return { ok: false, field: 'appMonthlyChecks', error: 'Checks per month must be a whole number from 0, or empty for unlimited.' };
    appMonthlyChecks = n;
  }

  const ints: Partial<Record<keyof PlanInput, number>> = {};
  for (const f of INT_FIELDS) {
    const n = Number(b[f.key]);
    if (!Number.isInteger(n) || n < f.min || n > f.max) return { ok: false, field: f.key, error: `${f.label} must be a whole number from ${f.min} to ${f.max.toLocaleString('en-NG')}.` };
    ints[f.key] = n;
  }

  if (typeof b.active !== 'boolean') return { ok: false, field: 'active', error: 'active must be true or false.' };

  return {
    ok: true,
    value: {
      name,
      description,
      appMonthlyChecks,
      liveMonthlyQuota: ints.liveMonthlyQuota!,
      testMonthlyQuota: ints.testMonthlyQuota!,
      ratePerMinute: ints.ratePerMinute!,
      maxUploadMb: ints.maxUploadMb!,
      maxKeys: ints.maxKeys!,
      maxWebhooks: ints.maxWebhooks!,
      active: b.active,
    },
  };
}

export function adminPlanOut(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    appMonthlyChecks: r.app_monthly_checks === null || r.app_monthly_checks === undefined ? null : Number(r.app_monthly_checks),
    liveMonthlyQuota: Number(r.live_monthly_quota),
    testMonthlyQuota: Number(r.test_monthly_quota),
    ratePerMinute: Number(r.rate_per_minute),
    maxUploadMb: Number(r.max_upload_mb),
    maxKeys: Number(r.max_keys),
    maxWebhooks: Number(r.max_webhooks),
    active: r.active !== false,
    isDefault: r.is_default === true,
    accounts: r.accounts === undefined ? undefined : Number(r.accounts),
    updatedAtIso: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
  };
}
