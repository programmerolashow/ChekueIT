/**
 * ChekueIT Browser Guard: approve a browser's link code and manage linked browsers.
 * The extension shows an 8-character code; the signed-in user confirms it here.
 */
import { dateLocale, inZone } from '../../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { getAuthToken } from '../../lib/auth';
import { Button, Card, Field, Input, Notice, PageHeader } from '../ui/primitives';
import { CheckCircle2, Monitor, ShieldCheck, Trash2 } from '../ui/icons';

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

export function ExtensionView({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [code, setCode] = useState(codeFromHash);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);

  const load = () =>
    call<{ devices: Device[] }>('/api/data/extension/devices')
      .then((r) => setDevices(r.devices))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load linked browsers.'));

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn]);

  const approve = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ deviceName: string }>('/api/data/extension/link/approve', { method: 'POST', body: { userCode: code } });
      setLinked(r.deviceName);
      setCode('');
      // Drop the code from the address bar.
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/extension`);
      setTimeout(() => void load(), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link the browser.');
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
      setError(err instanceof Error ? err.message : 'Could not unlink the browser.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Protect"
        title="Browser Guard"
        description="A Chrome extension that warns you before you open a link ChekueIT moderators have confirmed as a scam, and checks any link or page when you ask."
      />

      <Notice tone="neutral" icon={Monitor} className="lg:hidden">
        Browser Guard works in Chrome on a computer. Phone browsers do not support extensions. On this phone, you can link and manage your browsers.
      </Notice>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-base font-semibold text-ink flex items-center gap-2">
            <ShieldCheck className="size-5 text-brand" /> Link a browser
          </h2>
          {!signedIn ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-ink-muted">Sign in to link the extension to your ChekueIT account. Without linking, the extension still protects you and uses the guest daily limit for full checks.</p>
              <Button variant="primary" onClick={onSignIn}>
                Sign in
              </Button>
            </div>
          ) : linked ? (
            <Notice tone="low" icon={CheckCircle2} className="mt-3">
              <strong>{linked}</strong> is linked. Go back to the extension: it finishes linking on its own within a few seconds.
            </Notice>
          ) : (
            <form onSubmit={approve} className="mt-3 space-y-3">
              <p className="text-sm text-ink-muted">In the extension, choose <strong>Link account</strong>. Enter the code it shows. Only link a browser you are using right now.</p>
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
                Link this browser
              </Button>
            </form>
          )}
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-ink">How it protects you</h2>
          <ul className="mt-3 space-y-2 text-sm text-ink-muted list-disc ps-5">
            <li>
              <strong className="text-ink">Confirmed scams are stopped before they load.</strong> The extension downloads the list of links and domains ChekueIT moderators confirmed, and checks pages on your device. The sites you visit are not sent to ChekueIT.
            </li>
            <li>
              <strong className="text-ink">Look-alikes get a warning badge</strong> (for example a site imitating a bank). A similar-looking name is not proof of fraud, so these are never blocked.
            </li>
            <li>
              <strong className="text-ink">Full checks only when you ask:</strong> "Check this page" in the extension, or right-click a link → "Check this link with ChekueIT". Each full check counts toward your daily limit.
            </li>
          </ul>
          <p className="mt-3 text-xs text-ink-faint">
            Browser Guard is not in the Chrome Web Store yet. To try it, build it (<code>npm run build:extension</code>), open <code>chrome://extensions</code>, turn on Developer mode and choose "Load unpacked" → <code>extensions/browser-guard/dist</code>. Phone browsers such as Chrome for Android do not support extensions.
          </p>
        </Card>
      </div>

      {signedIn && (
        <Card>
          <h2 className="text-base font-semibold text-ink">Linked browsers</h2>
          {error && linked === null && devices !== null && <p className="mt-2 text-sm text-risk-high-ink">{error}</p>}
          {devices === null ? (
            <p className="mt-3 text-sm text-ink-muted">Loading…</p>
          ) : devices.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">No browsers linked yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-3 py-3">
                  <Monitor className="size-5 text-ink-muted shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-ink">{d.name}</div>
                    <div className="text-xs text-ink-faint">
                      Linked {new Date(d.linkedAtIso).toLocaleString(dateLocale(), inZone())} · {d.lastUsedAtIso ? `last check ${new Date(d.lastUsedAtIso).toLocaleString(dateLocale(), inZone())}` : 'no checks yet'}
                    </div>
                  </div>
                  <Button size="sm" icon={Trash2} onClick={() => void revoke(d)}>
                    Unlink
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-faint">Unlinking stops that browser's access immediately. Its automatic protection keeps working.</p>
        </Card>
      )}
    </div>
  );
}
