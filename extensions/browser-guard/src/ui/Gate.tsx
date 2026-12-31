/** Everything shown before protection works: connect, no plan, and the choice about automatic checks. */
import { useState, type ReactNode } from 'react';
import type { GuardReason } from '../../../../src/shared/browserGuard.ts';
import { Badge, Button, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, ArrowUpRight, Globe, Link2, Lock, RefreshCw, Shield } from '../../../../src/components/ui/icons';
import { loadAccount } from '../api.ts';
import { page, SERVER } from '../config.ts';
import { patchSettings, saveLocal, type Link } from '../state.ts';
import { ask, Loading, openTab, useAction, useStored, type GuardState } from './common.tsx';

const WHY: Record<GuardReason, string> = {
  active: '',
  no_subscription: 'You are on the free plan.',
  plan_not_included: 'Your current plan does not include full protection.',
  expired: 'Your subscription has ended, so full protection stopped.',
  payment_failed: 'Your last payment did not go through, so full protection stopped. Pay to turn it back on.',
  suspended: 'Your subscription is suspended, so full protection stopped.',
};

function Frame({ children }: { children: ReactNode }) {
  return <main className="min-h-full flex flex-col justify-center gap-4 p-5">{children}</main>;
}
function Pitch() {
  return (
    <div className="space-y-2">
      <img src="icons/icon-128.png" alt="" className="size-12" />
      <h1 className="text-lg font-semibold text-ink">ChekueIT Browser Protection</h1>
      <p className="text-[15px] text-ink">Your browser deserves better protection.</p>
      <p className="text-[13px] leading-5 text-ink-muted">Check a link before you open it, get warned about confirmed scam websites and ask Sentry, with any ChekueIT account. Paid plans add automatic website checks, QR codes, documents and more checks each month.</p>
    </div>
  );
}
const Plans = () => <Button block onClick={() => openTab(page('billing'))}>View Subscription Plans</Button>;
const Learn = () => <Button block variant="ghost" iconRight={ArrowUpRight} onClick={() => openTab(page('extension'))}>Learn About Browser Protection</Button>;

function Connect() {
  const link = useStored<Link>('session', 'link');
  const { busy, error, run } = useAction();
  const start = () => run(() => ask({ type: 'link:start' }));
  if (link && link.expiresAt > Date.now()) {
    return (
      <Frame>
        <h1 className="text-lg font-semibold text-ink">Approve this browser</h1>
        <p className="text-[13px] leading-5 text-ink-muted">A ChekueIT tab has opened. Sign in if asked, check that it shows this code, and approve it there.</p>
        <p className="rounded-2xl bg-sunken py-4 text-center font-mono text-2xl font-semibold tracking-[0.2em] text-ink" aria-label="Your code">{link.userCode}</p>
        {link.error ? <Notice tone="elevated" icon={AlertCircle}>{link.error}</Notice> : <Loading text="Waiting for your approval…" />}
        {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
        <Button block onClick={() => openTab(link.verifyUrl)}>Open the ChekueIT tab again</Button>
        <Button block variant="ghost" onClick={() => void run(() => ask({ type: 'link:cancel' }))}>Cancel</Button>
      </Frame>
    );
  }
  return (
    <Frame>
      <Pitch />
      {link && <Notice tone="elevated" icon={AlertCircle}>That code ran out. Connect again to get a new one.</Notice>}
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      <div className="space-y-2">
        <Button block variant="primary" loading={busy} onClick={() => void start()}>Connect ChekueIT Account</Button>
        <Plans />
        <Learn />
      </div>
    </Frame>
  );
}

/** What a paid plan adds. The basics keep working beside it. */
export function FullProtection({ guard, short }: { guard: GuardState; short?: boolean }) {
  const { busy, error, run } = useAction();
  const reason = guard.snapshot?.data.access.reason ?? 'no_subscription';
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4" aria-label="Full protection">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink"><Lock className="size-4.5 text-ink-muted" /> Full protection</h2>
        <p className="text-[13px] leading-5 text-ink-muted">{`${WHY[reason]} Link checks, Sentry and confirmed-scam warnings work within your plan's limits.${short ? ' Paid plans add automatic website checks, QR codes and documents.' : ' Paid plans add:'}`}</p>
      </div>
      {!short && (
        <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink">
          <li>Automatic checks of the websites you visit</li>
          <li>Reading pages for fake forms, misleading links and QR codes</li>
          <li>Warnings beside links, and checks of risky downloads</li>
          <li>QR codes on pages and in pictures</li>
          <li>Documents and receipts</li>
          <li>More checks and Sentry messages each month</li>
        </ul>
      )}
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => openTab(page('billing'))}>View Subscription Plans</Button>
        {!short && <Button size="sm" icon={RefreshCw} loading={busy} onClick={() => void run(loadAccount)}>I have a plan now: check again</Button>}
      </div>
    </section>
  );
}

