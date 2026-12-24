import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  CATEGORY_QUESTIONS, EASE, EXPECTATIONS, HELPFULNESS, RECOMMENDATION, TEXT_MAX, YES_NO, type CategoryResponses, type FeedbackInput, type MyFeedback,
} from '../../shared/experienceFeedback';
import type { AccountType, Option } from '../../shared/onboarding';
import { experienceApi } from '../../lib/experienceApi';
import { AlertCircle, CheckCircle2 } from '../ui/icons';
import { Button, cx, Field, Notice, Sheet, Skeleton, Textarea } from '../ui/primitives';
import { StarRating } from '../ui/StarRating';

const TYPE_TITLE: Record<AccountType, string> = {
  personal: 'Your everyday use', developer: 'Building with ChekueIT', business: 'ChekueIT for your organisation', institution: 'Issuing and verifying documents',
};
type Form = Omit<FeedbackInput, 'overallRating' | 'categoryResponses'>;
const EMPTY: Form = { expectationLevel: null, easeOfUse: null, helpfulness: null, recommendation: null, favouriteFeatures: null, improvementSuggestions: null, requestedFeatures: null, additionalComments: null };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

function Pills({ id, label, options, value, onChange }: { id: string; label: string; options: Option[]; value: string | null; onChange: (v: string) => void }) {
  return (
    <fieldset id={`fb-${id}`} tabIndex={-1} className="outline-none">
      <legend className="text-[13px] font-medium text-ink mb-2">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className={cx('relative h-10 sm:h-9 px-3.5 rounded-full border text-[13px] inline-flex items-center cursor-pointer transition-colors has-focus-visible:outline-2 has-focus-visible:outline-brand', value === o.value ? 'bg-brand text-brand-ink border-brand' : 'bg-surface text-ink border-line-strong hover:border-ink-faint')}>
            <input type="radio" name={`fb-${id}`} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="absolute inset-0 opacity-0 cursor-pointer" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-5 space-y-5">
      <div><h3 className="text-[15px] font-semibold text-ink">{title}</h3>{hint && <p className="text-[13px] text-ink-muted mt-0.5">{hint}</p>}</div>
      {children}
    </section>
  );
}

