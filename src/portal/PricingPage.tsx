/** Developer plans and limits. Reads the same active plan rows checkout charges from. */
import { useState } from 'react';
import { Notice, SegmentedControl, Skeleton } from '../components/ui/primitives';
import { span } from '../lib/planText';
import { currencyName, planPrice, PriceCountry, PriceNote, usePublicPlans, type PricedPlan } from '../lib/publicPlans';
import { Link } from './Link';

interface Plan extends PricedPlan {
  id: string;
  audience: 'personal' | 'organization' | 'developer';
  name: string;
  appMonthlyChecks: number | null;
  sentryMonthlyMessages: number | null;
  maxMembers?: number | null;
  activityDays?: number | null;
  liveMonthlyQuota?: number;
  testMonthlyQuota?: number;
  ratePerMinute?: number;
  maxUploadMb?: number;
  maxKeys?: number;
  maxWebhooks?: number;
}

const fmt = (n: number | undefined) => (n === undefined ? '—' : n.toLocaleString('en-NG'));

const ROWS: Array<[string, (p: Plan) => string]> = [
  ['Live API requests a month', (p) => fmt(p.liveMonthlyQuota)],
  ['Sandbox API requests a month', (p) => fmt(p.testMonthlyQuota)],
  ['Requests a minute, per key', (p) => fmt(p.ratePerMinute)],
  ['Largest upload', (p) => (p.maxUploadMb === undefined ? '—' : `${p.maxUploadMb} MB`)],
  ['API keys', (p) => fmt(p.maxKeys)],
  ['Webhook endpoints', (p) => fmt(p.maxWebhooks)],
];

const orNone = (n: number | null | undefined) => (n == null ? 'No limit' : fmt(n));
const APP_ROWS: typeof ROWS = [
  ['Checks in the app a month', (p) => orNone(p.appMonthlyChecks)],
  ['Sentry messages a month', (p) => orNone(p.sentryMonthlyMessages)],
];
const TEAM_ROWS: typeof ROWS = [
  ['Checks a month, shared by the team', (p) => orNone(p.appMonthlyChecks)],
  ['Sentry messages a month, shared', (p) => orNone(p.sentryMonthlyMessages)],
  ['Team members', (p) => orNone(p.maxMembers)],
  ['Activity log', (p) => (p.activityDays == null ? 'All of it' : span(p.activityDays))],
];

export function PricingPage() {
  const { data, failed, country, choose } = usePublicPlans<Plan>();
  const [audience, setAudience] = useState<'developer' | 'organization'>('developer');
  const [interval, setInterval] = useState<'monthly' | 'yearly'>('monthly');

  const plans = (data?.plans ?? []).filter((p) => p.audience === audience);
  const rows = audience === 'organization' ? [...TEAM_ROWS, ...ROWS] : [...ROWS, ...APP_ROWS];
  const price = (p: Plan) => planPrice(p, data?.market ?? null, interval === 'yearly').main;
  const pay = (p: Plan) => planPrice(p, data?.market ?? null, interval === 'yearly').pay;
  const per = interval === 'yearly' ? 'a year' : 'a month';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
      <h1 className="text-[28px] font-semibold text-ink">Pricing and limits</h1>
      <p className="text-[15px] text-ink-muted mt-2 max-w-2xl leading-7">
        Prices are in {currencyName(data?.market?.currency ?? 'NGN')}{data?.vatPercent != null ? `, plus ${data.vatPercent}% VAT at checkout` : ''}. Sandbox and live requests are counted separately, and both reset
        each month.
      </p>
      <div className="mt-6 flex flex-col sm:flex-row sm:justify-between gap-3">
        <SegmentedControl
          label="Plans for"
          value={audience}
          onChange={setAudience}
          options={[
            { value: 'developer', label: 'Developers' },
            { value: 'organization', label: 'Organisations' },
          ]}
        />
        <SegmentedControl
          label="Billing period"
          value={interval}
          onChange={setInterval}
          options={[
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly' },
          ]}
        />
      </div>

      <div className="mt-4 space-y-2">
        <PriceCountry id="portal-price-country" country={country} onChange={choose} />
        <PriceNote market={data?.market ?? null} className="text-[13px] leading-6 text-ink-muted max-w-2xl" />
      </div>

      {failed && <Notice tone="critical" className="mt-6">Prices could not be loaded. Refresh the page to try again.</Notice>}
      {!data && !failed && <Skeleton className="h-72 rounded-2xl mt-6" />}
      {data && plans.length === 0 && <p className="mt-6 text-[14px] text-ink-muted">No plans are on sale here right now.</p>}

      {plans.length > 0 && (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 md:hidden">
            {plans.map((p) => (
              <section key={p.id} className="border border-line rounded-2xl p-5 bg-surface">
                <h2 className="text-[15px] font-semibold text-ink">{p.name}</h2>
                <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                  {price(p)} {!p.isFree && <span className="text-[13px] font-normal text-ink-faint">{per}</span>}
                </p>
                {pay(p) && <p className="mt-1 text-[13px] text-ink-muted">{`You pay ${pay(p)}`}</p>}
                <dl className="mt-4 space-y-2 text-[13px]">
                  {rows.map(([label, get]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-ink-muted">{label}</dt>
                      <dd className="text-ink tabular-nums">{get(p)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          <div className="mt-6 hidden md:block border border-line rounded-2xl overflow-x-auto bg-surface">
            <table className="w-full min-w-[820px] table-fixed text-start text-[14px]">
              <thead>
                <tr className="border-b border-line align-bottom">
                  <th scope="col" className="w-[28%] p-5 text-[13px] font-medium text-ink-muted">Plan</th>
                  {plans.map((p) => (
                    <th scope="col" key={p.id} className="p-5">
                      <span className="block text-[15px] font-semibold text-ink">{p.name}</span>
                      <span className="block text-xl font-semibold text-ink tabular-nums mt-1">{price(p)}</span>
                      <span className="block text-xs font-normal text-ink-faint">{p.isFree ? 'No card needed' : per}</span>
                      {pay(p) && <span className="block text-xs font-normal text-ink-muted mt-0.5">{`You pay ${pay(p)}`}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(([label, get]) => (
                  <tr key={label}>
                    <th scope="row" className="px-5 py-3.5 font-normal text-ink-muted">{label}</th>
                    {plans.map((p) => (
                      <td key={p.id} className="px-5 py-3.5 text-ink tabular-nums">{get(p)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="mt-8 flex flex-wrap gap-3">
        <a href="/#/billing" className="h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium inline-flex items-center hover:bg-brand-hover">
          Choose a plan
        </a>
        <Link href="/developers/docs/rate-limits" className="h-11 px-5 rounded-full border border-line-strong bg-surface text-ink text-sm font-medium inline-flex items-center hover:bg-sunken">
          How limits work
        </Link>
      </div>
    </div>
  );
}
