/**
 * Sentry, the ChekueIT Assistant: a right-side panel opened and collapsed by
 * the Sentry bot button. Docked beside the page on large screens, full screen
 * on phones. Every verdict shown in a card comes from a check that actually ran.
 */
import { dateLocale, inZone, numberLocale, abroad } from '../../i18n';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { extractQrFromImageFile } from '../../lib/clientMedia';
import { draftFromSentry } from '../../lib/reportDraft';
import { NO_OFFICIAL_TEXT, safeHref } from '../../shared/destination';
import { tLong } from '../../i18n';
import { SentryApiError, sentryApi, type SentryUsage } from '../../lib/sentryApi';
import type { NavPage } from '../DashboardView';
import type { SentryConversationSummary, SentryMessage, SentryToolResult } from '../../types/assistant';
import { ReportPrompt } from '../community/ReportPrompt';
import { Badge, cx, IconButton, type Tone } from '../ui/primitives';
import { ArrowRight, ArrowUp, History, Image, Plus, Trash2, X } from '../ui/icons';
import { SentryMark } from './SentryMark';

const STARTERS = [
  'Is this link safe? https://gtbank-verify.com/login',
  'I got an SMS saying I won ₦500,000 and must pay a ₦5,000 fee to claim it.',
  'Is hr.recruitment.kobokash@gmail.com a real recruiter?',
  'How do I spot a fake bank alert?',
];
const STARTERS_ABROAD = [
  'Is this link safe? https://paypa1.com/login',
  'I got a message saying my parcel is held and I must pay a small fee.',
  STARTERS[2],
];

const TOOL_LABEL: Record<SentryToolResult['tool'], string> = {
  check_link: 'Link check',
  check_identity: 'Identity check',
  check_message: 'Message check',
  my_security: 'Your saved checks',
};

const PAGE_LABEL: Record<NonNullable<SentryToolResult['page']>, string> = {
  url: 'Check a link',
  identity: 'Check an identity',
  qr: 'Scan a QR code',
  documents: 'Check a document',
  community: 'Community reports',
  security: 'Security centre',
};

type Msg = SentryMessage & { pending?: boolean; aiOff?: boolean };

export function SentryLauncher({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  // Only shown while the panel is collapsed; the open panel has its own close button.
  if (open) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={false}
      aria-controls="sentry-panel"
      aria-label="Open Sentry, the ChekueIT Assistant"
      title="Ask Sentry"
      className={cx(
        'fixed z-40 end-3 bottom-24 lg:bottom-5 lg:end-5 print:hidden',
        'size-20 rounded-full flex items-end justify-center',
        'focus-visible:outline-2 focus-visible:outline-focus'
      )}
    >
      <SentryMark className="size-20" interactive />
    </button>
  );
}

