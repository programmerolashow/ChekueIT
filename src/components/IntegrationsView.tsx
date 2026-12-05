import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyText, relativeTime } from '../lib/clipboard';
import { humanizeCode } from '../lib/labels';
import {
  developerApi,
  type ApiEnvironment,
  type DevApiKey,
  type DevDelivery,
  type DevOverview,
  type DevRequest,
  type DevWebhook,
  type ScopeInfo,
} from '../lib/developerApi';
import { fetchUserOrganizations, type OrganizationDoc } from '../lib/storageService';
import type { ProviderHealthInfo, UserRole } from '../types/security';
import {
  AlertTriangle,
  ArrowUpRight,
  Chart,
  Check,
  Copy,
  KeyRound,
  Link2,
  LogIn,
  Plug,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
} from './ui/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  cx,
  EmptyState,
  Field,
  Input,
  Notice as BaseNotice,
  PageHeader,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Textarea,
  type Tone,
} from './ui/primitives';

/* ------------------------------------------------------------------------ */

const HEALTH: Record<NonNullable<ProviderHealthInfo['health']>, { label: string; tone: Tone }> = {
  operational: { label: 'Operational', tone: 'low' },
  degraded: { label: 'Degraded', tone: 'elevated' },
  down: { label: 'Unavailable', tone: 'critical' },
  not_configured: { label: 'Not configured', tone: 'neutral' },
};

const CATEGORY_LABEL: Record<ProviderHealthInfo['category'], string> = {
  ai_engine: 'AI forensics',
  threat_intel: 'Threat intelligence',
  domain_intel: 'Domain intelligence',
};

function useCopy() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    setFailed(!ok);
    setCopiedKey(ok ? key : null);
    if (ok) window.setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1800);
    return ok;
  }, []);
  return { copiedKey, failed, copy };
}

/** Load-on-mount with an explicit reload; errors surface as text. */
function useLoad<T>(load: (() => Promise<T>) | null, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!load) return;
    let live = true;
    setLoading(true);
    setError(null);
    load()
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'Something went wrong.'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { data, error, loading, reload: () => setNonce((n) => n + 1), setData };
}

const fmt = (n: number) => n.toLocaleString('en-US');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

type TabId = 'overview' | 'keys' | 'requests' | 'webhooks' | 'playground' | 'providers';

const TABS: Array<{ value: TabId; label: string; icon: typeof Chart }> = [
  { value: 'overview', label: 'Overview', icon: Chart },
  { value: 'keys', label: 'API keys', icon: KeyRound },
  { value: 'requests', label: 'Requests', icon: Terminal },
  { value: 'webhooks', label: 'Webhooks', icon: Link2 },
  { value: 'playground', label: 'Playground', icon: Send },
  { value: 'providers', label: 'Providers', icon: Plug },
];

const SIGNED_IN_TABS: TabId[] = ['overview', 'keys', 'requests', 'webhooks'];

