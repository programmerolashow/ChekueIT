/**
 * Regional prices. One rule: naira price × exchange rate × adjustment, rounded.
 *
 * - The naira prices in api_plans are the baseline and are never changed here.
 * - All sums are whole numbers of the smallest unit (BigInt inside), never
 *   floating point.
 * - Prices are published as a version and read from there. A rate changing, or
 *   its source failing, changes nothing until a new version is published, and
 *   a new version never touches an existing subscription.
 * - A currency can be charged only when provider_currencies says so. Otherwise
 *   the local price is shown as a guide and checkout is in naira.
 */
import { ALL_CURRENCIES, BASE_CURRENCY, currencyOf, decimalsOf } from '../../shared/currencies.ts';
import { isCountry } from '../../shared/regions.ts';
import { db } from '../db.ts';
import { SITE_URL } from '../../shared/site.ts';
import { sendEmail } from '../email.ts';
import { opsAlertEmail } from '../emailTemplates.ts';
import { notifyUser } from '../notifications.ts';
import { getSettings } from '../settings.ts';
import { offeredProviders } from './providers.ts';
import type { BillingProvider } from './types.ts';

/** Raise when the arithmetic below changes, so old versions stay explainable. */
export const CALCULATION = 1;

/* ─────────────────────────────── Arithmetic ─────────────────────────────── */

const SCALE = 18;
const ONE = 10n ** BigInt(SCALE);

/** "0.000716" → a whole number of 10^-18. Text in, so nothing is lost on the way. */
export function parseRate(text: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (!m) throw new Error(`Not a rate: ${text}`);
  const digits = m[1] + (m[2] ?? '');
  const shift = SCALE - (m[2]?.length ?? 0) + Number(m[3] ?? 0);
  return shift >= 0 ? BigInt(digits) * 10n ** BigInt(shift) : BigInt(digits) / 10n ** BigInt(-shift);
}
export const rateText = (r: bigint): string => {
  const s = r.toString().padStart(SCALE + 1, '0');
  return `${s.slice(0, -SCALE)}.${s.slice(-SCALE)}`;
};
const divRound = (a: bigint, b: bigint) => (a + b / 2n) / b;

/**
 * Rounding: below `below` (in whole units), the nearest multiple of `step`,
 * less `minus`. { step: 1, minus: 0.01 } gives .99 endings.
 */
export interface RoundingBand { below: number | null; step: number; minus: number }
const WITH_DECIMALS: RoundingBand[] = [
  { below: 30, step: 0.5, minus: 0.01 }, // 1.49, 1.99
  { below: 100, step: 1, minus: 0.01 }, // 34.99
  { below: 1_000, step: 1, minus: 0 },
  { below: 10_000, step: 10, minus: 0 },
  { below: 100_000, step: 100, minus: 0 },
  { below: 1_000_000, step: 1_000, minus: 0 },
  { below: null, step: 10_000, minus: 0 },
];
const WHOLE_ONLY: RoundingBand[] = [
  { below: 100, step: 1, minus: 0 },
  { below: 10_000, step: 10, minus: 0 },
  { below: 100_000, step: 100, minus: 0 },
  { below: 1_000_000, step: 1_000, minus: 0 },
  { below: null, step: 10_000, minus: 0 },
];
export const defaultRounding = (currency: string): RoundingBand[] => (decimalsOf(currency) === 0 ? WHOLE_ONLY : WITH_DECIMALS);

/** The bands an administrator typed, checked. null = not usable. */
export function readRounding(v: unknown, currency: string): RoundingBand[] | null {
  if (!Array.isArray(v) || !v.length || v.length > 10) return null;
  const unit = 10 ** decimalsOf(currency);
  const whole = (n: number) => Math.abs(n * unit - Math.round(n * unit)) < 1e-6;
  let last = 0;
  const out: RoundingBand[] = [];
  for (const [i, raw] of v.entries()) {
    const b = raw as Partial<RoundingBand> | null;
    const below = b?.below == null ? null : Number(b.below);
    const step = Number(b?.step);
    const minus = Number(b?.minus ?? 0);
    const isLast = i === v.length - 1;
    if (!(step > 0) || !(minus >= 0) || minus >= step || !whole(step) || !whole(minus)) return null;
    if (isLast ? below !== null : !(below !== null && below > last)) return null;
    last = below ?? last;
    out.push({ below, step, minus });
  }
  return out;
}

