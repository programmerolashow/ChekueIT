/** Public support page: common answers first, then a form that lands in Administration → Support. */
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, Field, Input, Notice, Textarea } from '../components/ui/primitives';
import { CheckCircle2, Send } from '../components/ui/icons';
import { Link } from './Link';

const REQUEST_ID = /^req_[A-Za-z0-9]{6,64}$/;

const ANSWERS: Array<[string, string, string]> = [
  ['A request returned an error', 'Every error code and what to do about it.', '/developers/docs/errors'],
  ['I hit a limit', 'Per-minute limits, monthly quotas and when they reset.', '/developers/docs/rate-limits'],
  ['Webhooks are not arriving', 'Signatures, retries and why an endpoint gets disabled.', '/developers/docs/webhooks'],
  ['Is something down?', 'Live service status and past incidents.', '/status'],
];

export function SupportPage() {
  const [email, setEmail] = useState('');
  const [requestId, setRequestId] = useState(() => new URLSearchParams(window.location.search).get('request_id') ?? '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  const [supportEmail, setSupportEmail] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/public-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { supportEmail?: string | null } | null) => live && setSupportEmail(d?.supportEmail ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const rid = requestId.trim();
    if (rid && !REQUEST_ID.test(rid)) {
      setError('A request ID starts with req_. Leave the field empty if you do not have one.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/data/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'support_request',
          severityOrPriority: 'medium',
          subject: subject.trim(),
          message: rid ? `Request ID: ${rid}\n\n${message.trim()}` : message.trim(),
          contactEmail: email.trim(),
          pageContext: 'developers/support',
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !d.id) throw new Error(d.error || 'Your message could not be sent. Please try again.');
      setSentId(d.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message could not be sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
      <h1 className="text-[28px] font-semibold text-ink">Support</h1>
      <p className="text-[15px] text-ink-muted mt-2 max-w-2xl leading-7">Start with the common answers. If they do not help, send us a message.</p>
      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.3fr] items-start">
        <ul className="grid gap-3">
          {ANSWERS.map(([title, text, href]) => (
            <li key={href}>
              <Link href={href} className="block border border-line rounded-2xl p-4 bg-surface hover:bg-sunken">
                <span className="block text-[15px] font-semibold text-ink">{title}</span>
                <span className="block text-[13px] text-ink-muted mt-1 leading-5">{text}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Card>
          {sentId ? (
            <div role="status" className="py-8 text-center">
              <CheckCircle2 weight="bold" className="size-9 mx-auto text-risk-low-ink" />
              <h2 className="text-lg font-semibold text-ink mt-3">Message received</h2>
              <p className="text-[14px] text-ink-muted mt-1">We will reply to {email.trim()}. Your reference is</p>
              <p className="font-mono text-[13px] text-ink mt-1">{sentId}</p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <h2 className="text-lg font-semibold text-ink">Send a message</h2>
              <Field label="Your email" htmlFor="sup-email">
                <Input id="sup-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="Request ID" optional htmlFor="sup-req" hint="In the X-Request-Id header, the error response, or Developers → Requests.">
                <Input id="sup-req" className="font-mono" placeholder="req_…" maxLength={80} value={requestId} onChange={(e) => setRequestId(e.target.value)} />
              </Field>
              <Field label="Subject" htmlFor="sup-sub">
                <Input id="sup-sub" required minLength={3} maxLength={140} value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
              <Field label="What happened?" htmlFor="sup-msg" hint="Never send an API key, password or webhook secret.">
                <Textarea id="sup-msg" required minLength={10} maxLength={1800} rows={6} value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
              {error && <Notice tone="critical">{error}</Notice>}
              <Button type="submit" variant="primary" icon={Send} loading={busy}>
                Send message
              </Button>
              {supportEmail && (
                <p className="text-[13px] text-ink-muted">
                  Or email <a className="text-brand underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.
                </p>
              )}
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