/** The whole questionnaire, opened over the current screen. Closing it keeps the answers until the page is reloaded. */
export function FeedbackDialog({ open, startRating, onClose }: { open: boolean; startRating: number | null; onClose: () => void }) {
  const [data, setData] = useState<MyFeedback | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [answers, setAnswers] = useState<CategoryResponses>({});
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    experienceApi.mine(true).then(setData).catch((e) => setLoadError(message(e)));
  }, []);
  useEffect(() => {
    if (!open) return;
    load();
    if (startRating) setRating(startRating);
  }, [open, startRating, load]);

  const close = () => {
    onClose();
    if (!sent) return;
    setSent(false);
    setRating(null);
    setForm(EMPTY);
    setAnswers({});
    setData(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rating) {
      setProblem({ field: 'overallRating', text: 'Choose a star rating first.' });
      document.getElementById('fb-overallRating')?.scrollIntoView({ block: 'center' });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await experienceApi.send({ ...form, overallRating: rating, categoryResponses: answers });
      setSent(true);
    } catch (err) {
      const field = (err as { field?: string }).field;
      setProblem({ field, text: message(err) });
      if (field) document.getElementById(`fb-${field}`)?.focus();
    } finally {
      setBusy(false);
    }
  };

  const area = (id: string, label: string, value: string, onChange: (v: string) => void) => (
    <Field key={id} label={label} optional htmlFor={`fb-${id}`} error={problem?.field === id ? problem.text : undefined}>
      <Textarea id={`fb-${id}`} rows={3} maxLength={TEXT_MAX} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
  const general = (id: 'favouriteFeatures' | 'improvementSuggestions' | 'requestedFeatures' | 'additionalComments', label: string) => area(id, label, form[id] ?? '', (v) => setForm((f) => ({ ...f, [id]: v })));
  const answer = (id: string, v: number | string) => setAnswers((a) => ({ ...a, [id]: v }));

  if (sent) {
    return (
      <Sheet open={open} onClose={close} title="Thank you for helping us improve ChekueIT!" footer={<Button variant="primary" onClick={close}>Done</Button>}>
        <div role="status" className="space-y-4 py-2">
          <CheckCircle2 weight="bold" className="size-10 text-brand" />
          <p className="text-sm text-ink-muted leading-6">Your feedback has been received. Every response helps us build a safer, more helpful and more trustworthy digital experience.</p>
          <p className="text-sm font-medium text-ink">Verify Before You Trust.</p>
        </div>
      </Sheet>
    );
  }
  const canSend = data?.canSubmit === true && !loadError;
  return (
    <Sheet
      open={open}
      onClose={close}
      size="lg"
      title="Help Us Make ChekueIT Better"
      description="Your feedback helps us improve your digital safety experience."
      footer={<>
        <Button variant="secondary" onClick={close}>{canSend ? 'Cancel' : 'Close'}</Button>
        {canSend && <Button type="submit" form="fb-form" variant="primary" loading={busy}>Submit feedback</Button>}
      </>}
    >
      {loadError ? (
        <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" onClick={load}>Retry</Button>}>{loadError}</Notice>
      ) : !data ? (
        <div className="space-y-3" aria-busy="true"><Skeleton className="h-20" /><Skeleton className="h-48" /></div>
      ) : !data.canSubmit ? (
        <Notice tone="low" icon={CheckCircle2}>You already sent feedback today. Thank you. You can send more tomorrow.</Notice>
      ) : (
        <form id="fb-form" onSubmit={submit} className="space-y-5" noValidate>
          <div id="fb-overallRating" className="space-y-2">
            <p className="text-[15px] font-semibold text-ink" aria-hidden="true">How would you rate your overall experience?</p>
            <StarRating label="How would you rate your overall experience?" size="lg" value={rating} invalid={problem?.field === 'overallRating'} onChange={(v) => { setRating(v); setProblem(null); }} />
            <p className="text-[13px] text-ink-muted">This is about your experience, not about how accurate a result was.</p>
            {problem?.field === 'overallRating' && <p role="alert" className="text-[13px] text-risk-critical-ink">{problem.text}</p>}
          </div>

          <Section title="Your experience" hint="Every question below is optional.">
            <Pills id="expectationLevel" label="Does ChekueIT meet your expectations?" options={EXPECTATIONS} value={form.expectationLevel} onChange={(v) => setForm((f) => ({ ...f, expectationLevel: v }))} />
            <Pills id="easeOfUse" label="How easy is ChekueIT to use?" options={EASE} value={form.easeOfUse} onChange={(v) => setForm((f) => ({ ...f, easeOfUse: v }))} />
            <Pills id="helpfulness" label="How helpful is ChekueIT to you?" options={HELPFULNESS} value={form.helpfulness} onChange={(v) => setForm((f) => ({ ...f, helpfulness: v }))} />
          </Section>

          <Section title={TYPE_TITLE[data.accountType]}>
            {CATEGORY_QUESTIONS[data.accountType].map((q) =>
              q.kind === 'text' ? area(q.id, q.label, String(answers[q.id] ?? ''), (v) => answer(q.id, v))
              : q.kind === 'yesno' ? <Pills key={q.id} id={q.id} label={q.label} options={YES_NO} value={(answers[q.id] as string) ?? null} onChange={(v) => answer(q.id, v)} />
              : (
                <div key={q.id}>
                  <p className="text-[13px] font-medium text-ink mb-1" aria-hidden="true">{q.label}</p>
                  <StarRating label={q.label} value={(answers[q.id] as number) ?? null} onChange={(v) => answer(q.id, v)} />
                </div>
              ))}
          </Section>

          <Section title="In your own words" hint="Never include passwords, one-time codes or card details.">
            {general('favouriteFeatures', 'What do you like most about ChekueIT?')}
            {general('improvementSuggestions', 'What could we improve?')}
            {general('requestedFeatures', 'What feature would you like to see next?')}
            <Pills id="recommendation" label="Would you recommend ChekueIT to others?" options={RECOMMENDATION} value={form.recommendation} onChange={(v) => setForm((f) => ({ ...f, recommendation: v }))} />
            {general('additionalComments', 'Anything else?')}
          </Section>
          {problem && problem.field !== 'overallRating' && <Notice tone="critical" icon={AlertCircle}>{problem.text}</Notice>}
        </form>
      )}
    </Sheet>
  );
}
