import { numberLocale } from '../../i18n';
import { useState, type FormEvent } from 'react';
import { orgApi, orgError, type Org, type OrgTeam } from '../../lib/orgApi';
import { AlertCircle, CheckCircle2, Plus, Send } from '../ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, Field, Input, Notice, Select, Sheet } from '../ui/primitives';
import { LoadGate, ROLE_TEXT, day, useLoad } from './shared';

const ROLE_HELP = [
  ['Owner', 'Everything, including the team, settings and revoking documents.'],
  ['Analyst', 'Registers documents and runs link batches.'],
  ['Viewer', 'Sees everything but cannot change it.'],
] as const;

function teamChecks(c: OrgTeam['checks']): string {
  if (!c.shared) return "Each person uses their own plan's checks.";
  if (c.limit === null) return `There is no monthly limit on checks on the ${c.planName} plan.`;
  return `Everyone shares ${c.limit.toLocaleString(numberLocale())} checks a month on the ${c.planName} plan; ${c.used.toLocaleString(numberLocale())} used so far.`;
}

export function TeamTab({ org, onLeft, onChanged }: { org: Org; onLeft: () => void; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => orgApi.team(org.id), [org.id]);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('analyst');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);
  const [remove, setRemove] = useState<{ userId: string; email: string; self: boolean } | null>(null);

  const [handing, setHanding] = useState(false);
  const [heir, setHeir] = useState('');
  const [typed, setTyped] = useState('');
  const orgName = org.displayName || org.name;

  if (!data) return <LoadGate error={error} onRetry={reload} />;
  const isOwner = data.role === 'owner';
  const candidates = data.members.filter((m) => m.role !== 'owner' && !m.pausedAtIso);
  const offer = data.transfer;
  const offeredTo = data.members.find((m) => m.userId === offer?.toUserId);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ tone: 'low', text: done });
      reload();
      return true;
    } catch (e) {
      setNotice({ tone: 'critical', text: orgError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const r = await orgApi.invite(org.id, { email: email.trim(), role });
      setNotice({
        tone: 'low',
        text: r.emailSent
          ? `Invite sent to ${email.trim()}.`
          : `Invite created, but no email could be sent. Ask ${email.trim()} to sign in to ChekueIT with that address; the invite is waiting there.`,
      });
      setInviting(false);
      setEmail('');
      reload();
    } catch (err) {
      setFormError(orgError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {notice && <Notice tone={notice.tone} icon={notice.tone === 'low' ? CheckCircle2 : AlertCircle}>{notice.text}</Notice>}
      {offer && offer.toUserId === data.myUserId && (
        <Card>
          <CardHeader title={`Become the owner of ${orgName}?`} description={`You will manage the team, the settings and its documents, and the organisation will use your plan. The current owner becomes an analyst. This offer ends on ${day(offer.expiresAtIso)}.`} />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" loading={busy} onClick={() => void act(() => orgApi.answerTransfer(org.id, 'accept'), 'You are now the owner.').then((ok) => ok && onChanged())}>Accept</Button>
            <Button disabled={busy} onClick={() => void act(() => orgApi.answerTransfer(org.id, 'decline'), 'Offer declined.')}>Decline</Button>
          </div>
        </Card>
      )}
      <Card>
        <CardHeader
          title="Team"
          description={`${data.members.length + data.invites.length} of ${data.limit} places used, pending invites included. ${teamChecks(data.checks)}`}
          action={isOwner && <Button variant="primary" size="sm" icon={Plus} onClick={() => { setFormError(null); setInviting(true); }}>Invite</Button>}
        />
        <ul className="mt-3 divide-y divide-line">
          {data.members.map((m) => {
            const self = m.userId === data.myUserId;
            return (
              <li key={m.userId} className="py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-sm font-medium text-ink wrap-anywhere">{m.name ?? m.email}{self && <span className="text-ink-faint font-normal"> (you)</span>}{m.pausedAtIso && <> <Badge tone="elevated">Paused</Badge></>}</p>
                  <p className="text-xs text-ink-muted wrap-anywhere">{m.email} · joined {day(m.addedAtIso)}{m.sharesChecks ? ' · shares check results' : ''}{data.checks.shared && m.checksUsed !== null ? ` · ${m.checksUsed} check${m.checksUsed === 1 ? '' : 's'} this month` : ''}</p>
                </div>
                {isOwner && m.role !== 'owner' ? (
                  <div className="w-32">
                    <Select aria-label={`Role of ${m.email}`} value={m.role} disabled={busy} onChange={(e) => void act(() => orgApi.setRole(org.id, m.userId, e.target.value), `${m.email} is now ${e.target.value === 'analyst' ? 'an analyst' : 'a viewer'}.`)}>
                      <option value="analyst">Analyst</option>
                      <option value="viewer">Viewer</option>
                    </Select>
                  </div>
                ) : (
                  <Badge tone={m.role === 'owner' ? 'brand' : 'neutral'}>{ROLE_TEXT[m.role]}</Badge>
                )}
                {m.role !== 'owner' && isOwner && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => orgApi.setPaused(org.id, m.userId, !m.pausedAtIso), m.pausedAtIso ? `${m.email} can use the organisation again.` : `${m.email} is paused. Their keys for this organisation stop too.`)}>{m.pausedAtIso ? 'Give access again' : 'Pause'}</Button>
                )}
                {m.role !== 'owner' && (isOwner || self) && (
                  <Button size="sm" variant="ghost" onClick={() => setRemove({ userId: m.userId, email: m.email, self })}>{self ? 'Leave' : 'Remove'}</Button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {data.invites.length > 0 && (
        <Card>
          <CardHeader title="Waiting for an answer" />
          <ul className="mt-3 divide-y divide-line">
            {data.invites.map((i) => (
              <li key={i.id} className="py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink wrap-anywhere">{i.email}</p>
                  <p className="text-xs text-ink-muted">{ROLE_TEXT[i.role]} · expires {day(i.expiresAtIso)}</p>
                </div>
                {isOwner && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => orgApi.cancelInvite(org.id, i.id), `Invite for ${i.email} cancelled.`)}>Cancel invite</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader title="What each role can do" />
        <dl className="mt-3 space-y-2 text-[13px]">
          {ROLE_HELP.map(([name, text]) => (
            <div key={name} className="flex gap-3"><dt className="w-16 shrink-0 font-medium text-ink">{name}</dt><dd className="text-ink-muted">{text}</dd></div>
          ))}
        </dl>
      </Card>

      {isOwner && (
        <Card>
          <CardHeader
            title="Hand over the organisation"
            description={offer ? `Offered to ${offeredTo?.email ?? ''} until ${day(offer.expiresAtIso)}. Nothing changes until they accept.` : 'Make another member the owner. You stay in the team as an analyst.'}
            action={
              offer
                ? <Button size="sm" disabled={busy} onClick={() => void act(() => orgApi.withdrawTransfer(org.id), 'Offer withdrawn.')}>Withdraw offer</Button>
                : <Button size="sm" disabled={!candidates.length} onClick={() => { setHeir(candidates[0]!.userId); setTyped(''); setHanding(true); }}>Choose a new owner</Button>
            }
          />
        </Card>
      )}

      <Sheet open={handing} onClose={() => setHanding(false)} title="Choose a new owner" description="They must accept within 7 days. From then on the organisation uses their plan, so its limits can change. Your own plan is not cancelled.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => orgApi.offerTransfer(org.id, { userId: heir, confirmName: typed.trim() }), 'Offer sent.').then(() => setHanding(false));
          }}
        >
          <Field label="New owner" htmlFor="heir">
            <Select id="heir" value={heir} onChange={(e) => setHeir(e.target.value)}>{candidates.map((m) => <option key={m.userId} value={m.userId}>{m.name ? `${m.name} (${m.email})` : m.email}</option>)}</Select>
          </Field>
          <Field label={`Type “${orgName}” to confirm`} htmlFor="heir-confirm">
            <Input id="heir-confirm" required autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" block loading={busy} disabled={typed.trim().toLowerCase() !== orgName.toLowerCase()}>Send offer</Button>
        </form>
      </Sheet>
      <Sheet open={inviting} onClose={() => setInviting(false)} title="Invite someone" description="They join after signing in with this email address.">
        <form onSubmit={invite} className="space-y-4">
          <Field label="Email address" htmlFor="inv-email">
            <Input id="inv-email" type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Role" htmlFor="inv-role" hint={role === 'analyst' ? ROLE_HELP[1][1] : ROLE_HELP[2][1]}>
            <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="analyst">Analyst</option>
              <option value="viewer">Viewer</option>
            </Select>
          </Field>
          {formError && <Notice tone="critical" icon={AlertCircle}>{formError}</Notice>}
          <Button type="submit" variant="primary" icon={Send} loading={busy} block>Send invite</Button>
        </form>
      </Sheet>
      <ConfirmDialog
        open={remove !== null}
        title={remove?.self ? 'Leave this organisation?' : `Remove ${remove?.email}?`}
        description={remove?.self ? 'You will lose access straight away. The owner can invite you again.' : 'They lose access straight away. Documents they registered stay.'}
        confirmLabel={remove?.self ? 'Leave' : 'Remove'}
        busy={busy}
        onCancel={() => setRemove(null)}
        onConfirm={async () => {
          const r = remove!;
          const ok = await act(() => orgApi.removeMember(org.id, r.userId), r.self ? 'You left the organisation.' : `${r.email} was removed.`);
          setRemove(null);
          if (ok && r.self) onLeft();
        }}
      />
    </div>
  );
}
