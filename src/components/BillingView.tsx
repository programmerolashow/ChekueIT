import { numberLocale } from '../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  billingApi,
  longDate,
  printInvoice,
  type BillingDetails,
  type BillingOverview,
  type BillingPayment,
  type BillingPlan,
  type BillingQuote,
  type Interval,
  type PayProvider,
  type PayProviderId,
} from '../lib/billingApi';
import { money } from '../shared/currencies';
import { currencyName, RatesCredit } from '../lib/publicPlans';
import { span } from '../lib/planText';
import { AlertCircle, AlertTriangle, CheckCircle2, FileText, Lock, RefreshCw, Wallet } from './ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, cx, EmptyState, Field, Input, Notice, PageHeader, SegmentedControl, Sheet, Skeleton, Textarea, type Tone } from './ui/primitives';

type Audience = BillingOverview['audience'];

const AUDIENCE_TAB: Record<Audience, string> = { personal: 'Personal', organization: 'Organisation', developer: 'Developer' };

const AUDIENCE_INTRO: Record<Audience, string> = {
  personal: 'For people who check documents, links and QR codes for themselves.',
  organization: 'For businesses and institutions. Higher check limits, plus API access for your systems.',
  developer: 'For building ChekueIT into your own apps through the API.',
};


const STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'low' },
  past_due: { label: 'Payment overdue', tone: 'elevated' },
  cancelled: { label: 'Ended', tone: 'neutral' },
  expired: { label: 'Ended', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'critical' },
};