/** The server has not confirmed this account for a day. */
function Unconfirmed({ guard }: { guard: GuardState }) {
  const { busy, error, run } = useAction();
  const account = guard.snapshot?.data;
  return (
    <Frame>
      <Pitch />
      <Notice tone="neutral" icon={Lock}>ChekueIT could not be reached to confirm your account, so protection is off for now.</Notice>
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      <div className="space-y-2">
        <Button block variant="primary" icon={RefreshCw} loading={busy} onClick={() => void run(loadAccount)}>Try again</Button>
        <Learn />
      </div>
      <p className="text-center text-xs text-ink-faint">
        {account ? `Connected as ${account.account.email}. ` : ''}
        <button type="button" className="underline underline-offset-2" onClick={() => void run(() => ask({ type: 'disconnect' }))}>Disconnect</button>
      </p>
    </Frame>
  );
}

/** Shown once, before anything about browsing can be sent. */
function Consent({ full }: { full: boolean }) {
  const [busy, setBusy] = useState(false);
  const choose = async (siteChecks: boolean) => {
    setBusy(true);
    await patchSettings({ siteChecks });
    await saveLocal({ consentAt: Date.now() });
  };
  const Row = ({ icon: Icon, title, children }: { icon: typeof Shield; title: string; children: ReactNode }) => (
    <li className="flex gap-3">
      <Icon className="size-5 shrink-0 mt-0.5 text-brand" />
      <div>
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="text-[13px] leading-5 text-ink-muted">{children}</p>
      </div>
    </li>
  );
  return (
    <Frame>
      <div>
        <Badge tone="low">Connected</Badge>
        <h1 className="mt-3 text-lg font-semibold text-ink">What Browser Guard checks</h1>
      </div>
      <ul className="space-y-4">
        <Row icon={Shield} title="On this device">Every page address is compared with ChekueIT's list of confirmed scams and with well-known names. Nothing is sent.</Row>
        {full && <Row icon={Globe} title="Sent only if you turn it on">The name of each website you visit, such as example.com, goes to ChekueIT for a quick check. Not the page, its text or what you type. ChekueIT keeps the result for the website, not that you visited it.</Row>}
        <Row icon={Link2} title="Sent only when you ask">{full ? 'A link, website, selected text, file or QR code' : 'A link, website or selected text'} you choose to verify, and the page address if you share it with Sentry.</Row>
      </ul>
      <p className="text-[13px] leading-5 text-ink-muted">Browser Guard never reads what you type or your messages. You can change this in Settings. <a className="underline underline-offset-2" href={`${SERVER}/privacy`} target="_blank" rel="noreferrer">Privacy policy</a></p>
      <div className="space-y-2">
        {full && <Button block variant="primary" disabled={busy} onClick={() => void choose(true)}>Turn on automatic website checks</Button>}
        <Button block variant={full ? 'secondary' : 'primary'} disabled={busy} onClick={() => void choose(false)}>{full ? 'Only check when I ask' : 'Continue'}</Button>
      </div>
    </Frame>
  );
}

export function Gate({ guard, children }: { guard: GuardState; children: ReactNode }) {
  if (!guard.ready) return null;
  if (guard.access === 'disconnected') return <Connect />;
  if (guard.access === 'unconfirmed') return <Unconfirmed guard={guard} />;
  if (!guard.consentAt) return <Consent full={guard.access === 'active'} />;
  return <>{children}</>;
}
