/** Request log, and one request with its error, timing and linked check. */
import { useEffect, useState } from 'react';
import { relativeTime } from '../../lib/clipboard';
import { developerDetails, type ApiEnvironment, type LogFilters } from '../../lib/developerApi';
import { humanizeCode } from '../../lib/labels';
import { Fact, LoadGate, dayTime, useLoad } from '../organization/shared';
import { ArrowRight, RefreshCw, Search, Terminal } from '../ui/icons';
import { Button, Card, CardHeader, EmptyState, Input, Notice, SegmentedControl } from '../ui/primitives';
import { LogFilterBar, NO_FILTERS } from './LogFilterBar';
import { Back, CopyId, MorePager, ResultBadge, StatusBadge, TYPE_LABEL, subjectOf, useSettled } from './shared';

export function RequestsTab({ env, id, onOpen, onOpenVerification }: { env: ApiEnvironment; id?: string; onOpen: (id?: string) => void; onOpenVerification: (id: string) => void }) {
  return id ? <RequestPage key={id} id={id} onBack={() => onOpen()} onOpenVerification={onOpenVerification} /> : <RequestList env={env} onOpen={onOpen} />;
}

function RequestList({ env, onOpen }: { env: ApiEnvironment; onOpen: (id: string) => void }) {
  const [result, setResult] = useState<'all' | 'ok' | 'errors'>('all');
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<LogFilters>(NO_FILTERS);
  // A key belongs to one environment.
  const [forEnv, setForEnv] = useState(env);
  if (forEnv !== env) {
    setForEnv(env);
    setFilters({ ...filters, key: '', endpoint: '' });
  }
  const { key, endpoint, from, to } = filters;
  const filtered = !!(key || endpoint || from || to);
  const q = useSettled(text);
  useEffect(() => setPage(0), [env, q, result, key, endpoint, from, to]);
  const { data, error, loading, reload } = useLoad(() => developerDetails.requests({ ...filters, environment: env, result: result === 'all' ? '' : result, q, page }), [env, result, q, page, key, endpoint, from, to]);
  const { data: recent } = useLoad(() => developerDetails.analytics({ ...NO_FILTERS, environment: env, result: '' }), [env]);
  return (
    <div className="space-y-4">
      <LogFilterBar env={env} value={filters} endpoints={recent?.endpoints ?? []} onChange={setFilters} />
      <div className="flex flex-col lg:flex-row gap-3 lg:items-center">
        <SegmentedControl label="Filter requests" value={result} onChange={setResult} options={[{ value: 'all', label: 'All' }, { value: 'ok', label: 'Succeeded' }, { value: 'errors', label: 'Errors' }]} />
        <div className="flex-1"><Input leadingIcon={Search} type="search" aria-label="Find a request" placeholder="Request ID, verification ID, error code or status" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Button size="sm" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>
      </div>
      {!data || error ? (
        <LoadGate error={error} onRetry={reload} />
      ) : data.requests.length === 0 ? (
        <EmptyState icon={Terminal} title={q || filtered || result !== 'all' ? 'No matching requests' : `No ${env} requests yet`} description={q ? 'Search needs the full ID, error code or status.' : 'Calls made with your API keys appear here.'} />
      ) : (
        <Card>
          <ul className="divide-y divide-line -my-2">
            {data.requests.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} className="w-full py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-start hover:bg-sunken">
                  <StatusBadge code={r.statusCode} />
                  <span className="min-w-0 flex-1 basis-56">
                    <code className="block font-mono text-[12.5px] text-ink break-all">{r.method} {r.endpoint}</code>
                    <span className="block text-xs text-ink-muted">{r.errorCode ? `${humanizeCode(r.errorCode)} · ` : ''}{r.keyName ?? 'Deleted key'}</span>
                  </span>
                  <span className="text-xs text-ink-muted tabular-nums">{r.durationMs !== null ? `${r.durationMs.toLocaleString('en-US')} ms` : ''}</span>
                  <time dateTime={r.createdAtIso} title={dayTime(r.createdAtIso)} className="text-xs text-ink-faint w-20 text-end">{relativeTime(r.createdAtIso)}</time>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data && <MorePager page={page} hasMore={data.hasMore} onPage={setPage} />}
      <p className="text-xs text-ink-faint">Request bodies, files and API keys are never stored in the log. Requests stay in it while your account is open.</p>
    </div>
  );
}

/** What to do about the errors developers meet most. */
const FIX: Record<string, string> = {
  INSUFFICIENT_PERMISSIONS: 'Create a key with the permission this endpoint needs. Permissions of an existing key cannot be changed.',
  RATE_LIMIT_EXCEEDED: 'Wait for the time in the Retry-After header, then send the request again.',
  QUOTA_EXCEEDED: 'Wait for the monthly reset or move to a larger plan.',
  INVALID_REQUEST: 'Compare the request body with the API reference. The response message named the field.',
  IDEMPOTENCY_CONFLICT: 'Use a new Idempotency-Key for each different request.',
  UNSUPPORTED_FILE_TYPE: 'Send a PDF, PNG, JPEG or WebP file.',
  FILE_TOO_LARGE: 'Send a smaller file. The limit for your plan is on the Overview.',
  VERIFICATION_NOT_FOUND: 'Check the ID, and that the key is for the same environment that created the verification.',
  SERVICE_MAINTENANCE: 'Try again later. The status page shows current maintenance.',
  VERIFICATION_TIMEOUT: 'Send the request again. For large documents, use async mode with a webhook.',
};

function RequestPage({ id, onBack, onOpenVerification }: { id: string; onBack: () => void; onOpenVerification: (id: string) => void }) {
  const { data, error, reload } = useLoad(() => developerDetails.request(id), [id]);
  const back = <Back label="All requests" onClick={onBack} />;
  if (!data) return <div className="space-y-4">{back}<LoadGate error={error} onRetry={reload} /></div>;
  const r = data.request;
  const v = data.verification;
  return (
    <div className="space-y-4">
      {back}
      <Card>
        <CardHeader title={<code className="font-mono text-[15px] break-all">{r.method} {r.endpoint}</code>} description={dayTime(r.createdAtIso)} action={<StatusBadge code={r.statusCode} />} />
        {r.errorCode && (
          <Notice tone="elevated" className="mt-4">
            <strong>{humanizeCode(r.errorCode)}</strong> <code className="font-mono text-xs">({r.errorCode})</code>
            {FIX[r.errorCode] && <span className="block mt-0.5">{FIX[r.errorCode]}</span>}
          </Notice>
        )}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Request ID"><CopyId id={r.id} /></Fact>
          <Fact label="Time taken">{r.durationMs !== null ? `${r.durationMs.toLocaleString('en-US')} ms` : 'Not recorded'}</Fact>
          <Fact label="Environment">{r.environment === 'live' ? 'Live' : 'Test'}</Fact>
          <Fact label="API key">{r.keyName ?? 'Deleted key'}{r.keyPrefix && <span className="font-mono text-xs text-ink-muted"> {r.keyPrefix}…</span>}</Fact>
          <Fact label="Counted toward quota">{r.billable ? 'Yes' : 'No'}</Fact>
        </dl>
        {r.statusCode >= 500 && <p className="mt-4 text-[13px] text-ink-muted">This was a problem on our side. <a className="underline text-ink" href="/developers/support">Contact support</a> with the request ID if it keeps happening.</p>}
      </Card>
      {v && (
        <Card>
          <CardHeader title="Linked verification" action={<ResultBadge v={v} />} />
          <button type="button" onClick={() => onOpenVerification(v.id)} className="mt-3 w-full flex items-center gap-3 text-start text-sm text-ink hover:text-brand">
            <span className="min-w-0 flex-1"><span className="block wrap-anywhere">{subjectOf(v.input) || TYPE_LABEL[v.type]}</span><span className="block font-mono text-xs text-ink-faint">{v.id}</span></span>
            <ArrowRight className="size-4 shrink-0" />
          </button>
        </Card>
      )}
    </div>
  );
}