const PAYMENT_STATUS: Record<BillingPayment['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'neutral' },
  success: { label: 'Paid', tone: 'low' },
  failed: { label: 'Failed', tone: 'critical' },
  abandoned: { label: 'Not completed', tone: 'neutral' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  partially_refunded: { label: 'Part refunded', tone: 'neutral' },
};

/** ?payment=… set when the payment page sends the person back. */
function readPaymentFlag(): string | null {
  const q = window.location.hash.split('?')[1];
  return q ? new URLSearchParams(q).get('payment') : null;
}
function clearPaymentFlag() {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/billing`);
}

function count(n: number | null | undefined, unit: string): string {
  if (n === null || n === undefined) return `No monthly limit on ${unit}`;
  return `${n.toLocaleString(numberLocale())} ${unit}`;
}

/* ------------------------------------------------------------- Usage bar */

function Meter({ label, used, limit, note }: { label: string; used: number; limit: number | null; note?: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone = limit && pct >= 100 ? 'bg-risk-critical' : limit && pct >= 80 ? 'bg-risk-elevated' : 'bg-brand';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-ink">{label}</span>
        <span className="text-ink-muted tabular-nums">
          {used.toLocaleString(numberLocale())} {limit === null ? 'used · no limit' : `of ${limit.toLocaleString(numberLocale())}`}
        </span>
      </div>
      {limit !== null && (
        <div className="mt-2 h-2 rounded-full bg-sunken overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-label={label}>
          <div className={cx('h-full rounded-full', tone)} style={{ width: `${pct}%` }} />
        </div>
      )}
      {note && <p className="text-xs text-ink-faint mt-1.5">{note}</p>}
    </div>
  );
}

/* ------------------------------------------------------------ Plan cards */

function PlanCard({
  plan,
  market,
  interval,
  current,
  scheduled,
  action,
  onChoose,
  busy,
}: {
  plan: BillingPlan;
  market: BillingOverview['market'];
  interval: Interval;
  current: boolean;
  scheduled: boolean;
  action: string | null;
  onChoose: () => void;
  busy: boolean;
}) {
  const shown = plan.local ?? plan.pay ?? { monthly: plan.priceMonthlyKobo, yearly: plan.priceYearlyKobo };
  const currency = plan.local ? market.currency : plan.pay ? market.payCurrency : 'NGN';
  const price = shown[interval];
  const perMonth = interval === 'yearly' && price > 0 ? Math.round(price / 12) : null;
  const checks = count(plan.appMonthlyChecks, plan.audience === 'organization' ? 'checks a month, shared by your team' : 'checks a month');
  const api =
    plan.liveMonthlyQuota !== undefined
      ? [
          ...(plan.liveMonthlyQuota > 0 ? [`${plan.liveMonthlyQuota.toLocaleString(numberLocale())} live API requests a month`] : []),
          `${(plan.testMonthlyQuota ?? 0).toLocaleString(numberLocale())} sandbox API requests a month`,
          `${plan.ratePerMinute} API requests a minute for each key`,
          plan.liveMonthlyQuota > 0 ? `${plan.maxKeys} API key${plan.maxKeys === 1 ? '' : 's'}` : 'One API key, for the sandbox only',
          plan.maxWebhooks ? `${plan.maxWebhooks} webhooks` : 'No webhooks',
        ]
      : [];
  const pace =
    plan.checksPerMinute != null && plan.checksPerHour != null
      ? [`Up to ${plan.checksPerMinute} checks a minute, ${plan.checksPerHour} an hour`]
      : [];
  const sentry = count(plan.sentryMonthlyMessages, plan.audience === 'organization' ? 'Sentry messages a month, shared' : 'Sentry messages a month');
  const team = plan.audience === 'organization' ? [plan.maxMembers ? `Up to ${plan.maxMembers} people in the team` : 'Any team size', plan.activityDays ? `Activity log for ${span(plan.activityDays)}` : 'Full activity log'] : [];
  const history = plan.audience === 'organization' ? [] : [plan.historyDays ? `Check history for ${span(plan.historyDays)}` : 'Full check history'];
  const guard = [plan.browserGuard ? 'Browser Guard: full protection' : 'Browser Guard: basic protection'];
  // Developers buy API capacity first; everyone else buys checks first.
  const features = plan.audience === 'developer' ? [...api, checks, ...pace, sentry, ...guard, ...history] : [checks, ...pace, sentry, ...guard, ...team, ...history, ...api];
  return (
    <div className={cx('flex flex-col rounded-2xl border p-4 sm:p-5', current ? 'border-brand bg-brand-soft/40' : 'border-line bg-surface')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">{plan.name}</h3>
        {current && <Badge tone="brand">Your plan</Badge>}
        {scheduled && <Badge tone="neutral">From next renewal</Badge>}
      </div>
      <div className="mt-3">
        {plan.isFree ? (
          <div className="text-2xl font-semibold text-ink">Free</div>
        ) : (
          <>
            <div className="text-2xl font-semibold text-ink tabular-nums">
              {money(price, currency)}
              <span className="text-sm font-normal text-ink-muted"> {interval === 'yearly' ? '/ year' : '/ month'}</span>
            </div>
            <div className="text-xs text-ink-faint mt-0.5">
              + VAT{perMonth ? ` · ${money(perMonth, currency)} a month, 10% off` : ''}
            </div>
            {plan.pay && market.payCurrency !== currency && <div className="text-xs text-ink-muted mt-0.5">{`You pay ${money(plan.pay[interval], market.payCurrency)}`}</div>}
          </>
        )}
      </div>
      {plan.description && <p className="text-[13px] text-ink-muted mt-3 leading-5">{plan.description}</p>}
      <ul className="mt-3 space-y-1.5 text-[13px] text-ink flex-1">
        {features.map((f) => (
          <li key={f} className="flex gap-2">
            <CheckCircle2 weight="bold" className="size-4 text-brand shrink-0 mt-0.5" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      {action && (
        <Button className="mt-4" variant={current ? 'secondary' : 'primary'} block onClick={onChoose} loading={busy} disabled={current}>
          {action}
        </Button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ Way to pay */

/** Shown only when there is a choice. */
function PayWith({ providers, value, onChange }: { providers: PayProvider[]; value: PayProviderId; onChange: (id: PayProviderId) => void }) {
  if (providers.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm text-ink-muted">Pay with</span>
      <SegmentedControl label="Pay with" value={value} onChange={onChange} options={providers.map((p) => ({ value: p.id, label: p.name }))} />
    </div>
  );
}

/* --------------------------------------------------------- Confirm sheet */

function QuoteSheet({
  plan,
  interval,
  quote,
  testMode,
  providers,
  payWith,
  onPayWith,
  onClose,
  onConfirm,
  busy,
  error,
}: {
  plan: BillingPlan | null;
  interval: Interval;
  quote: BillingQuote;
  testMode: boolean;
  providers: PayProvider[];
  payWith: PayProviderId;
  onPayWith: (id: PayProviderId) => void;
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
  error: string | null;
}) {
  const paid = quote.kind === 'new' || quote.kind === 'upgrade' ? quote : null;
  /** The company works out the tax once it knows the address, so there is no final total yet. */
  const taxLater = providers.find((p) => p.id === payWith)?.addsTax ?? false;
  const amount = (minor: number) => money(minor, paid?.currency ?? 'NGN');
  const title =
    quote.kind === 'cancel'
      ? 'Move to the free plan?'
      : quote.kind === 'downgrade'
        ? `Switch to ${plan?.name} at your next renewal?`
        : quote.kind === 'upgrade'
          ? `Upgrade to ${plan?.name}`
          : `Subscribe to ${plan?.name}`;
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} block className="sm:w-auto">
            Not now
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={busy} block className="sm:w-auto" icon={paid ? Lock : undefined}>
            {paid ? (taxLater ? 'Continue to payment' : `Pay ${amount(paid.totalKobo)}`) : quote.kind === 'cancel' ? 'Cancel my plan' : 'Schedule the change'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
        {paid ? (
          <>
            <dl className="divide-y divide-line">
              <div className="flex justify-between py-2">
                <dt className="text-ink-muted">{plan?.name} ({interval})</dt>
                <dd className="tabular-nums">{amount(paid.priceKobo)}</dd>
              </div>
              {paid.creditKobo > 0 && (
                <div className="flex justify-between py-2">
                  <dt className="text-ink-muted">Credit for unused time</dt>
                  <dd className="tabular-nums">-{amount(paid.creditKobo)}</dd>
                </div>
              )}
              <div className="flex justify-between py-2">
                <dt className="text-ink-muted">{taxLater ? 'Tax where you live' : <>VAT ({paid.vatRate}%)</>}</dt>
                <dd className="tabular-nums">{taxLater ? 'Shown before you pay' : amount(paid.vatKobo)}</dd>
              </div>
              <div className="flex justify-between py-2 font-semibold">
                <dt>{taxLater ? 'Total before tax' : 'Total today'}</dt>
                <dd className="tabular-nums">{amount(taxLater ? paid.subtotalKobo : paid.totalKobo)}</dd>
              </div>
            </dl>
            {paid.local && (
              <p className="text-[13px] text-ink-muted leading-5">{`This is about ${money(paid.local.totalMinor, paid.local.currency)}. You are charged in ${currencyName(paid.currency)}, and your bank converts it at its own rate.`}</p>
            )}
            <PayWith providers={providers} value={payWith} onChange={onPayWith} />
            <p className="text-[13px] text-ink-muted leading-5">
              {taxLater ? (
                <>
                  {paid.kind === 'upgrade' ? 'Your new plan starts as soon as the payment is confirmed. ' : 'Your plan starts as soon as the payment is confirmed. '}
                  It renews automatically every {interval === 'yearly' ? 'year' : 'month'} at {amount(paid.priceKobo)} plus tax, until you cancel. Paddle sells the plan for us and sends you the tax invoice.
                </>
              ) : (
                <>
                  {paid.kind === 'upgrade' ? 'Your new plan starts as soon as the payment is confirmed. ' : 'Your plan starts as soon as the payment is confirmed. '}
                  If you pay by card, it renews automatically every {interval === 'yearly' ? 'year' : 'month'} at {amount(paid.renewalKobo)}, VAT included, until you cancel. {payWith === 'flutterwave' ? "You pay on Flutterwave's secure page." : "You pay on Paystack's secure page."}
                </>
              )}
            </p>
            {testMode && (
              <Notice tone="neutral" icon={AlertTriangle}>
                {payWith !== 'paystack'
                  ? 'Payments are in test mode. No real money is charged.'
                  : "Test mode: no real money moves. Use Paystack's test card 4084 0840 8408 4081, any future expiry date, CVV 408."}
              </Notice>
            )}
          </>
        ) : quote.kind === 'downgrade' ? (
          <p className="text-ink-muted leading-6">
            {taxLater ? (
              <>You keep your current plan until {longDate(quote.effectiveIso)}. From then on you move to {plan?.name} ({interval}) at {money(quote.priceKobo, quote.currency)} + tax. Nothing is charged today.</>
            ) : (
              <>You keep your current plan until {longDate(quote.effectiveIso)}. From then on you move to {plan?.name} ({interval}) at {money(quote.priceKobo, quote.currency)} + VAT. Nothing is charged today.</>
            )}
          </p>
        ) : quote.kind === 'cancel' ? (
          <p className="text-ink-muted leading-6">
            Your paid plan stays active until {longDate(quote.effectiveIso)}, then your account moves to the free plan. You won't be charged again. Your history stays for 90 more days. After that, it is kept for as long as your plan allows.
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ View */

export function BillingView({ uid }: { uid: string | null }) {
  const [data, setData] = useState<BillingOverview | null>(null);
  const [payments, setPayments] = useState<BillingPayment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interval, setBillingInterval] = useState<Interval>('monthly');
  const [choosing, setChoosing] = useState<{ plan: BillingPlan | null; quote: BillingQuote } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'cancel' | null>(null);
  const [flag, setFlag] = useState<string | null>(() => readPaymentFlag());
  const [message, setMessage] = useState<string | null>(null);
  const [picked, setPicked] = useState<PayProviderId | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [o, p] = await Promise.all([billingApi.overview(), billingApi.payments()]);
      setData(o);
      setPayments(p.payments);
      if (o.subscription?.inForce) setBillingInterval((cur) => (o.subscription ? o.subscription.interval : cur));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load billing.');
    }
  }, []);

  useEffect(() => {
    if (uid) void load();
  }, [uid, load]);

  useEffect(() => {
    if (flag) clearPaymentFlag();
  }, [flag]);

  const sub = data?.subscription ?? null;
  const active = sub && sub.inForce ? sub : null;
  const providers = data?.providers ?? [];
  const payWith = picked ?? providers[0]?.id ?? 'paystack';
  const current = data?.plans.find((p) => p.id === data.currentPlanId) ?? null;
  const market = data?.market;
  /** The local currency can be paid in, but this subscription was bought in another one. */
  const keepsCurrency = !!active && !!market && market.chargeCurrency !== active.currency;
  const shownPlans = data?.plans.filter((p) => p.audience === data.audience) ?? [];

  const actionFor = useMemo(
    () =>
      (p: BillingPlan): string | null => {
        if (!data) return null;
        if (p.isFree) return active && !active.cancelAtPeriodEnd ? 'Move to free' : null;
        if (active && active.planId === p.id && active.interval === interval) return 'Current plan';
        if (!active) return data.complimentary && data.currentPlanId === p.id ? 'Subscribe' : `Choose ${p.name}`;
        const price = (x: BillingPlan, i: Interval) => (i === 'yearly' ? x.priceYearlyKobo / 12 : x.priceMonthlyKobo);
        const curPlan = data.plans.find((x) => x.id === active.planId);
        const up = !(active.interval === 'yearly' && interval === 'monthly') && (!curPlan || price(p, interval) > price(curPlan, active.interval) || (p.id === active.planId && interval === 'yearly'));
        return up ? `Upgrade to ${p.name}` : `Switch to ${p.name}`;
      },
    [data, active, interval]
  );

  const choose = async (plan: BillingPlan) => {
    setActionError(null);
    setBusy(plan.id);
    try {
      const quote = await billingApi.quote(plan.id, interval, payWith);
      setChoosing({ plan, quote });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not prepare that change.');
    } finally {
      setBusy(null);
    }
  };

  /** Another company may charge in another currency, so the price is asked again before it is shown. */
  const payWithOther = async (id: PayProviderId) => {
    if (!choosing?.plan || busy) return;
    setActionError(null);
    setBusy('confirm');
    try {
      const quote = await billingApi.quote(choosing.plan.id, interval, id);
      setPicked(id);
      setChoosing({ plan: choosing.plan, quote });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not prepare that change.');
    } finally {
      setBusy(null);
    }
  };

  const confirmChoice = async () => {
    if (!choosing) return;
    setActionError(null);
    setBusy('confirm');
    try {
      const r =
        choosing.quote.kind === 'cancel'
          ? await billingApi.cancel().then((x) => ({ action: 'cancelling' as const, effectiveIso: x.endsAtIso }))
          : await billingApi.checkout(choosing.plan!.id, interval, payWith, 'totalKobo' in choosing.quote ? choosing.quote : null);
      if (r.action === 'redirect') {
        window.location.assign(r.authorizationUrl);
        return;
      }
      setChoosing(null);
      setMessage(r.action === 'scheduled' ? `Done. Your plan changes on ${longDate(r.effectiveIso)}.` : `Done. Your plan ends on ${longDate(r.effectiveIso)}.`);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setActionError(null);
    setBusy(key);
    try {
      const r = (await fn()) as { action?: string; authorizationUrl?: string };
      if (r?.action === 'redirect' && r.authorizationUrl) {
        window.location.assign(r.authorizationUrl);
        return;
      }
      setMessage(done);
      setConfirm(null);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  const openInvoice = async (id: string) => {
    setActionError(null);
    try {
      printInvoice(await billingApi.invoice(id));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not open the invoice.');
    }
  };

  if (!uid) {
    return (
      <div className="space-y-6">
        <PageHeader title="Subscription & billing" />
        <EmptyState icon={Wallet} title="Sign in to see your plan" description="Your plan, usage and invoices appear here once you sign in." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription & billing"
        description="Your plan, what you've used this month, and your payments. VAT is added at checkout."
        actions={<Button size="sm" icon={RefreshCw} onClick={() => void load()}>Refresh</Button>}
      />

      {flag === 'success' && active && (
        <Notice tone="low" icon={CheckCircle2} action={<Button size="sm" variant="ghost" onClick={() => setFlag(null)}>Dismiss</Button>}>
          Payment confirmed. Your plan is active and a receipt is on its way to your email.
        </Notice>
      )}
      {flag === 'failed' && (
        <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" variant="ghost" onClick={() => setFlag(null)}>Dismiss</Button>}>
          The payment did not go through and you have not been charged. Your plan has not changed. You can try again.
        </Notice>
      )}
      {flag === 'review' && (
        <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" variant="ghost" onClick={() => setFlag(null)}>Dismiss</Button>}>
          A payment arrived, but it does not match your plan or your order, so your plan has not changed. Do not pay again. Our team has been told. Contact support if you need help.
        </Notice>
      )}
      {(flag === 'pending' || flag === 'unknown' || (flag === 'success' && data && !active)) && (
        <Notice tone="neutral" icon={AlertTriangle} action={<Button size="sm" variant="ghost" onClick={() => setFlag(null)}>Dismiss</Button>}>
          We haven't had confirmation of your payment yet. If you completed the payment, your plan updates within a few minutes. Refresh to check.
        </Notice>
      )}
      {message && (
        <Notice tone="low" icon={CheckCircle2} action={<Button size="sm" variant="ghost" onClick={() => setMessage(null)}>Dismiss</Button>}>
          {message}
        </Notice>
      )}
      {actionError && !choosing && <Notice tone="critical" icon={AlertCircle}>{actionError}</Notice>}
      {error && (
        <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" onClick={() => void load()}>Retry</Button>}>
          {error}
        </Notice>
      )}

      {!data && !error && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      )}

      {data && (
        <>
          {data.testMode && (
            <Notice tone="neutral" icon={AlertTriangle}>
              Payments are in test mode. No real money is charged.
            </Notice>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Your plan"
                action={sub ? <Badge tone={STATUS[sub.status]?.tone ?? 'neutral'}>{STATUS[sub.status]?.label ?? sub.status}</Badge> : <Badge tone="neutral">Free</Badge>}
              />
              <div className="mt-3">
                <div className="text-xl font-semibold text-ink">{current ? `${AUDIENCE_TAB[current.audience]} ${current.name}` : 'Free'}</div>
                {active ? (
                  <div className="text-sm text-ink-muted mt-1 space-y-1">
                    <p>
                      {active.plusTax ? <>{money(active.priceMinor ?? 0, active.currency)} + tax, billed {active.interval}.</> : <>{money(active.priceMinor ?? 0, active.currency)} + VAT, billed {active.interval}.</>}
                    </p>
                    {active.status === 'past_due' ? (
                      <p className="text-risk-elevated-ink">
                        Your renewal payment didn't go through. You keep this plan until {longDate(active.graceUntilIso)}; pay before then to keep it.
                      </p>
                    ) : active.cancelAtPeriodEnd ? (
                      <p>Ends on {longDate(active.currentPeriodEndIso)}. You won't be charged again.</p>
                    ) : (
                      <p>
                        <span>{active.card ? `Renews on ${longDate(active.currentPeriodEndIso)}` : `Due for renewal on ${longDate(active.currentPeriodEndIso)}`}</span>
                        {active.card ? (active.card.last4 ? ` with ${active.card.brand ?? 'card'} •••• ${active.card.last4}` : ` with ${active.card.brand ?? 'card'}`) : '. You paid without a saved card, so we will email you to pay when it is due'}.
                        {data.nextPayment && (active.plusTax ? ` Next payment: ${money(data.nextPayment.totalKobo, data.nextPayment.currency)} plus tax.` : ` Next payment: ${money(data.nextPayment.totalKobo, data.nextPayment.currency)}, VAT included.`)}
                      </p>
                    )}
                    {active.pendingPlanName && (
                      <p>
                        Changes to {active.pendingPlanName} ({active.pendingInterval}) on {longDate(active.currentPeriodEndIso)}.
                      </p>
                    )}
                  </div>
                ) : sub?.status === 'suspended' ? (
                  <p className="text-sm text-ink-muted mt-1">Your subscription is suspended{sub.suspendedReason ? `: ${sub.suspendedReason}` : '.'} Contact support to restore it.</p>
                ) : data.complimentary ? (
                  <p className="text-sm text-ink-muted mt-1">This plan was given to your account by ChekueIT. There's nothing to pay.</p>
                ) : (
                  <p className="text-sm text-ink-muted mt-1">
                    {sub?.endedAtIso ? `Your paid plan ended on ${longDate(sub.endedAtIso)}. ` : ''}Upgrade any time for more checks.
                  </p>
                )}
              </div>
              {active?.status === 'past_due' && (
                <div className="mt-4">
                  <PayWith providers={providers} value={payWith} onChange={setPicked} />
                </div>
              )}
              {active && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {active.status === 'past_due' && (
                    <Button variant="primary" size="sm" icon={Lock} loading={busy === 'overdue'} onClick={() => run('overdue', () => billingApi.payOverdue(payWith), 'Payment started.')}>
                      Pay now
                    </Button>
                  )}
                  {active.cancelAtPeriodEnd ? (
                    <Button variant="primary" size="sm" loading={busy === 'resume'} onClick={() => run('resume', billingApi.resume, 'Your plan will continue and renew as normal.')}>
                      Keep my plan
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setConfirm('cancel')}>
                      Cancel plan
                    </Button>
                  )}
                  {active.pendingPlanId && (
                    <Button size="sm" variant="ghost" loading={busy === 'undo'} onClick={() => run('undo', billingApi.undoChange, 'Scheduled change removed.')}>
                      Keep my current plan
                    </Button>
                  )}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader title="This month's usage" description={`${longDate(data.usage.periodStartIso)} to ${longDate(data.usage.resetsAtIso)}. Unused checks, messages and requests do not carry over.`} />
              <div className="mt-4 space-y-5">
                {data.usage.team && (
                  <Meter label={`Shared with ${data.usage.team.orgName}`} used={data.usage.team.used} limit={data.usage.team.limit} note="Your checks come from here first, then from your own plan." />
                )}
                <Meter
                  label={data.usage.team ? 'Your own checks' : 'Checks'}
                  used={data.usage.checksUsed}
                  limit={data.usage.checksLimit}
                  note={data.usage.checksLimit !== null && data.usage.checksUsed >= data.usage.checksLimit ? "You've used all your checks this month. Upgrade to keep checking now, or wait for the reset." : undefined}
                />
                <Meter
                  label="Sentry messages"
                  used={data.usage.sentry.used}
                  limit={data.usage.sentry.limit}
                  note={data.usage.team && data.usage.sentry.limit !== null ? "Your team's shared messages and your own, together." : undefined}
                />
                {!!data.usage.apiLiveLimit && <Meter label="Live API requests" used={data.usage.apiLiveUsed ?? 0} limit={data.usage.apiLiveLimit} />}
                {!!data.usage.apiTestLimit && <Meter label="Sandbox API requests" used={data.usage.apiTestUsed ?? 0} limit={data.usage.apiTestLimit} />}
                {!!data.usage.keysLimit && (
                  <p className="text-[13px] text-ink-muted">
                    {`API keys: ${data.usage.keysUsed ?? 0} of ${data.usage.keysLimit}. Webhooks: ${data.usage.webhooksUsed ?? 0} of ${data.usage.webhooksLimit ?? 0}.`}
                  </p>
                )}
              </div>
            </Card>
          </div>

          <section className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold text-ink">{AUDIENCE_TAB[data.audience]} plans</h2>
                <p className="text-[13px] text-ink-muted mt-0.5">
                  {AUDIENCE_INTRO[data.audience]} Prices exclude VAT ({data.vatPercent}%). Pay yearly and save 10%.
                </p>
              </div>
              <SegmentedControl
                label="Billing period"
                value={interval}
                onChange={setBillingInterval}
                options={[
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'yearly', label: 'Yearly · save 10%' },
                ]}
              />
            </div>
            {market && !market.country && <p className="text-[13px] text-ink-muted">Prices are in Nigerian naira. Set your country in Settings to see them in your currency.</p>}
            {market && keepsCurrency && (
              <Notice tone="neutral" icon={AlertCircle}>
                {`Your plan stays in ${currencyName(active!.currency)}, the currency you bought it in. To pay in ${currencyName(market.chargeCurrency)}, cancel your plan, let it end, then subscribe again.`}
              </Notice>
            )}
            {market && !keepsCurrency && market.currency !== market.payCurrency && (
              <Notice tone="neutral" icon={AlertCircle}>
                {`Prices in ${currencyName(market.currency)} are a guide. You can't pay in this currency yet, so you are charged in ${currencyName(market.payCurrency)}.`}
              </Notice>
            )}
            {!data.paymentsReady && <Notice tone="neutral" icon={AlertTriangle}>Payments aren't switched on yet. You can see the plans, but can't subscribe right now.</Notice>}
            {data.paymentsReady && !data.checkoutOpen && <Notice tone="neutral" icon={AlertTriangle}>New subscriptions are paused for a moment. Please check back soon.</Notice>}
            <div className={cx('grid gap-4 sm:grid-cols-2', shownPlans.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3')}>
              {shownPlans.map((p) => {
                const isCurrent = active ? active.planId === p.id && active.interval === interval : data.currentPlanId === p.id && (p.isFree || data.complimentary);
                return (
                  <PlanCard
                    key={p.id}
                    plan={p}
                    market={data.market}
                    interval={interval}
                    current={isCurrent}
                    scheduled={!!active?.pendingPlanId && active.pendingPlanId === p.id && active.pendingInterval === interval}
                    action={isCurrent ? (p.isFree ? null : 'Current plan') : data.paymentsReady && (data.checkoutOpen || p.isFree) && sub?.status !== 'suspended' ? actionFor(p) : null}
                    onChoose={() => void choose(p)}
                    busy={busy === p.id}
                  />
                );
              })}
            </div>
            {data.market.currency !== 'NGN' && <p className="text-xs text-ink-faint"><RatesCredit /></p>}
          </section>

          <BillingDetailsCard />

          <Card>
            <CardHeader title="Payments and invoices" description="Every payment attempt on your account. Paid ones have an invoice you can print or save as PDF." />
            <div className="mt-3">
              {!payments ? (
                <Skeleton className="h-20" />
              ) : payments.length === 0 ? (
                <p className="text-sm text-ink-muted py-4">No payments yet.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {payments.map((p) => (
                    <li key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium text-ink">{p.planName} ({p.interval})</span>
                          <Badge tone={PAYMENT_STATUS[p.status].tone}>{PAYMENT_STATUS[p.status].label}</Badge>
                          {p.purpose === 'renewal' && <span className="text-xs text-ink-faint">Renewal</span>}
                          {p.purpose === 'upgrade' && <span className="text-xs text-ink-faint">Upgrade</span>}
                        </div>
                        <div className="text-xs text-ink-muted mt-0.5">
                          {p.provider === 'paddle' ? (
                            <>
                              {longDate(p.paidAtIso ?? p.createdAtIso)} · {money(p.totalKobo, p.currency)} incl. tax
                              {p.failureReason && p.status === 'failed' ? ` · ${p.failureReason}` : ''}
                            </>
                          ) : (
                            <>
                              {longDate(p.paidAtIso ?? p.createdAtIso)} · {money(p.totalKobo, p.currency)} incl. VAT
                              {p.failureReason && p.status === 'failed' ? ` · ${p.failureReason}` : ''}
                            </>
                          )}
                        </div>
                      </div>
                      {p.invoiceId && (
                        <Button size="sm" icon={FileText} onClick={() => void openInvoice(p.invoiceId!)}>
                          Invoice {p.invoiceNumber}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </>
      )}

      {choosing && data && (
        <QuoteSheet
          plan={choosing.plan}
          interval={interval}
          quote={choosing.quote}
          testMode={data.testMode}
          providers={providers}
          payWith={payWith}
          onPayWith={(id) => void payWithOther(id)}
          busy={busy === 'confirm'}
          error={actionError}
          onClose={() => {
            setChoosing(null);
            setActionError(null);
          }}
          onConfirm={() => void confirmChoice()}
        />
      )}

      <ConfirmDialog
        open={confirm === 'cancel'}
        title="Cancel your plan?"
        description={active ? `You keep ${current?.name ?? 'your plan'} until ${longDate(active.currentPeriodEndIso)}, then move to the free plan. You won't be charged again. Your history stays for 90 more days. After that, it is kept for as long as your plan allows.` : undefined}
        confirmLabel="Cancel plan"
        busy={busy === 'cancel'}
        onConfirm={() => void run('cancel', billingApi.cancel, 'Your plan will end at the close of this billing period.')}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

/** What the customer wants printed on invoices issued from now on. */
function BillingDetailsCard() {
  const [saved, setSaved] = useState<BillingDetails | null>(null);
  const [form, setForm] = useState<BillingDetails>({ name: '', address: '', taxId: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);
  const load = useCallback(() => {
    setNote(null);
    billingApi
      .details()
      .then(({ details }) => {
        setSaved(details);
        setForm(details);
      })
      .catch((e: unknown) => setNote({ tone: 'critical', text: e instanceof Error ? e.message : 'Could not load your billing details.' }));
  }, []);
  useEffect(load, [load]);
  const set = (part: Partial<BillingDetails>) => {
    setNote(null);
    setForm((f) => ({ ...f, ...part }));
  };
  const changed = saved !== null && (['name', 'address', 'taxId'] as const).some((k) => form[k].trim() !== saved[k]);
  const save = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      const { details } = await billingApi.saveDetails(form);
      setSaved(details);
      setForm(details);
      setNote({ tone: 'low', text: 'Saved. Your next invoice will show these details.' });
    } catch (err) {
      setNote({ tone: 'critical', text: err instanceof Error ? err.message : 'Could not save your billing details.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Billing details" description="Printed on your next invoices. Invoices you already have do not change." />
      {note && <Notice tone={note.tone} icon={note.tone === 'low' ? CheckCircle2 : AlertCircle} className="mt-3">{note.text}</Notice>}
      {!saved ? (
        note ? <Button size="sm" className="mt-3" icon={RefreshCw} onClick={load}>Try again</Button> : <Skeleton className="h-24 mt-3" />
      ) : (
        <form className="mt-3 grid gap-4 sm:grid-cols-2" onSubmit={(e) => void save(e)}>
          <Field label="Name or company" htmlFor="bd-name" hint="Leave empty to use the name on your account.">
            <Input id="bd-name" value={form.name} maxLength={160} autoComplete="organization" onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="Tax number (optional)" htmlFor="bd-tax" hint="For example your TIN or VAT number.">
            <Input id="bd-tax" value={form.taxId} maxLength={40} onChange={(e) => set({ taxId: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Address (optional)" htmlFor="bd-address">
              <Textarea id="bd-address" rows={3} value={form.address} maxLength={400} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!changed}>Save details</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
