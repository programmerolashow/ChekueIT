/** Sentry beside the page. It is told which page is open only when the person says so, and never what is on it. */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { bareUrl, publicHost } from '../../../../src/shared/browserGuard.ts';
import { SentryMark } from '../../../../src/components/sentry/SentryMark';
import { SentryResultCard } from '../../../../src/components/sentry/SentryResultCard';
import { cx, IconButton, Notice } from '../../../../src/components/ui/primitives';
import { AlertCircle, ArrowUp, History, Plus, Trash2, X } from '../../../../src/components/ui/icons';
import type { SentryReply } from '../../../../src/lib/sentryApi';
import type { SentryConversationSummary, SentryMessage } from '../../../../src/types/assistant.ts';
import { api, loadAccount } from '../api.ts';
import { page } from '../config.ts';
import type { Task } from '../state.ts';
import { Loading, message, openTab, time, type GuardState } from './common.tsx';
import { usePage } from './page.tsx';
import { useCurrentTab } from './site.tsx';

/** signs: codes of what Browser Guard found on the page. Never its text. */
type Shared = { url: string; title: string; signs?: string[]; brand?: string };
const ABOUT_PAGE = ['Is this website legitimate?', 'Who runs this website?', 'Is it safe to pay here?'];

export function Sentry({ guard, task, take }: { guard: GuardState; task: Task | null; take: (id: number) => boolean }) {
  const { tab, state } = useCurrentTab();
  const [messages, setMessages] = useState<SentryMessage[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [followups, setFollowups] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SentryConversationSummary[] | null>(null);
  const [showSaved, setShowSaved] = useState(false);
  /** The website the person agreed to share. Moving to another website ends it. */
  const [sharing, setSharing] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const url = state ? bareUrl(state.url) : null;
  const host = url ? publicHost(url) : null;
  const read = usePage(tab);
  const findings = guard.access === 'active' && read?.result && host && publicHost(read.url) === host ? read.result.findings : [];
  const about: Shared | null = url && host ? { url, title: tab?.title ?? '', ...(findings.length ? { signs: findings.map((f) => f.code), brand: read!.result!.brand?.name } : {}) } : null;
  const shared = about && sharing === host ? about : null;
  useEffect(() => {
    if (sharing && host && sharing !== host) setSharing(null); // moving on ends it
  }, [host, sharing]);
  // Braces matter: Chrome's scrollIntoView returns a promise, which React would take for a clean-up.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);

  const send = async (text: string, told: Shared | null = shared) => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    setError(null);
    setFollowups([]);
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: said, toolResults: [] }]);
    try {
      const r = await api<SentryReply>('/sentry/message', { method: 'POST', body: { message: said, conversationId: conversation ?? undefined, page: told ?? undefined }, timeoutMs: 120_000 });
      setConversation(r.conversationId);
      setMessages((m) => [...m, { role: 'assistant', content: r.reply, toolResults: r.toolResults }]);
      setFollowups(r.followups);
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setInput(said);
      setError(message(e));
    } finally {
      setBusy(false);
      void loadAccount().catch(() => undefined);
    }
  };
  useEffect(() => {
    if (task?.kind !== 'sentry' || !take(task.id)) return;
    reset();
    void send(`Check this text I selected on a web page:\n\n${task.text}`, null);
  }, [task]);

  function reset() {
    setMessages([]);
    setConversation(null);
    setFollowups([]);
    setShowSaved(false);
    setError(null);
  }
  const loadSaved = async () => {
    setShowSaved(true);
    setSaved(null);
    try {
      setSaved((await api<{ conversations: SentryConversationSummary[] }>('/sentry/conversations')).conversations);
    } catch (e) {
      setError(message(e));
      setShowSaved(false);
    }
  };
  const open = async (id: string) => {
    try {
      const c = await api<{ messages: SentryMessage[] }>(`/sentry/conversations/${id}`);
      reset();
      setMessages(c.messages);
      setConversation(id);
    } catch (e) {
      setError(message(e));
    }
  };
  const remove = async (id: string) => {
    try {
      await api(`/sentry/conversations/${id}`, { method: 'DELETE' });
      setSaved((l) => l?.filter((c) => c.id !== id) ?? null);
      if (id === conversation) setConversation(null);
    } catch (e) {
      setError(message(e));
    }
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };
  const left = guard.snapshot?.data.usage?.sentry;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <SentryMark className="size-9 shrink-0" scanning={busy} />
        <h1 className="flex-1 text-[15px] font-semibold text-ink">Sentry</h1>
        <IconButton size="sm" icon={History} label="Saved chats" active={showSaved} onClick={() => (showSaved ? setShowSaved(false) : void loadSaved())} />
        <IconButton size="sm" icon={Plus} label="New chat" onClick={reset} />
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {showSaved ? (
          !saved ? <Loading text="Loading your chats…" /> : saved.length === 0 ? <p className="text-[13px] text-ink-muted">No saved chats yet.</p> : (
            <ul className="space-y-1">
              {saved.map((c) => (
                <li key={c.id} className="flex items-center gap-1 rounded-2xl hover:bg-sunken">
                  <button type="button" onClick={() => void open(c.id)} className="min-w-0 flex-1 px-3 py-2 text-start">
                    <span className="block truncate text-sm text-ink">{c.title}</span>
                    <span className="block text-xs text-ink-faint">{time(c.updatedAtIso)}</span>
                  </button>
                  <IconButton size="sm" icon={Trash2} label={`Delete “${c.title}”`} onClick={() => void remove(c.id)} />
                </li>
              ))}
            </ul>
          )
        ) : messages.length === 0 ? (
          <div className="space-y-3 pt-2 text-center">
            <SentryMark className="mx-auto size-24" interactive />
            <p className="text-[13px] leading-5 text-ink-muted">Ask about a link, a message or an offer. Sentry runs ChekueIT's checks and explains what they found.</p>
            {url && host && (
              <div className="space-y-2 text-start">
                {[...(findings.length ? ['What is suspicious on this page?'] : []), ...ABOUT_PAGE].map((q) => (
                  <button key={q} type="button" className="block w-full rounded-2xl border border-line px-4 py-2.5 text-start text-sm text-ink hover:border-brand" onClick={() => { setSharing(host); void send(q, about); }}>
                    {q}
                    <span className="block break-all text-xs text-ink-faint">{findings.length ? `Shares the address ${host} and the warning signs found with Sentry` : `Shares the address ${host} with Sentry`}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : messages.map((m, i) => m.role === 'user' ? (
          <div key={i} className="flex justify-end"><p className="max-w-[88%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-brand px-4 py-2.5 text-sm text-brand-ink wrap-anywhere">{m.content}</p></div>
        ) : (
          <div key={i} className="space-y-2.5">
            {m.toolResults.map((r, j) => <SentryResultCard key={j} r={r} onOpen={(p) => openTab(page(p))} />)}
            <p className="whitespace-pre-wrap text-sm leading-6 text-ink wrap-anywhere">{m.content}</p>
          </div>
        ))}
        {busy && <Loading text="Running the checks…" />}
        {!busy && !showSaved && followups.length > 0 && <div className="flex flex-wrap gap-2">{followups.map((f) => <button key={f} type="button" onClick={() => void send(f)} className="rounded-full bg-brand-soft px-3 py-1.5 text-start text-xs text-brand-soft-ink">{f}</button>)}</div>}
        <div ref={end} />
      </div>
      <div className="space-y-2 border-t border-line p-3">
        {error && <Notice tone="elevated" icon={AlertCircle}>{error}</Notice>}
        {shared ? (
          <div className="flex items-center gap-2 rounded-2xl bg-sunken py-1 ps-3 pe-1 text-xs text-ink-muted">
            <span className="min-w-0 flex-1"><span className="block">{findings.length ? "Sentry can see this page's address, title and the warning signs found, not its content:" : "Sentry can see this page's address and title, not its content:"}</span><span className="block truncate font-mono text-ink" title={shared.url}>{shared.url.replace(/^https?:\/\//, '')}</span></span>
            <IconButton size="sm" icon={X} label="Stop sharing this page" onClick={() => setSharing(null)} />
          </div>
        ) : host && <button type="button" onClick={() => setSharing(host)} className="text-xs text-ink-muted underline underline-offset-2">{`Share this page's address (${host}) with Sentry`}</button>}
        <div className="flex items-end gap-1.5 rounded-3xl border border-line bg-surface p-1.5 focus-within:border-brand">
          <textarea aria-label="Message Sentry" rows={1} maxLength={4000} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={key} placeholder="Ask Sentry…" className="max-h-32 flex-1 resize-none bg-transparent px-2.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none" style={{ fieldSizing: 'content' } as object} />
          <button type="button" aria-label="Send" disabled={busy || !input.trim()} onClick={() => void send(input)} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-brand-ink disabled:opacity-40"><ArrowUp weight="bold" className="size-4.5" /></button>
        </div>
        <p className={cx('text-[11px]', left?.limit && left.remaining! <= left.limit * 0.2 ? 'text-risk-elevated-ink' : 'text-ink-faint')}>
          {left?.limit ? `${left.remaining} of ${left.limit} messages left this month. ` : ''}Never share passwords, PINs or codes, not even with Sentry.
        </p>
      </div>
    </div>
  );
}
