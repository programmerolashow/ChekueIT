/** Traffic, response times and errors for a period, by key and endpoint. */
import { useState } from 'react';
import { developerDetails, type ApiEnvironment, type LogFilters } from '../../lib/developerApi';
import { humanizeCode } from '../../lib/labels';
import { LoadGate, useLoad } from '../organization/shared';
import { Card, CardHeader, SegmentedControl } from '../ui/primitives';
import { DailyChart } from './DailyChart';
import { LogFilterBar, NO_FILTERS } from './LogFilterBar';

const fmt = (n: number) => n.toLocaleString('en-US');
const ms = (n: number | null) => (n === null ? '–' : `${fmt(n)} ms`);
type Result = 'all' | 'ok' | 'errors' | 'limited';

export function UsageTab({ env }: { env: ApiEnvironment }) {
  const [filters, setFilters] = useState<LogFilters>(NO_FILTERS);
  const [result, setResult] = useState<Result>('all');
  // A key belongs to one environment.
  const [forEnv, setForEnv] = useState(env);
  if (forEnv !== env) {
    setForEnv(env);
    setFilters({ ...filters, key: '', endpoint: '' });
  }
  const { data, error, reload } = useLoad(
    () => developerDetails.analytics({ ...filters, environment: env, result: result === 'all' ? '' : result }),
    [env, result, filters.key, filters.endpoint, filters.from, filters.to]
  );
  return (
    <div className="space-y-4">
      <LogFilterBar env={env} value={filters} endpoints={data?.endpoints ?? []} onChange={setFilters} />
      <SegmentedControl label="Filter requests" value={result} onChange={setResult} options={[{ value: 'all', label: 'All' }, { value: 'ok', label: 'Succeeded' }, { value: 'errors', label: 'Errors' }, { value: 'limited', label: 'Over the rate limit' }]} />
      {!data || error ? (
        <LoadGate error={error} onRetry={reload} />
      ) : (
        <>
          <dl className="grid gap-3 grid-cols-2 sm:grid-cols-3">
            <Tile label="Requests" value={fmt(data.totals.requests)} />
            <Tile label="Failed" value={fmt(data.totals.failed)} />
            <Tile label="Over the rate limit" value={fmt(data.totals.limited)} />
            <Tile label="Half answered within" value={ms(data.totals.p50)} hint="p50" />
            <Tile label="95% answered within" value={ms(data.totals.p95)} hint="p95" />
            <Tile label="99% answered within" value={ms(data.totals.p99)} hint="p99" />
          </dl>
          <DailyChart data={data.daily} description={`${data.from} to ${data.to} (UTC)`} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Split title="By API key" first="API key" rows={data.byKey.map((k) => ({ ...k, id: k.keyId ?? '', label: k.name ?? 'Deleted key' }))} />
            <Split title="By endpoint" first="Endpoint" mono rows={data.byEndpoint.map((e) => ({ ...e, id: e.endpoint, label: e.endpoint }))} />
          </div>
          {data.errors.length > 0 && (
            <Card>
              <CardHeader title="Errors" />
              <ul className="mt-3 space-y-1.5 text-[13px]">
                {data.errors.map((e) => (
                  <li key={e.code} className="flex items-center justify-between gap-3">
                    <span className="text-ink" title={e.code}>{humanizeCode(e.code)}</span>
                    <span className="tabular-nums text-ink-muted">{fmt(e.n)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="text-xs text-ink-faint">Response times are measured on our servers and do not include the network. Choose up to 92 days at a time.</p>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="flex flex-col gap-1">
      <dt className="text-[13px] text-ink-muted">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums text-ink">{value}</dd>
      {hint && <dd className="text-xs text-ink-faint">{hint}</dd>}
    </Card>
  );
}

function Split({ title, first, mono, rows }: { title: string; first: string; mono?: boolean; rows: Array<{ id: string; label: string; requests: number; failed: number; p95: number | null }> }) {
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <p className="text-[13px] text-ink-muted mt-3">No requests in this period.</p>
      ) : (
        <table className="w-full mt-3 text-[13px]">
          <thead>
            <tr className="text-ink-faint">
              <th className="font-medium py-1.5 text-start">{first}</th>
              <th className="font-medium py-1.5 text-end">Requests</th>
              <th className="font-medium py-1.5 text-end">Failed</th>
              <th className="font-medium py-1.5 text-end">p95</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className={mono ? 'py-2 pe-2 font-mono text-[12.5px] text-ink break-all' : 'py-2 pe-2 text-ink wrap-anywhere'}>{r.label}</td>
                <td className="py-2 text-end tabular-nums">{fmt(r.requests)}</td>
                <td className="py-2 text-end tabular-nums text-ink-muted">{fmt(r.failed)}</td>
                <td className="py-2 text-end tabular-nums text-ink-muted whitespace-nowrap">{ms(r.p95)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
