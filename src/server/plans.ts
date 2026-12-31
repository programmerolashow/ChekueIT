/**
 * Plan administration: validation for creating and editing rows in api_plans.
 * A plan belongs to one audience (personal, organization, developer), sets the
 * in-app check limit and the developer API limits, and carries its prices in
 * kobo (VAT-exclusive). Each audience's default plan is its free plan.
 */

export const AUDIENCES = ['personal', 'organization', 'developer'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Which plans an account type may buy (one subscription per account). */
export function audienceFor(accountType: string | null | undefined): Audience {
  if (accountType === 'developer') return 'developer';
  if (accountType === 'business' || accountType === 'institution') return 'organization';
  return 'personal';
}

/** Suggested yearly price: 12 months less 10%, in kobo. */
export function suggestedYearlyKobo(monthlyKobo: number): number {
  return Math.round(monthlyKobo * 12 * 0.9);
}

export interface PlanInput {
  name: string;
  description: string | null;
  appMonthlyChecks: number | null; // null = unlimited
  /** Rolling limits on in-app checks, per account. null = no limit. */
  checksPerMinute: number | null;
  checksPerHour: number | null;
  /** Sentry messages a month, shared by the team on organisation plans. null = no limit. */
  sentryMonthlyMessages: number | null;
  /** How many days of saved reports are shown. null = all. Older ones are kept. */
  historyDays: number | null;
  /** Organisation plans: people in the team, pending invites included. */
  maxMembers: number | null;
  /** Organisation plans: days of activity log shown. null = all. */
  activityDays: number | null;
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  ratePerMinute: number;
  maxUploadMb: number;
  maxKeys: number;
  maxWebhooks: number;
  active: boolean;
  /** Includes full Browser Guard protection. Paid plans only; every plan has the basics. */
  browserGuard: boolean;
  /** Prices in kobo, VAT-exclusive. 0 and 0 = free plan. */
  priceMonthlyKobo: number;
  priceYearlyKobo: number;
  sortOrder: number;
}

export const PLAN_ID = /^[a-z0-9_]{2,32}$/;

const INT_FIELDS: Array<{ key: keyof PlanInput; label: string; min: number; max: number }> = [
  { key: 'liveMonthlyQuota', label: 'Live API requests per month', min: 0, max: 100_000_000 },
  { key: 'testMonthlyQuota', label: 'Sandbox API requests per month', min: 0, max: 100_000_000 },
  { key: 'ratePerMinute', label: 'API requests per minute', min: 1, max: 10_000 },
  { key: 'maxUploadMb', label: 'Upload limit (MB)', min: 1, max: 10 },
  { key: 'maxKeys', label: 'API keys', min: 0, max: 500 },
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

  const rolling: { checksPerMinute: number | null; checksPerHour: number | null } = { checksPerMinute: null, checksPerHour: null };
  for (const [key, label] of [['checksPerMinute', 'Checks per minute'], ['checksPerHour', 'Checks per hour']] as const) {
    const v = b[key];
    if (v === null || v === '' || v === undefined) continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 100_000) return { ok: false, field: key, error: `${label} must be a whole number from 1, or empty for no limit.` };
    rolling[key] = n;
  }

  const optional = { sentryMonthlyMessages: null, historyDays: null, maxMembers: null, activityDays: null } as Record<'sentryMonthlyMessages' | 'historyDays' | 'maxMembers' | 'activityDays', number | null>;
  for (const [key, label, min, max] of [
    ['sentryMonthlyMessages', 'Sentry messages per month', 0, 10_000_000],
    ['historyDays', 'Days of history shown', 1, 36_500],
    ['maxMembers', 'Team members', 1, 1000],
    ['activityDays', 'Days of activity log shown', 1, 36_500],
  ] as const) {
    const v = b[key];
    if (v === null || v === '' || v === undefined) continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) return { ok: false, field: key, error: `${label} must be a whole number from ${min} to ${max.toLocaleString('en-NG')}, or empty for no limit.` };
    optional[key] = n;
  }

  const ints: Partial<Record<keyof PlanInput, number>> = {};
  for (const f of INT_FIELDS) {
    const n = Number(b[f.key]);
    if (!Number.isInteger(n) || n < f.min || n > f.max) return { ok: false, field: f.key, error: `${f.label} must be a whole number from ${f.min} to ${f.max.toLocaleString('en-NG')}.` };
    ints[f.key] = n;
  }

  if (typeof b.active !== 'boolean') return { ok: false, field: 'active', error: 'active must be true or false.' };

  // Prices arrive in naira (whole or with kobo), stored in kobo.
  const naira = (v: unknown) => (v === '' || v === null || v === undefined ? 0 : Number(v));
  const monthly = naira(b.priceMonthly);
  const yearly = naira(b.priceYearly);
  for (const [field, n, label] of [['priceMonthly', monthly, 'Monthly price'], ['priceYearly', yearly, 'Yearly price']] as const) {
    if (!Number.isFinite(n) || n < 0 || n > 100_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) {
      return { ok: false, field, error: `${label} must be an amount in naira from 0 to 100,000,000.` };
    }
  }
  const priceMonthlyKobo = Math.round(monthly * 100);
  const priceYearlyKobo = Math.round(yearly * 100);
  if ((priceMonthlyKobo === 0) !== (priceYearlyKobo === 0)) {
    return { ok: false, field: 'priceYearly', error: 'Set both prices for a paid plan, or leave both at 0 for a free plan.' };
  }
  if (priceMonthlyKobo > 0 && priceMonthlyKobo < 10_000) {
    return { ok: false, field: 'priceMonthly', error: 'Paid plans must cost at least ₦100 a month (the lowest amount we can charge).' };
  }
  // Older callers do not send it; the route then keeps what the plan has.
  const browserGuard = b.browserGuard === true;
  if (browserGuard && priceMonthlyKobo === 0) return { ok: false, field: 'browserGuard', error: 'Full Browser Guard protection is for paid plans only.' };
  const sortOrder = b.sortOrder === undefined || b.sortOrder === '' ? 0 : Number(b.sortOrder);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100) return { ok: false, field: 'sortOrder', error: 'Order must be a whole number from 0 to 100.' };

  return {
    ok: true,
    value: {
      name,
      description,
      appMonthlyChecks,
      ...rolling,
      ...optional,
      liveMonthlyQuota: ints.liveMonthlyQuota!,
      testMonthlyQuota: ints.testMonthlyQuota!,
      ratePerMinute: ints.ratePerMinute!,
      maxUploadMb: ints.maxUploadMb!,
      maxKeys: ints.maxKeys!,
      maxWebhooks: ints.maxWebhooks!,
      active: b.active,
      browserGuard,
      priceMonthlyKobo,
      priceYearlyKobo,
      sortOrder,
    },
  };
}

