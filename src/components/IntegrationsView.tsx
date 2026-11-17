import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyText, relativeTime } from '../lib/clipboard';
import { createDeveloperApiKey, fetchDeveloperApiKeys, revokeDeveloperApiKey, type ApiKeyDoc } from '../lib/storageService';
import type { ProviderHealthInfo, UrlAnalysisReport, UserRole } from '../types/security';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  LogIn,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  type IconComponent,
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
  PageHeader,
  SegmentedControl,
  Skeleton,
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

/* ------------------------------------------------------------------------ */

export function IntegrationsView({
  uid,
  email,
  role,
  onSignIn,
}: {
  uid: string | null;
  email: string | null;
  role: UserRole;
  onSignIn: () => void;
}) {
  // The raw secret of a key issued in this session. Held in memory only, never persisted.
  const [sessionSecret, setSessionSecret] = useState<string | null>(null);

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="API & integrations"
        description="Monitor the intelligence providers behind every verdict, and connect your own systems with a developer API key."
      />
      <ProviderHealthSection />
      <ApiKeysSection uid={uid} email={email} role={role} onSignIn={onSignIn} onSecretIssued={setSessionSecret} />
      <ApiConsoleSection sessionSecret={sessionSecret} />
      <ApiReferenceSection sessionSecret={sessionSecret} />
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
      setError(err instanceof Error ? err.message : 'Unable to reach the status endpoint.');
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
        Provider credentials live only in server environment variables and are never sent to the browser.
      </p>
    </section>
  );
}

