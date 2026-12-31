/** Checking a pasted link: what this device sees at once, and the way to a full check. */
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Input, Notice } from '../../../../src/components/ui/primitives';
import { AlertOctagon, AlertTriangle } from '../../../../src/components/ui/icons';
import type { LinkView } from '../background.ts';
import { ask } from './common.tsx';
import { OfficialSites } from './site.tsx';

/** Reads a link on this device, a moment after typing stops. */
export function useLinkView(text: string): LinkView | null {
  const [view, setView] = useState<{ text: string; v: LinkView } | null>(null);
  useEffect(() => {
    if (!text.trim()) return;
    let live = true;
    const t = setTimeout(() => void ask<LinkView>({ type: 'link:view', text }).then((v) => live && setView({ text, v }), () => undefined), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text]);
  return view && view.text === text ? view.v : null;
}

/** Signs in the link itself. No signs is said plainly, never as good news. */
export function LinkSigns({ view, notes = true }: { view: LinkView; notes?: boolean }) {
  const r = view.reading;
  if (!r.ok) return r.reason === 'empty' ? null : <p className="text-[13px] leading-5 text-ink-muted">{r.message}</p>;
  const shown = r.signals.filter((s) => notes || s.weight === 'warning');
  return (
    <div className="space-y-2">
      <p className="text-[13px] leading-5 text-ink-muted">{'Opens '}<strong className="break-all font-semibold text-ink">{r.shownHost}</strong></p>
      {view.confirmed && <Notice tone="critical" icon={AlertOctagon}>ChekueIT moderators confirmed reports about this address as a scam. Do not open it.</Notice>}
      {!view.confirmed && shown.some((s) => s.weight === 'warning') && <Badge tone="elevated" icon={AlertTriangle}>Be careful</Badge>}
      {shown.length > 0 && <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink">{shown.map((s) => <li key={s.code} className="wrap-anywhere">{s.text}</li>)}</ul>}
      {r.lookalike && <OfficialSites brand={r.lookalike.brand} domains={r.lookalike.officialDomains} />}
    </div>
  );
}

export function LinkForm({ busy, onCheck }: { busy?: boolean; onCheck: (text: string) => void }) {
  const [text, setText] = useState('');
  const view = useLinkView(text);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && view?.reading.ok !== false) onCheck(text.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1"><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a link" aria-label="Link to check" maxLength={2048} spellCheck={false} autoComplete="off" /></div>
        <Button type="submit" disabled={busy || !text.trim() || view?.reading.ok === false}>Check</Button>
      </div>
      <div aria-live="polite">{text.trim() && view && <LinkSigns view={view} notes={false} />}</div>
    </form>
  );
}