export function SentryPanel({
  open,
  draft,
  onDraftUsed,
  signedIn,
  onClose,
  onNavigate,
}: {
  open: boolean;
  /** Text to place in the message box (e.g. shared from another app). Never sent automatically. */
  draft?: string | null;
  onDraftUsed?: () => void;
  signedIn: boolean;
  onClose: () => void;
  onNavigate: (p: NavPage) => void;
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [followups, setFollowups] = useState<string[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [qr, setQr] = useState<{ payload: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [history, setHistory] = useState<SentryConversationSummary[] | null>(null);
  const [usage, setUsage] = useState<SentryUsage | null>(null);
  const loadUsage = () => void sentryApi.usage().then(setUsage).catch(() => undefined);
  useEffect(() => {
    if (open && signedIn) loadUsage();
    if (!signedIn) setUsage(null);
  }, [open, signedIn]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus();
  }, [open, view]);

  useEffect(() => {
    if (draft) {
      setInput(draft);
      setView('chat');
      onDraftUsed?.();
    }
  }, [draft, onDraftUsed]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  // Signing out must not leave someone else's saved conversation on screen.
  useEffect(() => {
    if (!signedIn) {
      setConversationId(null);
      setHistory(null);
      setView('chat');
    }
  }, [signedIn]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const newChat = () => {
    setMessages([]);
    setFollowups([]);
    setConversationId(null);
    setError(null);
    setQr(null);
    setView('chat');
  };

  const send = async (text: string) => {
    const message = text.trim();
    if ((!message && !qr) || busy) return;
    setError(null);
    setFollowups([]);
    const userText = message || `Check this QR code (${qr!.name})`;
    const prior = messages.filter((m) => !m.pending).map((m) => ({ role: m.role, content: m.content }));
    setMessages((m) => [...m, { role: 'user', content: userText, toolResults: [] }, { role: 'assistant', content: '', toolResults: [], pending: true }]);
    setInput('');
    const qrPayload = qr?.payload;
    setQr(null);
    setBusy(true);
    try {
      const r = await sentryApi.send({
        message,
        qrPayload,
        conversationId: signedIn ? conversationId : null,
        history: signedIn && conversationId ? undefined : prior.slice(-6),
      });
      if (r.conversationId) setConversationId(r.conversationId);
      setMessages((m) => [...m.filter((x) => !x.pending), { role: 'assistant', content: r.reply, toolResults: r.toolResults, aiOff: !r.usedAi }]);
      setFollowups(r.followups);
      if (r.messages) setUsage(r.messages);
      if (history) setHistory(null);
    } catch (e) {
      setMessages((m) => m.filter((x) => !x.pending));
      setError(e instanceof SentryApiError ? e.message : 'Sentry could not answer just now. Please try again.');
      if (e instanceof SentryApiError && e.status === 429) loadUsage();
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };

  const onPickImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
      setError('Choose a PNG, JPEG, WebP or GIF image under 8 MB.');
      return;
    }
    try {
      const { payloads } = await extractQrFromImageFile(file);
      if (!payloads.length) {
        setError('No QR code was found in that image. Try a sharper, closer photo.');
        return;
      }
      setQr({ payload: payloads[0], name: file.name });
      inputRef.current?.focus();
    } catch {
      setError('That image could not be read.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const openHistory = async () => {
    setView('history');
    setError(null);
    try {
      setHistory((await sentryApi.conversations()).conversations);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load conversations.');
    }
  };

  const openConversation = async (id: string) => {
    setError(null);
    try {
      const c = await sentryApi.conversation(id);
      setMessages(c.messages);
      setConversationId(c.id);
      setFollowups([]);
      setView('chat');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open that conversation.');
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await sentryApi.remove(id);
      setHistory((h) => h?.filter((c) => c.id !== id) ?? null);
      if (id === conversationId) newChat();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete that conversation.');
    }
  };

  return (
    <aside
      id="sentry-panel"
      aria-label="Sentry, the ChekueIT Assistant"
      hidden={!open}
      className={cx(
        'fixed z-50 inset-0 lg:inset-y-0 lg:left-auto lg:end-0 lg:w-[26rem] lg:z-30',
        'flex flex-col bg-surface lg:border-s border-line print:hidden'
      )}
    >
      {/* Header: clicking Sentry collapses the panel. */}
      <header className="flex items-center gap-2 px-3 h-16 border-b border-line shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-2.5 min-w-0 rounded-full pe-3 hover:bg-sunken transition-colors"
          title="Collapse Sentry"
          aria-label="Collapse Sentry"
        >
          <SentryMark className="size-11 shrink-0" scanning={busy} />
          <span className="text-start min-w-0">
            <span className="block text-[15px] font-semibold text-ink leading-tight">Sentry</span>
            <span className="block text-xs text-ink-muted truncate">{busy ? 'Checking…' : 'ChekueIT Assistant'}</span>
          </span>
        </button>
        <div className="ms-auto flex items-center">
          {signedIn && <IconButton icon={History} label="Saved conversations" size="sm" active={view === 'history'} onClick={() => (view === 'history' ? setView('chat') : void openHistory())} />}
          <IconButton icon={Plus} label="New conversation" size="sm" onClick={newChat} />
          <IconButton icon={X} label="Close Sentry" size="sm" onClick={onClose} />
        </div>
      </header>

      {view === 'history' ? (
        <div className="flex-1 overflow-y-auto p-3">
          <p className="px-2 pb-2 text-xs text-ink-muted">Saved conversations. Only you can see them.</p>
          {history === null && !error && <p className="px-2 text-sm text-ink-muted">Loading…</p>}
          {history?.length === 0 && <p className="px-2 text-sm text-ink-muted">No saved conversations yet.</p>}
          <ul className="space-y-1">
            {history?.map((c) => (
              <li key={c.id} className="flex items-center gap-1 rounded-2xl hover:bg-sunken">
                <button type="button" onClick={() => void openConversation(c.id)} className="flex-1 min-w-0 text-start px-3 py-2.5">
                  <span className="block text-sm text-ink truncate">{c.title}</span>
                  <span className="block text-xs text-ink-faint">{new Date(c.updatedAtIso).toLocaleString(dateLocale(), inZone())}</span>
                </button>
                <IconButton icon={Trash2} label={`Delete “${c.title}”`} size="sm" onClick={() => void removeConversation(c.id)} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4" aria-live="polite">
          {messages.length === 0 && (
            <div className="pt-4">
              <div className="flex flex-col items-center text-center px-4">
                <SentryMark className="size-28" interactive scanning={busy} />
                <h2 className="mt-3 text-base font-semibold text-ink">Hi, I'm Sentry</h2>
                <p className="mt-1 text-sm text-ink-muted">
                  Paste a link, a message, an email address or a photo of a QR code. I run ChekueIT's checks on it and explain what I find.
                </p>
              </div>
              <div className="mt-5 space-y-2">
                {(abroad() ? STARTERS_ABROAD : STARTERS).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="w-full text-start text-sm text-ink px-4 py-2.5 rounded-2xl border border-line hover:border-brand hover:bg-brand-soft/40 transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-brand text-brand-ink px-4 py-2.5 text-sm whitespace-pre-wrap wrap-break-word" translate="no" dir="auto">{m.content}</div>
              </div>
            ) : (
              <div key={i} className="flex gap-2.5">
                <SentryMark className="size-9 shrink-0 -mt-1" scanning={m.pending} />
                <div className="min-w-0 flex-1 space-y-2.5">
                  {m.pending ? (
                    <p className="text-sm text-ink-muted pt-1">Running the checks…</p>
                  ) : (
                    <>
                      {m.toolResults.map((r, j) => (
                        <ResultCard key={j} r={r} said={messages[i - 1]?.role === 'user' ? messages[i - 1].content : ''} onOpen={(p) => onNavigate(p as NavPage)} />
                      ))}
                      <div className="text-sm text-ink whitespace-pre-wrap wrap-break-word leading-relaxed" dir="auto">{tLong(m.content)}</div>
                      {m.aiOff && (
                        <p className="text-[11px] text-ink-faint">
                          Sentry's AI explanations are unavailable right now, so this is a standard reply. Any check results above come straight from ChekueIT's checks.
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            )
          )}

          {followups.length > 0 && !busy && (
            <div className="flex flex-wrap gap-2 ps-9">
              {followups.map((f) => (
                <button key={f} type="button" onClick={() => void send(f)} className="text-xs text-brand-soft-ink bg-brand-soft rounded-full px-3 py-1.5 hover:bg-brand hover:text-brand-ink transition-colors">
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="mx-3 mb-2 px-3 py-2 rounded-2xl bg-risk-elevated-soft text-risk-elevated-ink text-xs flex items-start gap-2">
          <span className="flex-1">{error}</span>
          <button type="button" className="underline shrink-0" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {view === 'chat' && (
        <form onSubmit={onSubmit} className="border-t border-line p-3 shrink-0">
          {qr && (
            <div className="mb-2 flex items-center gap-2 text-xs bg-sunken rounded-full ps-3 pe-1 py-1">
              <span className="truncate flex-1 text-ink-muted">
                QR code: <span className="text-ink font-mono">{qr.payload.slice(0, 60)}{qr.payload.length > 60 ? '…' : ''}</span>
              </span>
              <IconButton icon={X} label="Remove QR code" size="sm" onClick={() => setQr(null)} />
            </div>
          )}
          <div className="flex items-end gap-1.5 rounded-3xl border border-line bg-canvas focus-within:border-brand px-1.5 py-1.5">
            <IconButton icon={Image} label="Attach a photo of a QR code" size="sm" onClick={() => fileRef.current?.click()} />
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void onPickImage(e.target.files?.[0])} />
            <label htmlFor="sentry-input" className="sr-only">
              Message Sentry
            </label>
            <textarea
              id="sentry-input"
              ref={inputRef}
              rows={1}
              value={input}
              maxLength={4000}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={qr ? 'Add a note (optional)…' : 'Paste a link or message…'}
              className="flex-1 resize-none bg-transparent text-sm text-ink placeholder:text-ink-faint py-2 max-h-36 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || (!input.trim() && !qr)}
              aria-label="Send"
              className="size-9 rounded-full bg-brand text-brand-ink flex items-center justify-center shrink-0 disabled:opacity-40"
            >
              <ArrowUp weight="bold" className="size-4.5" />
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[11px] text-ink-faint">
            <span>Never share your OTP, PIN, BVN or passwords, not even with Sentry.</span>
            <span className="inline-flex items-center gap-1 shrink-0" title="Sentry on WhatsApp is not available yet.">
              WhatsApp <Badge tone="neutral" className="h-5 px-2 text-[10px]">Coming soon</Badge>
            </span>
          </div>
          {!signedIn && <p className="mt-1 px-1 text-[11px] text-ink-faint">Sign in to chat with Sentry. It is free.</p>}
          {usage && usage.limit !== null && usage.remaining !== null && (
            <p className={cx('mt-1 px-1 text-[11px]', usage.remaining <= usage.limit * 0.2 ? 'text-risk-elevated-ink' : 'text-ink-faint')}>
              {`${usage.remaining.toLocaleString(numberLocale())} of ${usage.limit.toLocaleString(numberLocale())} messages left this month.`}{' '}
              {usage.remaining <= usage.limit * 0.2 && (
                <button type="button" className="underline underline-offset-2" onClick={() => onNavigate('billing')}>
                  See plans
                </button>
              )}
            </p>
          )}
        </form>
      )}
    </aside>
  );
}

/** "Title: detail", translated part by part and then kept short. */
function findingText(finding: string, max = 200): string {
  const at = finding.indexOf(': ');
  const text = at > 0 ? `${tLong(finding.slice(0, at))}: ${tLong(finding.slice(at + 2))}` : tLong(finding);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function ResultCard({ r, said, onOpen }: { r: SentryToolResult; said: string; onOpen: (p: string) => void }) {
  if (!r.ok) {
    return (
      <div className="rounded-2xl border border-line px-3.5 py-3 text-sm">
        <div className="text-xs text-ink-muted">{TOOL_LABEL[r.tool]} · not completed</div>
        <div className="mt-1 text-ink">{r.error}</div>
      </div>
    );
  }
  const tone: Tone = r.tone ?? 'neutral';
  return (
    <div className="rounded-2xl border border-line overflow-hidden">
      <div className="px-3.5 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-muted">{TOOL_LABEL[r.tool]}</span>
          {typeof r.score === 'number' && <span className="text-xs text-ink-muted tabular-nums">Risk {r.score}/100</span>}
        </div>
        <div className="text-xs font-mono text-ink-muted break-all">{r.input}</div>
        <Badge tone={tone} className="whitespace-normal h-auto py-1">
          {r.verdict}
        </Badge>
        {r.leadsTo && (
          <p className="text-xs text-ink wrap-anywhere">
            <span className="text-ink-muted">{r.input && /^https?:|\./i.test(r.input) ? 'Leads to' : 'Contains'}: </span>
            {r.leadsTo}
          </p>
        )}
        {r.official && safeHref(r.official.page?.url ?? r.official.url) && (
          <div className="rounded-xl bg-risk-low-soft text-risk-low-ink px-3 py-2.5 text-xs space-y-1">
            <p className="font-semibold">Find the legitimate website</p>
            <a href={safeHref(r.official.page?.url ?? r.official.url)!} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 break-all">
              {r.official.organisation} {r.official.page?.label ?? 'official website'}: {r.official.page?.url ?? r.official.url}
            </a>
            {r.official.note && <p>{r.official.note}</p>}
          </div>
        )}
        {r.noOfficialFound && <p className="text-xs text-ink-muted">{NO_OFFICIAL_TEXT}</p>}
        {r.findings && r.findings.length > 0 && (
          <ul className="space-y-1 text-xs text-ink-muted list-disc ps-4">
            {r.findings.slice(0, 3).map((f, i) => (
              <li key={i}>{findingText(f)}</li>
            ))}
          </ul>
        )}
        <ReportPrompt draft={draftFromSentry(r, said)} onStart={() => onOpen('community')} />
      </div>
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-sunken text-[11px] text-ink-faint">
        <span className="truncate">{r.referenceId ? `Ref ${r.referenceId}` : 'ChekueIT check'}</span>
        {r.page && (
          <button type="button" onClick={() => onOpen(r.page!)} className="inline-flex items-center gap-1 text-brand-soft-ink font-medium shrink-0">
            {PAGE_LABEL[r.page]} <ArrowRight className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
