/** Overview: this website, checks on demand, and what is left this month. */
import { useEffect, useRef, useState } from 'react';
import { publicHost } from '../../../../src/shared/browserGuard.ts';
import { Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, ArrowUpRight, FileSearch, FileUp, QrCode } from '../../../../src/components/ui/icons';
import { checkDocument, checkLink, checkQr, qrCodesIn, qrCodesOnScreen, withoutSecrets, type Outcome } from '../checks.ts';
import { page } from '../config.ts';
import { patchSettings, type Task } from '../state.ts';
import { Loading, openTab, useAction, type GuardState } from './common.tsx';
import { Report } from './Report.tsx';
import { allowEveryPage, PageCard } from './page.tsx';
import { SiteCard, useCurrentTab } from './site.tsx';
import { Allowance } from './Account.tsx';
import { FullProtection } from './Gate.tsx';
import { LinkForm } from './links.tsx';

const MAX_FILE = 10 * 1024 * 1024;

export function Overview({ guard, task, take }: { guard: GuardState; task: Task | null; take: (id: number) => boolean }) {
  const { tab, state } = useCurrentTab();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [doing, setDoing] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const full = guard.access === 'active';
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const file = useRef<HTMLInputElement>(null);
  /** Which button opened the file picker. */
  const asCode = useRef(false);

  const start = (text: string, fn: () => Promise<Outcome | null>) => {
    setOutcome(null);
    setCodes([]);
    setElsewhere(null);
    setDoing(text);
    void run(async () => setOutcome(await fn()));
  };
  const verify = (url: string) => start('Checking the website. This can take up to 30 seconds.', () => checkLink(url));
  const found = async (list: string[]): Promise<Outcome | null> => {
    if (!list.length) throw new Error('No QR code was found. Make it larger on the screen, or choose a sharper picture.');
    if (list.length > 1) {
      setCodes(list);
      return null;
    }
    return checkQr(list[0]!);
  };
  const scan = () => tab && start('Looking for QR codes on the page…', async () => found(await qrCodesOnScreen(tab.windowId)));

  useEffect(() => {
    if (!task || !tab || (task.kind !== 'verify' && task.kind !== 'qr') || !take(task.id)) return;
    if (task.kind === 'verify') verify(task.url);
    else if (full) scan();
  }, [task, tab]);

  const pick = (f: File | undefined) => {
    if (file.current) file.current.value = '';
    if (!f) return;
    const fits = asCode.current ? /^image\/(png|jpeg|webp)$/ : /^(application\/pdf|image\/(png|jpeg))$/;
    if (!fits.test(f.type) || f.size > MAX_FILE) {
      setOutcome(null);
      setElsewhere(f.size > MAX_FILE ? 'This file is larger than 10 MB. The website may offer another way to check it.' : asCode.current ? 'Choose a PNG, JPEG or WebP picture of the code, or continue on ChekueIT.' : 'Browser Guard checks PDF, PNG and JPEG files. For other files, continue on ChekueIT.');
      return;
    }
    if (asCode.current) return start('Reading the QR code…', async () => found(await qrCodesIn(f)));
    start('Checking the file. Longer documents can take a minute or two.', () => checkDocument(f));
  };

  const url = state?.url ?? '';
  const web = Boolean(publicHost(url));
  return (
    <div className="space-y-4">
      <SiteCard view={state?.view ?? null} full />
      <Button block variant="primary" size="lg" icon={FileSearch} disabled={!web || busy} onClick={() => verify(url)}>Verify This Website</Button>

      {busy && <Card padded={false} className="p-4"><Loading text={doing} /></Card>}
      {error && <Notice tone="elevated" icon={AlertCircle}>{error}</Notice>}
      {elsewhere && <Notice tone="neutral" action={<Button size="sm" iconRight={ArrowUpRight} onClick={() => openTab(page(asCode.current ? 'qr' : 'documents'))}>Open</Button>}>{elsewhere}</Notice>}
      {codes.length > 0 && !busy && (
        <Card padded={false} className="space-y-2 p-4">
          <p className="text-sm font-medium text-ink">Several QR codes were found. Choose one to check:</p>
          {codes.map((c) => <button key={c} type="button" onClick={() => start('Checking the QR code…', () => checkQr(c))} className="block w-full break-all rounded-2xl border border-line px-3 py-2 text-start font-mono text-xs text-ink hover:border-brand">{withoutSecrets(c).slice(0, 140)}</button>)}
        </Card>
      )}
      {outcome && !busy && <Report outcome={outcome} onClose={() => setOutcome(null)} />}
      {full && tab && web && state?.view.level !== 'danger' && <PageCard key={url} tab={tab} url={url} busy={busy} onLink={verify} onQr={(q) => start('Checking the QR code…', () => checkQr(q))} />}

      <Card padded={false} className="space-y-3 p-4">
        <h2 className="text-[15px] font-semibold text-ink">Check something else</h2>
        <LinkForm busy={busy} onCheck={verify} />
        {full && <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={QrCode} disabled={busy || !web} onClick={scan}>QR codes on this page</Button>
          <Button size="sm" icon={QrCode} disabled={busy} onClick={() => { asCode.current = true; file.current?.click(); }}>Picture of a QR code</Button>
          <Button size="sm" icon={FileUp} disabled={busy} onClick={() => { asCode.current = false; file.current?.click(); }}>Document or receipt</Button>
        </div>}
        <input ref={file} type="file" className="hidden" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => pick(e.target.files?.[0])} />
        <p className="text-xs leading-5 text-ink-faint">Each check uses one of your plan's checks and is saved to your history.{full ? ' A file is sent only when you choose it.' : ''}</p>
      </Card>
      {!full && <FullProtection guard={guard} />}
      {full && !guard.settings.siteChecks && (
        <Notice tone="neutral" action={<Button size="sm" onClick={() => void patchSettings({ siteChecks: true })}>Turn on</Button>}>
          Automatic website checks are off. They send only the name of each website you visit, such as example.com, never the page or what you type.
        </Notice>
      )}
      {full && !guard.settings.pageChecks && (
        <Notice tone="neutral" action={<Button size="sm" onClick={() => void allowEveryPage()}>Turn on</Button>}>
          Browser Guard can read every page you open for warning signs. Your browser will ask for your permission. Pages stay on this device, and mail and chat websites are skipped.
        </Notice>
      )}
      <Allowance usage={guard.snapshot?.data.usage ?? null} automatic={full} />
    </div>
  );
}
