/**
 * The money figures in Administration. They read only payments and what went
 * back (payment_refunds), per currency: amounts in different currencies are
 * never added up. Months follow Lagos time.
 */
import { db } from '../db.ts';

export interface CurrencyFigures {
  currency: string;
  /** Received less everything refunded, all time. gross = net + vat. */
  gross: number;
  net: number;
  vat: number;
  refunded: number;
  /** What the payment companies kept of it, as far as they said. They keep it after a refund too. */
  fees: number;
  /** Payments whose fee is not known. */
  feesUnknown: number;
  /** Received in the period less refunds made in the period, whenever the payment was. */
  month: number;
  last30: number;
  paid30d: number;
  failed30d: number;
  abandoned30d: number;
  /** This month and the 11 before it, where anything happened. Each is a whole month. */
  byMonth: Array<{ month: string; gross: number; payments: number }>;
}

export async function revenueFigures(): Promise<CurrencyFigures[]> {
  const sql = db();
  const [totals, months] = await Promise.all([
    sql`
      WITH flows AS (
        SELECT currency, paid_at AS at, total_kobo AS amount FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded')
        UNION ALL SELECT p.currency, r.created_at, -r.amount_kobo FROM payment_refunds r JOIN payments p ON p.id = r.payment_id),
      recent AS (
        SELECT currency, sum(amount) FILTER (WHERE at >= date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')::bigint AS month,
          sum(amount) FILTER (WHERE at >= now() - interval '30 days')::bigint AS last30 FROM flows GROUP BY 1)
      SELECT p.currency, COALESCE(r.month, 0) AS month, COALESCE(r.last30, 0) AS last30,
        COALESCE(sum(total_kobo - refunded_kobo) FILTER (WHERE kept), 0)::bigint AS gross,
        -- A part refund gives back its share of the VAT.
        COALESCE(sum(round(vat_kobo::numeric * (total_kobo - refunded_kobo) / total_kobo)) FILTER (WHERE kept), 0)::bigint AS vat,
        COALESCE(sum(refunded_kobo), 0)::bigint AS refunded,
        COALESCE(sum(fee_kobo) FILTER (WHERE kept), 0)::bigint AS fees,
        count(*) FILTER (WHERE kept AND fee_kobo IS NULL)::int AS fees_unknown,
        count(*) FILTER (WHERE kept AND paid_at >= now() - interval '30 days')::int AS paid_30d,
        count(*) FILTER (WHERE status = 'failed' AND created_at >= now() - interval '30 days')::int AS failed_30d,
        count(*) FILTER (WHERE status = 'abandoned' AND created_at >= now() - interval '30 days')::int AS abandoned_30d
      FROM (SELECT *, status IN ('success', 'partially_refunded', 'refunded') AS kept FROM payments) p LEFT JOIN recent r ON r.currency = p.currency
      GROUP BY p.currency, r.month, r.last30 ORDER BY p.currency`,
    sql`
      SELECT currency, to_char(date_trunc('month', at AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM') AS month, sum(amount)::bigint AS gross, sum(payment)::int AS payments
      FROM (
        SELECT currency, paid_at AS at, total_kobo AS amount, 1 AS payment FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded')
        UNION ALL SELECT p.currency, r.created_at, -r.amount_kobo, 0 FROM payment_refunds r JOIN payments p ON p.id = r.payment_id) f
      WHERE at >= (date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') - interval '11 months') AT TIME ZONE 'Africa/Lagos'
      GROUP BY 1, 2 ORDER BY 1, 2`,
  ]);
  return totals.map((t) => ({
    currency: String(t.currency), gross: Number(t.gross), vat: Number(t.vat), net: Number(t.gross) - Number(t.vat), refunded: Number(t.refunded), fees: Number(t.fees), feesUnknown: Number(t.fees_unknown),
    month: Number(t.month), last30: Number(t.last30), paid30d: Number(t.paid_30d), failed30d: Number(t.failed_30d), abandoned30d: Number(t.abandoned_30d),
    byMonth: months.filter((m) => m.currency === t.currency).map((m) => ({ month: String(m.month), gross: Number(m.gross), payments: Number(m.payments) })),
  }));
}

export interface Last30Row {
  currency: string;
  purpose: 'new' | 'upgrade' | 'renewal';
  audience: string;
  provider: string;
  /** Received in the last 30 days, incl. VAT, before refunds. */
  received: number;
  /** Sent back in the last 30 days, whenever the payment was. */
  refunded: number;
  /** Kept by the company, of the payments received in these days. */
  fees: number;
  feesUnknown: number;
  payments: number;
}

/** The last 30 days split every way the page shows it; the page adds up one way at a time. */
export async function last30Rows(): Promise<Last30Row[]> {
  const rows = await db()`
    SELECT f.currency, f.purpose, pl.audience, f.provider, sum(f.received)::bigint AS received, sum(f.refunded)::bigint AS refunded, sum(f.fee)::bigint AS fees, sum(f.unknown)::int AS fees_unknown, sum(f.payment)::int AS payments
    FROM (
      SELECT currency, purpose, plan_id, provider, total_kobo AS received, 0 AS refunded, COALESCE(fee_kobo, 0) AS fee, (fee_kobo IS NULL)::int AS unknown, 1 AS payment FROM payments
        WHERE status IN ('success', 'partially_refunded', 'refunded') AND paid_at >= now() - interval '30 days'
      UNION ALL SELECT p.currency, p.purpose, p.plan_id, p.provider, 0, r.amount_kobo, 0, 0, 0 FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
        WHERE r.created_at >= now() - interval '30 days') f
    JOIN api_plans pl ON pl.id = f.plan_id GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`;
  return rows.map((r) => ({
    currency: String(r.currency), purpose: r.purpose as Last30Row['purpose'], audience: String(r.audience), provider: String(r.provider),
    received: Number(r.received), refunded: Number(r.refunded), fees: Number(r.fees), feesUnknown: Number(r.fees_unknown), payments: Number(r.payments),
  }));
}

/**
 * Of the subscriptions that were paying `days` ago, how many are not paying
 * now. Somebody who left and came back is not lost, and somebody who joined and
 * left within the period was never in the group. `only` limits it, for tests.
 */
export async function churn(days: number, only: string[] | null = null): Promise<{ from: number; lost: number; percent: number | null }> {
  const [r] = await db()`
    WITH s AS (
      SELECT DISTINCT subscription_id AS id FROM subscription_changes WHERE ${only}::text[] IS NULL OR subscription_id = ANY(${only}::text[])),
    states AS (
      SELECT (SELECT status FROM subscription_changes c WHERE c.subscription_id = s.id AND c.created_at <= now() - make_interval(days => ${days}) ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS before,
             (SELECT status FROM subscription_changes c WHERE c.subscription_id = s.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS after FROM s)
    SELECT count(*)::int AS n, count(*) FILTER (WHERE after NOT IN ('active', 'past_due'))::int AS lost FROM states WHERE before IN ('active', 'past_due')`;
  const [from, lost] = [Number(r!.n), Number(r!.lost)];
  return { from, lost, percent: from ? Math.round((lost / from) * 1000) / 10 : null };
}
