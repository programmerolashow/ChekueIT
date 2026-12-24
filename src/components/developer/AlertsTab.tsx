import { useEffect, useState } from 'react';
import { developerDetails, type DevAlerts } from '../../lib/developerApi';
import { orgError as errorText } from '../../lib/orgApi';
import { LoadGate, useLoad } from '../organization/shared';
import { AlertCircle, CheckCircle2 } from '../ui/icons';
import { Button, Card, CardHeader, Notice } from '../ui/primitives';

const ROWS: Array<{ title: string; text: string; app: keyof DevAlerts; email: keyof DevAlerts }> = [
  { title: 'API quota', text: 'When 80% and 100% of a monthly test or live quota is used.', app: 'quotaApp', email: 'quotaEmail' },
  { title: 'Webhook failures', text: 'When an event cannot be delivered after every retry (at most one a day per endpoint), or an endpoint is turned off.', app: 'webhookApp', email: 'webhookEmail' },
];

export function AlertsTab() {
  const { data, error, reload } = useLoad(() => developerDetails.alerts(), []);
  const [form, setForm] = useState<DevAlerts | null>(null);
  const [saved, setSaved] = useState<DevAlerts | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);
  useEffect(() => {
    setForm(data);
    setSaved(data);
  }, [data]);
  if (!form) return <LoadGate error={error} onRetry={reload} rows={2} />;

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      setSaved(await developerDetails.saveAlerts(form));
      setMessage({ tone: 'low', text: 'Alerts saved.' });
    } catch (e) {
      setMessage({ tone: 'critical', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const box = (key: keyof DevAlerts, label: string, title: string) => (
    <label className="inline-flex items-center gap-2 text-[13px] text-ink cursor-pointer">
      <input type="checkbox" aria-label={`${title}: ${label}`} className="size-4 accent-[var(--color-brand)]" checked={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <div className="space-y-4">
      {message && <Notice tone={message.tone} icon={message.tone === 'low' ? CheckCircle2 : AlertCircle}>{message.text}</Notice>}
      <Card>
        <CardHeader title="Alerts" description="Choose what to be warned about, and where. Email goes to your account address." />
        <ul className="mt-3 divide-y divide-line">
          {ROWS.map((r) => (
            <li key={r.title} className="py-4 flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="min-w-0 flex-1 basis-64">
                <h3 className="text-sm font-medium text-ink">{r.title}</h3>
                <p className="text-[13px] text-ink-muted mt-0.5">{r.text}</p>
              </div>
              <div className="flex gap-5">{box(r.app, 'In the app', r.title)}{box(r.email, 'Email', r.title)}</div>
            </li>
          ))}
        </ul>
        <Button className="mt-2" variant="primary" loading={busy} disabled={JSON.stringify(form) === JSON.stringify(saved)} onClick={() => void save()}>Save</Button>
      </Card>
    </div>
  );
}
