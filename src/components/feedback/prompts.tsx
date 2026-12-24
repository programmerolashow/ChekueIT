import { useEffect, useState } from 'react';
import { experienceApi } from '../../lib/experienceApi';
import { MessageSquarePlus } from '../ui/icons';
import { Button, Card, Textarea } from '../ui/primitives';

/** Reads whether to ask once per check. Errors mean: don't ask. */
function useAsk(key: string): [boolean, () => void] {
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    let alive = true;
    setAsk(false);
    experienceApi.mine().then((d) => alive && setAsk(d.askResult)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  return [ask, () => setAsk(false)];
}

/** Under a finished check, at most once a week. */
export function ResultPrompt({ verificationId }: { verificationId: string }) {
  const [ask, hide] = useAsk(verificationId);
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setHelpful(null);
    setComment('');
    setDone(false);
    setProblem(null);
  }, [verificationId]);
  if (!ask) return null;

  const send = async (value: boolean, text?: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await experienceApi.result({ verificationId, helpful: value, comment: text });
      setHelpful(value);
      if (text) setDone(true);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not save your answer.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-t border-line pt-4 text-[13px]">
      {done ? (
        <p role="status" className="text-ink-muted">Thank you for your answer.</p>
      ) : helpful === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink mr-1">Was this result helpful?</span>
          <Button size="sm" disabled={busy} onClick={() => send(true)}>Yes</Button>
          <Button size="sm" disabled={busy} onClick={() => send(false)}>No</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { hide(); experienceApi.resultAsked(); }}>Not now</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label htmlFor="result-why" className="text-ink">Thank you. {helpful ? 'What helped?' : 'What was missing?'} <span className="text-ink-faint">Optional</span></label>
          <Textarea id="result-why" rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" loading={busy} disabled={!comment.trim()} onClick={() => send(helpful, comment.trim())}>Send</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={hide}>Close</Button>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="text-risk-critical-ink mt-2">{problem}</p>}
    </div>
  );
}

export function FeedbackSettingsCard({ onOpen }: { onOpen: () => void }) {
  return (
    <Card>
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <span className="size-10 rounded-full bg-brand-soft text-brand flex items-center justify-center shrink-0"><MessageSquarePlus weight="bold" className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">Help Us Make ChekueIT Better</p>
          <p className="text-[13px] text-ink-muted mt-0.5">Your feedback helps us improve your digital safety experience.</p>
        </div>
        <Button size="sm" onClick={onOpen} className="shrink-0">Give Feedback</Button>
      </div>
    </Card>
  );
}
