/** First steps, ticked off by the server from what really happened. Goes away once the needed steps are done. */
import { developerDetails, type ChecklistStep, type DevIdentity } from '../../lib/developerApi';
import { useLoad } from '../organization/shared';
import { AlertTriangle, ArrowRight, CheckCircle2, Checklist } from '../ui/icons';
import { Badge, Button, Card, CardHeader, Notice } from '../ui/primitives';
import { PROVIDERS } from './IdentityTab';
import { useConnect } from './useConnect';

type Target = 'keys' | 'playground' | 'webhooks';
const STEPS: Array<{ id: ChecklistStep; title: string; text: string; optional?: boolean; go?: { to: Target; label: string } }> = [
  { id: 'identity', title: 'Verify your developer identity', text: 'The most important step. Connect GitHub or GitLab: one is enough, and you can connect both.' },
  { id: 'profile', title: 'Tell us what you are building', text: 'You did this when you joined.' },
  { id: 'terms', title: 'Accept the API terms', text: 'You do this once, when you create your first key.', go: { to: 'keys', label: 'Open API keys' } },
  { id: 'key', title: 'Create a key and choose its permissions', text: 'Start with a test key. Give it only the permissions your app needs.', go: { to: 'keys', label: 'Open API keys' } },
  { id: 'request', title: 'Make a request that succeeds', text: 'Use the playground, or the code in the quickstart.', go: { to: 'playground', label: 'Open the playground' } },
  { id: 'webhook', title: 'Receive a webhook event', text: 'Add an endpoint and send it a test event.', optional: true, go: { to: 'webhooks', label: 'Open webhooks' } },
  { id: 'live', title: 'Make a request with a live key', text: 'When your app is ready for real users.', optional: true, go: { to: 'keys', label: 'Open API keys' } },
];

export function GettingStarted({ identity, onOpen }: { identity: DevIdentity | null; onOpen: (t: Target) => void }) {
  const { busy, error, connect } = useConnect();
  const { data } = useLoad(() => developerDetails.checklist(), []);
  if (!data) return null; // the rest of the page does not wait for this
  // The profile belongs to registration: someone who switched developer tools on later has none to fill in.
  const steps = STEPS.filter((s) => s.id !== 'profile' || data.profile);
  const needed = steps.filter((s) => !s.optional);
  const done = needed.filter((s) => data[s.id]).length;
  if (done === needed.length) return null;
  const next = steps.find((s) => !data[s.id]);
  const connected = data.identity ? PROVIDERS.filter((p) => identity?.connections.some((c) => c.provider === p.id)) : [];
  const offered = PROVIDERS.filter((p) => identity?.available.includes(p.id) && !connected.includes(p));
  const textOf = (s: (typeof STEPS)[number]) => {
    if (!data[s.id]) return s.text;
    return s.id === 'identity' && connected[0] && offered[0] ? `Done with ${connected[0].name}. You can also connect ${offered[0].name}.` : 'Done';
  };
  return (
    <Card>
      <CardHeader title="Get started" description={`${done} of ${needed.length} needed steps done`} />
      {error && <div className="mt-3" role="alert"><Notice tone="critical" icon={AlertTriangle}>{error}</Notice></div>}
      <ol className="mt-3 divide-y divide-line">
        {steps.map((s) => (
          <li key={s.id} className="py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            {data[s.id] ? <CheckCircle2 weight="bold" className="size-5 shrink-0 text-risk-low-ink" /> : <Checklist className="size-5 shrink-0 text-ink-faint" />}
            <span className="min-w-0 flex-1 basis-56">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{s.title}{s.optional && <Badge>Optional</Badge>}{s.id === 'identity' && !data.identity && identity?.allowed === false && <Badge tone="elevated">Required</Badge>}</span>
              <span className="block text-[13px] text-ink-muted">{textOf(s)}</span>
            </span>
            {s.id === 'identity' && offered.length > 0 && (
              <span className="flex flex-wrap gap-2">
                {offered.map(({ id, name, Icon }) => (
                  <Button key={id} size="sm" variant={data.identity ? 'secondary' : 'primary'} icon={Icon} disabled={busy !== null} loading={busy === id} onClick={() => void connect(id)}>{`Continue with ${name}`}</Button>
                ))}
              </span>
            )}
            {!data[s.id] && s.go && <Button size="sm" variant={s === next ? 'primary' : 'secondary'} icon={ArrowRight} onClick={() => onOpen(s.go!.to)}>{s.go.label}</Button>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
