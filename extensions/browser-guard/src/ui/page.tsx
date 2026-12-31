/** What reading the open page showed. "Nothing found" is never called safe. */
import { Badge, Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, AlertTriangle, FileSearch, HelpCircle } from '../../../../src/components/ui/icons';
import { withoutSecrets } from '../checks.ts';
import { patchSettings, type PageState, type Settings } from '../state.ts';
import { ask, Loading, useAction, useStored } from './common.tsx';
import { OfficialSites, type CurrentTab } from './site.tsx';

export const usePage = (tab: CurrentTab | null) => useStored<PageState>('session', tab ? `page:${tab.id}` : null) ?? null;

/** Chrome asks the person. Must run straight from a click. */
export async function allowEveryPage(patch: Partial<Settings> = { pageChecks: true }): Promise<boolean> {
  const yes = await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
  if (yes) await patchSettings(patch);
  return yes;
}

/** One line for the popup. */
export function PageLine({ tab }: { tab: CurrentTab | null }) {
  const p = usePage(tab);
  const first = p?.result?.level === 'caution' ? p.result.findings[0] : null;
  return first ? <Notice tone="elevated" icon={AlertTriangle}>{first.text}</Notice> : null;
}

export function PageCard({ tab, url, onLink, onQr, busy: other }: { tab: CurrentTab; url: string; onLink: (url: string) => void; onQr: (payload: string) => void; busy: boolean }) {
  const p = usePage(tab);
  const { busy, error, run } = useAction();
  const check = () => run(() => ask({ type: 'page:check', tabId: tab.id }));
  const allowHere = () => run(async () => {
    const u = new URL(url);
    if (await chrome.permissions.request({ origins: [`${u.protocol}//${u.hostname}/*`] })) await ask({ type: 'page:check', tabId: tab.id });
  });
  const r = p?.status === 'read' ? p.result! : null;
  const found = r && (r.findings.length > 0 || r.links.length > 0 || !!p!.qr?.length);
  return (
    <Card padded={false} className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">On this page</h2>
        {r && <Badge tone={r.level === 'caution' ? 'elevated' : 'neutral'} icon={r.level === 'caution' ? AlertTriangle : HelpCircle}>{r.level === 'caution' ? 'Be careful' : 'No warning signs'}</Badge>}
      </div>
      {!p && <p className="text-[13px] leading-5 text-ink-muted">Looks for forms that ask for private details, misleading links and QR codes. The page is read on this device and not sent.</p>}
      {p?.status === 'private' && <p className="text-[13px] leading-5 text-ink-muted">Browser Guard does not read mail or chat websites.</p>}
      {p?.status === 'cannot' && <p className="text-[13px] leading-5 text-ink-muted">Your browser does not let extensions read this page.</p>}
      {p?.status === 'needs_access' && <p className="text-[13px] leading-5 text-ink-muted">Your browser needs your permission before Browser Guard can read this website.</p>}
      {r && !found && <p className="text-[13px] leading-5 text-ink-muted">Nothing on the page looked wrong. That does not prove the website is honest.</p>}
      {r && r.findings.length > 0 && <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink">{r.findings.map((f) => <li key={f.code} className="wrap-anywhere">{f.text}</li>)}</ul>}
      {r?.brand && <OfficialSites brand={r.brand.name} domains={r.brand.domains} />}
      {r && r.links.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-ink">Links to be careful with</h3>
          <ul className="divide-y divide-line">
            {r.links.map((l) => (
              <li key={l.url + l.reason} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0"><span className="block break-all text-sm text-ink">{l.host}</span><span className="block text-xs leading-5 text-ink-muted wrap-anywhere">{l.reason}</span></span>
                {!l.confirmed && <Button size="sm" disabled={other} onClick={() => onLink(l.url)}>Check</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!p?.qr?.length && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-ink">QR codes</h3>
          <ul className="divide-y divide-line">
            {p.qr.map((q) => (
              <li key={q.payload} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0"><span className="block break-all text-sm text-ink">{q.host ? `Opens ${q.host}` : withoutSecrets(q.payload).slice(0, 90)}</span>{q.reason && <span className="block text-xs leading-5 text-risk-elevated-ink wrap-anywhere">{q.reason}</span>}</span>
                {!q.confirmed && <Button size="sm" disabled={other} onClick={() => onQr(q.payload)}>Check</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!p?.unreadPictures && <p className="text-xs leading-5 text-ink-faint">A picture that may be a QR code could not be read here. Use "QR codes on this page" below.</p>}
      {error && <Notice tone="elevated" icon={AlertCircle}>{error}</Notice>}
      {busy ? <Loading text="Reading the page…" /> : p?.status === 'needs_access'
        ? <Button size="sm" onClick={() => void allowHere()}>Allow on this website</Button>
        : p?.status !== 'private' && <Button size="sm" icon={FileSearch} onClick={() => void check()}>{p ? 'Read again' : 'Check this page'}</Button>}
    </Card>
  );
}
