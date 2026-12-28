/**
 * Prices in other currencies: rates, adjustments, fixed prices, what can be
 * charged, and publishing. Nothing here touches the naira prices or anyone's
 * existing subscription.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { adminApi } from '../../lib/adminApi';
import { RatesCredit } from '../../lib/publicPlans';
import { money } from '../../shared/currencies';
import { AlertCircle, RefreshCw } from '../ui/icons';
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Select } from '../ui/primitives';
import { LoadState, Toggle, useLoad, when } from './shared';

type Ask = (r: { title: string; description?: ReactNode; confirmLabel: string; tone?: 'danger' | 'primary'; run: (reason: string) => Promise<void> }) => void;
type Band = { below: number | null; step: number; minus: number };
interface Regional {
  stale: boolean;
  lastGoodIso: string | null;
  runs: Array<{ ok: boolean; detail: string | null; currencies: number; atIso: string }>;
  autoPublish: boolean;
  driftPercent: number;
  vatPercent: number;
  versions: Array<{ id: number; by: string; note: string | null; atIso: string; ratesIso: string }>;
  plans: Array<{ id: string; name: string; audience: string; monthlyKobo: number; yearlyKobo: number }>;
  currencies: Array<{ currency: string; decimals: number; countries: string[]; rounding: Band[] }>;
  rules: Array<{ country: string; currency: string; enabled: boolean; adjustmentBps: number; minMonthlyMinor: number | null; rounding: Band[] | null; by: string | null; atIso: string }>;
  overrides: Array<{ country: string; currency: string; planId: string; monthly: number; yearly: number }>;
  preview: Array<{ country: string; currency: string; planId: string; rate: string; source: 'rate' | 'override'; monthly: number; yearly: number; liveMonthly: number | null; liveYearly: number | null }>;
  providers: Array<{ id: string; name: string; mode: 'test' | 'live' | 'unset' }>;
  providerCurrencies: Array<{ provider: string; currency: string; enabled: boolean; triedOn: string | null }>;
}
const AUDIENCE: Record<string, string> = { personal: 'Personal', organization: 'Organisation', developer: 'Developer' };
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const moneyNames = new Intl.DisplayNames(['en'], { type: 'currency' });
const bandsText = (b: Band[]) => b.map((x) => `${x.below ?? '*'}:${x.step}${x.minus ? `-${x.minus}` : ''}`).join(', ');
function readBands(text: string): Band[] | null {
  const parts = text.split(',').map((p) => /^\s*(\*|[\d.]+)\s*:\s*([\d.]+)\s*(?:-\s*([\d.]+))?\s*$/.exec(p));
  return parts.every(Boolean) ? parts.map((m) => ({ below: m![1] === '*' ? null : Number(m![1]), step: Number(m![2]), minus: Number(m![3] ?? 0) })) : null;
}

export function RegionalPricesPanel({ can, ask }: { can: (p: string) => boolean; ask: Ask }) {
  const { data, error, loading, reload } = useLoad(() => adminApi<Regional>('/billing/regional'), []);
  const [currency, setCurrency] = useState('USD');
  const [country, setCountry] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const manage = can('billing.manage');
  const changed = useMemo(() => (data?.preview ?? []).filter((p) => p.monthly !== p.liveMonthly || p.yearly !== p.liveYearly).length, [data]);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;

  const live = data.versions[0];
  const send = (path: string, method: string, body: Record<string, unknown>) => async (reason: string) => {
    await adminApi(`/billing/regional${path}`, { method, body: { ...body, reason } });
    setNote(null);
    reload();
  };
  const refresh = async () => {
    setBusy(true);
    try {
      const r = await adminApi<{ detail: string }>('/billing/regional/refresh-rates', { method: 'POST', body: {} });
      setNote({ ok: true, text: `Rates updated: ${r.detail}.` });
      reload();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'The rates could not be fetched.' });
    } finally {
      setBusy(false);
    }
  };
  const info = data.currencies.find((c) => c.currency === currency)!;
  const place = country ? `${names.of(country)} (${currency})` : currency;

  return (
    <div className="space-y-4">
      {data.stale && <Notice tone="elevated" icon={AlertCircle}>No new exchange rates for three days or more. The last published prices stay in use.</Notice>}
      {note && <Notice tone={note.ok ? 'low' : 'critical'} icon={AlertCircle}>{note.text}</Notice>}
      <Card>
        <CardHeader
          title="Published prices"
          description="Worked out from the naira prices. Publishing changes what new subscribers see and pay. Existing subscribers keep their price and currency."
          action={
            manage ? (
              <Button
                variant="primary"
                size="sm"
                disabled={!changed}
                onClick={() =>
                  ask({
                    title: 'Publish new regional prices?',
                    description: `${changed} prices change for new subscribers. Existing subscriptions keep the price they were bought at.`,
                    confirmLabel: 'Publish',
                    run: send('/publish', 'POST', {}),
                  })
                }
              >
                {changed ? `Publish ${changed} changes` : 'Nothing to publish'}
              </Button>
            ) : undefined
          }
        />
        <dl className="mt-3 grid sm:grid-cols-3 gap-3 text-[13px]">
          <div><dt className="text-ink-muted">Version in use</dt><dd className="text-ink mt-0.5">{live ? `${live.id}, published ${when(live.atIso)}` : 'None yet'}</dd></div>
          <div><dt className="text-ink-muted">Exchange rates from</dt><dd className="text-ink mt-0.5">{when(data.lastGoodIso)}</dd></div>
          <div><dt className="text-ink-muted">Automatic updates</dt><dd className="text-ink mt-0.5">{data.autoPublish ? `On, when rates move ${data.driftPercent}% or more` : 'Off'}</dd></div>
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-ink-faint">
          {manage && <Button size="sm" icon={RefreshCw} loading={busy} onClick={() => void refresh()}>Fetch rates now</Button>}
          <RatesCredit />
        </div>
        {data.versions.length > 0 && (
          <ul className="mt-4 divide-y divide-line text-[13px]">
            {data.versions.slice(0, 5).map((v) => (
              <li key={v.id} className="py-2 flex justify-between gap-3"><span>{`${v.id}. ${v.note ?? 'No note'}`}</span><span className="text-ink-muted shrink-0">{`${v.by === 'system' ? 'Automatic' : 'Administrator'} · ${when(v.atIso)}`}</span></li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="One currency" description="Choose a currency, or one country that uses it, to see and change its prices." />
        <div className="mt-3 grid sm:grid-cols-2 gap-3">
          <Field label="Currency" htmlFor="rp-currency">
            <Select id="rp-currency" value={currency} onChange={(e) => { setCurrency(e.target.value); setCountry(''); }}>
              {data.currencies.map((c) => <option key={c.currency} value={c.currency}>{`${c.currency} · ${moneyNames.of(c.currency)}`}</option>)}
            </Select>
          </Field>
          <Field label="Country" htmlFor="rp-country">
            <Select id="rp-country" value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">{info.countries.length === 1 ? names.of(info.countries[0]) : `All ${info.countries.length} countries`}</option>
              {info.countries.length > 1 && info.countries.map((c) => <option key={c} value={c}>{names.of(c)}</option>)}
            </Select>
          </Field>
        </div>
        <CurrencyRule key={`${country}:${currency}`} data={data} currency={currency} country={country} place={place} rounding={info.rounding} manage={manage} ask={ask} send={send} />
        <Prices data={data} currency={currency} country={country} place={place} manage={manage} ask={ask} send={send} />
      </Card>

      <Card>
        <CardHeader title={`Who can charge ${currency}`} description="Turn a currency on only after the payment company has approved it for our account. Until then people see the local price as a guide and pay in naira." />
        <ul className="mt-3 divide-y divide-line text-[13px]">
          {data.providers.map((p) => {
            const row = data.providerCurrencies.find((x) => x.provider === p.id && x.currency === currency);
            return (
              <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                <span>
                  <span className="text-ink font-medium">{p.name}</span>
                  <span className="block text-ink-muted">{row?.triedOn ? `A payment page opened in the sandbox on ${row.triedOn}. This is not approval.` : 'Not shown to work in the sandbox.'}{p.mode === 'test' ? ' On test keys.' : ''}</span>
                </span>
                <Toggle
                  label={`Charge ${currency}`}
                  checked={row?.enabled ?? false}
                  disabled={!manage}
                  onChange={(on) =>
                    ask({
                      title: on ? `Let ${p.name} charge ${currency}?` : `Stop ${p.name} charging ${currency}?`,
                      description: on
                        ? `New subscribers in these countries will pay in ${currency}. Confirm first that ${p.name} has approved ${currency} for our account.`
                        : `New subscribers will pay in naira. Subscriptions already in ${currency} keep renewing.`,
                      confirmLabel: on ? 'Turn on' : 'Turn off',
                      run: send('/provider-currencies', 'PUT', { provider: p.id, currency, enabled: on }),
                    })
                  }
                />
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

type Send = (path: string, method: string, body: Record<string, unknown>) => (reason: string) => Promise<void>;
type Part = { data: Regional; currency: string; country: string; place: string; manage: boolean; ask: Ask; send: Send };

function CurrencyRule({ data, currency, country, place, rounding, manage, ask, send }: Part & { rounding: Band[] }) {
  const rule = data.rules.find((r) => r.currency === currency && r.country === country) ?? data.rules.find((r) => r.currency === currency && r.country === '');
  const unit = 10 ** (data.currencies.find((c) => c.currency === currency)?.decimals ?? 2);
  const [percent, setPercent] = useState(String((rule?.adjustmentBps ?? 0) / 100));
  const [floor, setFloor] = useState(rule?.minMonthlyMinor ? String(rule.minMonthlyMinor / unit) : '');
  const [bands, setBands] = useState(rule?.rounding ? bandsText(rule.rounding) : '');
  const [shown, setShown] = useState(rule?.enabled ?? true);
  const own = bands.trim() ? readBands(bands) : null;
  const bad = !Number.isFinite(Number(percent)) || percent.trim() === '' || (floor !== '' && !(Number(floor) > 0)) || (bands.trim() !== '' && !own);
  return (
    <div className="mt-4 rounded-2xl bg-sunken p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span className="text-ink-muted">When off, people here see naira.</span>
        <Toggle label={`Show prices in ${currency}`} checked={shown} disabled={!manage} onChange={setShown} />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Adjustment, in percent" htmlFor="rp-adjust" hint="0 is the plain converted price. -20 is 20% lower.">
          <Input id="rp-adjust" inputMode="decimal" value={percent} disabled={!manage} onChange={(e) => setPercent(e.target.value)} />
        </Field>
        <Field label={`Lowest monthly price, in ${currency}`} htmlFor="rp-floor" hint="Leave empty for none.">
          <Input id="rp-floor" inputMode="decimal" value={floor} disabled={!manage} onChange={(e) => setFloor(e.target.value)} />
        </Field>
      </div>
      <Field label="Rounding" htmlFor="rp-round" hint={`Below:step-less, from small to large, * for the rest. Empty uses ${bandsText(rounding)}`}>
        <Input id="rp-round" value={bands} disabled={!manage} onChange={(e) => setBands(e.target.value)} />
      </Field>
      {manage && (
        <Button
          size="sm"
          disabled={bad}
          onClick={() =>
            ask({
              title: `Save the rules for ${place}?`,
              description: 'Turning the currency on or off acts at once. Price changes wait until you publish.',
              confirmLabel: 'Save',
              run: send('/rules', 'PUT', { currency, country, enabled: shown, adjustmentBps: Math.round(Number(percent) * 100), minMonthlyMinor: floor ? Math.round(Number(floor) * unit) : null, rounding: own }),
            })
          }
        >
          Save rules
        </Button>
      )}
    </div>
  );
}

function Prices({ data, currency, country, place, manage, ask, send }: Part) {
  const [editing, setEditing] = useState<{ planId: string; monthly: string; yearly: string } | null>(null);
  const unit = 10 ** (data.currencies.find((c) => c.currency === currency)?.decimals ?? 2);
  const priceOf = (planId: string) =>
    data.preview.find((p) => p.planId === planId && p.currency === currency && p.country === country) ?? data.preview.find((p) => p.planId === planId && p.currency === currency && p.country === '');
  if (!data.plans.some((p) => priceOf(p.id))) return <p className="mt-4 text-[13px] text-ink-muted">There is no exchange rate for this currency, so it has no prices. People see naira.</p>;
  return (
    <ul className="mt-4 divide-y divide-line text-[13px]">
      {data.plans.map((plan) => {
        const p = priceOf(plan.id);
        if (!p) return null;
        const fixed = data.overrides.some((o) => o.planId === plan.id && o.currency === currency && o.country === country);
        const pending = p.monthly !== p.liveMonthly || p.yearly !== p.liveYearly;
        const edit = editing?.planId === plan.id ? editing : null;
        const monthly = Math.round(Number(edit?.monthly) * unit);
        const yearly = Math.round(Number(edit?.yearly) * unit);
        return (
          <li key={plan.id} className="py-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-ink font-medium">{`${AUDIENCE[plan.audience]} ${plan.name}`}</span> {p.source === 'override' && <Badge tone="brand">Fixed price</Badge>} {pending && <Badge tone="elevated">Not published</Badge>}
                <div className="text-ink-muted mt-0.5 tabular-nums">{`${money(plan.monthlyKobo, 'NGN')} a month, ${money(plan.yearlyKobo, 'NGN')} a year`}</div>
              </div>
              <div className="sm:ms-auto sm:text-end tabular-nums">
                <div className="text-ink">{`${money(p.monthly, currency)} a month, ${money(p.yearly, currency)} a year`}</div>
                {pending && p.liveMonthly !== null && <div className="text-ink-muted">{`Now ${money(p.liveMonthly, currency)} and ${money(p.liveYearly ?? 0, currency)}`}</div>}
              </div>
              {manage && !edit && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setEditing({ planId: plan.id, monthly: String(p.monthly / unit), yearly: String(p.yearly / unit) })}>Set price</Button>
                  {fixed && (
                    <Button size="sm" variant="ghost" onClick={() => ask({ title: `Remove the fixed ${plan.name} price for ${place}?`, description: 'The price follows the exchange rate again once you publish.', confirmLabel: 'Remove', run: send('/overrides', 'PUT', { currency, country, planId: plan.id, remove: true }) })}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </div>
            {edit && (
              <div className="grid sm:grid-cols-[1fr_1fr_auto_auto] gap-2 sm:items-end">
                <Field label={`Monthly, ${currency}`} htmlFor="rp-m"><Input id="rp-m" inputMode="decimal" value={edit.monthly} onChange={(e) => setEditing({ ...edit, monthly: e.target.value })} /></Field>
                <Field label={`Yearly, ${currency}`} htmlFor="rp-y"><Input id="rp-y" inputMode="decimal" value={edit.yearly} onChange={(e) => setEditing({ ...edit, yearly: e.target.value })} /></Field>
                <Button
                  variant="primary"
                  disabled={!(monthly > 0) || !(yearly > 0)}
                  onClick={() =>
                    ask({
                      title: `Fix the ${plan.name} price for ${place}?`,
                      description: `${money(monthly, currency)} a month and ${money(yearly, currency)} a year, whatever the exchange rate does. People see it after you publish.`,
                      confirmLabel: 'Save price',
                      run: async (reason) => {
                        await send('/overrides', 'PUT', { currency, country, planId: plan.id, monthly, yearly })(reason);
                        setEditing(null);
                      },
                    })
                  }
                >
                  Save
                </Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
