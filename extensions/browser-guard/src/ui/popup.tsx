/** The toolbar popup: this website at a glance, and the way into the side panel. */
import { useEffect } from 'react';
import { Button } from '../../../../src/components/ui/primitives';
import { ArrowRight, FileSearch, QrCode } from '../../../../src/components/ui/icons';
import { SentryMark } from '../../../../src/components/sentry/SentryMark';
import { loadAccount } from '../api.ts';
import { publicHost } from '../../../../src/shared/browserGuard.ts';
import { saveSession, type Task } from '../state.ts';
import { mount, useGuard } from './common.tsx';
import { Gate } from './Gate.tsx';
import { SiteCard, useCurrentTab } from './site.tsx';

type NewTask = Task extends infer T ? (T extends Task ? Omit<T, 'id'> : never) : never;

function Home() {
  const { tab, state } = useCurrentTab();
  const go = (task: NewTask) => {
    if (!tab) return;
    // Straight from the click, or Chrome refuses to open the panel.
    void chrome.sidePanel.open({ windowId: tab.windowId });
    void saveSession('task', { ...task, id: Date.now() }).then(() => window.close());
  };
  const web = Boolean(state && publicHost(state.url));
  return (
    <main className="space-y-3 p-4">
      <SiteCard view={state?.view ?? null} />
      <Button block variant="primary" icon={FileSearch} disabled={!web} onClick={() => state && go({ kind: 'verify', url: state.url })}>Verify This Website</Button>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => go({ kind: 'open', tab: 'sentry' })} className="flex items-center justify-center gap-1.5 h-11 rounded-full border border-line-strong bg-surface text-sm font-medium text-ink hover:bg-sunken">
          <SentryMark className="size-7" /> Ask Sentry
        </button>
        <Button className="h-11 sm:h-11" icon={QrCode} disabled={!web} onClick={() => go({ kind: 'qr' })}>Scan QR codes</Button>
      </div>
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
  return <div className="w-[360px]"><Gate guard={guard}><Home /></Gate></div>;
}
mount(<Popup />);
