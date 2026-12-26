import { useState, type FormEvent } from 'react';
import { securityApi } from '../../lib/securityApi';
import { PLATFORMS, questionsFor, YES_NO, type Platform, type SecurityAssessment, type YesNo } from '../../shared/networkSecurity';
import { AlertTriangle, Smartphone } from '../ui/icons';
import { Button, Card, CardHeader, Field, Notice, Select } from '../ui/primitives';

/** Only a starting choice; the person can change it. */
const guess = (): Platform => {
  const ua = navigator.userAgent;
  return /android/i.test(ua) ? 'android' : /iphone|ipad/i.test(ua) ? 'ios' : /macintosh/i.test(ua) ? (navigator.maxTouchPoints > 1 ? 'ios' : 'mac') : 'windows';
};

export function DeviceCheck({ onDone }: { onDone: (a: SecurityAssessment) => void }) {
  const [platform, setPlatform] = useState<Platform>(guess);
  const [answers, setAnswers] = useState<Record<string, YesNo>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await securityApi.device({ platform, answers }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The check could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="How exposed is your device on a shared network?" description="ChekueIT cannot read your settings, so check each one and answer. Where to look is under each question." />
      <form onSubmit={submit} className="mt-4 space-y-5">
        <div className="sm:max-w-xs">
          <Field label="Your device" htmlFor="device-platform">
            <Select id="device-platform" value={platform} onChange={(e) => { setPlatform(e.target.value as Platform); setAnswers({}); }}>
              {PLATFORMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
        </div>
        <ul className="divide-y divide-line border-y border-line">
          {questionsFor(platform).map((q) => (
            <li key={q.id} className="py-3.5 grid sm:grid-cols-[minmax(0,1fr)_9rem] gap-2 sm:gap-6 sm:items-center">
              <div className="min-w-0">
                <label htmlFor={`device-${q.id}`} className="text-[13px] font-medium text-ink">{q.question}</label>
                <p className="text-xs text-ink-muted mt-0.5 leading-5">{q.how[platform]}</p>
              </div>
              <Select id={`device-${q.id}`} value={answers[q.id] ?? 'unsure'} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value as YesNo })}>
                {YES_NO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </li>
          ))}
        </ul>
        {error && <Notice tone="critical" icon={AlertTriangle}>{error}</Notice>}
        <Button type="submit" variant="primary" icon={Smartphone} loading={busy}>{busy ? 'Checking…' : 'See my result'}</Button>
      </form>
    </Card>
  );
}
