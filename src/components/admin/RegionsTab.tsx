import { adminApi } from '../../lib/adminApi';
import { REPORT_CATEGORY_LABEL } from '../../types/community';
import { Globe } from '../ui/icons';
import { Card, CardHeader, EmptyState } from '../ui/primitives';
import { LoadState, useLoad } from './shared';

interface Regions {
  countries: Array<{ country: string | null; users: number; active: number; checks: number; highRisk: number; reports: number; topCategory: string | null }>;
  languages: Array<{ code: string; name: string; users: number }>;
  /** null when the admin may not see billing. */
  money: { renewals: number; payments: Array<{ currency: string; provider: string; paid: number; failed: number; netMinor: number }> } | null;
}

const names = new Intl.DisplayNames(['en'], { type: 'region' });
const amount = (minor: number, currency: string) => {
  const f = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' });
  return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
};
const TH = 'py-2.5 px-3 text-start font-medium whitespace-nowrap';
const NUM = 'py-2.5 px-3 tabular-nums whitespace-nowrap';

/** Use by country, languages, and payments with each currency on its own line. */
export function RegionsTab() {
  const { data, error, loading, reload } = useLoad(() => adminApi<Regions>('/regions'), []);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <Card padded={false} className="overflow-hidden">
        <div className="p-4 sm:p-5">
          <CardHeader title="Countries" description="From the country people chose at sign-up. Activity, checks and scam reports cover the last 30 days." />
        </div>
        {data.countries.length === 0 ? (
          <EmptyState icon={Globe} title="No accounts yet" description="Countries appear here once people sign up." />
        ) : (
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full text-[13px]">
              <thead className="bg-sunken text-ink-muted">
                <tr>
                  <th scope="col" className={TH}>Country</th>
                  <th scope="col" className={TH}>Users</th>
                  <th scope="col" className={TH}>Active</th>
                  <th scope="col" className={TH}>Checks</th>
                  <th scope="col" className={TH}>High risk</th>
                  <th scope="col" className={TH}>Scam reports</th>
                  <th scope="col" className={TH}>Most reported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.countries.map((r) => (
                  <tr key={r.country ?? '-'}>
                    <th scope="row" className="py-2.5 px-3 text-start font-medium text-ink">{r.country ? names.of(r.country) : 'Not given'}</th>
                    <td className={NUM}>{r.users}</td>
                    <td className={NUM}>{r.active}</td>
                    <td className={NUM}>{r.checks}</td>
                    <td className={NUM}>{r.highRisk}</td>
                    <td className={NUM}>{r.reports}</td>
                    <td className="py-2.5 px-3 text-ink-muted">{r.topCategory ? (REPORT_CATEGORY_LABEL as Record<string, string>)[r.topCategory] ?? r.topCategory : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="grid md:grid-cols-2 gap-4 items-start">
        <Card>
          <CardHeader title="Languages" description="The language each account uses." />
          <dl className="mt-3 text-[13px] space-y-2">
            {data.languages.map((l) => (
              <div key={l.code} className="flex justify-between gap-3"><dt className="text-ink-muted">{l.name}</dt><dd className="tabular-nums">{l.users}</dd></div>
            ))}
          </dl>
        </Card>
        {data.money && (
          <Card>
            <CardHeader title="Payments by currency" description="Last 30 days, less refunds, VAT included. Currencies are never added together." />
            <dl className="mt-3 text-[13px] space-y-3">
              {data.money.payments.length === 0 && <p className="text-ink-muted">No payments in the last 30 days.</p>}
              {data.money.payments.map((p) => (
                <div key={`${p.currency}-${p.provider}`} className="flex justify-between gap-3">
                  <dt className="min-w-0"><span className="block text-ink capitalize">{p.provider}</span><span className="text-ink-muted">{p.paid} paid, {p.failed} failed</span></dt>
                  <dd className="tabular-nums font-medium text-ink shrink-0">{amount(p.netMinor, p.currency)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-line pt-3"><dt className="text-ink-muted">Plans renewing in the next 30 days</dt><dd className="tabular-nums">{data.money.renewals}</dd></div>
            </dl>
          </Card>
        )}
      </div>
    </div>
  );
}
