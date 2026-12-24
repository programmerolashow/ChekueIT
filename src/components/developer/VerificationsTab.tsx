/** Checks made through the API, and one check with its full result. */
import { useEffect, useState } from 'react';
import { relativeTime } from '../../lib/clipboard';
import { developerDetails, type ApiEnvironment } from '../../lib/developerApi';
import { humanizeCode } from '../../lib/labels';
import { Fact, LoadGate, dayTime, useLoad } from '../organization/shared';
import { Search, ShieldCheck } from '../ui/icons';
import { Card, CardHeader, EmptyState, Input, Notice, Select } from '../ui/primitives';
import { Back, CopyId, Json, MorePager, ResultBadge, StatusBadge, TYPE_LABEL, subjectOf, useSettled } from './shared';

export function VerificationsTab({ env, id, onOpen, onOpenRequest }: { env: ApiEnvironment; id?: string; onOpen: (id?: string) => void; onOpenRequest: (id: string) => void }) {
  return id ? <VerificationPage key={id} id={id} onBack={() => onOpen()} onOpenRequest={onOpenRequest} /> : <VerificationList env={env} onOpen={onOpen} />;
}

function VerificationList({ env, onOpen }: { env: ApiEnvironment; onOpen: (id: string) => void }) {
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const q = useSettled(text);
  useEffect(() => setPage(0), [env, q, type, status]);
  const { data, error, reload } = useLoad(() => developerDetails.verifications({ environment: env, type, status, q, page }), [env, type, status, q, page]);
  const filtered = Boolean(q || type || status);
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-[1fr_11rem_11rem]">
        <Input leadingIcon={Search} type="search" aria-label="Find a verification" placeholder="Verification ID or a metadata value" value={text} onChange={(e) => setText(e.target.value)} />
        <Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Any type</option>
          {Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="processing">In progress</option><option value="queued">Queued</option>
        </Select>
      </div>
      {!data || error ? (
        <LoadGate error={error} onRetry={reload} />
      ) : data.verifications.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={filtered ? 'No matching verifications' : `No ${env} verifications yet`} description={filtered ? 'Search needs the full ID or metadata value.' : 'Results of checks made with your API keys appear here.'} />
      ) : (
        <Card>
          <ul className="divide-y divide-line -my-2">
            {data.verifications.map((v) => (
              <li key={v.id}>
                <button type="button" onClick={() => onOpen(v.id)} className="w-full py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-left hover:bg-sunken">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block text-sm text-ink wrap-anywhere line-clamp-2">{subjectOf(v.input) || TYPE_LABEL[v.type]}</span>
                    <span className="block text-xs text-ink-muted">{TYPE_LABEL[v.type]} · <span className="font-mono">{v.id}</span></span>
                  </span>
                  {v.riskScore !== null && <span className="text-xs text-ink-muted tabular-nums">Risk {v.riskScore}</span>}
                  <ResultBadge v={v} />
                  <time dateTime={v.createdAtIso} title={dayTime(v.createdAtIso)} className="text-xs text-ink-faint w-20 text-right">{relativeTime(v.createdAtIso)}</time>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data && <MorePager page={page} hasMore={data.hasMore} onPage={setPage} />}
    </div>
  );
}

function VerificationPage({ id, onBack, onOpenRequest }: { id: string; onBack: () => void; onOpenRequest: (id: string) => void }) {
  const { data, error, reload } = useLoad(() => developerDetails.verification(id), [id]);
  const back = <Back label="All verifications" onClick={onBack} />;
  if (!data) return <div className="space-y-4">{back}<LoadGate error={error} onRetry={reload} /></div>;
  const v = data.verification;
  const meta = Object.entries(v.metadata);
  return (
    <div className="space-y-4">
      {back}
      <Card>
        <CardHeader title={<span className="wrap-anywhere">{subjectOf(v.input) || TYPE_LABEL[v.type]}</span>} description={TYPE_LABEL[v.type]} action={<ResultBadge v={v} />} />
        {v.status === 'failed' && <Notice tone="critical" className="mt-4">{v.errorCode ? `${humanizeCode(v.errorCode)}. ` : ''}{v.errorMessage}</Notice>}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Verification ID"><CopyId id={v.id} /></Fact>
          <Fact label="Risk score">{v.riskScore !== null ? `${v.riskScore} of 100` : 'None'}</Fact>
          <Fact label="Environment">{v.environment === 'live' ? 'Live' : 'Test'}</Fact>
          <Fact label="Started">{dayTime(v.createdAtIso)}</Fact>
          <Fact label="Finished">{v.completedAtIso ? dayTime(v.completedAtIso) : 'Not yet'}</Fact>
          <Fact label="API key">{v.keyPrefix ? <span className="font-mono text-xs">{v.keyPrefix}…</span> : 'Deleted key'}</Fact>
          {meta.map(([k, x]) => <Fact key={k} label={`Metadata: ${k}`}>{x}</Fact>)}
        </dl>
      </Card>
      {v.result != null && <Card><CardHeader title="Result" description="Exactly as the API returned it." /><Json value={v.result} /></Card>}
      {data.requests.length > 0 && (
        <Card>
          <CardHeader title="Requests" />
          <ul className="mt-2 divide-y divide-line">
            {data.requests.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpenRequest(r.id)} className="w-full py-2.5 flex flex-wrap items-center gap-3 text-left hover:bg-sunken">
                  <StatusBadge code={r.statusCode} />
                  <code className="flex-1 min-w-0 font-mono text-[12.5px] text-ink break-all">{r.method} {r.endpoint}</code>
                  <span className="text-xs text-ink-faint">{dayTime(r.createdAtIso)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