export function roundPrice(minor: bigint, currency: string, bands = defaultRounding(currency), down = false): bigint {
  const unit = 10 ** decimalsOf(currency);
  const small = (n: number) => BigInt(Math.round(n * unit));
  const band = bands.find((b) => b.below === null || minor < small(b.below)) ?? bands[bands.length - 1];
  const step = small(band.step);
  const minus = small(band.minus);
  const n = down ? (minor + minus) / step : divRound(minor + minus, step);
  return (n < 1n ? 1n : n) * step - minus; // a paid plan never rounds down to nothing
}

export interface Rule { enabled: boolean; adjustmentBps: number; minMonthlyMinor: number | null; rounding: RoundingBand[] | null }
export const PARITY: Rule = { enabled: true, adjustmentBps: 0, minMonthlyMinor: null, rounding: null };

/**
 * The local monthly and yearly price of one plan. Free stays free. The year
 * keeps the naira plan's saving: the rounded month times the same number of
 * months (10.8 for 10% off), rounded down so the saving is never less than
 * promised. Converting it apart from the month would not keep it.
 */
export function localPrice(base: { monthlyKobo: number; yearlyKobo: number }, currency: string, rate: bigint, rule: Rule = PARITY): { monthly: number; yearly: number } {
  if (base.monthlyKobo <= 0 || base.yearlyKobo <= 0) return { monthly: 0, yearly: 0 };
  const unit = 10n ** BigInt(decimalsOf(currency));
  const bands = rule.rounding ?? undefined;
  let monthly = roundPrice(divRound(BigInt(base.monthlyKobo) * rate * unit * BigInt(10_000 + rule.adjustmentBps), 100n * ONE * 10_000n), currency, bands);
  if (rule.minMonthlyMinor && monthly < BigInt(rule.minMonthlyMinor)) monthly = BigInt(rule.minMonthlyMinor);
  const yearly = roundPrice((monthly * BigInt(base.yearlyKobo)) / BigInt(base.monthlyKobo), currency, bands, true);
  return { monthly: Number(monthly), yearly: Number(yearly) };
}

/* ─────────────────────────────── Exchange rates ─────────────────────────── */

/**
 * ExchangeRate-API's open endpoint: 160+ currencies including the naira and its
 * neighbours, one update a day, commercial use and storing allowed. It asks for
 * a link ("Rates By Exchange Rate API") on pages that use the rates.
 */
export const RATE_SOURCE = { id: 'exchangerate-api', url: 'https://open.er-api.com/v6/latest/USD' };
const REFRESH_AFTER_H = 24;
const RETRY_AFTER_H = 3;
export const STALE_AFTER_H = 72;
/** A move this large in one step is more likely an error or a crisis: a person decides. */
const JUMP_PERCENT = 25;

export async function fetchRates(fetcher: typeof fetch = fetch): Promise<{ effectiveAt: string; rates: Map<string, bigint> }> {
  const res = await fetcher(RATE_SOURCE.url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`The rate source answered HTTP ${res.status}.`);
  const j = (await res.json()) as { result?: string; time_last_update_unix?: number; rates?: Record<string, number> };
  const perUsd = (c: string) => {
    const n = j.rates?.[c];
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? parseRate(String(n)) : null;
  };
  const naira = perUsd('NGN');
  if (j.result !== 'success' || !j.time_last_update_unix || !naira) throw new Error('The rate source gave no usable naira rate.');
  const rates = new Map<string, bigint>();
  // Through the dollar: the naira's own table has only three or four digits.
  for (const c of ALL_CURRENCIES) {
    const r = perUsd(c);
    if (c !== BASE_CURRENCY && r) rates.set(c, divRound(r * ONE, naira));
  }
  if (rates.size < 50) throw new Error(`The rate source gave only ${rates.size} currencies.`);
  return { effectiveAt: new Date(j.time_last_update_unix * 1000).toISOString(), rates };
}

