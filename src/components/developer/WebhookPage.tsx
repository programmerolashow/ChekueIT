/** One webhook endpoint: settings, signing secret, and every delivery with its payload. */
import { useEffect, useState, type FormEvent } from 'react';
import { relativeTime } from '../../lib/clipboard';
import { developerApi, developerDetails, type DevDelivery, type DevWebhook, type ScopeInfo } from '../../lib/developerApi';
import { orgError as errorText } from '../../lib/orgApi';
import { Fact, LoadGate, dayTime, useLoad } from '../organization/shared';
import { AlertCircle, CheckCircle2, KeyRound, Link2, RefreshCw, Send } from '../ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Notice, Sheet, type Tone } from '../ui/primitives';
import { Back, CopyId, Json, MorePager } from './shared';

const DELIVERY: Record<DevDelivery['status'], { label: string; tone: Tone }> = {
  succeeded: { label: 'Delivered', tone: 'low' },
  pending: { label: 'Retrying', tone: 'elevated' },
  failed: { label: 'Failed', tone: 'critical' },
};
const outcome = (r: { status: string; responseStatus: number | null }) =>
  r.status === 'succeeded'
    ? { tone: 'low' as const, text: `Delivered (HTTP ${r.responseStatus}).` }
    : { tone: 'critical' as const, text: `Not delivered${r.responseStatus ? ` (HTTP ${r.responseStatus})` : ''}. ${r.status === 'pending' ? 'ChekueIT will try again automatically.' : ''}` };