export function adminPlanOut(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    appMonthlyChecks: r.app_monthly_checks === null || r.app_monthly_checks === undefined ? null : Number(r.app_monthly_checks),
    checksPerMinute: r.checks_per_minute === null || r.checks_per_minute === undefined ? null : Number(r.checks_per_minute),
    checksPerHour: r.checks_per_hour === null || r.checks_per_hour === undefined ? null : Number(r.checks_per_hour),
    sentryMonthlyMessages: r.sentry_monthly_messages == null ? null : Number(r.sentry_monthly_messages),
    historyDays: r.history_days == null ? null : Number(r.history_days),
    maxMembers: r.max_members == null ? null : Number(r.max_members),
    activityDays: r.activity_days == null ? null : Number(r.activity_days),
    liveMonthlyQuota: Number(r.live_monthly_quota),
    testMonthlyQuota: Number(r.test_monthly_quota),
    ratePerMinute: Number(r.rate_per_minute),
    maxUploadMb: Number(r.max_upload_mb),
    maxKeys: Number(r.max_keys),
    maxWebhooks: Number(r.max_webhooks),
    active: r.active !== false,
    browserGuard: r.browser_guard === true,
    isDefault: r.is_default === true,
    audience: String(r.audience ?? 'personal') as Audience,
    priceMonthlyKobo: Number(r.price_monthly_kobo ?? 0),
    priceYearlyKobo: Number(r.price_yearly_kobo ?? 0),
    sortOrder: Number(r.sort_order ?? 0),
    accounts: r.accounts === undefined ? undefined : Number(r.accounts),
    updatedAtIso: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
  };
}