/** Fetches and stores today's rates. A failure is recorded and leaves the last good rates in use. */
export async function refreshRates(fetcher: typeof fetch = fetch): Promise<{ ok: boolean; detail: string }> {
  const sql = db();
  try {
    const { effectiveAt, rates } = await fetchRates(fetcher);
    const rows = JSON.stringify([...rates].map(([currency, r]) => ({ currency, rate: rateText(r) })));
    await sql.transaction([
      sql`INSERT INTO exchange_rates (currency, rate, provider, effective_at)
          SELECT currency, rate, ${RATE_SOURCE.id}, ${effectiveAt} FROM jsonb_to_recordset(${rows}::jsonb) AS x(currency text, rate numeric)
          ON CONFLICT DO NOTHING`,
      sql`INSERT INTO exchange_rate_runs (provider, ok, currencies, effective_at) VALUES (${RATE_SOURCE.id}, true, ${rates.size}, ${effectiveAt})`,
    ]);
    return { ok: true, detail: `${rates.size} currencies` };
  } catch (err) {
    const detail = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    await sql`INSERT INTO exchange_rate_runs (provider, ok, detail) VALUES (${RATE_SOURCE.id}, false, ${detail})`;
    return { ok: false, detail };
  }
}

/** The newest stored rate of each currency. */
export async function latestRates(): Promise<{ effectiveAt: string | null; rates: Map<string, bigint> }> {
  const rows = await db()`SELECT DISTINCT ON (currency) currency, rate::text AS rate, effective_at FROM exchange_rates ORDER BY currency, effective_at DESC`;
  const newest = rows.reduce((t, r) => Math.max(t, new Date(r.effective_at as string).getTime()), 0);
  return { effectiveAt: newest ? new Date(newest).toISOString() : null, rates: new Map(rows.map((r) => [String(r.currency), parseRate(String(r.rate))])) };
}

/* ─────────────────────────────── Versions ───────────────────────────────── */

export interface PriceRow {
  country: string;
  currency: string;
  planId: string;
  baseMonthlyKobo: number;
  baseYearlyKobo: number;
  rate: string;
  adjustmentBps: number;
  monthly: number;
  yearly: number;
  source: 'rate' | 'override';
}
type Override = { country: string; currency: string; planId: string; monthly: number; yearly: number };
export interface PriceInputs {
  plans: Array<{ id: string; name: string; audience: string; monthlyKobo: number; yearlyKobo: number }>;
  rates: Map<string, bigint>;
  ratesAt: string | null;
  rules: Map<string, Rule>;
  overrides: Override[];
}
export const ruleKey = (country: string, currency: string) => `${country}:${currency}`;

const ruleOut = (r: Record<string, unknown>): Rule => ({
  enabled: r.enabled === true,
  adjustmentBps: Number(r.adjustment_bps),
  minMonthlyMinor: r.min_monthly_minor == null ? null : Number(r.min_monthly_minor),
  rounding: r.rounding ? readRounding(r.rounding, String(r.currency)) : null,
});

export async function loadPriceInputs(): Promise<PriceInputs> {
  const sql = db();
  const [plans, { effectiveAt, rates }, rules, overrides] = await Promise.all([
    sql`SELECT id, name, audience, price_monthly_kobo, price_yearly_kobo FROM api_plans WHERE price_monthly_kobo > 0 OR price_yearly_kobo > 0 ORDER BY audience, sort_order`,
    latestRates(),
    sql`SELECT * FROM regional_rules`,
    sql`SELECT * FROM regional_overrides`,
  ]);
  return {
    plans: plans.map((p) => ({ id: String(p.id), name: String(p.name), audience: String(p.audience), monthlyKobo: Number(p.price_monthly_kobo), yearlyKobo: Number(p.price_yearly_kobo) })),
    rates,
    ratesAt: effectiveAt,
    rules: new Map(rules.map((r) => [ruleKey(String(r.country), String(r.currency)), ruleOut(r)])),
    overrides: overrides.map((o) => ({ country: String(o.country), currency: String(o.currency), planId: String(o.plan_id), monthly: Number(o.monthly_minor), yearly: Number(o.yearly_minor) })),
  };
}

