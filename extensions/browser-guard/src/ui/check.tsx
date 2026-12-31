/** One link check on its own page, opened from the address bar or the popup. The link comes from the extension's memory, never from this page's address. */
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, ArrowUpRight, RefreshCw } from '../../../../src/components/ui/icons';
import { safeHref } from '../../../../src/shared/destination.ts';
import { publicHost } from '../../../../src/shared/browserGuard.ts';
import { checkLink } from '../checks.ts';
import { saveSession, type CheckJob } from '../state.ts';
import { ask, Loading, message, mount, openTab, useGuard, useStored } from './common.tsx';
import { Gate } from './Gate.tsx';
import { LinkForm, LinkSigns, useLinkView } from './links.tsx';
import { Report } from './Report.tsx';

const jobId = () => /^#([a-f0-9-]{36})$/.exec(window.location.hash)?.[1] ?? null;
const another = (text: string) => void ask({ type: 'link:check', text });

/** Opening follows the same rule as the website: never when it is dangerous, and only with a warning when it is unclear. */
function OpenIt({ job }: { job: CheckJob }) {
  const r = job.outcome?.kind === 'url' ? job.outcome.report : null;
  const url = safeHref(r?.destination?.resolvedUrl ?? r?.finalUrl);
  const policy = r?.destination?.openPolicy;
  if (!r || !url || !policy || policy === 'not_applicable') return null;
  if (policy === 'blocked') return <Notice tone="critical">ChekueIT does not offer a way to open this link, because of what was found.</Notice>;
  const host = publicHost(url) ?? url;
  return (
    <div className="space-y-2">
      {policy === 'acknowledge' && <p className="text-[13px] leading-5 text-ink-muted">ChekueIT could not clear this website. If you open it, do not enter passwords, codes or card details.</p>}
      <Button iconRight={ArrowUpRight} onClick={() => openTab(url)}>{policy === 'open' ? `Open ${host}` : `Open ${host} anyway`}</Button>
    </div>
  );
}

function Check() {
  const [id, setId] = useState(jobId);
  useEffect(() => {
    const on = () => setId(jobId());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const key = id && `check:${id}`;
  const stored = useStored<CheckJob>('session', key);
  const job = key ? stored : null;
  const view = useLinkView(job?.text ?? '');
  /** A check uses up part of the plan, so it starts once. */
  const started = useRef<string | null>(null);
  const start = async (j: CheckJob) => {
    const base: CheckJob = { text: j.text, at: j.at, startedAt: Date.now() };
    await saveSession(key!, base);
    try {
      await saveSession(key!, { ...base, outcome: await checkLink(view?.reading.ok ? view.reading.text : j.text) });
    } catch (e) {
      await saveSession(key!, { ...base, error: message(e) });
    }
  };
  const readable = view?.reading.ok === true;
  useEffect(() => {
    if (!key || !job || job.startedAt || !readable || started.current === key) return;
    started.current = key;
    void start(job);
  }, [key, job, readable]);

  if (stored === undefined && key) return null;
  const running = !!job?.startedAt && !job.outcome && !job.error && started.current === key;
  // The page was closed or reloaded half-way.
  const interrupted = !!job?.startedAt && !job.outcome && !job.error && !running;
  return (
    <main className="mx-auto max-w-2xl space-y-5 p-5 sm:py-10">
      <div className="flex items-center gap-3">
        <img src="icons/icon-48.png" alt="" className="size-9" />
        <h1 className="text-xl font-semibold text-ink">Link check</h1>
      </div>
      {!job ? <Notice tone="neutral">This check is no longer in memory. Paste the link below to check it again. Finished checks are in your history.</Notice> : (
        <>
          <Card className="space-y-3">
            <p className="break-all font-mono text-[13px] text-ink">{job.text}</p>
            {view && <LinkSigns view={view} />}
            {view?.reading.ok && view.reading.signals.length === 0 && !view.confirmed && !job.outcome && <p className="text-[13px] text-ink-muted">The link itself shows no warning signs. That alone says little.</p>}
          </Card>
          {(running || (readable && !job.startedAt)) && <Card padded={false} className="p-4"><Loading text="Following the link and asking the threat sources. This can take up to 30 seconds." /></Card>}
          {(job.error || interrupted) && (
            <Notice tone="elevated" icon={AlertCircle} action={<Button size="sm" icon={RefreshCw} onClick={() => { started.current = key; void start(job); }}>Check again</Button>}>
              {job.error ?? 'This check was interrupted before the result arrived.'}
            </Notice>
          )}
          {job.outcome && <Report outcome={job.outcome} officialShown={!!view?.reading.ok && !!view.reading.lookalike} />}
          {job.outcome && <OpenIt job={job} />}
        </>
      )}
      <Card className="space-y-3">
        <h2 className="text-[15px] font-semibold text-ink">Check another link</h2>
        <LinkForm busy={running} onCheck={another} />
        <p className="text-xs leading-5 text-ink-faint">You can also type chekueit in the address bar, press Space, and paste a link.</p>
      </Card>
    </main>
  );
}

function Page() {
  const guard = useGuard();
  return <Gate guard={guard}><Check /></Gate>;
}
mount(<Page />);
