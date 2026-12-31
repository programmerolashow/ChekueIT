/** The warning shown instead of a dangerous website. Its details come from the extension's memory, never from its own address. */
import { useEffect, useState } from 'react';
import { Badge, Button, Card } from '../../../../src/components/ui/primitives';
import { ArrowLeft, ArrowUpRight } from '../../../../src/components/ui/icons';
import { openPanel } from '../browser.ts';
import { page } from '../config.ts';
import { saveSession, type TabState, type Task } from '../state.ts';
import { ask, LEVEL, mount, openTab, SOURCE_TEXT, useStored } from './common.tsx';
import { age, GoogleNote, OfficialSites, Row } from './site.tsx';

function Warning() {
  const [tab, setTab] = useState<{ id: number; windowId: number } | null>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => void chrome.tabs.getCurrent().then((t) => t?.id !== undefined && setTab({ id: t.id, windowId: t.windowId })), []);
  const state = useStored<TabState>('session', tab ? `tab:${tab.id}` : null);
  if (!tab || state === undefined) return null;
  const v = state?.stopped ? state.view : undefined;
  const s = v?.scan;
  const danger = v?.level === 'danger';
  const l = LEVEL[danger ? 'danger' : 'caution'];
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-5 p-5">
      <div className="flex items-center gap-3">
        <img src="icons/icon-48.png" alt="" className="size-9" />
        <span className="text-sm text-ink-muted">ChekueIT Browser Guard</span>
      </div>
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold leading-tight text-ink">{!v ? 'This warning is no longer active' : danger ? 'ChekueIT stopped this website' : 'Is this the website you want?'}</h1>
        <p className="text-[15px] leading-6 text-ink-muted">
          {v && !danger ? 'Its name is close to a well-known one. That is a warning sign, not proof. Check the address before you go on.' : v ? 'Websites like this try to take passwords, card details, codes or money. If you already typed something in, contact your bank or the real company now.' : 'Close this tab, or go back to a page you trust.'}
        </p>
      </div>
      {v && (
        <Card className="space-y-4">
          <div className="space-y-2">
            <Badge tone={l.tone} icon={l.Icon}>{l.label}</Badge>
            <p className="break-all font-mono text-[13px] text-ink">{state!.url}</p>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">Why</h2>
            <ul className="mt-1.5 list-disc space-y-1 ps-4 text-sm leading-6 text-ink">
              {v.reasons.map((r) => <li key={r} className="wrap-anywhere">{r}</li>)}
            </ul>
          </div>
          {s?.lookalike && <OfficialSites brand={s.lookalike.brand} domains={s.lookalike.officialDomains} />}
          {s && s.sources.length > 0 && (
            <dl className="space-y-1 border-t border-line pt-3 text-[13px] text-ink-muted">
              {s.score !== null && <Row k="Risk score" v={`${s.score}/100`} />}
              {s.domainAgeDays !== null && <Row k="Registered" v={age(s.domainAgeDays)} />}
              {s.sources.filter((x) => x.status !== 'unconfigured').map((x) => <Row key={x.name} k={x.name} v={SOURCE_TEXT[x.status] ?? x.status} />)}
            </dl>
          )}
          {s?.googleAdvisory && <GoogleNote />}
        </Card>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" icon={ArrowLeft} onClick={() => void ask({ type: 'leave', tabId: tab.id })}>Back to safety</Button>
        {v && !danger && <Button size="lg" onClick={() => void ask({ type: 'open-anyway', tabId: tab.id })}>Continue to this website</Button>}
        {v && (
          <Button
            size="lg"
            onClick={() => {
              openPanel(tab);
              void saveSession('task', { id: Date.now(), kind: 'verify', url: state!.url } satisfies Task);
            }}
          >
            Run a full check
          </Button>
        )}
      </div>
      {v?.confirmed && <p className="text-[13px] leading-5 text-ink-muted">Moderators confirmed this scam, so it stays blocked.</p>}
      {danger && !v?.confirmed && (sure ? (
        <div className="space-y-3 rounded-2xl bg-risk-critical-soft p-4 text-sm text-risk-critical-ink">
          <p>If you continue, do not type anything in or download anything. ChekueIT will not stop this website again until you restart the browser.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setSure(false)}>Stay here</Button>
            <Button variant="danger" onClick={() => void ask({ type: 'open-anyway', tabId: tab.id })}>Open it anyway</Button>
          </div>
        </div>
      ) : (
        <button type="button" className="self-start text-[13px] text-ink-muted underline underline-offset-2" onClick={() => setSure(true)}>I understand the risk and want to continue</button>
      ))}
      {v && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {!v.confirmed && <Button size="sm" variant="ghost" iconRight={ArrowUpRight} onClick={() => openTab(page('community'))}>Report this website</Button>}
          <Button size="sm" variant="ghost" iconRight={ArrowUpRight} onClick={() => openTab(page('support'))}>This is a mistake</Button>
        </div>
      )}
    </main>
  );
}
mount(<Warning />);
