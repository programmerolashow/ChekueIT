/**
 * Organisation workspace. Every section has its own address
 * (#/organization/<tab>/<item>). Institutions lead with issued documents,
 * businesses with checking.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSection } from '../../lib/router';
import { orgApi, orgError, type Org } from '../../lib/orgApi';
import type { UnifiedVerificationRecord } from '../../types/security';
import { IssuerNetworkPanel } from '../issuer/IssuerNetworkPanel';
import { AlertCircle, Building2, ClipboardList, Diploma, FileSearch, LayoutDashboard, Link2, Plus, ScrollText, ShieldCheck, Settings, Users, type IconComponent } from '../ui/icons';
import { Button, ConfirmDialog, EmptyState, Field, Input, Notice, PageHeader, SegmentedControl, Select, Sheet } from '../ui/primitives';
import { ActivityTab } from './ActivityTab';
import { ChecksTab } from './ChecksTab';
import { DocumentsTab } from './DocumentsTab';
import { HomeTab } from './HomeTab';
import { LinksTab, type CheckLink } from './LinksTab';
import { SettingsTab } from './SettingsTab';
import { LoadGate, ROLE_TEXT } from './shared';
import { SecurityTab } from './SecurityTab';
import { TeamTab } from './TeamTab';

export type OrgTab = 'home' | 'documents' | 'recognition' | 'checks' | 'links' | 'team' | 'security' | 'activity' | 'settings';

const TABS: Record<OrgTab, { label: string; icon: IconComponent }> = {
  home: { label: 'Home', icon: LayoutDashboard },
  documents: { label: 'Documents', icon: Diploma },
  recognition: { label: 'Recognition', icon: FileSearch },
  checks: { label: 'Checks', icon: ClipboardList },
  links: { label: 'Links', icon: Link2 },
  team: { label: 'Team', icon: Users },
  security: { label: 'Security', icon: ShieldCheck },
  activity: { label: 'Activity', icon: ScrollText },
  settings: { label: 'Settings', icon: Settings },
};
const ORDER: Record<Org['accountCategory'], OrgTab[]> = {
  institution: ['home', 'documents', 'recognition', 'team', 'checks', 'links', 'security', 'activity', 'settings'],
  business: ['home', 'checks', 'links', 'team', 'documents', 'recognition', 'security', 'activity', 'settings'],
};
const LAST_ORG = 'chekueit_last_org_v1';

export function OrganizationView({ uid, canAdd, onCheckLink, onSelectReport }: { uid: string; /** Only accounts approved as an organisation add more of them. */ canAdd: boolean; onCheckLink: CheckLink; onSelectReport: (r: UnifiedVerificationRecord) => void }) {
  const [segments, open] = useSection('organization');
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [paused, setPaused] = useState<Array<{ id: string; name: string }>>([]);
  const [leaving, setLeaving] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(() => {
    try {
      return localStorage.getItem(LAST_ORG) ?? '';
    } catch {
      return '';
    }
  });
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setError(null);
    orgApi.all().then((d) => { setOrgs(d.organizations); setPaused(d.paused); }).catch((e: unknown) => setError(orgError(e)));
  }, []);
  useEffect(load, [load]);

  const choose = (id: string) => {
    setSelected(id);
    try {
      localStorage.setItem(LAST_ORG, id);
    } catch {
      // remembering the choice is optional
    }
    open(tab); // an open document or batch belongs to the previous organisation
  };

  const found = orgs?.find((o) => o.id === selected) ?? orgs?.[0];
  const closed = found?.verificationStatus === 'suspended' || found?.verificationStatus === 'revoked';
  const org = found;
  const tab: OrgTab = segments[0] && segments[0] in TABS ? (segments[0] as OrgTab) : 'home';
  const add = canAdd ? <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>Add organisation</Button> : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={org ? org.displayName || org.name : 'Organisation'}
        description={org ? `${org.accountCategory === 'institution' ? 'Institution' : 'Business'} workspace · ${ROLE_TEXT[org.role]}` : 'Register documents, check links and work as a team.'}
        actions={
          org && (
            <>
              {orgs!.length > 1 && (
                <div className="w-56">
                  <Select aria-label="Organisation" value={org.id} onChange={(e) => choose(e.target.value)}>
                    {orgs!.map((o) => <option key={o.id} value={o.id}>{o.displayName || o.name}</option>)}
                  </Select>
                </div>
              )}
              {add}
            </>
          )
        }
      />
      {paused.map((p) => (
        <Notice key={p.id} tone="neutral" icon={AlertCircle} action={<Button size="sm" onClick={() => setLeaving(p)}>Leave</Button>}>
          Your access to {p.name} is paused. Its owner can open it again.
        </Notice>
      ))}
      {error && orgs && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      {!orgs ? (
        <LoadGate error={error} onRetry={load} />
      ) : !org ? (
        <EmptyState icon={Building2} title="No organisation yet" description="Add your business or institution. ChekueIT reviews it before its documents can be confirmed." action={add} />
      ) : (
        <>
          {closed && <Notice tone="critical" icon={AlertCircle}>
            <span>This organisation is suspended. You can still view and export its records, but not change anything.</span>{' '}
            {org.verificationStatus === 'suspended' && <span>Its owner can ask ChekueIT in Settings to lift the suspension.</span>}
          </Notice>}
          <SegmentedControl<OrgTab> label="Organisation sections" value={tab} onChange={(t) => open(t)} options={ORDER[org.accountCategory].map((t) => ({ value: t, ...TABS[t] }))} />
          <div key={org.id}>
            {tab === 'home' && <HomeTab org={org} onOpen={(t) => open(t)} />}
            {tab === 'documents' && <DocumentsTab org={org} view={segments[1]} onOpen={(v) => (v ? open('documents', v) : open('documents'))} onChanged={load} />}
            {tab === 'recognition' && <IssuerNetworkPanel orgId={org.id} section={segments[1]} onSection={(v) => open('recognition', v)} />}
            {tab === 'checks' && <ChecksTab org={org} onOpenReport={onSelectReport} />}
            {tab === 'links' && <LinksTab org={org} batchId={segments[1]} onOpen={(v) => (v ? open('links', v) : open('links'))} onCheckLink={onCheckLink} />}
            {tab === 'team' && <TeamTab org={org} onLeft={() => { open('home'); load(); }} onChanged={load} />}
            {tab === 'security' && <SecurityTab org={org} />}
            {tab === 'activity' && <ActivityTab org={org} />}
            {tab === 'settings' && <SettingsTab org={org} onChanged={load} />}
          </div>
        </>
      )}
      <ConfirmDialog
        open={leaving !== null}
        title={`Leave ${leaving?.name}?`}
        description="The owner can invite you again."
        confirmLabel="Leave"
        busy={busy}
        onCancel={() => setLeaving(null)}
        onConfirm={async () => {
          setBusy(true);
          try {
            await orgApi.removeMember(leaving!.id, uid);
            load();
          } catch (e) {
            setError(orgError(e));
          } finally {
            setBusy(false);
            setLeaving(null);
          }
        }}
      />
      <AddOrganization open={creating} onClose={() => setCreating(false)} onAdded={(o) => { setCreating(false); setSelected(o.id); load(); open('home'); }} />
    </div>
  );
}

