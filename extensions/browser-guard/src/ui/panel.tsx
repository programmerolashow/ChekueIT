/** The side panel: Overview, Sentry, Activity, Settings and Account. */
import { useEffect, useRef, useState } from 'react';
import { cx } from '../../../../src/components/ui/primitives';
import { ClipboardList, MessageSquarePlus, Settings as Cog, ShieldCheck, UserCheck, type IconComponent } from '../../../../src/components/ui/icons';
import { loadAccount } from '../api.ts';
import type { Task } from '../state.ts';
import { Account } from './Account.tsx';
import { Activity } from './Activity.tsx';
import { mount, useGuard, useStored } from './common.tsx';
import { Gate } from './Gate.tsx';
import { Overview } from './Overview.tsx';
import { Sentry } from './Sentry.tsx';
import { SettingsTab } from './Settings.tsx';

type Tab = 'overview' | 'sentry' | 'activity' | 'settings' | 'account';
const TABS: Array<{ id: Tab; label: string; Icon: IconComponent }> = [
  { id: 'overview', label: 'Overview', Icon: ShieldCheck }, { id: 'sentry', label: 'Sentry', Icon: MessageSquarePlus }, { id: 'activity', label: 'Activity', Icon: ClipboardList },
  { id: 'settings', label: 'Settings', Icon: Cog }, { id: 'account', label: 'Account', Icon: UserCheck },
];

/**
 * Says whether a task may start. Each one uses up part of the person's plan, so it
 * runs once, even when the page is drawn again before the task has been cleared.
 */
function useTaskOnce(done: () => void, setHandled: (id: number) => void): (id: number) => boolean {
  const last = useRef(0);
  return (id) => {
    if (last.current === id) return false;
    last.current = id;
    setHandled(id);
    done();
    return true;
  };
}

function Panel() {
  const guard = useGuard();
  const [tab, setTab] = useState<Tab>('overview');
  // Work handed over by the popup, the right-click menu or the warning page.
  const waiting = useStored<Task>('session', 'task') ?? null;
  const [handled, setHandled] = useState(0);
  const task = waiting && waiting.id !== handled ? waiting : null;
  const done = () => void chrome.storage.session.remove('task');
  useEffect(() => {
    if (!task || guard.access !== 'active') return;
    setTab(task.kind === 'open' ? task.tab : task.kind === 'sentry' ? 'sentry' : 'overview');
    if (task.kind === 'open') done();
  }, [task?.id, guard.access]);
  const take = useTaskOnce(done, setHandled);
  useEffect(() => {
    if (guard.ready && guard.access !== 'disconnected') void loadAccount().catch(() => undefined);
  }, [guard.ready, guard.access === 'disconnected']);

  return (
    <Gate guard={guard}>
      <div className="flex h-dvh flex-col">
        <main className="min-h-0 flex-1 overflow-y-auto">
          {/* Kept in place, so a check or chat is not lost by looking at another section. */}
          <div className="p-4" hidden={tab !== 'overview'}><Overview guard={guard} task={task} take={take} /></div>
          <div className="h-full" hidden={tab !== 'sentry'}><Sentry guard={guard} task={task} take={take} /></div>
          {tab === 'activity' && <div className="p-4"><Activity /></div>}
          {tab === 'settings' && <div className="p-4"><SettingsTab guard={guard} /></div>}
          {tab === 'account' && <div className="p-4"><Account guard={guard} /></div>}
        </main>
        <nav aria-label="Browser Guard" className="grid grid-cols-5 border-t border-line bg-surface">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', tab === id ? 'text-ink' : 'text-ink-muted hover:text-ink')}>
              <Icon weight={tab === id ? 'bold' : 'outline'} className="size-5" />
              {label}
            </button>
          ))}
        </nav>
      </div>
    </Gate>
  );
}
mount(<Panel />);
