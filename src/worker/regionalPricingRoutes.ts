/**
 * Administration → Billing → Regional prices.
 *
 * Reading needs billing.read, changing billing.manage and a reason, and every
 * change is in the audit trail. Rules and overrides are drafts: people see new
 * prices only after "publish". Which currencies can be charged acts at once.
 */
import { Hono } from 'hono';
import { ALL_CURRENCIES, countriesOf, currencyOf, decimalsOf } from '../shared/currencies.ts';
import { isCountry } from '../shared/regions.ts';
import { PROVIDERS } from '../server/billing/types.ts';
import { billingProvider } from '../server/billing/providers.ts';
import { computePrices, defaultRounding, forgetPrices, loadPriceInputs, publishPrices, readRounding, refreshRates, ruleKey, PARITY, RATE_SOURCE, STALE_AFTER_H } from '../server/billing/pricing.ts';
import { db } from '../server/db.ts';
import { getSettings } from '../server/settings.ts';
import type { AdminTools } from './adminRoutes.ts';
import type { DataEnv } from './dataRoutes.ts';

const CURRENCY = /^[A-Z]{3}$/;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

/** '' = every country with this currency. undefined = not usable. */
function readMarket(currency: unknown, country: unknown): { currency: string; country: string } | undefined {
  if (typeof currency !== 'string' || !CURRENCY.test(currency) || currency === 'NGN' || !ALL_CURRENCIES.includes(currency)) return undefined;
  if (country === undefined || country === null || country === '') return { currency, country: '' };
  return isCountry(country) && currencyOf(country) === currency ? { currency, country } : undefined;
}
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null);

