/** The toolbar popup: this website at a glance, and the way into the side panel. */
import { useEffect } from 'react';
import { Button } from '../../../../src/components/ui/primitives';
import { ArrowRight, FileSearch, QrCode } from '../../../../src/components/ui/icons';
import { SentryMark } from '../../../../src/components/sentry/SentryMark';
import { loadAccount } from '../api.ts';
import { openPanel } from '../browser.ts';
import { publicHost } from '../../../../src/shared/browserGuard.ts';
import { saveSession, type Task } from '../state.ts';
import { ask, mount, useGuard, type GuardState } from './common.tsx';
import { Gate } from './Gate.tsx';
import { LinkForm } from './links.tsx';
import { PageLine } from './page.tsx';
import { SiteCard, useCurrentTab } from './site.tsx';
import { FullProtection } from './Gate.tsx';

type NewTask = Task extends infer T ? (T extends Task ? Omit<T, 'id'> : never) : never;

function Home({ guard }: { guard: GuardState }) {
  const full = guard.access === 'active';
  const { tab, state } = useCurrentTab();
  const go = (task: NewTask) => {
    if (!tab) return;
    // Straight from the click, or Chrome refuses to open the panel.
    openPanel(tab);
    void saveSession('task', { ...task, id: Date.now() }).then(() => window.close());
  };
  const web = Boolean(state && publicHost(state.url));
  return (
    <main className="space-y-3 p-4">
      <SiteCard view={state?.view ?? null} />
      {full && state?.view.level !== 'danger' && <PageLine tab={tab} />}
      <Button block variant="primary" icon={FileSearch} disabled={!web} onClick={() => state && go({ kind: 'verify', url: state.url })}>Verify This Website</Button>
      <LinkForm onCheck={(text) => void ask({ type: 'link:check', text }).then(() => window.close())} />
      <div className={full ? 'grid grid-cols-2 gap-2' : 'grid'}>
        <button type="button" onClick={() => go({ kind: 'open', tab: 'sentry' })} className="flex items-center justify-center gap-1.5 h-11 rounded-full border border-line-strong bg-surface text-sm font-medium text-ink hover:bg-sunken">
          <SentryMark className="size-7" /> Ask Sentry
        </button>
        {full && <Button className="h-11 sm:h-11" icon={QrCode} disabled={!web} onClick={() => go({ kind: 'qr' })}>Scan QR codes</Button>}
      </div>
      {!full && <FullProtection guard={guard} short />}
      <Button block variant="ghost" iconRight={ArrowRight} onClick={() => go({ kind: 'open', tab: 'overview' })}>Open Browser Guard</Button>
    </main>
  );
}

function Popup() {
  const guard = useGuard();
  // The plan may have changed since the last look.
  useEffect(() => {
    if (guard.ready && guard.access !== 'disconnected') void loadAccount().catch(() => undefined);
  }, [guard.ready, guard.access === 'disconnected']);
  return <div className="w-[360px]"><Gate guard={guard}><Home guard={guard} /></Gate></div>;
}
mount(<Popup />);