/** Every price the inputs lead to. Countries get rows of their own only when an administrator treats them differently. */
export function computePrices(x: PriceInputs): PriceRow[] {
  const markets = new Map<string, [string, string]>();
  for (const currency of x.rates.keys()) markets.set(ruleKey('', currency), ['', currency]);
  for (const key of [...x.rules.keys(), ...x.overrides.map((o) => ruleKey(o.country, o.currency))]) {
    const [country, currency] = key.split(':');
    markets.set(key, [country, currency]);
  }
  const out: PriceRow[] = [];
  for (const [country, currency] of markets.values()) {
    const rate = x.rates.get(currency);
    if (!rate) continue; // no rate, no price: never a guess
    const rule = x.rules.get(ruleKey(country, currency)) ?? x.rules.get(ruleKey('', currency)) ?? PARITY;
    for (const p of x.plans) {
      if (p.monthlyKobo <= 0 || p.yearlyKobo <= 0) continue;
      const own = x.overrides.find((o) => o.planId === p.id && o.currency === currency && o.country === country) ?? x.overrides.find((o) => o.planId === p.id && o.currency === currency && o.country === '');
      const { monthly, yearly } = own ?? localPrice(p, currency, rate, rule);
      out.push({ country, currency, planId: p.id, baseMonthlyKobo: p.monthlyKobo, baseYearlyKobo: p.yearlyKobo, rate: rateText(rate), adjustmentBps: own ? 0 : rule.adjustmentBps, monthly, yearly, source: own ? 'override' : 'rate' });
    }
  }
  return out;
}

export async function publishPrices(by: string, note: string | null, inputs?: PriceInputs): Promise<{ versionId: number; prices: number }> {
  const x = inputs ?? (await loadPriceInputs());
  const rows = computePrices(x);
  if (!rows.length || !x.ratesAt) throw new Error('There are no exchange rates yet, so there is nothing to publish.');
  const sql = db();
  const json = JSON.stringify(rows);
  const [r] = await sql`
    WITH v AS (INSERT INTO price_versions (calculation, rates_effective_at, published_by, note) VALUES (${CALCULATION}, ${x.ratesAt}, ${by}, ${note}) RETURNING id),
    p AS (INSERT INTO regional_prices (version_id, country, currency, plan_id, base_monthly_kobo, base_yearly_kobo, rate, adjustment_bps, monthly_minor, yearly_minor, source)
          SELECT v.id, x.country, x.currency, x."planId", x."baseMonthlyKobo", x."baseYearlyKobo", x.rate, x."adjustmentBps", x.monthly, x.yearly, x.source
          FROM v, jsonb_to_recordset(${json}::jsonb) AS x(country text, currency text, "planId" text, "baseMonthlyKobo" bigint, "baseYearlyKobo" bigint, rate numeric, "adjustmentBps" int, monthly bigint, yearly bigint, source text) RETURNING 1)
    SELECT v.id, (SELECT count(*)::int FROM p) AS prices FROM v`;
  forgetPrices();
  return { versionId: Number(r.id), prices: Number(r.prices) };
}

/* ─────────────────────────────── Reading ────────────────────────────────── */

export interface PublishedVersion { id: number; publishedAt: string; ratesAt: string; publishedBy: string }
interface Book {
  version: PublishedVersion | null;
  prices: Map<string, { monthly: number; yearly: number }>;
  rules: Map<string, Rule>;
  chargeable: Map<string, Set<string>>;
}
let book: { at: number; value: Book } | null = null;
export const forgetPrices = () => void (book = null);

/** The published prices, kept for half a minute. */
async function priceBook(): Promise<Book> {
  if (book && Date.now() - book.at < 30_000) return book.value;
  const sql = db();
  const [[v], prices, rules, allowed] = await Promise.all([
    sql`SELECT * FROM price_versions ORDER BY id DESC LIMIT 1`,
    sql`SELECT country, currency, plan_id, monthly_minor, yearly_minor FROM regional_prices WHERE version_id = (SELECT max(id) FROM price_versions)`,
    sql`SELECT * FROM regional_rules`,
    sql`SELECT provider, currency FROM provider_currencies WHERE enabled`,
  ]);
  const chargeable = new Map<string, Set<string>>();
  for (const r of allowed) chargeable.set(String(r.currency), (chargeable.get(String(r.currency)) ?? new Set()).add(String(r.provider)));
  const iso = (d: unknown) => new Date(d as string).toISOString();
  const value: Book = {
    version: v ? { id: Number(v.id), publishedAt: iso(v.published_at), ratesAt: iso(v.rates_effective_at), publishedBy: String(v.published_by) } : null,
    prices: new Map(prices.map((r) => [`${ruleKey(String(r.country), String(r.currency))}:${r.plan_id}`, { monthly: Number(r.monthly_minor), yearly: Number(r.yearly_minor) }])),
    rules: new Map(rules.map((r) => [ruleKey(String(r.country), String(r.currency)), ruleOut(r)])),
    chargeable,
  };
  book = { at: Date.now(), value };
  return value;
}