export function regionalPricingRoutes({ can, readBody, requireReason, adminAudit, changeAndAudit }: AdminTools) {
  const app = new Hono<DataEnv>();

  app.get('/', can('billing.read'), async (c) => {
    const sql = db();
    const [runs, versions, rules, allowed, inputs, published, settings] = await Promise.all([
      sql`SELECT ok, detail, currencies, effective_at, created_at FROM exchange_rate_runs ORDER BY id DESC LIMIT 5`,
      sql`SELECT * FROM price_versions ORDER BY id DESC LIMIT 10`,
      sql`SELECT country, currency, enabled, adjustment_bps, min_monthly_minor, rounding, updated_by, updated_at FROM regional_rules ORDER BY currency, country`,
      sql`SELECT provider, currency, enabled, to_char(tried_on, 'YYYY-MM-DD') AS tried_on, updated_by, updated_at FROM provider_currencies ORDER BY currency, provider`,
      loadPriceInputs(),
      sql`SELECT country, currency, plan_id, monthly_minor, yearly_minor, source FROM regional_prices WHERE version_id = (SELECT max(id) FROM price_versions)`,
      getSettings(),
    ]);
    const live = new Map(published.map((p) => [`${ruleKey(String(p.country), String(p.currency))}:${p.plan_id}`, p]));
    const lastGood = runs.find((r) => r.ok);
    const [good] = lastGood ? [lastGood] : await sql`SELECT effective_at FROM exchange_rate_runs WHERE ok ORDER BY id DESC LIMIT 1`;
    return c.json({
      source: RATE_SOURCE.id,
      stale: !good || Date.now() - new Date(good.effective_at as string).getTime() > STALE_AFTER_H * 3_600_000,
      lastGoodIso: iso(good?.effective_at),
      runs: runs.map((r) => ({ ok: r.ok, detail: r.detail ?? null, currencies: r.currencies, atIso: iso(r.created_at) })),
      autoPublish: settings.regional_auto_publish,
      driftPercent: settings.regional_drift_percent,
      vatPercent: settings.vat_percent,
      versions: versions.map((v) => ({ id: Number(v.id), by: v.published_by, note: v.note ?? null, atIso: iso(v.published_at), ratesIso: iso(v.rates_effective_at) })),
      plans: inputs.plans,
      currencies: ALL_CURRENCIES.filter((x) => x !== 'NGN').map((x) => ({ currency: x, decimals: decimalsOf(x), countries: countriesOf(x), rounding: defaultRounding(x) })),
      rules: rules.map((r) => ({ country: r.country, currency: r.currency, enabled: r.enabled, adjustmentBps: r.adjustment_bps, minMonthlyMinor: r.min_monthly_minor == null ? null : Number(r.min_monthly_minor), rounding: r.rounding ?? null, by: r.updated_by ?? null, atIso: iso(r.updated_at) })),
      overrides: inputs.overrides,
      /** What publishing now would give, next to what people see today. */
      preview: computePrices(inputs).map((p) => {
        const now = live.get(`${ruleKey(p.country, p.currency)}:${p.planId}`);
        return { country: p.country, currency: p.currency, planId: p.planId, rate: p.rate, source: p.source, monthly: p.monthly, yearly: p.yearly, liveMonthly: now ? Number(now.monthly_minor) : null, liveYearly: now ? Number(now.yearly_minor) : null };
      }),
      providers: PROVIDERS.map((id) => ({ id, name: billingProvider(id).name, mode: billingProvider(id).mode() })),
      providerCurrencies: allowed.map((a) => ({ provider: a.provider, currency: a.currency, enabled: a.enabled, triedOn: a.tried_on ?? null, by: a.updated_by ?? null })),
    });
  });

  app.put('/rules', can('billing.manage'), async (c) => {
    const body = await readBody(c);
    const reason = requireReason(body);
    if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
    const m = readMarket(body.currency, body.country);
    if (!m) return c.json({ error: 'Choose a currency, and a country that uses it.' }, 400);
    const bps = Number(body.adjustmentBps ?? 0);
    if (!Number.isInteger(bps) || bps < -9000 || bps > 30000) return c.json({ error: 'The adjustment must be between -90% and 300%.' }, 400);
    const floor = body.minMonthlyMinor == null ? null : amount(body.minMonthlyMinor);
    if (body.minMonthlyMinor != null && !floor) return c.json({ error: 'The lowest monthly price must be more than zero.' }, 400);
    const rounding = body.rounding == null ? null : readRounding(body.rounding, m.currency);
    if (body.rounding != null && !rounding) return c.json({ error: 'Those rounding steps cannot be used.' }, 400);
    if (typeof body.enabled !== 'boolean') return c.json({ error: 'Say whether this currency is shown.' }, 400);
    const sql = db();
    const [before] = await sql`SELECT enabled, adjustment_bps, min_monthly_minor, rounding FROM regional_rules WHERE country = ${m.country} AND currency = ${m.currency}`;
    await changeAndAudit(c, sql`
      INSERT INTO regional_rules (country, currency, enabled, adjustment_bps, min_monthly_minor, rounding, updated_by)
      VALUES (${m.country}, ${m.currency}, ${body.enabled}, ${bps}, ${floor}, ${rounding ? JSON.stringify(rounding) : null}::jsonb, ${c.get('caller')!.uid})
      ON CONFLICT (country, currency) DO UPDATE SET enabled = EXCLUDED.enabled, adjustment_bps = EXCLUDED.adjustment_bps, min_monthly_minor = EXCLUDED.min_monthly_minor,
        rounding = EXCLUDED.rounding, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING country`, 'REGIONAL_RULE_UPDATE', 'regional_price', ruleKey(m.country, m.currency), { reason, metadata: { before: before ?? PARITY, after: { enabled: body.enabled, adjustmentBps: bps, minMonthlyMinor: floor, rounding } } });
    forgetPrices();
    return c.json({ ok: true });
  });

  app.put('/overrides', can('billing.manage'), async (c) => {
    const body = await readBody(c);
    const reason = requireReason(body);
    if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
    const m = readMarket(body.currency, body.country);
    if (!m) return c.json({ error: 'Choose a currency, and a country that uses it.' }, 400);
    const sql = db();
    const [plan] = await sql`SELECT id FROM api_plans WHERE id = ${String(body.planId ?? '').slice(0, 40)} AND price_monthly_kobo > 0`;
    if (!plan) return c.json({ error: 'Choose a paid plan. Free plans stay free.' }, 400);
    const target = `${ruleKey(m.country, m.currency)}:${plan.id}`;
    const [before] = await sql`SELECT monthly_minor, yearly_minor FROM regional_overrides WHERE country = ${m.country} AND currency = ${m.currency} AND plan_id = ${plan.id}`;
    if (body.remove === true) {
      await changeAndAudit(c, sql`DELETE FROM regional_overrides WHERE country = ${m.country} AND currency = ${m.currency} AND plan_id = ${plan.id} RETURNING country`, 'REGIONAL_OVERRIDE_REMOVE', 'regional_price', target, { reason, metadata: { before: before ?? null } });
      return c.json({ ok: true });
    }
    const monthly = amount(body.monthly);
    const yearly = amount(body.yearly);
    if (!monthly || !yearly) return c.json({ error: 'Enter a monthly and a yearly price above zero.' }, 400);
    if (yearly > monthly * 12) return c.json({ error: 'The yearly price cannot be more than twelve months.' }, 400);
    await changeAndAudit(c, sql`
      INSERT INTO regional_overrides (country, currency, plan_id, monthly_minor, yearly_minor, updated_by) VALUES (${m.country}, ${m.currency}, ${plan.id}, ${monthly}, ${yearly}, ${c.get('caller')!.uid})
      ON CONFLICT (country, currency, plan_id) DO UPDATE SET monthly_minor = EXCLUDED.monthly_minor, yearly_minor = EXCLUDED.yearly_minor, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING country`, 'REGIONAL_OVERRIDE_SET', 'regional_price', target, { reason, metadata: { before: before ?? null, after: { monthly, yearly } } });
    return c.json({ ok: true });
  });

  app.put('/provider-currencies', can('billing.manage'), async (c) => {
    const body = await readBody(c);
    const reason = requireReason(body);
    if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
    const provider = PROVIDERS.find((p) => p === body.provider);
    const currency = String(body.currency ?? '');
    if (!provider || !ALL_CURRENCIES.includes(currency) || typeof body.enabled !== 'boolean') return c.json({ error: 'Choose a payment company and a currency.' }, 400);
    if (currency === 'NGN') return c.json({ error: 'Naira is always on: it is what everyone else falls back to.' }, 409);
    const sql = db();
    await changeAndAudit(c, sql`
      INSERT INTO provider_currencies (provider, currency, enabled, updated_by) VALUES (${provider}, ${currency}, ${body.enabled}, ${c.get('caller')!.uid})
      ON CONFLICT (provider, currency) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING provider`, body.enabled ? 'PAYMENT_CURRENCY_ON' : 'PAYMENT_CURRENCY_OFF', 'provider_currency', `${provider}:${currency}`, { reason });
    forgetPrices();
    return c.json({ ok: true });
  });

  app.post('/refresh-rates', can('billing.manage'), async (c) => {
    const [last] = await db()`SELECT created_at FROM exchange_rate_runs ORDER BY id DESC LIMIT 1`;
    if (last && Date.now() - new Date(last.created_at as string).getTime() < 60_000) return c.json({ error: 'The rates were fetched a moment ago. Wait a minute.' }, 429);
    const r = await refreshRates();
    await adminAudit(c, 'EXCHANGE_RATES_REFRESH', 'exchange_rates', RATE_SOURCE.id, { metadata: { detail: r.detail }, result: r.ok ? 'success' : 'failed' });
    return r.ok ? c.json({ ok: true, detail: r.detail }) : c.json({ error: `The rates could not be fetched: ${r.detail}` }, 502);
  });

  app.post('/publish', can('billing.manage'), async (c) => {
    const body = await readBody(c);
    const reason = requireReason(body);
    if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
    try {
      const r = await publishPrices(c.get('caller')!.uid, reason.slice(0, 500));
      await adminAudit(c, 'REGIONAL_PRICES_PUBLISH', 'price_version', String(r.versionId), { reason, metadata: { prices: r.prices } });
      return c.json(r);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'The prices could not be published.' }, 409);
    }
  });

  return app;
}
