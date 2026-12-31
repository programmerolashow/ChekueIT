/**
 * ChekueIT Browser Guard: approve a browser's link code and manage linked browsers.
 * The extension shows an 8-character code; the signed-in subscriber confirms it here.
 * After approval the page puts a one-time secret in its own address. The extension
 * in this same browser reads it from there, so a code from anyone else is useless.
 */
import { dateLocale, inZone } from '../../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { getAuthToken } from '../../lib/auth';
import { Button, Card, Field, Input, Notice, PageHeader } from '../ui/primitives';
import { AlertTriangle, CheckCircle2, Lock, Monitor, ShieldCheck, Trash2 } from '../ui/icons';
import type { GuardAccess } from '../../shared/browserGuard';

interface Device {
  id: string;
  name: string;
  linkedAtIso: string;
  lastUsedAtIso: string | null;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new Error('Sign in to continue.');
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  return data;
}

function codeFromHash(): string {
  const q = window.location.hash.split('?')[1] ?? '';
  return (new URLSearchParams(q).get('code') ?? '').toUpperCase().slice(0, 9);
}

const plainAddress = () => window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/extension`);

export function ExtensionView({ signedIn, onSignIn, onPlans }: { signedIn: boolean; onSignIn: () => void; onPlans: () => void }) {
  const [access, setAccess] = useState<GuardAccess | null>(null);
  const [code, setCode] = useState(codeFromHash);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);

  const load = () =>
    call<{ devices: Device[] }>('/api/data/extension/devices')
      .then((r) => setDevices(r.devices))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load connected browsers.'));

  useEffect(() => {
    if (!signedIn) return;
    void load();
    call<{ access: GuardAccess }>('/api/data/extension/access')
      .then((r) => setAccess(r.access))
      .catch(() => undefined); // only decides whether the plans are offered
  }, [signedIn]);
  // Never leave the secret in the address when moving on.
  useEffect(() => () => {
    if (window.location.hash.includes('linked=')) plainAddress();
  }, []);

  const approve = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ deviceName: string; confirm: string }>('/api/data/extension/link/approve', { method: 'POST', body: { userCode: code } });
      setLinked(r.deviceName);
      setCode('');
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/extension?linked=${r.confirm}`);
      setTimeout(() => {
        plainAddress();
        void load();
      }, 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect the browser.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (d: Device) => {
    setError(null);
    try {
      await call(`/api/data/extension/devices/${d.id}`, { method: 'DELETE' });
      setDevices((list) => list?.filter((x) => x.id !== d.id) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect the browser.');
    }
  };

  const basic = signedIn && access !== null && !access.allowed;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Protect"
        title="Browser Guard"
        description="A Chrome extension for every account. Check links from the address bar or with a right-click, get warned about confirmed scam websites, and ask Sentry beside the page."
      />

      <Notice tone="neutral" icon={Monitor} className="lg:hidden">
        Browser Guard works in Chrome on a computer. Phone browsers do not support extensions. On this phone, you can manage your connected browsers.
      </Notice>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-base font-semibold text-ink flex items-center gap-2">
            <ShieldCheck className="size-5 text-brand" /> Connect a browser
          </h2>
          {!signedIn ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-ink-muted">Sign in with your ChekueIT account.</p>
              <Button variant="primary" onClick={onSignIn}>
                Sign in
              </Button>
            </div>
          ) : linked ? (
            <Notice tone="low" icon={CheckCircle2} className="mt-3">
              <strong>{linked}</strong> is approved. Click the Browser Guard icon in Chrome to finish.
            </Notice>
          ) : (
            <form onSubmit={approve} className="mt-3 space-y-3">
              <p className="text-sm text-ink-muted">In the extension, choose <strong>Connect ChekueIT Account</strong>. Check that this is the same code it shows.</p>
              <Field label="Code from the extension" htmlFor="ext-code" error={error ?? undefined}>
                <Input
                  id="ext-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABCD-EFGH"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={9}
                  className="font-mono tracking-[0.2em] uppercase"
                />
              </Field>
              <Button type="submit" variant="primary" loading={busy} disabled={code.replace(/[^A-Z0-9]/gi, '').length !== 8}>
                Connect this browser
              </Button>
              <p className="flex gap-2 text-xs text-ink-faint"><AlertTriangle className="size-4 shrink-0" /> <span>Did someone send you this code or link? Do not approve it.</span></p>
            </form>
          )}
          {basic && (
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <p className="flex gap-2 text-sm text-ink-muted">
                <Lock className="size-5 shrink-0" /> <span>Your account gets link checks, Sentry and warnings about confirmed scams, within your plan's limits. Paid plans add automatic website checks, QR codes and documents.</span>
              </p>
              <Button onClick={onPlans}>View subscription plans</Button>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-ink">What it checks, and what is sent</h2>
          <ul className="mt-3 space-y-2 text-sm text-ink-muted list-disc ps-5">
            <li>
              <strong className="text-ink">On your device:</strong> every page address is compared with ChekueIT's list of confirmed scams and with well-known names. Nothing is sent.
            </li>
            <li><strong className="text-ink">Read on your device:</strong> on paid plans, if you allow it, Browser Guard looks at the pages you open for fake forms, misleading links and QR codes. The page and what you type are not sent. It skips mail, chat and incognito windows.</li>
            <li><strong className="text-ink">Links and downloads:</strong> on paid plans, if you allow it, it warns you beside risky links before you open them, and holds downloads that look risky. Links, files and their names are not sent for this. If you share a page with Sentry, the kinds of warning signs found on it are sent too.</li>
            <li>
              <strong className="text-ink">Only if you turn it on:</strong> the name of each website you visit, such as example.com, is sent for a quick check. Not the page, its text or what you type.
            </li>
            <li>
              <strong className="text-ink">Only when you ask:</strong> a link, website, selected text, file or QR code you choose to check. These use your plan's checks and Sentry messages, the same ones as here.
            </li>
          </ul>
          <p className="mt-3 text-sm text-ink-muted">It never reads passwords, card details or messages. A warning is evidence, not proof, and no warning does not mean a website is safe.</p>
          <p className="mt-3 text-xs text-ink-faint">Browser Guard is not in the Chrome Web Store yet.</p>
        </Card>
      </div>

      {signedIn && (
        <Card>
          <h2 className="text-base font-semibold text-ink">Connected browsers</h2>
          {error && linked === null && devices !== null && <p className="mt-2 text-sm text-risk-high-ink">{error}</p>}
          {devices === null ? (
            <p className="mt-3 text-sm text-ink-muted">Loading…</p>
          ) : devices.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">No browsers connected yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-3 py-3">
                  <Monitor className="size-5 text-ink-muted shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-ink">{d.name}</div>
                    <div className="text-xs text-ink-faint">
                      Connected {new Date(d.linkedAtIso).toLocaleString(dateLocale(), inZone())} · {d.lastUsedAtIso ? `last used ${new Date(d.lastUsedAtIso).toLocaleString(dateLocale(), inZone())}` : 'not used yet'}
                    </div>
                  </div>
                  <Button size="sm" icon={Trash2} onClick={() => void revoke(d)}>
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-faint">Disconnecting ends that browser's access at once. You can connect up to 5 browsers.</p>
        </Card>
      )}
    </div>
  );
}