/**
 * Companies on offer that may charge this currency, the default first. `mine` is
 * who holds someone's subscription: if the currency was switched off since, they
 * can still pay for the plan they have.
 */
export async function providersFor(currency: string, mine?: BillingProvider): Promise<BillingProvider[]> {
  const [b, settings] = await Promise.all([priceBook(), getSettings()]);
  const on = offeredProviders(settings).filter((p) => b.chargeable.get(currency)?.has(p.id));
  return on.length || !mine?.configured() ? on : [mine];
}

export interface Market {
  country: string | null;
  /** What prices are shown in. */
  currency: string;
  /** What a new subscription is paid in: the same, or naira when nobody can take the local one yet. */
  chargeCurrency: string;
  version: PublishedVersion | null;
  priceOf(plan: { id: string; priceMonthlyKobo: number; priceYearlyKobo: number }, currency?: string): { monthly: number; yearly: number } | null;
}

/** What someone in this country sees and pays. */
export async function marketFor(country: string | null | undefined): Promise<Market> {
  const b = await priceBook();
  const home = isCountry(country) ? country : null;
  const local = currencyOf(home);
  const rule = b.rules.get(ruleKey(home ?? '', local)) ?? b.rules.get(ruleKey('', local)) ?? PARITY;
  const priceOf: Market['priceOf'] = (plan, currency = local) => {
    if (currency === BASE_CURRENCY || (plan.priceMonthlyKobo <= 0 && plan.priceYearlyKobo <= 0)) return { monthly: plan.priceMonthlyKobo, yearly: plan.priceYearlyKobo };
    return b.prices.get(`${ruleKey(home ?? '', currency)}:${plan.id}`) ?? b.prices.get(`${ruleKey('', currency)}:${plan.id}`) ?? null;
  };
  const known = local === BASE_CURRENCY || (rule.enabled && b.version !== null && [...b.prices.keys()].some((k) => k.split(':')[1] === local));
  const currency = known ? local : BASE_CURRENCY;
  const chargeCurrency = currency !== BASE_CURRENCY && (await providersFor(currency)).length ? currency : BASE_CURRENCY;
  return { country: home, currency, chargeCurrency, version: b.version, priceOf };
}

/**
 * What a new subscription can be paid with, the default first. Each company
 * comes with the currency it would charge: the usual one if it can, else the
 * local one, naira or dollars. Paddle cannot take naira, so in Nigeria it charges dollars.
 */
export async function waysToPay(market: Market): Promise<Array<{ provider: BillingProvider; currency: string }>> {
  const [b, settings] = await Promise.all([priceBook(), getSettings()]);
  const priced = (c: string) => c === BASE_CURRENCY || [...b.prices.keys()].some((k) => k.split(':')[1] === c);
  const ways = offeredProviders(settings).flatMap((provider) => {
    const currency = [market.chargeCurrency, market.currency, BASE_CURRENCY, 'USD'].find((c) => b.chargeable.get(c)?.has(provider.id) && priced(c));
    return currency ? [{ provider, currency }] : [];
  });
  const usual = (w: { currency: string }) => Number(w.currency === market.chargeCurrency);
  return ways.sort((x, y) => usual(y) - usual(x));
}

/* ─────────────────────────────── Schedule ───────────────────────────────── */

export async function tellAdmins(key: string, title: string, body: string): Promise<void> {
  const rows = await db()`SELECT r.user_id, u.email FROM admin_roles r JOIN app_users u ON u.id = r.user_id
    WHERE r.role IN ('SUPER_ADMIN', 'BILLING_ADMIN') AND u.status <> 'suspended'`;
  for (const r of rows) {
    const dedupeKey = `${key}:${r.user_id}`;
    await notifyUser(String(r.user_id), { kind: 'billing', title, body, page: 'admin', dedupeKey });
    // Prices can wait for the next visit; a payment, refund or dispute cannot.
    if (/^(rates|prices)_/.test(key)) continue;
    const { subject, html, text } = opsAlertEmail({ title, body, appUrl: SITE_URL });
    await sendEmail({ dedupeKey, kind: 'ops_alert', userId: String(r.user_id), to: String(r.email), subject, html, text }).catch((err) => console.error('[billing] admin email failed:', err));
  }
}