export function WebhookPage({ id, onBack, onSecret }: { id: string; onBack: () => void; onSecret: (secret: string) => void }) {
  const [page, setPage] = useState(0);
  const { data, error, reload } = useLoad(() => developerDetails.webhook(id, page), [id, page]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);
  const [opened, setOpened] = useState<DevDelivery | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [overlap, setOverlap] = useState(true);

  const run = async (key: string, fn: () => Promise<{ tone: 'low' | 'critical'; text: string } | void>) => {
    setBusy(key);
    setMessage(null);
    try {
      setMessage((await fn()) ?? null);
      reload();
    } catch (e) {
      setMessage({ tone: 'critical', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const back = <Back label="All endpoints" onClick={onBack} />;
  if (!data) return <div className="space-y-4">{back}<LoadGate error={error} onRetry={reload} /></div>;
  const e = data.endpoint;
  const active = e.status === 'active';
  return (
    <div className="space-y-4">
      {back}
      {message && <Notice tone={message.tone} icon={message.tone === 'low' ? CheckCircle2 : AlertCircle}>{message.text}</Notice>}
      <Card>
        <CardHeader title={<code className="font-mono text-[15px] break-all">{e.url}</code>} description={e.description ?? undefined} action={<Badge tone={active ? 'low' : 'elevated'}>{active ? 'Active' : 'Disabled'}</Badge>} />
        {!active && e.disabledReason && <Notice tone="elevated" className="mt-3">{e.disabledReason}</Notice>}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Endpoint ID"><CopyId id={e.id} /></Fact>
          <Fact label="Environment">{e.environment === 'live' ? 'Live' : 'Test'}</Fact>
          <Fact label="Signing secret"><span className="font-mono text-xs">{e.secretPrefix}…</span>{e.oldSecretUntilIso && <span className="block text-xs text-ink-muted">The old secret works until {dayTime(e.oldSecretUntilIso)}</span>}</Fact>
          <Fact label="Added">{dayTime(e.createdAtIso)}</Fact>
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button size="sm" icon={Send} disabled={!active} loading={busy === 'test'} onClick={() => void run('test', async () => outcome(await developerApi.testWebhook(id)))}>Send test</Button>
          <Button size="sm" icon={KeyRound} onClick={() => setReplacing(true)}>Replace secret</Button>
          <Button size="sm" variant="ghost" loading={busy === 'toggle'} onClick={() => void run('toggle', async () => { await developerApi.setWebhookEnabled(id, !active); return { tone: 'low', text: active ? 'Endpoint disabled.' : 'Endpoint enabled.' }; })}>{active ? 'Disable' : 'Enable'}</Button>
        </div>
      </Card>

      <EditForm endpoint={e} events={data.events} busy={busy === 'save'} onSave={(body) => void run('save', async () => { await developerDetails.updateWebhook(id, body); return { tone: 'low', text: 'Endpoint saved.' }; })} />

      <Card>
        <CardHeader title="Deliveries" action={<Button size="sm" variant="ghost" icon={RefreshCw} onClick={reload}>Refresh</Button>} />
        {data.deliveries.length === 0 ? (
          <EmptyState icon={Link2} title="No deliveries yet" description="Send a test to check that your endpoint answers." />
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {data.deliveries.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setOpened(d)} className="w-full py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-start hover:bg-sunken">
                  <Badge tone={DELIVERY[d.status].tone}>{DELIVERY[d.status].label}</Badge>
                  <span className="min-w-0 flex-1 basis-48">
                    <code className="block font-mono text-[12.5px] text-ink">{d.event}</code>
                    {d.lastError && <span className="block text-xs text-ink-muted wrap-anywhere">{d.lastError}</span>}
                  </span>
                  <span className="text-xs text-ink-muted">{d.attempts} attempt{d.attempts === 1 ? '' : 's'}</span>
                  <time dateTime={d.createdAtIso} title={dayTime(d.createdAtIso)} className="text-xs text-ink-faint w-20 text-end">{relativeTime(d.createdAtIso)}</time>
                </button>
              </li>
            ))}
          </ul>
        )}
        <MorePager page={page} hasMore={data.hasMore} onPage={setPage} />
      </Card>

      <DeliverySheet
        delivery={opened}
        onClose={() => setOpened(null)}
        retrying={busy === 'retry'}
        onRetry={(d) => void run('retry', async () => outcome(await developerApi.retryDelivery(d.id))).then(() => setOpened(null))}
      />
      <ConfirmDialog
        open={replacing}
        title="Replace the signing secret?"
        description={
          <span className="block space-y-3">
            <span className="block">You will see the new secret once.</span>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={overlap} onChange={(ev) => setOverlap(ev.target.checked)} />
              <span>Let the current secret work for 24 more hours. Your code must accept either of two signatures, as in our current examples.</span>
            </label>
            {!overlap && <span className="block">The current secret stops working straight away. Your endpoint will reject events until you give it the new one.</span>}
          </span>
        }
        confirmLabel="Replace secret"
        busy={busy === 'secret'}
        onCancel={() => setReplacing(false)}
        onConfirm={() => void run('secret', async () => onSecret((await developerDetails.rollSecret(id, overlap)).secret)).then(() => setReplacing(false))}
      />
    </div>
  );
}

function EditForm({ endpoint, events, busy, onSave }: { endpoint: DevWebhook; events: ScopeInfo[]; busy: boolean; onSave: (b: { url: string; description: string; events: string[] }) => void }) {
  const [url, setUrl] = useState(endpoint.url);
  const [description, setDescription] = useState(endpoint.description ?? '');
  const [picked, setPicked] = useState(endpoint.events);
  const saved = JSON.stringify([endpoint.url, endpoint.description ?? '', [...endpoint.events].sort()]);
  useEffect(() => {
    setUrl(endpoint.url);
    setDescription(endpoint.description ?? '');
    setPicked(endpoint.events);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  const dirty = JSON.stringify([url, description, [...picked].sort()]) !== saved;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ url: url.trim(), description: description.trim(), events: picked });
  };
  return (
    <Card>
      <CardHeader title="Settings" />
      <form onSubmit={submit} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Endpoint URL" htmlFor="ep-url" hint="HTTPS only."><Input id="ep-url" type="url" required pattern="https://.*" maxLength={2048} value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
          <Field label="Description" optional htmlFor="ep-desc"><Input id="ep-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
        <fieldset>
          <legend className="text-[13px] font-medium text-ink mb-2">Events</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {events.map((ev) => (
              <label key={ev.id} className="flex items-start gap-2.5 text-[13px] cursor-pointer">
                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={picked.includes(ev.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, ev.id] : p.filter((x) => x !== ev.id)))} />
                <span><code className="font-mono text-ink">{ev.id}</code><span className="block text-ink-muted">{ev.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" variant="primary" loading={busy} disabled={!dirty || !picked.length}>Save changes</Button>
      </form>
    </Card>
  );
}

function DeliverySheet({ delivery: d, retrying, onClose, onRetry }: { delivery: DevDelivery | null; retrying: boolean; onClose: () => void; onRetry: (d: DevDelivery) => void }) {
  return (
    <Sheet open={d !== null} onClose={onClose} size="lg" title={d?.event ?? ''} description={d ? dayTime(d.createdAtIso) : undefined}
      footer={d?.status === 'failed' && <Button variant="primary" loading={retrying} onClick={() => onRetry(d)}>Send again</Button>}>
      {d && <DeliveryBody d={d} />}
    </Sheet>
  );
}

function DeliveryBody({ d }: { d: DevDelivery }) {
  const { data, error, reload } = useLoad(() => developerDetails.delivery(d.id), [d.id]);
  return (
    <div>
      <dl className="grid gap-4 grid-cols-2 sm:grid-cols-3">
        <Fact label="Result"><Badge tone={DELIVERY[d.status].tone}>{DELIVERY[d.status].label}</Badge></Fact>
        <Fact label="Your endpoint answered">{d.lastStatusCode !== null ? `HTTP ${d.lastStatusCode}` : 'No answer'}</Fact>
        <Fact label="Attempts">{d.attempts}{d.lastDurationMs !== null && `, last took ${d.lastDurationMs} ms`}</Fact>
        {d.nextAttemptAtIso && <Fact label="Next attempt">{dayTime(d.nextAttemptAtIso)}</Fact>}
        <div className="col-span-2"><Fact label="Event ID"><CopyId id={d.id} /></Fact></div>
      </dl>
      {d.lastError && <Notice tone="elevated" className="mt-4">{d.lastError}</Notice>}
      {!!data?.attempts.length && (
        <>
          <h3 className="text-sm font-semibold text-ink mt-5">Every attempt</h3>
          <ol className="mt-2 divide-y divide-line text-[13px]">
            {data.attempts.map((a) => (
              <li key={a.atIso} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <Badge tone={a.error ? 'critical' : 'low'}>{a.statusCode !== null ? `HTTP ${a.statusCode}` : 'No answer'}</Badge>
                <span className="text-ink">{dayTime(a.atIso)}</span>
                <span className="text-ink-muted tabular-nums">{a.durationMs} ms</span>
                {a.error && <span className="basis-full text-xs text-ink-muted wrap-anywhere">{a.error}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      <h3 className="text-sm font-semibold text-ink mt-5">Payload</h3>
      {data ? <Json value={data.payload} /> : <div className="mt-3"><LoadGate error={error} onRetry={reload} rows={2} /></div>}
    </div>
  );
}
