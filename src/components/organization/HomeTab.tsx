/** Organisation home: status, what to do next and what happened lately. Issuing leads for institutions, checking for businesses. */
import { numberLocale } from '../../i18n';
import { orgApi, type Org, type OrgHome } from '../../lib/orgApi';
import { ArrowRight, CheckCircle2 } from '../ui/icons';
import { Badge, Button, Card, CardHeader, cx } from '../ui/primitives';
import type { OrgTab } from './OrganizationView';
import { ActivityList, LoadGate, STATUS_TEXT, StatusBadge, useLoad } from './shared';

type Step = { done: boolean; title: string; text: string; tab: OrgTab; optional?: boolean };

function stepsFor(h: OrgHome): Step[] {
  const { organization: o, counts: n } = h;
  const verified = o.verificationStatus === 'verified';
  const details: Step = {
    done: Boolean(o.address && o.registrationNumber && o.contactEmail),
    title: 'Complete your details',
    text: 'Address, registration number and contact email speed up the review.',
    tab: 'settings',
  };
  const team: Step = { done: n.members + n.pendingInvites > 1, title: 'Invite your team', text: 'Add analysts and viewers so work does not depend on one person.', tab: 'team' };
  const register: Step = {
    done: n.activeRecords + n.revokedRecords > 0,
    title: 'Register your first documents',
    text: verified ? 'Add one, or import a whole list from a spreadsheet.' : 'Opens once ChekueIT has verified your organisation.',
    tab: 'documents',
  };
  const profile: Step = { done: n.profiles > 0, title: 'Describe what your documents look like', text: 'Lets ChekueIT recognise documents you have not registered.', tab: 'recognition', optional: true };
  const batch: Step = { done: n.linkBatches > 0, title: 'Check a list of links', text: 'Paste up to 50 links and keep the results for your team.', tab: 'links' };
  return o.accountCategory === 'institution' ? [details, register, team, profile] : [details, team, batch, { ...register, optional: true }];
}

export function HomeTab({ org, onOpen }: { org: Org; onOpen: (tab: OrgTab) => void }) {
  const { data, error, reload } = useLoad(() => orgApi.home(org.id), [org.id]);
  if (!data) return <LoadGate error={error} onRetry={reload} />;
  const o = data.organization;
  const n = data.counts;
  const status = STATUS_TEXT[o.verificationStatus];
  const steps = stepsFor(data);
  const left = steps.filter((s) => !s.done && !s.optional).length;
  const documents = { label: 'Active documents', value: n.activeRecords, note: n.revokedRecords ? `${n.revokedRecords} revoked` : 'Registered by your team', tab: 'documents' as const };
  const checks = { label: 'Checks of your documents', value: n.documentChecks30d, note: 'By anyone, last 30 days', tab: 'recognition' as const };
  const links = { label: 'Link batches', value: n.linkBatches, note: 'Saved for your team', tab: 'links' as const };
  const people = { label: 'People', value: n.members, note: n.pendingInvites ? `${n.pendingInvites} invited` : 'In this team', tab: 'team' as const };
  const stats = o.accountCategory === 'institution' ? [documents, checks, people, links] : [links, people, documents, checks];

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-ink wrap-anywhere">{o.displayName || o.name}</h2>
              <StatusBadge status={o.verificationStatus} />
            </div>
            <p className="text-sm text-ink-muted mt-1">{status.text}</p>
            {o.reviewReason && ['info_requested', 'rejected', 'suspended', 'revoked'].includes(o.verificationStatus) && (
              <p className="text-sm text-ink mt-2 wrap-anywhere">Reviewer: {o.reviewReason}</p>
            )}
          </div>
          {['info_requested', 'rejected'].includes(o.verificationStatus) && o.role === 'owner' && (
            <Button variant="primary" onClick={() => onOpen('settings')}>Reply to the reviewer</Button>
          )}
        </div>
      </Card>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <button key={s.label} type="button" onClick={() => onOpen(s.tab)} className="text-start bg-surface border border-line rounded-2xl p-4 hover:bg-sunken transition-colors">
            <span className="block text-xs text-ink-muted">{s.label}</span>
            <span className="block text-2xl font-semibold text-ink tabular-nums mt-1">{s.value.toLocaleString(numberLocale())}</span>
            <span className="block text-xs text-ink-faint mt-0.5">{s.note}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card>
          <CardHeader title="Next steps" description={left ? `${left} to go` : 'You are set up.'} />
          <ul className="mt-3 divide-y divide-line">
            {steps.map((s) => (
              <li key={s.title}>
                <button type="button" onClick={() => onOpen(s.tab)} className="w-full py-3 flex items-center gap-3 text-start group">
                  <span className={cx('size-6 rounded-full flex items-center justify-center shrink-0', s.done ? 'text-risk-low-ink' : 'border border-line-strong')}>
                    {s.done && <CheckCircle2 weight="bold" className="size-6" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink">
                      {s.title}
                      {s.optional && !s.done && <Badge>Optional</Badge>}
                      {s.done && <span className="sr-only">Done</span>}
                    </span>
                    {!s.done && <span className="block text-[13px] text-ink-muted mt-0.5">{s.text}</span>}
                  </span>
                  <ArrowRight className="size-4 text-ink-faint group-hover:text-ink" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Recent activity" action={data.recent.length > 0 && <Button size="sm" variant="ghost" onClick={() => onOpen('activity')}>See all</Button>} />
          {data.recent.length ? <ActivityList items={data.recent} /> : <p className="text-sm text-ink-muted mt-3">Nothing yet. Changes made by your team appear here.</p>}
        </Card>
      </div>
    </div>
  );
}
