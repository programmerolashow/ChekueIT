/** A download that was held or stopped. Its details come from the extension's memory. */
import { Badge, Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, AlertOctagon, AlertTriangle, ArrowUpRight, Trash2 } from '../../../../src/components/ui/icons';
import { page } from '../config.ts';
import type { HeldDownload } from '../downloads.ts';
import { ask, mount, openTab, useAction, useStored } from './common.tsx';

const id = Number(location.hash.slice(1));

function Download() {
  const h = useStored<HeldDownload>('session', `download:${id}`);
  const { busy, error, run } = useAction();
  if (h === undefined) return null;
  const blocked = h?.action === 'block';
  const title = !h ? 'This warning is no longer active' : blocked ? 'ChekueIT stopped this download' : h.done === 'kept' ? 'You kept the file' : h.done === 'removed' ? 'The file was deleted' : 'Do you want to keep this file?';
  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-5 p-5">
      <div className="flex items-center gap-3"><img src="icons/icon-48.png" alt="" className="size-9" /><span className="text-sm text-ink-muted">ChekueIT Browser Guard</span></div>
      <h1 className="text-2xl font-semibold leading-tight text-ink">{title}</h1>
      {h && (
        <Card className="space-y-4">
          <div className="space-y-2">
            <Badge tone={blocked ? 'critical' : 'elevated'} icon={blocked ? AlertOctagon : AlertTriangle}>{blocked ? 'Dangerous' : 'Be careful'}</Badge>
            <p className="break-all font-mono text-[13px] text-ink">{h.name}</p>
            <p className="break-all text-[13px] text-ink-muted">{`From ${h.host}`}</p>
          </div>
          <ul className="list-disc space-y-1 ps-4 text-sm leading-6 text-ink">{h.reasons.map((r) => <li key={r} className="wrap-anywhere">{r}</li>)}</ul>
          <p className="text-[13px] leading-5 text-ink-muted">Browser Guard looked at the file's name and where it comes from, not inside it. This is not a virus scan.</p>
        </Card>
      )}
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      {h && !blocked && !h.done && (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" variant="primary" icon={Trash2} disabled={busy} onClick={() => void run(() => ask({ type: 'download', id, keep: false }))}>Delete the file</Button>
          <Button size="lg" disabled={busy} onClick={() => void run(() => ask({ type: 'download', id, keep: true }))}>Keep it anyway</Button>
        </div>
      )}
      {h?.done === 'kept' && <p className="text-sm text-ink-muted">Open it only if you were expecting it from someone you know.</p>}
      {blocked && <Button size="sm" variant="ghost" className="self-start" iconRight={ArrowUpRight} onClick={() => openTab(page('support'))}>This is a mistake</Button>}
    </main>
  );
}
mount(<Download />);
