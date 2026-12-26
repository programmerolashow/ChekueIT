import { useState, type FormEvent } from 'react';
import { securityApi, type SecurityResult } from '../../lib/securityApi';
import { PLATFORMS, YES_NO, type Platform, type YesNo } from '../../shared/networkSecurity';
import { DNS_PROVIDERS, questionsFor, type Checklist } from '../../shared/securityChecklists';
import { AlertTriangle, Smartphone } from '../ui/icons';
import { Button, Card, CardHeader, Field, Notice, Select } from '../ui/primitives';

/** Only a starting choice; the person can change it. */
const guess = (): Platform => {
  const ua = navigator.userAgent;
  return /android/i.test(ua) ? 'android' : /iphone|ipad/i.test(ua) ? 'ios' : /macintosh/i.test(ua) ? (navigator.maxTouchPoints > 1 ? 'ios' : 'mac') : 'windows';
};

export function DeviceCheck({ checklist, onDone }: { checklist: Checklist; onDone: (r: SecurityResult) => void }) {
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
      onDone(await securityApi.device({ kind: checklist.kind, platform, answers }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The check could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title={checklist.title} description="ChekueIT cannot read your settings, so check each one and answer. Where to look is under each question." />
        <form onSubmit={submit} className="mt-4 space-y-5">
          <div className="sm:max-w-xs">
            <Field label="Your device" htmlFor="device-platform">
              <Select id="device-platform" value={platform} onChange={(e) => { setPlatform(e.target.value as Platform); setAnswers({}); }}>
                {PLATFORMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
          </div>
          <ul className="divide-y divide-line border-y border-line">
            {questionsFor(checklist.kind, platform).map((q) => (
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
      {checklist.kind === 'dns' && (
        <Card>
          <CardHeader title="DNS services that block known harmful sites" description="Both are free. ChekueIT does not run them and is not paid by them. No list catches every scam." />
          <ul className="mt-3 divide-y divide-line">
            {DNS_PROVIDERS.map((p) => (
              <li key={p.name} className="py-3 text-[13px]">
                <div className="font-medium text-ink">{p.name}</div>
                <div className="text-ink-muted wrap-anywhere">Android Private DNS name: <span className="font-mono text-ink">{p.hostname}</span></div>
                <div className="text-ink-muted">Address for other devices or a router: <span className="font-mono text-ink">{p.address}</span></div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-faint">The DNS service can see the site names you look up. On a work or school network, ask IT before you change it.</p>
        </Card>
      )}
    </div>
  );
}