export function IntegrationsView({
  uid,
  role: _role,
  onSignIn,
}: {
  uid: string | null;
  email: string | null;
  role: UserRole;
  onSignIn: () => void;
}) {
  const [tab, setTab] = useState<TabId>('overview');
  const [env, setEnv] = useState<ApiEnvironment>('test');
  // A test key issued in this session, offered to the playground. Memory only, never persisted.
  const [playgroundKey, setPlaygroundKey] = useState('');

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Developers"
        description="Integrate ChekueIT verification into your own systems: keys, usage, request logs, webhooks and a sandbox playground."
        actions={
          <a
            href="/developers/docs/quickstart"
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full border border-line-strong bg-surface text-sm font-medium text-ink hover:bg-sunken"
          >
            API documentation
            <ArrowUpRight className="size-4" />
          </a>
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl label="Developer sections" value={tab} onChange={setTab} options={TABS} />
        {SIGNED_IN_TABS.includes(tab) && (
          <SegmentedControl
            label="Environment"
            value={env}
            onChange={setEnv}
            options={[
              { value: 'test', label: 'Test' },
              { value: 'live', label: 'Live' },
            ]}
          />
        )}
      </div>

      {SIGNED_IN_TABS.includes(tab) && !uid ? (
        <EmptyState
          icon={LogIn}
          title="Sign in to use the developer dashboard"
          description="API keys, usage and webhooks belong to your account."
          action={
            <Button variant="primary" icon={LogIn} onClick={onSignIn}>
              Sign in
            </Button>
          }
        />
      ) : (
        <>
          {tab === 'overview' && <OverviewTab env={env} onOpen={setTab} />}
          {tab === 'keys' && (
            <KeysTab
              uid={uid!}
              env={env}
              onUseInPlayground={(secret) => {
                setPlaygroundKey(secret);
                setTab('playground');
              }}
            />
          )}
          {tab === 'requests' && <RequestsTab env={env} />}
          {tab === 'webhooks' && <WebhooksTab env={env} />}
          {tab === 'playground' && <PlaygroundTab apiKey={playgroundKey} onKeyChange={setPlaygroundKey} />}
          {tab === 'providers' && <ProviderHealthSection />}
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------- Provider health */

function ProviderHealthSection() {
  const [providers, setProviders] = useState<ProviderHealthInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/providers?probe=1${refresh ? '&refresh=1' : ''}`);
      if (!res.ok) throw new Error(res.status === 429 ? 'Too many refreshes. Wait a moment.' : `Status check failed (HTTP ${res.status}).`);
      const data = (await res.json()) as { providers?: ProviderHealthInfo[] };
      setProviders(data.providers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check the services right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    // Re-render every 30 s so "checked x ago" stays truthful.
    const t = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  const counts = useMemo(() => {
    const list = providers ?? [];
    const enabled = list.filter((p) => p.health !== 'not_configured');
    return {
      enabled: enabled.length,
      operational: enabled.filter((p) => p.health === 'operational').length,
      problems: enabled.filter((p) => p.health === 'down' || p.health === 'degraded').length,
      checkedAt: list.find((p) => p.checkedAt)?.checkedAt ?? null,
    };
  }, [providers]);

  return (
    <section aria-labelledby="providers-heading" className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="providers-heading" className="text-[17px] font-semibold text-ink">
            Provider health
          </h2>
          <p className="text-[13px] text-ink-muted mt-0.5">
            {providers === null
              ? 'Running live checks…'
              : `${counts.operational} of ${counts.enabled} enabled providers operational · checked ${relativeTime(counts.checkedAt).toLowerCase()}`}
          </p>
        </div>
        <Button size="sm" variant="secondary" icon={RefreshCw} loading={loading} onClick={() => void load(true)}>
          <span className="hidden sm:inline">Re-check</span>
          <span className="sm:hidden">Check</span>
        </Button>
      </div>

      {error && <Notice tone="critical">{error}</Notice>}
      {counts.problems > 0 && (
        <Notice tone="elevated">
          {counts.problems} provider{counts.problems > 1 ? 's are' : ' is'} not responding normally. Verdicts still run, but
          those sources are skipped and reports will say so.
        </Notice>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {providers === null
          ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-33 rounded-2xl" />)
          : providers.map((p) => {
              const health = HEALTH[p.health ?? (p.configured ? 'operational' : 'not_configured')];
              return (
                <Card key={p.id} as="article" className="flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">{CATEGORY_LABEL[p.category]}</div>
                      <h3 className="text-[15px] font-semibold text-ink mt-0.5 leading-snug">{p.name}</h3>
                    </div>
                    <Badge tone={health.tone}>
                      <span className={cx('size-1.5 rounded-full bg-current', p.health === 'operational' && 'animate-pulse')} aria-hidden="true" />
                      {health.label}
                    </Badge>
                  </div>
                  <p className="text-[13px] text-ink-muted leading-5">{p.detail ?? p.description}</p>
                  <div className="mt-auto pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-faint font-mono tabular-nums">
                    {typeof p.latencyMs === 'number' && p.health !== 'not_configured' && <span>{p.latencyMs} ms</span>}
                    {typeof p.httpStatus === 'number' && <span>HTTP {p.httpStatus}</span>}
                    {p.cacheEntries > 0 && <span>{p.cacheEntries} cached</span>}
                  </div>
                </Card>
              );
            })}
      </div>
      <p className="text-xs text-ink-faint">
        Credentials for these services are kept on our servers and are never sent to your browser.
      </p>
    </section>
  );
}

function Notice({ tone, children }: { tone: 'critical' | 'elevated' | 'low'; children: React.ReactNode }) {
  return (
    <BaseNotice tone={tone} icon={AlertTriangle}>
      {children}
    </BaseNotice>
  );
}

/* ---------------------------------------------------------------- Shared */

function StatTile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'critical' }) {
  return (
    <Card className="flex flex-col gap-1">
      <div className="text-[13px] text-ink-muted">{label}</div>
      <div className={cx('text-2xl font-semibold tabular-nums', tone === 'critical' ? 'text-risk-critical-ink' : 'text-ink')}>{value}</div>
      {hint && <div className="text-xs text-ink-faint">{hint}</div>}
    </Card>
  );
}

function StatusCode({ code }: { code: number }) {
  const tone: Tone = code < 300 ? 'low' : code < 400 ? 'neutral' : code === 429 || code < 500 ? 'elevated' : 'critical';
  return <Badge tone={tone}>{code}</Badge>;
}

function CodeBlock({ code, copyId }: { code: string; copyId: string }) {
  const { copiedKey, copy } = useCopy();
  return (
    <div className="relative">
      <pre className="bg-sunken rounded-xl p-4 pr-12 text-[12.5px] leading-5 font-mono text-ink overflow-x-auto whitespace-pre">{code}</pre>
      <button
        type="button"
        aria-label="Copy code"
        onClick={() => copy(copyId, code)}
        className="absolute top-2 right-2 size-8 rounded-full inline-flex items-center justify-center text-ink-muted hover:bg-surface hover:text-ink"
      >
        {copiedKey === copyId ? <Check weight="bold" className="size-4" /> : <Copy className="size-4" />}
      </button>
    </div>
  );
}

function ErrorNotice({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <BaseNotice
      tone="critical"
      icon={AlertTriangle}
      action={
        onRetry && (
          <Button size="sm" variant="ghost" onClick={onRetry}>
            Retry
          </Button>
        )
      }
    >
      {error}
    </BaseNotice>
  );
}

/** One-time secret display (API key or webhook signing secret). */
function SecretSheet({
  open,
  title,
  secret,
  note,
  extra,
  onClose,
}: {
  open: boolean;
  title: string;
  secret: string;
  note: string;
  extra?: React.ReactNode;
  onClose: () => void;
}) {
  const { copiedKey, failed, copy } = useCopy();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      size="md"
      footer={
        <Button variant="primary" onClick={onClose} block className="sm:w-auto">
          I have stored it safely
        </Button>
      }
    >
      <div className="space-y-4">
        <BaseNotice tone="elevated" icon={AlertTriangle}>
          {note}
        </BaseNotice>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 bg-sunken rounded-xl px-3.5 py-2.5 text-[13px] font-mono text-ink break-all select-all">{secret}</code>
          <Button icon={copiedKey === 'secret' ? Check : Copy} onClick={() => copy('secret', secret)}>
            {copiedKey === 'secret' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        {failed && <p className="text-xs text-risk-critical-ink">Copy failed. Select the text and copy it manually.</p>}
        {extra}
      </div>
    </Sheet>
  );
}

/* --------------------------------------------------------------- Overview */

function DailyChart({ data }: { data: DevOverview['daily'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.requests));
  const total = data.reduce((s, d) => s + d.requests, 0);
  const shown = hover !== null ? data[hover] : null;
  return (
    <Card>
      <CardHeader
        title="Requests per day"
        description="Last 30 days, all endpoints"
        action={
          <span className="text-[13px] text-ink-muted tabular-nums">
            {shown ? `${shown.day}: ${fmt(shown.requests)} requests, ${fmt(shown.failed)} failed` : `${fmt(total)} total`}
          </span>
        }
      />
      <div className="mt-4 h-36 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)} aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.day} className="flex-1 h-full flex items-end cursor-default" onMouseEnter={() => setHover(i)}>
            <div
              className={cx('w-full rounded-t-[4px] transition-colors', hover === i ? 'bg-brand-hover' : 'bg-brand')}
              style={{ height: d.requests ? `${Math.max(4, (d.requests / max) * 100)}%` : '2px', opacity: d.requests ? 1 : 0.25 }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-ink-faint mt-2" aria-hidden="true">
        <span>{data[0]?.day}</span>
        <span>{data[data.length - 1]?.day}</span>
      </div>
      <table className="sr-only">
        <caption>API requests per day</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Requests</th>
            <th>Failed</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td>
              <td>{d.requests}</td>
              <td>{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function OverviewTab({ env, onOpen }: { env: ApiEnvironment; onOpen: (t: TabId) => void }) {
  const { data, error, loading, reload } = useLoad(() => developerApi.overview(env), [env]);
  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data || loading)
    return (
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
    );
  const { totals, quota, plan } = data;
  const successRate = totals.requests ? Math.round((totals.succeeded / totals.requests) * 1000) / 10 : null;
  const quotaPct = quota.limit ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;
  const deliveries = data.webhooks.succeeded + data.webhooks.failed + data.webhooks.pending;
  const month = new Date(data.period.start).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <div className="space-y-4 sm:space-y-6">
      {totals.requests === 0 && (
        <BaseNotice
          tone="neutral"
          icon={KeyRound}
          action={
            <Button size="sm" variant="secondary" onClick={() => onOpen('keys')}>
              Create a key
            </Button>
          }
        >
          No {env} requests yet in {month}. Create a {env} key, then try it in the playground or follow the quickstart.
        </BaseNotice>
      )}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <StatTile label="Requests this month" value={fmt(totals.requests)} hint={month} />
        <StatTile label="Success rate" value={successRate === null ? '–' : `${successRate}%`} hint={`${fmt(totals.failed)} failed`} />
        <StatTile label="Average latency" value={totals.requests ? `${fmt(totals.avg_ms)} ms` : '–'} hint="Server time per request" />
        <StatTile label="Active keys" value={fmt(data.activeKeys)} hint={`${env === 'live' ? 'Live' : 'Test'} environment`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1 flex flex-col gap-3">
          <CardHeader title="Monthly quota" description={`${plan.name} plan · ${env} verifications`} />
          <div className="text-2xl font-semibold tabular-nums text-ink">
            {fmt(quota.used)} <span className="text-base font-normal text-ink-muted">/ {fmt(quota.limit)}</span>
          </div>
          <div
            className="h-2 rounded-full bg-sunken overflow-hidden"
            role="meter"
            aria-label="Quota used"
            aria-valuemin={0}
            aria-valuemax={quota.limit}
            aria-valuenow={quota.used}
          >
            <div className={cx('h-full rounded-full', quotaPct >= 90 ? 'bg-risk-critical' : 'bg-brand')} style={{ width: `${quotaPct}%` }} />
          </div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-[13px]">
            <dt className="text-ink-muted">Remaining</dt>
            <dd className="text-right tabular-nums text-ink">{fmt(quota.remaining)}</dd>
            <dt className="text-ink-muted">Rate limit</dt>
            <dd className="text-right tabular-nums text-ink">{plan.ratePerMinute}/min per key</dd>
            <dt className="text-ink-muted">Max upload</dt>
            <dd className="text-right tabular-nums text-ink">{plan.maxUploadMb} MB</dd>
            <dt className="text-ink-muted">Resets</dt>
            <dd className="text-right text-ink">{new Date(data.period.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} (UTC)</dd>
          </dl>
          <p className="text-xs text-ink-faint">Only accepted verification requests count toward the quota. Reads, errors and rejected requests do not.</p>
        </Card>
        <div className="lg:col-span-2">
          <DailyChart data={data.daily} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Requests by endpoint" description="This month" />
          {data.byEndpoint.length ? (
            <table className="w-full mt-3 text-[13px]">
              <thead>
                <tr className="text-left text-ink-faint">
                  <th className="font-medium py-1.5">Endpoint</th>
                  <th className="font-medium py-1.5 text-right">Requests</th>
                  <th className="font-medium py-1.5 text-right">Avg</th>
                </tr>
              </thead>
              <tbody>
                {data.byEndpoint.map((r) => (
                  <tr key={r.endpoint} className="border-t border-line">
                    <td className="py-2 font-mono text-[12.5px] text-ink break-all">{r.endpoint}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(r.requests)}</td>
                    <td className="py-2 text-right tabular-nums text-ink-muted">{fmt(r.avg_ms)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[13px] text-ink-muted mt-3">No requests this month.</p>
          )}
        </Card>
        <Card>
          <CardHeader
            title="Errors and webhooks"
            description="This month"
            action={
              <Button size="sm" variant="ghost" onClick={() => onOpen('requests')}>
                Request log
              </Button>
            }
          />
          {data.errors.length ? (
            <ul className="mt-3 space-y-1.5 text-[13px]">
              {data.errors.map((e) => (
                <li key={e.code} className="flex items-center justify-between gap-3">
                  <span className="text-ink" title={e.code}>{humanizeCode(e.code)}</span>
                  <span className="tabular-nums text-ink-muted">{fmt(e.n)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-muted mt-3">No errors this month.</p>
          )}
          <div className="border-t border-line mt-4 pt-3 text-[13px] flex flex-wrap gap-x-5 gap-y-1">
            <span className="text-ink-muted">Webhook deliveries: {fmt(deliveries)}</span>
            <span className="text-risk-low-ink">{fmt(data.webhooks.succeeded)} succeeded</span>
            <span className="text-risk-elevated-ink">{fmt(data.webhooks.pending)} retrying</span>
            <span className="text-risk-critical-ink">{fmt(data.webhooks.failed)} failed</span>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- API keys */

const EXPIRY_OPTIONS = [
  { value: '', label: 'Never' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '1 year' },
];

function KeysTab({ uid, env, onUseInPlayground }: { uid: string; env: ApiEnvironment; onUseInPlayground: (secret: string) => void }) {
  const { data, error, loading, reload, setData } = useLoad(() => developerApi.keys(), []);
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<{ secret: string; key: DevApiKey } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'revoke' | 'rotate'; key: DevApiKey } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);

  const keys = useMemo(() => (data?.keys ?? []).filter((k) => k.environment === env), [data, env]);
  const active = keys.filter((k) => k.status === 'active');
  const revoked = keys.filter((k) => k.status === 'revoked');

  const runConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    setActionError(null);
    try {
      if (confirm.kind === 'revoke') {
        await developerApi.revokeKey(confirm.key.id);
      } else {
        const res = await developerApi.rotateKey(confirm.key.id);
        setIssued({ secret: res.rawSecret, key: res.record });
      }
      setConfirm(null);
      reload();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[13px] text-ink-muted max-w-2xl">
          {env === 'test'
            ? 'Test keys (chk_test_) run real checks against a separate test quota. Use them for development and the playground.'
            : 'Live keys (chk_live_) are for production traffic and count against your live quota. Keep them on your server only.'}
        </p>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
          New {env} key
        </Button>
      </div>
      {error && <ErrorNotice error={error} onRetry={reload} />}
      {actionError && <ErrorNotice error={actionError} />}

      {loading && !data ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : active.length === 0 ? (
        <EmptyState icon={KeyRound} title={`No active ${env} keys`} description="Create a key to start calling the API." />
      ) : (
        <div className="space-y-3">
          {active.map((k) => (
            <KeyCard key={k.id} k={k} onRotate={() => setConfirm({ kind: 'rotate', key: k })} onRevoke={() => setConfirm({ kind: 'revoke', key: k })} />
          ))}
        </div>
      )}

      {revoked.length > 0 && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setShowRevoked((v) => !v)}>
            {showRevoked ? 'Hide' : 'Show'} {revoked.length} revoked {revoked.length === 1 ? 'key' : 'keys'}
          </Button>
          {showRevoked && (
            <div className="space-y-3 mt-3 opacity-75">
              {revoked.map((k) => (
                <KeyCard key={k.id} k={k} />
              ))}
            </div>
          )}
        </div>
      )}

      <CreateKeySheet
        open={creating}
        uid={uid}
        env={env}
        scopes={data?.scopes ?? []}
        onClose={() => setCreating(false)}
        onCreated={(secret, key) => {
          setCreating(false);
          setIssued({ secret, key });
          setData((d) => (d ? { ...d, keys: [key, ...d.keys] } : d));
        }}
      />
      <SecretSheet
        open={!!issued}
        title="Your new API key"
        secret={issued?.secret ?? ''}
        note="This is the only time the full key is shown. ChekueIT stores only a hash and cannot show it again. Keep it on your server, never in browser or mobile code."
        extra={
          issued?.key.environment === 'test' && (
            <Button
              variant="secondary"
              icon={Send}
              onClick={() => {
                const s = issued.secret;
                setIssued(null);
                onUseInPlayground(s);
              }}
            >
              Try it in the playground
            </Button>
          )
        }
        onClose={() => setIssued(null)}
      />
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.kind === 'rotate' ? `Rotate "${confirm?.key.name}"?` : `Revoke "${confirm?.key.name}"?`}
        description={
          confirm?.kind === 'rotate'
            ? 'A new key with the same name, scopes and expiry is issued, and this key stops working immediately. Update your servers with the new key.'
            : 'Requests using this key will be rejected immediately. This cannot be undone.'
        }
        confirmLabel={confirm?.kind === 'rotate' ? 'Rotate key' : 'Revoke key'}
        tone={confirm?.kind === 'rotate' ? 'primary' : 'danger'}
        busy={busy}
        onConfirm={runConfirm}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function KeyCard({ k, onRotate, onRevoke }: { k: DevApiKey; onRotate?: () => void; onRevoke?: () => void }) {
  const expired = k.expiresAtIso ? new Date(k.expiresAtIso).getTime() < Date.now() : false;
  return (
    <Card as="article" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold text-ink">{k.name}</h3>
            <Badge tone={k.environment === 'live' ? 'brand' : 'neutral'}>{k.environment === 'live' ? 'Live' : 'Test'}</Badge>
            {k.status === 'revoked' ? (
              <Badge tone="critical">Revoked</Badge>
            ) : expired ? (
              <Badge tone="elevated">Expired</Badge>
            ) : (
              <Badge tone="low">Active</Badge>
            )}
            {k.orgId && <Badge>Organisation key</Badge>}
          </div>
          <code className="block mt-1 text-[12.5px] font-mono text-ink-muted">{k.keyPrefix}••••••••</code>
        </div>
        {k.status === 'active' && (
          <div className="flex gap-2">
            <Button size="sm" icon={RefreshCw} onClick={onRotate}>
              Rotate
            </Button>
            <Button size="sm" variant="ghost" icon={Trash2} onClick={onRevoke}>
              Revoke
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {k.scopes.map((s) => (
          <span key={s} className="h-6 px-2 rounded-full bg-sunken text-[12px] font-mono text-ink-muted inline-flex items-center">
            {s}
          </span>
        ))}
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
        <div>
          <dt className="text-ink-faint text-xs">Requests (30 days)</dt>
          <dd className="tabular-nums text-ink">{fmt(k.requests30d ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-ink-faint text-xs">Last used</dt>
          <dd className="text-ink">{k.lastUsedAtIso ? relativeTime(k.lastUsedAtIso) : 'Never'}</dd>
        </div>
        <div>
          <dt className="text-ink-faint text-xs">Created</dt>
          <dd className="text-ink">{new Date(k.createdAtIso).toLocaleDateString()}</dd>
        </div>
        <div>
          <dt className="text-ink-faint text-xs">{k.status === 'revoked' ? 'Revoked' : 'Expires'}</dt>
          <dd className="text-ink">
            {k.status === 'revoked'
              ? k.revokedAtIso
                ? new Date(k.revokedAtIso).toLocaleDateString()
                : '–'
              : k.expiresAtIso
                ? new Date(k.expiresAtIso).toLocaleDateString()
                : 'Never'}
          </dd>
        </div>
      </dl>
      {(k.appName || k.ownerEmail) && (
        <p className="text-xs text-ink-faint">
          {k.appName && <>App: {k.appName}</>}
          {k.appName && k.ownerEmail && ' · '}
          {k.ownerEmail && <>Issued by {k.ownerEmail}</>}
        </p>
      )}
    </Card>
  );
}

function CreateKeySheet({
  open,
  uid,
  env,
  scopes,
  onClose,
  onCreated,
}: {
  open: boolean;
  uid: string;
  env: ApiEnvironment;
  scopes: ScopeInfo[];
  onClose: () => void;
  onCreated: (secret: string, key: DevApiKey) => void;
}) {
  const [name, setName] = useState('');
  const [appName, setAppName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [expiry, setExpiry] = useState('');
  const [orgId, setOrgId] = useState('');
  const [orgs, setOrgs] = useState<OrganizationDoc[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setAppName('');
    setExpiry('');
    setOrgId('');
    setError(null);
    setPicked(scopes.map((s) => s.id));
    fetchUserOrganizations(uid, 'user')
      .then(setOrgs)
      .catch(() => setOrgs([]));
  }, [open, uid, scopes]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await developerApi.createKey({
        name: name.trim(),
        environment: env,
        scopes: picked,
        expiresInDays: expiry ? Number(expiry) : null,
        appName: appName.trim() || undefined,
        orgId: orgId || undefined,
      });
      onCreated(res.rawSecret, res.record);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`New ${env} API key`}
      description="Grant only the scopes this integration needs."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} block className="sm:w-auto">
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={name.trim().length < 2 || !picked.length} block className="sm:w-auto">
            Create key
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Key name" htmlFor="key-name" hint="For example: Payments backend">
          <Input id="key-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Application" htmlFor="key-app" optional>
          <Input id="key-app" value={appName} maxLength={80} onChange={(e) => setAppName(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Expires" htmlFor="key-exp">
            <Select id="key-exp" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Issued for" htmlFor="key-org">
            <Select id="key-org" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              <option value="">My account</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-[13px] font-medium text-ink mb-1">Scopes</legend>
          {scopes.map((s) => (
            <label key={s.id} className="flex items-start gap-2.5 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[var(--color-brand)]"
                checked={picked.includes(s.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))}
              />
              <span>
                <code className="font-mono text-ink">{s.id}</code>
                <span className="block text-ink-muted">{s.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error && <ErrorNotice error={error} />}
      </div>
    </Sheet>
  );
}

/* --------------------------------------------------------------- Requests */

function RequestsTab({ env }: { env: ApiEnvironment }) {
  const { data, error, loading, reload } = useLoad(() => developerApi.overview(env), [env]);
  const [filter, setFilter] = useState<'all' | 'ok' | 'errors'>('all');
  const { copiedKey, copy } = useCopy();
  const rows: DevRequest[] = useMemo(() => {
    const all = data?.recent ?? [];
    if (filter === 'ok') return all.filter((r) => r.statusCode < 400);
    if (filter === 'errors') return all.filter((r) => r.statusCode >= 400);
    return all;
  }, [data, filter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          label="Filter requests"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'ok', label: 'Succeeded' },
            { value: 'errors', label: 'Errors' },
          ]}
        />
        <Button size="sm" icon={RefreshCw} loading={loading} onClick={reload}>
          Refresh
        </Button>
      </div>
      {error && <ErrorNotice error={error} onRetry={reload} />}
      {!data && loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : rows.length === 0 ? (
        <EmptyState icon={Terminal} title="No requests" description={`The 50 most recent ${env} requests appear here.`} />
      ) : (
        <Card padded={false} className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[720px]">
            <thead>
              <tr className="text-left text-ink-faint border-b border-line">
                <th className="font-medium px-4 py-2.5">Time</th>
                <th className="font-medium px-4 py-2.5">Request</th>
                <th className="font-medium px-4 py-2.5">Status</th>
                <th className="font-medium px-4 py-2.5 text-right">Duration</th>
                <th className="font-medium px-4 py-2.5">Key</th>
                <th className="font-medium px-4 py-2.5">Request ID</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap" title={new Date(r.createdAtIso).toLocaleString()}>
                    {relativeTime(r.createdAtIso)}
                  </td>
                  <td className="px-4 py-2.5">
                    <code className="font-mono text-[12.5px] text-ink">
                      {r.method} {r.endpoint}
                    </code>
                    {r.verificationId && <div className="text-xs text-ink-faint font-mono">{r.verificationId}</div>}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusCode code={r.statusCode} />
                      {r.errorCode && <span className="text-xs text-ink-muted" title={r.errorCode}>{humanizeCode(r.errorCode)}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-ink-muted">{r.durationMs !== null ? `${fmt(r.durationMs)} ms` : '–'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-muted">{r.keyPrefix ?? '–'}</td>
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => copy(r.id, r.id)}
                      className="inline-flex items-center gap-1 font-mono text-xs text-ink-muted hover:text-ink"
                      title="Copy request ID"
                    >
                      {r.id.slice(0, 14)}…{copiedKey === r.id ? <Check weight="bold" className="size-3.5" /> : <Copy className="size-3.5" />}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-ink-faint">Request bodies, files and API keys are never stored in the log. Quote the request ID when contacting support.</p>
    </div>
  );
}

/* --------------------------------------------------------------- Webhooks */

const DELIVERY_TONE: Record<DevDelivery['status'], Tone> = { succeeded: 'low', pending: 'elevated', failed: 'critical' };

function WebhooksTab({ env }: { env: ApiEnvironment }) {
  const { data, error, loading, reload } = useLoad(() => developerApi.webhooks(), []);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DevWebhook | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);

  const endpoints = useMemo(() => (data?.endpoints ?? []).filter((e) => e.environment === env), [data, env]);
  const ids = new Set(endpoints.map((e) => e.id));
  const deliveries = (data?.deliveries ?? []).filter((d) => ids.has(d.endpointId));
  const urlOf = (id: string) => endpoints.find((e) => e.id === id)?.url ?? id;

  const act = async (id: string, fn: () => Promise<string>) => {
    setBusyId(id);
    setMessage(null);
    try {
      setMessage({ tone: 'low', text: await fn() });
      reload();
    } catch (e) {
      setMessage({ tone: 'critical', text: errMsg(e) });
    } finally {
      setBusyId(null);
    }
  };

  const outcome = (r: { status: string; responseStatus: number | null }) =>
    r.status === 'succeeded'
      ? `Delivered (HTTP ${r.responseStatus}).`
      : `Not delivered${r.responseStatus ? ` (HTTP ${r.responseStatus})` : ''}. It will be retried automatically with backoff.`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[13px] text-ink-muted max-w-2xl">
          ChekueIT sends signed HTTPS POST requests to your endpoints when verifications finish. Verify the <code className="font-mono">ChekueIT-Signature</code>{' '}
          header with your endpoint secret before trusting a payload.
        </p>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
          Add endpoint
        </Button>
      </div>
      {error && <ErrorNotice error={error} onRetry={reload} />}
      {message && (
        <BaseNotice tone={message.tone} icon={message.tone === 'low' ? ShieldCheck : AlertTriangle}>
          {message.text}
        </BaseNotice>
      )}
      {!data && loading ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : endpoints.length === 0 ? (
        <EmptyState icon={Link2} title={`No ${env} webhook endpoints`} description="Add an HTTPS endpoint to receive verification events." />
      ) : (
        <div className="space-y-3">
          {endpoints.map((e) => (
            <Card key={e.id} as="article" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-[13px] text-ink break-all">{e.url}</code>
                    <Badge tone={e.status === 'active' ? 'low' : 'elevated'}>{e.status === 'active' ? 'Active' : 'Disabled'}</Badge>
                  </div>
                  {e.description && <p className="text-[13px] text-ink-muted mt-0.5">{e.description}</p>}
                  {e.disabledReason && <p className="text-xs text-risk-elevated-ink mt-0.5">{e.disabledReason}</p>}
                  <p className="text-xs text-ink-faint mt-1 font-mono">
                    {e.id} · secret {e.secretPrefix}…
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    icon={Send}
                    loading={busyId === `${e.id}:test`}
                    disabled={e.status !== 'active'}
                    onClick={() => act(`${e.id}:test`, async () => outcome(await developerApi.testWebhook(e.id)))}
                  >
                    Send test
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busyId === `${e.id}:toggle`}
                    onClick={() =>
                      act(`${e.id}:toggle`, async () => {
                        await developerApi.setWebhookEnabled(e.id, e.status !== 'active');
                        return e.status === 'active' ? 'Endpoint disabled.' : 'Endpoint enabled.';
                      })
                    }
                  >
                    {e.status === 'active' ? 'Disable' : 'Enable'}
                  </Button>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirmDelete(e)}>
                    Delete
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {e.events.map((ev) => (
                  <span key={ev} className="h-6 px-2 rounded-full bg-sunken text-[12px] font-mono text-ink-muted inline-flex items-center">
                    {ev}
                  </span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {deliveries.length > 0 && (
        <Card padded={false} className="overflow-x-auto">
          <div className="px-4 pt-4 pb-2">
            <CardHeader title="Recent deliveries" description="Up to 50, newest first. Failed deliveries can be retried." />
          </div>
          <table className="w-full text-[13px] min-w-[720px]">
            <thead>
              <tr className="text-left text-ink-faint border-y border-line">
                <th className="font-medium px-4 py-2.5">Time</th>
                <th className="font-medium px-4 py-2.5">Event</th>
                <th className="font-medium px-4 py-2.5">Endpoint</th>
                <th className="font-medium px-4 py-2.5">Status</th>
                <th className="font-medium px-4 py-2.5">Attempts</th>
                <th className="font-medium px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">{relativeTime(d.createdAtIso)}</td>
                  <td className="px-4 py-2.5">
                    <code className="font-mono text-[12.5px] text-ink">{d.event}</code>
                    <div className="text-xs text-ink-faint font-mono">{d.id}</div>
                  </td>
                  <td className="px-4 py-2.5 text-ink-muted max-w-[220px] truncate" title={urlOf(d.endpointId)}>
                    {urlOf(d.endpointId)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={DELIVERY_TONE[d.status]}>{d.status === 'pending' ? 'Retrying' : d.status === 'succeeded' ? 'Delivered' : 'Failed'}</Badge>
                      {d.lastStatusCode !== null && <span className="text-xs text-ink-muted">HTTP {d.lastStatusCode}</span>}
                    </div>
                    {d.lastError && <div className="text-xs text-ink-faint mt-0.5">{d.lastError}</div>}
                    {d.status === 'pending' && d.nextAttemptAtIso && (
                      <div className="text-xs text-ink-faint mt-0.5">Next attempt {relativeTime(d.nextAttemptAtIso)}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-ink-muted">{d.attempts}</td>
                  <td className="px-4 py-2.5 text-right">
                    {d.status === 'failed' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busyId === d.id}
                        onClick={() => act(d.id, async () => outcome(await developerApi.retryDelivery(d.id)))}
                      >
                        Retry
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <CreateWebhookSheet
        open={creating}
        env={env}
        events={data?.events ?? []}
        onClose={() => setCreating(false)}
        onCreated={(s) => {
          setCreating(false);
          setSecret(s);
          reload();
        }}
      />
      <SecretSheet
        open={!!secret}
        title="Endpoint signing secret"
        secret={secret ?? ''}
        note="Use this secret to verify the ChekueIT-Signature header on every delivery. It is shown only once; ChekueIT stores it encrypted and cannot display it again."
        onClose={() => setSecret(null)}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete this endpoint?"
        description={`${confirmDelete?.url ?? ''} will stop receiving events, and its delivery history is removed.`}
        confirmLabel="Delete endpoint"
        busy={busyId === 'delete'}
        onConfirm={async () => {
          if (!confirmDelete) return;
          await act('delete', async () => {
            await developerApi.deleteWebhook(confirmDelete.id);
            return 'Endpoint deleted.';
          });
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

function CreateWebhookSheet({
  open,
  env,
  events,
  onClose,
  onCreated,
}: {
  open: boolean;
  env: ApiEnvironment;
  events: ScopeInfo[];
  onClose: () => void;
  onCreated: (secret: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl('');
    setDescription('');
    setPicked(['verification.completed', 'verification.failed']);
    setError(null);
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await developerApi.createWebhook({ url: url.trim(), events: picked, environment: env, description: description.trim() || undefined });
      onCreated(res.secret);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Add ${env} webhook endpoint`}
      description="HTTPS only. Private and internal network addresses are refused."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} block className="sm:w-auto">
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!url.trim().startsWith('https://') || !picked.length} block className="sm:w-auto">
            Add endpoint
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Endpoint URL" htmlFor="wh-url">
          <Input id="wh-url" type="url" placeholder="https://example.com/webhooks/chekueit" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <Field label="Description" htmlFor="wh-desc" optional>
          <Input id="wh-desc" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-[13px] font-medium text-ink mb-1">Events</legend>
          {events.map((ev) => (
            <label key={ev.id} className="flex items-start gap-2.5 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[var(--color-brand)]"
                checked={picked.includes(ev.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, ev.id] : p.filter((x) => x !== ev.id)))}
              />
              <span>
                <code className="font-mono text-ink">{ev.id}</code>
                <span className="block text-ink-muted">{ev.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error && <ErrorNotice error={error} />}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------- Playground */

type PlayEndpoint = {
  id: string;
  label: string;
  method: 'GET' | 'POST';
  path: string;
  body?: string;
  needsId?: boolean;
  file?: boolean;
};

const PLAY_ENDPOINTS: PlayEndpoint[] = [
  { id: 'url', label: 'Verify a URL', method: 'POST', path: '/verify/url', body: '{\n  "url": "https://example.com",\n  "intended_purpose": "Company homepage"\n}' },
  { id: 'qr', label: 'Verify a QR payload', method: 'POST', path: '/verify/qr', body: '{\n  "payload": "https://example.com/pay"\n}' },
  { id: 'document', label: 'Verify a document (upload)', method: 'POST', path: '/verify/document', file: true },
  { id: 'issuer', label: 'Check issuer record by hash', method: 'POST', path: '/issuers/verify-document', body: '{\n  "sha256": "' + '0'.repeat(64) + '"\n}' },
  { id: 'get', label: 'Get a verification', method: 'GET', path: '/verifications/{id}', needsId: true },
  { id: 'list', label: 'List verifications', method: 'GET', path: '/verifications?limit=10' },
  { id: 'usage', label: 'Usage this month', method: 'GET', path: '/usage' },
  { id: 'account', label: 'Account and key', method: 'GET', path: '/account' },
];

interface PlayResult {
  status: number;
  ms: number;
  headers: Array<[string, string]>;
  body: string;
}

const SHOWN_HEADERS = ['x-request-id', 'chekueit-version', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-quota-limit', 'x-quota-remaining', 'retry-after', 'idempotent-replayed'];

function PlaygroundTab({ apiKey, onKeyChange }: { apiKey: string; onKeyChange: (k: string) => void }) {
  const [endpointId, setEndpointId] = useState('url');
  const ep = PLAY_ENDPOINTS.find((e) => e.id === endpointId)!;
  const [body, setBody] = useState(ep.body ?? '');
  const [verificationId, setVerificationId] = useState('');
  const [asyncMode, setAsyncMode] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PlayResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lang, setLang] = useState<'curl' | 'node' | 'python'>('curl');

  const base = `${window.location.origin}/api/v1`;
  const keyProblem = !apiKey
    ? null
    : /^chk_live_/.test(apiKey)
      ? 'The playground accepts test keys only. Use a chk_test_ key so experiments never touch your live quota.'
      : !/^chk_test_[a-f0-9]{48}$/.test(apiKey)
        ? 'That does not look like a ChekueIT test key (chk_test_ followed by 48 characters).'
        : null;

  const path = ep.needsId ? ep.path.replace('{id}', verificationId.trim() || '{id}') : ep.path;
  const withAsync = (b: string) => {
    if (!asyncMode || ep.method !== 'POST' || ep.file) return b;
    try {
      return JSON.stringify({ ...JSON.parse(b), async: true }, null, 2);
    } catch {
      return b;
    }
  };

  const pickEndpoint = (id: string) => {
    const next = PLAY_ENDPOINTS.find((e) => e.id === id)!;
    setEndpointId(id);
    setBody(next.body ?? '');
    setResult(null);
    setError(null);
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
      if (idempotencyKey.trim() && ep.method === 'POST') headers['Idempotency-Key'] = idempotencyKey.trim();
      let reqBody: BodyInit | undefined;
      if (ep.method === 'POST') {
        if (ep.file) {
          if (!file) throw new Error('Choose a file to upload.');
          const form = new FormData();
          form.append('file', file);
          if (asyncMode) form.append('async', 'true');
          reqBody = form;
        } else {
          try {
            JSON.parse(body);
          } catch {
            throw new Error('The request body is not valid JSON.');
          }
          headers['Content-Type'] = 'application/json';
          reqBody = withAsync(body);
        }
      }
      const started = performance.now();
      const res = await fetch(`${base}${path}`, { method: ep.method, headers, body: reqBody });
      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // not JSON
      }
      const shown: Array<[string, string]> = [];
      res.headers.forEach((v, k) => {
        if (SHOWN_HEADERS.includes(k.toLowerCase())) shown.push([k, v]);
      });
      setResult({ status: res.status, ms: Math.round(performance.now() - started), headers: shown, body: pretty });
      try {
        const id = JSON.parse(text)?.data?.id;
        if (typeof id === 'string' && id.startsWith('ver_')) setVerificationId(id);
      } catch {
        // ignore
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  // Snippets use an environment variable, never the pasted key.
  const snippet = useMemo(() => {
    const url = `${base}${path}`;
    const idem = idempotencyKey.trim() && ep.method === 'POST' ? idempotencyKey.trim() : '';
    const json = ep.method === 'POST' && !ep.file ? withAsync(body) : '';
    if (lang === 'curl') {
      const lines = [`curl -X ${ep.method} "${url}"`, `  -H "Authorization: Bearer $CHEKUEIT_API_KEY"`];
      if (idem) lines.push(`  -H "Idempotency-Key: ${idem}"`);
      if (ep.file) {
        lines.push(`  -F "file=@${file?.name ?? 'document.pdf'}"`);
        if (asyncMode) lines.push(`  -F "async=true"`);
      } else if (json) {
        lines.push(`  -H "Content-Type: application/json"`, `  -d '${json.replace(/'/g, "'\\''").replace(/\n\s*/g, ' ')}'`);
      }
      return lines.join(' \\\n');
    }
    if (lang === 'node') {
      if (ep.file)
        return `import { readFile } from "node:fs/promises";

const form = new FormData();
form.append("file", new Blob([await readFile("${file?.name ?? 'document.pdf'}")]), "${file?.name ?? 'document.pdf'}");${asyncMode ? '\nform.append("async", "true");' : ''}

const res = await fetch("${url}", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.CHEKUEIT_API_KEY}\`${idem ? `, "Idempotency-Key": "${idem}"` : ''} },
  body: form,
});
const { data, error } = await res.json();`;
      return `const res = await fetch("${url}", {
  method: "${ep.method}",
  headers: {
    Authorization: \`Bearer \${process.env.CHEKUEIT_API_KEY}\`,${json ? '\n    "Content-Type": "application/json",' : ''}${idem ? `\n    "Idempotency-Key": "${idem}",` : ''}
  },${json ? `\n  body: JSON.stringify(${json.replace(/\n/g, '\n  ')}),` : ''}
});
const { data, error } = await res.json();`;
    }
    const pyHeaders = `{"Authorization": f"Bearer {os.environ['CHEKUEIT_API_KEY']}"${idem ? `, "Idempotency-Key": "${idem}"` : ''}}`;
    if (ep.file)
      return `import os, requests

with open("${file?.name ?? 'document.pdf'}", "rb") as f:
    res = requests.post(
        "${url}",
        headers=${pyHeaders},
        files={"file": f},${asyncMode ? '\n        data={"async": "true"},' : ''}
        timeout=300,
    )
body = res.json()`;
    const pyJson = json ? json.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None') : '';
    return `import os, requests

res = requests.${ep.method.toLowerCase()}(
    "${url}",
    headers=${pyHeaders},${pyJson ? `\n    json=${pyJson.replace(/\n/g, '\n    ')},` : ''}
    timeout=300,
)
body = res.json()`;
  }, [base, path, idempotencyKey, ep, body, lang, file, asyncMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const canSend = !!apiKey && !keyProblem && !(ep.needsId && !verificationId.trim()) && !(ep.file && !file);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="flex flex-col gap-4">
        <CardHeader title="Request" description="Calls the real API with a test key. Results are real checks and count against your test quota." />
        <Field label="Test API key" htmlFor="pg-key" hint="Kept in this tab's memory only. It is never saved or sent anywhere except the ChekueIT API.">
          <Input
            id="pg-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="chk_test_…"
            value={apiKey}
            onChange={(e) => onKeyChange(e.target.value.trim())}
          />
        </Field>
        {keyProblem && <BaseNotice tone="elevated" icon={AlertTriangle}>{keyProblem}</BaseNotice>}
        <Field label="Endpoint" htmlFor="pg-ep">
          <Select id="pg-ep" value={endpointId} onChange={(e) => pickEndpoint(e.target.value)}>
            {PLAY_ENDPOINTS.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label} · {e.method} {e.path.split('?')[0]}
              </option>
            ))}
          </Select>
        </Field>
        {ep.needsId && (
          <Field label="Verification ID" htmlFor="pg-id" hint="Filled in automatically after you create a verification.">
            <Input id="pg-id" placeholder="ver_…" value={verificationId} onChange={(e) => setVerificationId(e.target.value)} />
          </Field>
        )}
        {ep.file && (
          <Field label="Document" htmlFor="pg-file" hint="PDF, PNG or JPEG (detected from the file content). Analysis can take a minute or more; use async mode to get a 202 and poll.">
            <input
              id="pg-file"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-[13px] text-ink-muted file:mr-3 file:h-9 file:px-4 file:rounded-full file:border-0 file:bg-sunken file:text-ink file:font-medium"
            />
          </Field>
        )}
        {ep.method === 'POST' && !ep.file && (
          <Field label="JSON body" htmlFor="pg-body">
            <Textarea id="pg-body" rows={7} spellCheck={false} className="font-mono text-[12.5px]" value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
        )}
        {ep.method === 'POST' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer">
              <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={asyncMode} onChange={(e) => setAsyncMode(e.target.checked)} />
              Async mode (202, then poll)
            </label>
            <Field label="Idempotency-Key" htmlFor="pg-idem" optional>
              <Input id="pg-idem" value={idempotencyKey} maxLength={255} onChange={(e) => setIdempotencyKey(e.target.value)} />
            </Field>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" icon={Send} loading={busy} disabled={!canSend} onClick={send}>
            Send request
          </Button>
          {!apiKey && <span className="text-[13px] text-ink-muted">Paste a test key, or create one under API keys.</span>}
        </div>
        <div className="space-y-2">
          <SegmentedControl
            label="Code language"
            value={lang}
            onChange={setLang}
            options={[
              { value: 'curl', label: 'cURL' },
              { value: 'node', label: 'Node.js' },
              { value: 'python', label: 'Python' },
            ]}
          />
          <CodeBlock code={snippet} copyId="snippet" />
          <p className="text-xs text-ink-faint">Snippets read your key from your server’s settings instead of containing it.</p>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 min-h-[320px]">
        <CardHeader
          title="Response"
          action={
            result && (
              <div className="flex items-center gap-2">
                <StatusCode code={result.status} />
                <span className="text-[13px] text-ink-muted tabular-nums">{fmt(result.ms)} ms</span>
              </div>
            )
          }
        />
        {error && <ErrorNotice error={error} />}
        {busy && (
          <p className="text-[13px] text-ink-muted">
            Running a real verification. URL checks usually take a few seconds; documents can take a minute or more.
          </p>
        )}
        {result ? (
          <>
            {result.headers.length > 0 && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12.5px] font-mono">
                {result.headers.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-faint">{k}</dt>
                    <dd className="text-ink break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <CodeBlock code={result.body} copyId="response" />
          </>
        ) : (
          !busy && !error && <p className="text-[13px] text-ink-muted">Send a request to see the response, headers and timing.</p>
        )}
      </Card>
    </div>
  );
}
