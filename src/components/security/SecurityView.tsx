/** Network & device security. Each section has its own address: #/security/<tab>, #/security/report/<id>. */
import { useCallback, useEffect, useState } from 'react';
import { useSection } from '../../lib/router';
import { securityApi, type SecurityResult } from '../../lib/securityApi';
import { CHECKLISTS, checklistOf } from '../../shared/securityChecklists';
import type { AssessmentKind, SecurityArea, SecurityOverview, SecuritySummary } from '../../shared/networkSecurity';
import type { NavPage } from '../DashboardView';
import { AlertCircle, ArrowLeft, ChevronRight, History, LayoutDashboard, ShieldCheck, Smartphone, Trash2, Wifi, type IconComponent } from '../ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, IconButton, Notice, PageHeader, SegmentedControl, Skeleton } from '../ui/primitives';
import { AssessmentReport, kindLabel, LEVEL, STATUS, when } from './AssessmentReport';
import { DeviceCheck } from './DeviceCheck';
import { PublicWifiGuide } from './PublicWifiGuide';
import { WifiCheck } from './WifiCheck';

type Tab = 'overview' | 'wifi' | 'public-wifi' | 'device' | 'history';
const TABS: Array<{ value: Tab; label: string; icon: IconComponent }> = [
  { value: 'overview', label: 'Security centre', icon: LayoutDashboard },
  { value: 'wifi', label: 'Check Wi-Fi', icon: Wifi },
  { value: 'public-wifi', label: 'Public Wi-Fi', icon: ShieldCheck },
  { value: 'device', label: 'Device check', icon: Smartphone },
  { value: 'history', label: 'History', icon: History },
];
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(() => {
    let stale = false;
    setError(null);
    load().then((d) => !stale && setData(d)).catch((e: unknown) => !stale && setError(message(e)));
    return () => { stale = true; };
  }, [load]);
  useEffect(run, [run]);
  return { data, setData, error, retry: () => void run() };
}

const Gate = ({ error, onRetry }: { error: string | null; onRetry: () => void }) =>
  error ? <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" onClick={onRetry}>Try again</Button>}>{error}</Notice> : <Skeleton className="h-64 rounded-2xl" />;

export function SecurityView({ onNavigate }: { onNavigate: (p: NavPage) => void }) {
  const [segments, open] = useSection('security');
  /** A check just finished, so its report opens without loading it again. */
  const [fresh, setFresh] = useState<SecurityResult | null>(null);
  const reportId = segments[0] === 'report' ? segments[1] : undefined;
  const tab: Tab = reportId ? 'history' : TABS.find((t) => t.value === segments[0])?.value ?? 'overview';
  const done = (r: SecurityResult) => { setFresh(r); open('report', r.assessment.id); };
  const checklist = CHECKLISTS.find((c) => c.slug === segments[1]) ?? CHECKLISTS[0];
  const start = (k: AssessmentKind) => (k === 'wifi' ? open('wifi') : open('device', checklistOf(k).slug));

  return (
    <div className="space-y-5">
      <PageHeader title="Network & device security" description="Understand the risk of a Wi-Fi network and how exposed your device is on it." />
      <SegmentedControl<Tab> label="Security sections" value={tab} onChange={(t) => open(t)} options={TABS} />
      {reportId ? (
        <Report key={reportId} id={reportId} fresh={fresh?.assessment.id === reportId ? fresh : null} onBack={() => open('history')} onAgain={start} />
      ) : tab === 'overview' ? (
        <Centre onStart={start} onReport={(id) => open('report', id)} onGuard={() => onNavigate('extension')} />
      ) : tab === 'wifi' ? (
        <WifiCheck onDone={done} />
      ) : tab === 'public-wifi' ? (
        <>
          <PublicWifiGuide />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={Wifi} onClick={() => open('wifi')}>Check a network</Button>
            <Button icon={Smartphone} onClick={() => open('device')}>Check your device</Button>
          </div>
        </>
      ) : tab === 'device' ? (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a check">
            {CHECKLISTS.map((c) => (
              <Button key={c.kind} size="sm" variant={c.kind === checklist.kind ? 'primary' : undefined} aria-pressed={c.kind === checklist.kind} onClick={() => open('device', c.slug)}>{c.label}</Button>
            ))}
          </div>
          <DeviceCheck key={checklist.kind} checklist={checklist} onDone={done} />
        </>
      ) : (
        <HistoryList onReport={(id) => open('report', id)} onStart={() => open('wifi')} />
      )}
    </div>
  );
}

function Report({ id, fresh, onBack, onAgain }: { id: string; fresh: SecurityResult | null; onBack: () => void; onAgain: (k: AssessmentKind) => void }) {
  const load = useCallback(() => (fresh ? Promise.resolve(fresh) : securityApi.get(id)), [id, fresh]);
  const { data, error, retry } = useLoad(load);
  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>All checks</Button>
      {data ? <AssessmentReport report={data.assessment} change={data.change} onAgain={() => onAgain(data.assessment.kind)} /> : <Gate error={error} onRetry={retry} />}
    </div>
  );
}

