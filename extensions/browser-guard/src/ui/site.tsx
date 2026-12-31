/** The website in the current tab: which one it is and what is known about it. */
import { useEffect, useState } from 'react';
import { Badge, Card } from '../../../../src/components/ui/primitives';
import type { SiteView, TabState } from '../state.ts';
import { ask, LEVEL, SOURCE_TEXT, useStored } from './common.tsx';

export interface CurrentTab {
  id: number;
  windowId: number;
  title: string;
}
/** Set when the panel had to open in a tab of its own: the page it is about. */
const about = Number(new URLSearchParams(location.search).get('for')) || null;
export function useCurrentTab(): { tab: CurrentTab | null; state: TabState | null } {
  const [tab, setTab] = useState<CurrentTab | null>(null);
  useEffect(() => {
    const read = async () => {
      const [t] = about ? [await chrome.tabs.get(about).catch(() => undefined)] : await chrome.tabs.query({ active: true, currentWindow: true });
      setTab(t?.id === undefined ? null : { id: t.id, windowId: t.windowId, title: t.title ?? '' });
    };
    void read();
    const on = () => void read();
    chrome.tabs.onActivated.addListener(on);
    chrome.tabs.onUpdated.addListener(on);
    return () => {
      chrome.tabs.onActivated.removeListener(on);
      chrome.tabs.onUpdated.removeListener(on);
    };
  }, []);
  const state = useStored<TabState>('session', tab ? `tab:${tab.id}` : null);
  // A page that was open before Browser Guard: Chrome shows its address once the person clicks the extension.
  useEffect(() => {
    if (!tab || state !== null) return;
    void chrome.tabs.get(tab.id).then((t) => (t.url && /^https?:/i.test(t.url) ? ask({ type: 'look', tabId: tab.id, url: t.url }) : undefined)).catch(() => undefined);
  }, [tab?.id, state]);
  return { tab, state: state ?? null };
}

export function SiteCard({ view, full }: { view: SiteView | null; full?: boolean }) {
  const v: SiteView = view ?? { host: '', level: 'not_web', reasons: [] };
  const l = LEVEL[v.level];
  const s = v.scan;
  return (
    <Card padded={false} className="p-4 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-all text-[15px] font-semibold text-ink">{v.host || 'No website open'}</p>
        <Badge tone={l.tone} icon={l.Icon}>{l.label}</Badge>
      </div>
      <p className="text-[13px] leading-5 text-ink-muted">{l.text}</p>
      {v.problem && <p className="text-[13px] leading-5 text-risk-elevated-ink">{v.problem}</p>}
      {v.reasons.length > 0 && v.level !== 'unknown' && (
        <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink">
          {(full ? v.reasons : v.reasons.slice(0, 2)).map((r) => <li key={r} className="wrap-anywhere">{r}</li>)}
        </ul>
      )}
      {s?.lookalike && <OfficialSites brand={s.lookalike.brand} domains={s.lookalike.officialDomains} />}
      {full && s && (s.domainAgeDays !== null || s.sources.length > 0) && (
        <details className="text-[13px] text-ink-muted">
          <summary className="cursor-pointer py-1">What was looked up</summary>
          <dl className="mt-1 space-y-1">
            {s.score !== null && <Row k="Risk score" v={`${s.score}/100`} />}
            {s.domainAgeDays !== null && <Row k="Registered" v={age(s.domainAgeDays)} />}
            {s.registrar && <Row k="Registrar" v={s.registrar} />}
            {s.sources.filter((x) => x.status !== 'unconfigured').map((x) => <Row key={x.name} k={x.name} v={SOURCE_TEXT[x.status] ?? x.status} />)}
          </dl>
        </details>
      )}
      {s?.googleAdvisory && <GoogleNote />}
    </Card>
  );
}
export function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt>{k}</dt>
      <dd className="text-end text-ink wrap-anywhere">{v}</dd>
    </div>
  );
}
export const age = (days: number) => (days < 60 ? `${days} days ago` : days < 730 ? `${Math.round(days / 30)} months ago` : `${Math.floor(days / 365)} years ago`);

export function OfficialSites({ brand, domains }: { brand: string; domains: string[] }) {
  return (
    <p className="text-[13px] leading-5 text-ink">
      {`The official ${brand} website: `}
      {domains.slice(0, 3).map((d, i) => (
        <span key={d}>{i > 0 && ', '}<a href={`https://${d}/`} target="_blank" rel="noreferrer" className="underline underline-offset-2">{d}</a></span>
      ))}
    </p>
  );
}
/** Google asks for this wording whenever its list is the reason for a warning. */
export const GoogleNote = () => (
  <p className="text-xs text-ink-faint">
    Advisory provided by Google. Google works to provide the most accurate and up-to-date information about unsafe web resources, but cannot guarantee that it is complete and error-free.{' '}
    <a className="underline underline-offset-2" href="https://developers.google.com/safe-browsing/v4/advisory" target="_blank" rel="noreferrer">Learn more</a>
  </p>
);