/** How far the published prices are from what today's inputs would give, in percent (the largest one). */
export function drift(published: Map<string, { rate: bigint; baseMonthlyKobo: number; baseYearlyKobo: number }>, now: PriceInputs): { rate: number; baseline: boolean } {
  let rate = 0;
  let baseline = false;
  const plans = new Map(now.plans.map((p) => [p.id, p]));
  for (const [key, old] of published) {
    const [currency, planId] = key.split(':');
    const r = now.rates.get(currency);
    if (r && old.rate > 0n) rate = Math.max(rate, Math.abs(Number((r * 10_000n) / old.rate) - 10_000) / 100);
    const p = plans.get(planId);
    if (p && (p.monthlyKobo !== old.baseMonthlyKobo || p.yearlyKobo !== old.baseYearlyKobo)) baseline = true;
  }
  const seen = new Set([...published.keys()].map((k) => k.split(':')[1]));
  if (now.plans.some((p) => !seen.has(p.id) && p.monthlyKobo > 0 && p.yearlyKobo > 0)) baseline = true;
  return { rate, baseline };
}

/**
 * Runs every five minutes, and is usually one small query. Fetches rates once a
 * day (again after three hours when that fails), then publishes a new version
 * when the naira prices changed or the rates moved more than the setting allows.
 * Rules and overrides wait for an administrator to publish them.
 */
export async function runPricing(now = new Date(), fetcher: typeof fetch = fetch): Promise<string[]> {
  const sql = db();
  const did: string[] = [];
  const [state] = await sql`SELECT (SELECT max(created_at) FROM exchange_rate_runs) AS tried, (SELECT max(effective_at) FROM exchange_rate_runs WHERE ok) AS good`;
  const hours = (d: unknown) => (d ? (now.getTime() - new Date(d as string).getTime()) / 3_600_000 : Infinity);
  let good = hours(state.good);
  if (good >= REFRESH_AFTER_H && hours(state.tried) >= RETRY_AFTER_H) {
    const r = await refreshRates(fetcher);
    did.push(r.ok ? 'rates_updated' : 'rates_failed');
    if (r.ok) good = 0;
    else console.error('[pricing] rates not updated:', r.detail);
  }
  if (good >= STALE_AFTER_H) {
    await tellAdmins(`rates_stale:${now.toISOString().slice(0, 10)}`, 'Exchange rates are out of date', 'New rates could not be fetched for three days or more. The last published prices stay in use. Check Administration, Billing, Regional prices.');
    if (good === Infinity) return did;
  }
  const settings = await getSettings();
  const [current, inputs] = await Promise.all([
    sql`SELECT currency, plan_id, rate::text AS rate, base_monthly_kobo, base_yearly_kobo FROM regional_prices WHERE version_id = (SELECT max(id) FROM price_versions) AND country = ''`,
    loadPriceInputs(),
  ]);
  if (!inputs.rates.size) return did;
  if (!current.length) {
    // The very first version: plain conversion, no adjustments.
    await publishPrices('system', 'First regional prices', inputs);
    return [...did, 'published'];
  }
  const d = drift(new Map(current.map((r) => [`${r.currency}:${r.plan_id}`, { rate: parseRate(String(r.rate)), baseMonthlyKobo: Number(r.base_monthly_kobo), baseYearlyKobo: Number(r.base_yearly_kobo) }])), inputs);
  if (d.rate < settings.regional_drift_percent && !d.baseline) return did;
  if (!settings.regional_auto_publish || d.rate >= JUMP_PERCENT) {
    await tellAdmins(`prices_waiting:${now.toISOString().slice(0, 10)}`, 'New regional prices are waiting for you', `${d.baseline ? 'The naira prices changed. ' : ''}Exchange rates moved up to ${d.rate.toFixed(1)}% since the last version. Review and publish them in Administration, Billing, Regional prices.`);
    return [...did, 'waiting'];
  }
  await publishPrices('system', d.baseline ? 'The naira prices changed' : `Rates moved ${d.rate.toFixed(1)}%`, inputs);
  return [...did, 'published'];
}