function Notice({ tone, children }: { tone: 'critical' | 'elevated' | 'low'; children: React.ReactNode }) {
  const cls = {
    critical: 'bg-risk-critical-soft text-risk-critical',
    elevated: 'bg-risk-elevated-soft text-risk-elevated',
    low: 'bg-risk-low-soft text-risk-low',
  }[tone];
  return (
    <div role={tone === 'low' ? 'status' : 'alert'} className={cx('flex items-start gap-2.5 px-4 py-3 rounded-2xl text-[13px] leading-5', cls)}>
      <AlertTriangle weight="bold" className="size-4 shrink-0 mt-0.5" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/* --------------------------------------------------------------- API keys */

function ApiKeysSection({
  uid,
  email,
  role,
  onSignIn,
  onSecretIssued,
}: {
  uid: string | null;
  email: string | null;
  role: UserRole;
  onSignIn: () => void;
  onSecretIssued: (secret: string) => void;
}) {
  const [keys, setKeys] = useState<ApiKeyDoc[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [newSecret, setNewSecret] = useState<{ name: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyDoc | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);
  const { copiedKey, failed: copyFailed, copy } = useCopy();

  const load = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    setError(null);
    try {
      setKeys(await fetchDeveloperApiKeys(uid, role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load API keys.');
      setKeys((k) => k ?? []);
    } finally {
      setLoading(false);
    }
  }, [uid, role]);

  useEffect(() => {
    setKeys(null);
    void load();
  }, [load]);

  const trimmedName = keyName.trim();
  const nameError =
    trimmedName.length > 0 && trimmedName.length < 2
      ? 'Use at least 2 characters.'
      : keys?.some((k) => k.status === 'active' && k.name.toLowerCase() === trimmedName.toLowerCase())
      ? 'An active key already uses this label.'
      : null;

  const handleCreate = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!uid || !email || trimmedName.length < 2 || nameError) return;
    setError(null);
    setCreating(true);
    try {
      const { record, rawSecret } = await createDeveloperApiKey({ ownerUid: uid, ownerEmail: email, name: trimmedName });
      setKeys((prev) => [{ ...record, name: trimmedName }, ...(prev ?? [])]);
      setNewSecret({ name: trimmedName, secret: rawSecret });
      onSecretIssued(rawSecret);
      setKeyName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    setError(null);
    try {
      await revokeDeveloperApiKey(revokeTarget.id, uid && email ? { uid, email, keyName: revokeTarget.name } : undefined);
      setKeys((prev) => (prev ?? []).map((k) => (k.id === revokeTarget.id ? { ...k, status: 'revoked' } : k)));
      setRevokeTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke API key.');
      setRevokeTarget(null);
    } finally {
      setRevoking(false);
    }
  };

  const activeKeys = (keys ?? []).filter((k) => k.status === 'active');
  const revokedKeys = (keys ?? []).filter((k) => k.status === 'revoked');
  const visible = showRevoked ? keys ?? [] : activeKeys;

  return (
    <Card padded={false}>
      <div className="p-4 sm:p-5">
        <CardHeader
          title="API keys"
          description="Keys authenticate server-to-server calls to the verification API. Only a SHA-256 hash is stored; the full key is shown once."
          action={
            uid ? (
              <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={() => void load()} aria-label="Refresh usage">
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            ) : undefined
          }
        />
      </div>

      {!uid ? (
        <EmptyState
          icon={KeyRound}
          title="Sign in to manage API keys"
          description="Keys belong to an authenticated account so every request is attributable and revocable."
          action={
            <Button variant="primary" icon={LogIn} onClick={onSignIn}>
              Sign in with Google
            </Button>
          }
          className="border-t border-line"
        />
      ) : (
        <>
          <form onSubmit={handleCreate} className="px-4 sm:px-5 pb-4 sm:pb-5">
            <div className="flex flex-col sm:flex-row gap-2.5 sm:items-start">
              <div className="flex-1 min-w-0">
                <label htmlFor="key-label" className="sr-only">
                  Key label
                </label>
                <Input
                  id="key-label"
                  value={keyName}
                  maxLength={100}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="Label, e.g. Admissions portal (production)"
                  aria-invalid={Boolean(nameError)}
                  aria-describedby={nameError ? 'key-label-error' : undefined}
                />
                {nameError && (
                  <p id="key-label-error" className="text-xs text-risk-critical mt-1.5">
                    {nameError}
                  </p>
                )}
              </div>
              <Button type="submit" variant="primary" icon={Plus} loading={creating} disabled={trimmedName.length < 2 || Boolean(nameError)}>
                Create key
              </Button>
            </div>
          </form>

          {error && (
            <div className="px-4 sm:px-5 pb-4">
              <Notice tone="critical">{error}</Notice>
            </div>
          )}

          {newSecret && (
            <div className="mx-4 sm:mx-5 mb-4 sm:mb-5 rounded-2xl border border-brand/40 bg-brand-soft p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck weight="bold" className="size-5 text-brand shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">“{newSecret.name}” is ready. Copy it now.</p>
                  <p className="text-[13px] text-ink-muted mt-0.5">
                    For your security we can't show this key again. Store it in your server's secret manager, never in client-side code.
                  </p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <code className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-line font-mono text-[13px] text-ink break-all select-all">
                  {newSecret.secret}
                </code>
                <Button
                  variant="primary"
                  icon={copiedKey === 'secret' ? Check : Copy}
                  onClick={() => void copy('secret', newSecret.secret)}
                >
                  {copiedKey === 'secret' ? 'Copied' : 'Copy key'}
                </Button>
              </div>
              {copyFailed && <p className="text-xs text-risk-critical">Clipboard blocked. Select the key above and copy it manually.</p>}
              <button type="button" onClick={() => setNewSecret(null)} className="text-[13px] font-medium text-brand-soft-ink underline">
                I've stored it safely. Hide the key.
              </button>
            </div>
          )}

          <div className="border-t border-line">
            {keys === null ? (
              <div className="p-4 sm:p-5 space-y-2">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : visible.length === 0 ? (
              <EmptyState
                icon={KeyRound}
                title={activeKeys.length === 0 && revokedKeys.length > 0 ? 'No active keys' : 'No API keys yet'}
                description="Create a key above, then test it in the console below."
              />
            ) : (
              <>
                {/* Mobile: stacked rows */}
                <ul className="md:hidden divide-y divide-line">
                  {visible.map((k) => (
                    <li key={k.id} className="px-4 py-3.5 flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium text-ink truncate">{k.name}</span>
                          <KeyStatus status={k.status} />
                        </div>
                        <div className="font-mono text-xs text-ink-faint mt-1 truncate">{k.keyPrefix}…</div>
                        <div className="text-xs text-ink-muted mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>
                            <span className="font-mono tabular-nums text-ink">{k.usageCount.toLocaleString()}</span> requests
                          </span>
                          <span>Last used {relativeTime(k.lastUsedAtIso).toLowerCase()}</span>
                        </div>
                      </div>
                      {k.status === 'active' && (
                        <Button size="sm" variant="ghost" className="text-risk-critical -mr-2" onClick={() => setRevokeTarget(k)}>
                          Revoke
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>

                {/* Desktop: table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs text-ink-faint border-b border-line">
                        <th scope="col" className="font-medium py-2.5 pl-5 pr-3">Label</th>
                        <th scope="col" className="font-medium py-2.5 px-3">Key</th>
                        <th scope="col" className="font-medium py-2.5 px-3">Status</th>
                        <th scope="col" className="font-medium py-2.5 px-3 text-right">Requests</th>
                        <th scope="col" className="font-medium py-2.5 px-3">Last used</th>
                        <th scope="col" className="font-medium py-2.5 px-3">Created</th>
                        <th scope="col" className="py-2.5 pl-3 pr-5"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {visible.map((k) => (
                        <tr key={k.id} className={cx(k.status === 'revoked' && 'opacity-60')}>
                          <td className="py-3 pl-5 pr-3 font-medium text-ink max-w-55 truncate">{k.name}</td>
                          <td className="py-3 px-3 font-mono text-xs text-ink-muted whitespace-nowrap">{k.keyPrefix}…</td>
                          <td className="py-3 px-3"><KeyStatus status={k.status} /></td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-ink">{k.usageCount.toLocaleString()}</td>
                          <td className="py-3 px-3 text-ink-muted whitespace-nowrap" title={k.lastUsedAtIso ?? undefined}>{relativeTime(k.lastUsedAtIso)}</td>
                          <td className="py-3 px-3 text-ink-muted whitespace-nowrap" title={k.createdAtIso}>{relativeTime(k.createdAtIso)}</td>
                          <td className="py-3 pl-3 pr-5 text-right">
                            {k.status === 'active' && (
                              <Button size="sm" variant="ghost" className="text-risk-critical" onClick={() => setRevokeTarget(k)}>
                                Revoke
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {revokedKeys.length > 0 && (
              <div className="px-4 sm:px-5 py-3 border-t border-line">
                <button type="button" onClick={() => setShowRevoked((s) => !s)} className="text-[13px] font-medium text-ink-muted hover:text-ink">
                  {showRevoked ? 'Hide revoked keys' : `Show ${revokedKeys.length} revoked key${revokedKeys.length > 1 ? 's' : ''}`}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={`Revoke “${revokeTarget?.name ?? ''}”?`}
        description={
          <>
            Requests using <span className="font-mono">{revokeTarget?.keyPrefix}…</span> will be rejected with HTTP 401 immediately.
            This can't be undone. Issue a new key first if a system still depends on this one.
          </>
        }
        confirmLabel="Revoke key"
        busy={revoking}
        onConfirm={() => void handleRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </Card>
  );
}

function KeyStatus({ status }: { status: ApiKeyDoc['status'] }) {
  return status === 'active' ? <Badge tone="low">Active</Badge> : <Badge tone="neutral">Revoked</Badge>;
}

/* ----------------------------------------------------------- Test console */

interface ConsoleResult {
  status: number;
  ms: number;
  body: unknown;
}

function ApiConsoleSection({ sessionSecret }: { sessionSecret: string | null }) {
  const [apiKey, setApiKey] = useState('');
  const [url, setUrl] = useState('https://example.com');
  const [purpose, setPurpose] = useState('');
  const [domain, setDomain] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ConsoleResult | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [revealKey, setRevealKey] = useState(false);
  const { copiedKey, copy } = useCopy();

  useEffect(() => {
    if (sessionSecret) setApiKey(sessionSecret);
  }, [sessionSecret]);

  const keyLooksValid = /^chk_[A-Za-z0-9_]{8,}$/.test(apiKey.trim());

  const send = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!keyLooksValid || !url.trim()) return;
    setSending(true);
    setNetworkError(null);
    setResult(null);
    const started = performance.now();
    try {
      const res = await fetch('/api/v1/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey.trim() },
        body: JSON.stringify({
          url: url.trim(),
          ...(purpose.trim() ? { intendedPurpose: purpose.trim() } : {}),
          ...(domain.trim() ? { expectedDomain: domain.trim() } : {}),
        }),
      });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // keep raw text
      }
      setResult({ status: res.status, ms: Math.round(performance.now() - started), body });
    } catch (err) {
      setNetworkError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSending(false);
    }
  };

  const ok = result && result.status >= 200 && result.status < 300;
  const report = ok ? ((result.body as { report?: UrlAnalysisReport }).report ?? null) : null;
  const errorMessage = result && !ok ? (result.body as { error?: string })?.error ?? String(result.body).slice(0, 300) : null;

  return (
    <Card padded={false}>
      <div className="p-4 sm:p-5">
        <CardHeader
          title="Test console"
          description="Send a real request to POST /api/v1/verify with your key. Test calls count toward the key's usage."
        />
      </div>
      <form onSubmit={send} className="px-4 sm:px-5 pb-4 sm:pb-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <Field label="API key" htmlFor="console-key" hint={sessionSecret ? 'Pre-filled with the key you just created.' : 'Paste a key that starts with chk_live_.'}>
            <div className="flex gap-2">
              <Input
                id="console-key"
                type={revealKey ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="chk_live_…"
                className="font-mono"
              />
              <Button variant="secondary" onClick={() => setRevealKey((r) => !r)} className="shrink-0">
                {revealKey ? 'Hide' : 'Show'}
              </Button>
            </div>
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label="URL or QR payload" htmlFor="console-url">
            <Input id="console-url" type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={4096} />
          </Field>
        </div>
        <Field label="Intended purpose" htmlFor="console-purpose" optional>
          <Input id="console-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={300} placeholder="e.g. Pay school fees" />
        </Field>
        <Field label="Expected official domain" htmlFor="console-domain" optional>
          <Input id="console-domain" value={domain} onChange={(e) => setDomain(e.target.value)} maxLength={200} placeholder="e.g. unilag.edu.ng" />
        </Field>
        <div className="md:col-span-2 flex flex-col sm:flex-row sm:items-center gap-3">
          <Button type="submit" variant="primary" icon={Send} loading={sending} disabled={!keyLooksValid || !url.trim()}>
            {sending ? 'Analysing… (up to ~20 s)' : 'Send request'}
          </Button>
          {!keyLooksValid && apiKey.length > 0 && <span className="text-xs text-risk-critical">Keys start with chk_ followed by letters and digits.</span>}
        </div>
      </form>

      {(result || networkError) && (
        <div className="border-t border-line p-4 sm:p-5 space-y-4" aria-live="polite">
          {networkError && <Notice tone="critical">Network error: {networkError}</Notice>}
          {result && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={ok ? 'low' : result.status === 429 ? 'elevated' : 'critical'}>HTTP {result.status}</Badge>
                <span className="text-xs text-ink-faint font-mono tabular-nums">{result.ms.toLocaleString()} ms</span>
              </div>
              {report && (
                <div className="rounded-2xl bg-sunken p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <VerificationStatusBadge status={report.verificationStatus} />
                    <RiskScorePill score={report.riskScore} classification={report.riskClassification} />
                  </div>
                  <p className="text-[13px] text-ink leading-5">{report.summary}</p>
                  <p className="text-xs text-ink-faint font-mono break-all">
                    {report.referenceId} · {report.destinationDomain}
                  </p>
                </div>
              )}
              {errorMessage && <Notice tone={result.status === 429 ? 'elevated' : 'critical'}>{errorMessage}</Notice>}
              <details className="group rounded-2xl border border-line">
                <summary className="flex items-center justify-between gap-2 px-4 h-11 cursor-pointer text-[13px] font-medium text-ink list-none">
                  Raw JSON response
                  <span className="text-ink-faint group-open:rotate-180 transition-transform" aria-hidden="true">⌄</span>
                </summary>
                <div className="relative border-t border-line">
                  <button
                    type="button"
                    onClick={() => void copy('json', JSON.stringify(result.body, null, 2))}
                    className="absolute right-3 top-3 inline-flex items-center gap-1 h-8 px-3 rounded-full bg-surface border border-line text-xs text-ink-muted hover:text-ink"
                  >
                    {copiedKey === 'json' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copiedKey === 'json' ? 'Copied' : 'Copy'}
                  </button>
                  <pre className="p-4 pr-24 max-h-96 overflow-auto text-xs font-mono text-ink-muted leading-5">
                    {typeof result.body === 'string' ? result.body : JSON.stringify(result.body, null, 2)}
                  </pre>
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

/* --------------------------------------------------------- API reference */

type SampleLang = 'curl' | 'node' | 'python';

function ApiReferenceSection({ sessionSecret }: { sessionSecret: string | null }) {
  const [lang, setLang] = useState<SampleLang>('curl');
  const { copiedKey, copy } = useCopy();
  const origin = window.location.origin;
  // Samples use an env var, never an inline secret, to discourage hardcoding keys.
  const samples: Record<SampleLang, string> = {
    curl: `curl -X POST "${origin}/api/v1/verify" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: $CHEKUEIT_API_KEY" \\
  -d '{
    "url": "https://portal.example.edu.ng/admission",
    "intendedPurpose": "University admission letter",
    "expectedDomain": "example.edu.ng"
  }'`,
    node: `const res = await fetch("${origin}/api/v1/verify", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": process.env.CHEKUEIT_API_KEY,
  },
  body: JSON.stringify({
    url: "https://portal.example.edu.ng/admission",
    intendedPurpose: "University admission letter",
    expectedDomain: "example.edu.ng",
  }),
});

if (!res.ok) throw new Error((await res.json()).error);
const { verificationStatus, riskScore, summary } = await res.json();`,
    python: `import os, requests

res = requests.post(
    "${origin}/api/v1/verify",
    headers={"x-api-key": os.environ["CHEKUEIT_API_KEY"]},
    json={
        "url": "https://portal.example.edu.ng/admission",
        "intendedPurpose": "University admission letter",
        "expectedDomain": "example.edu.ng",
    },
    timeout=30,
)
res.raise_for_status()
data = res.json()
print(data["verificationStatus"], data["riskScore"], data["summary"])`,
  };

  return (
    <Card padded={false}>
      <div className="p-4 sm:p-5 space-y-1">
        <CardHeader
          title="API reference"
          description="Verify a URL or decoded QR payload from your own systems. Same engine and threat intelligence as the app."
        />
      </div>

      <div className="px-4 sm:px-5 pb-5 space-y-6">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[13px]">
          <Badge tone="brand">POST</Badge>
          <span className="text-ink break-all">{origin}/api/v1/verify</span>
        </div>

        <RefBlock icon={KeyRound} title="Authentication">
          Send your key in an <Code>x-api-key</Code> header, or as <Code>Authorization: Bearer chk_live_…</Code>. Call the API only
          from your server, never from a browser or mobile app where the key can be extracted.
        </RefBlock>

        <div>
          <h4 className="text-[13px] font-semibold text-ink mb-2">Request body (JSON)</h4>
          <ParamTable
            rows={[
              ['url', 'string', 'Required', 'URL or raw QR payload. Max 4,096 characters.'],
              ['intendedPurpose', 'string', 'Optional', 'What the link claims to be for. Enables context-mismatch detection. Max 300 chars.'],
              ['expectedDomain', 'string', 'Optional', 'The official domain the link should belong to. Max 200 chars.'],
            ]}
          />
        </div>

        <div>
          <h4 className="text-[13px] font-semibold text-ink mb-2">Response 200</h4>
          <ParamTable
            rows={[
              ['referenceId', 'string', '', 'Unique ID for this verification. Quote it in support requests.'],
              ['verificationStatus', 'enum', '', 'SAFE INDICATORS · UNVERIFIED · SUSPICIOUS · HIGH RISK · ANALYSIS FAILED'],
              ['riskScore', 'integer', '', '0–100. Bands: 0–19 low, 20–39 moderate, 40–59 elevated, 60–79 high, 80+ critical.'],
              ['riskClassification', 'string', '', 'Human-readable band, e.g. "High Risk".'],
              ['summary', 'string', '', 'One-paragraph explanation of the verdict.'],
              ['destinationDomain', 'string', '', 'Final hostname after following redirects.'],
              ['report', 'object', '', 'Full forensic report: redirects, TLS, domain age, provider verdicts, score factors and serverSignature.'],
            ]}
          />
        </div>

        <div>
          <h4 className="text-[13px] font-semibold text-ink mb-2">Errors</h4>
          <ParamTable
            rows={[
              ['400', 'Bad request', '', 'Missing or empty url, or payload over 4,096 characters.'],
              ['401', 'Unauthorized', '', 'Key missing, malformed, unknown or revoked.'],
              ['429', 'Rate limited', '', 'Over 35 requests per minute. Retry after the RateLimit-Reset header.'],
              ['500', 'Server error', '', 'Analysis failed. Safe to retry with backoff.'],
            ]}
          />
          <p className="text-xs text-ink-faint mt-2">
            Error bodies are always <Code>{'{ "error": "message" }'}</Code>. Successful responses can take up to ~20 s while redirects
            and providers are checked, so set a client timeout of at least 30 s.
          </p>
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <h4 className="text-[13px] font-semibold text-ink flex items-center gap-1.5">
              <Terminal className="size-4 text-ink-muted" /> Code samples
            </h4>
            <SegmentedControl
              label="Sample language"
              value={lang}
              onChange={setLang}
              options={[
                { value: 'curl', label: 'cURL' },
                { value: 'node', label: 'Node.js' },
                { value: 'python', label: 'Python' },
              ]}
            />
          </div>
          <div className="relative rounded-2xl bg-[#0b1220] border border-line">
            <button
              type="button"
              onClick={() => void copy(`sample-${lang}`, samples[lang])}
              className="absolute right-3 top-3 inline-flex items-center gap-1 h-8 px-3 rounded-full bg-white/10 text-xs text-slate-200 hover:bg-white/15"
            >
              {copiedKey === `sample-${lang}` ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copiedKey === `sample-${lang}` ? 'Copied' : 'Copy'}
            </button>
            <pre className="p-4 pt-14 sm:pt-4 sm:pr-24 overflow-x-auto text-[12.5px] leading-5 font-mono text-slate-100">{samples[lang]}</pre>
          </div>
          <p className="text-xs text-ink-faint">
            Set <Code>CHEKUEIT_API_KEY</Code> in your server environment
            {sessionSecret ? ' to the key you created above.' : '.'}
          </p>
        </div>
      </div>
    </Card>
  );
}

function RefBlock({ icon: Icon, title, children }: { icon: IconComponent; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="size-9 rounded-full bg-sunken flex items-center justify-center shrink-0">
        <Icon className="size-4.5 text-ink-muted" />
      </span>
      <div className="min-w-0">
        <h4 className="text-[13px] font-semibold text-ink">{title}</h4>
        <p className="text-[13px] text-ink-muted leading-5 mt-0.5">{children}</p>
      </div>
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="font-mono text-[12px] px-1.5 py-0.5 rounded-md bg-sunken text-ink wrap-break-word">{children}</code>;
}

function ParamTable({ rows }: { rows: Array<[string, string, string, string]> }) {
  return (
    <dl className="rounded-2xl border border-line divide-y divide-line">
      {rows.map(([name, type, req, desc]) => (
        <div key={name} className="px-4 py-3 sm:grid sm:grid-cols-[200px_1fr] sm:gap-4">
          <dt className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-[13px] text-ink">{name}</span>
            <span className="text-xs text-ink-faint">{type}</span>
            {req === 'Required' && <span className="text-[11px] font-medium text-risk-high">required</span>}
          </dt>
          <dd className="text-[13px] text-ink-muted leading-5 mt-1 sm:mt-0">{desc}</dd>
        </div>
      ))}
    </dl>
  );
}