const ORG_TYPES: Array<[string, string]> = [
  ['business', 'Business'], ['company', 'Company'], ['financial_institution', 'Financial institution'], ['recruitment_agency', 'Recruitment agency'],
  ['educational_institution', 'Educational institution'], ['professional_body', 'Professional body'], ['government', 'Government'], ['other', 'Other'],
];

function AddOrganization({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (o: Org) => void }) {
  const [form, setForm] = useState({ name: '', officialDomain: '', sector: '', orgType: 'business', website: '', contactEmail: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = (key: keyof typeof form) => ({ id: `add-${key}`, value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      onAdded(await orgApi.create(form));
    } catch (err) {
      setProblem(orgError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add an organisation" description="ChekueIT reviews new organisations before their documents can be confirmed.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Legal name" htmlFor="add-name"><Input required minLength={2} maxLength={140} {...field('name')} /></Field>
        <Field label="Official domain" htmlFor="add-officialDomain" hint="For example, college.edu.ng"><Input required maxLength={253} {...field('officialDomain')} /></Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Type" htmlFor="add-orgType"><Select {...field('orgType')}>{ORG_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Sector" htmlFor="add-sector"><Input required minLength={2} maxLength={80} placeholder="Education" {...field('sector')} /></Field>
        </div>
        <Field label="Website" optional htmlFor="add-website"><Input type="url" maxLength={253} {...field('website')} /></Field>
        <Field label="Contact email" optional htmlFor="add-contactEmail"><Input type="email" maxLength={254} {...field('contactEmail')} /></Field>
        {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
        <Button type="submit" variant="primary" block loading={busy}>Add organisation</Button>
      </form>
    </Sheet>
  );
}