function Centre({ onStart, onReport, onGuard }: { onStart: (k: AssessmentKind) => void; onReport: (id: string) => void; onGuard: () => void }) {
  const { data, setData, error, retry } = useLoad<SecurityOverview>(securityApi.overview);
  const [problem, setProblem] = useState<string | null>(null);
  const remind = async (on: boolean) => {
    setProblem(null);
    setData((cur) => cur && { ...cur, reminders: on });
    try {
      await securityApi.reminders(on);
    } catch (e) {
      setData((cur) => cur && { ...cur, reminders: !on });
      setProblem(message(e));
    }
  };
  if (!data) return <Gate error={error} onRetry={retry} />;
  const action = (a: SecurityArea) => {
    if (a.id === 'wifi' || a.id === 'device_exposure' || a.id === 'dns' || a.id === 'privacy' || a.id === 'bluetooth') {
      const kind = a.id;
      return (
        <div className="flex gap-1 shrink-0">
          {a.assessment && <Button size="sm" variant="ghost" onClick={() => onReport(a.assessment!.id)}>View</Button>}
          <Button size="sm" onClick={() => onStart(kind)}>{a.assessment ? 'Check again' : 'Check'}</Button>
        </div>
      );
    }
    return a.id === 'browser' && a.status !== 'active' ? <Button size="sm" onClick={onGuard}>Set up</Button> : null;
  };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Personal security score" />
        <p className="mt-2 text-3xl font-semibold text-ink tabular-nums">
          {data.score === null ? <span className="text-xl">Not enough checks yet</span> : <>{data.score}<span className="text-base font-normal text-ink-muted"> out of 100</span></>}
        </p>
        <p className="text-[13px] text-ink-muted mt-2 max-w-2xl leading-5">{data.explanation}</p>
      </Card>
      <Card>
        <CardHeader title="Security areas" />
        <ul className="mt-2 divide-y divide-line">
          {data.areas.map((a) => (
            <li key={a.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-52">
                <div className="text-sm font-medium text-ink">{a.label}</div>
                <div className="text-xs text-ink-muted leading-5 wrap-anywhere">{a.note}</div>
              </div>
              {a.score !== null && <span className="text-[13px] text-ink tabular-nums">{a.score}/100</span>}
              <Badge tone={a.status === 'assessed' && a.level ? LEVEL[a.level].tone : a.status === 'active' ? 'low' : 'neutral'}>
                {a.status === 'assessed' ? LEVEL[a.level!].label : STATUS[a.status]}
              </Badge>
              {action(a)}
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" className="size-4 mt-0.5 accent-brand shrink-0" checked={data.reminders} onChange={(e) => void remind(e.target.checked)} />
          <span>
            <span className="block text-sm font-medium text-ink">Remind me to check again</span>
            <span className="block text-xs text-ink-muted leading-5">One notification a month in ChekueIT when a check is about to go out of date. ChekueIT does not watch your network or device in between.</span>
          </span>
        </label>
        {problem && <Notice tone="critical" icon={AlertCircle} className="mt-3">{problem}</Notice>}
      </Card>
    </div>
  );
}

function HistoryList({ onReport, onStart }: { onReport: (id: string) => void; onStart: () => void }) {
  const { data, setData, error, retry } = useLoad<SecuritySummary[]>(securityApi.list);
  const [removing, setRemoving] = useState<SecuritySummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await securityApi.remove(removing!.id);
      setData((cur) => cur?.filter((x) => x.id !== removing!.id) ?? null);
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };
  if (!data) return <Gate error={error} onRetry={retry} />;
  return (
    <>
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      <Card padded={false}>
        {data.length === 0 ? (
          <EmptyState icon={History} title="No security checks yet" description="Your Wi-Fi and device checks will appear here." action={<Button variant="primary" icon={Wifi} onClick={onStart}>Check a network</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {data.map((a) => (
              <li key={a.id} className="flex items-center gap-2 pe-3">
                <button type="button" onClick={() => onReport(a.id)} className="flex-1 min-w-0 flex items-center gap-3 px-4 py-3 text-start rounded-2xl hover:bg-sunken transition-colors">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink truncate">{a.subject}</span>
                    <span className="block text-xs text-ink-muted">{kindLabel(a.kind)} · {when(a.createdAtIso)}</span>
                  </span>
                  <Badge tone={LEVEL[a.level].tone}>{LEVEL[a.level].label}</Badge>
                  <ChevronRight className="size-4 text-ink-faint shrink-0" />
                </button>
                <IconButton size="sm" icon={Trash2} label={`Delete the check of ${a.subject}`} onClick={() => setRemoving(a)} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={!!removing} title="Delete this check?" description="It is removed from your history and your score. This cannot be undone." confirmLabel="Delete" busy={busy} onConfirm={() => void remove()} onCancel={() => setRemoving(null)} />
    </>
  );
}
