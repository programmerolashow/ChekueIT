import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { humanizeCode } from '../lib/labels';
import { IDENTITY_STATUS } from './developer/IdentityTab';
import type { IdentityProvider, IdentityStatus } from '../lib/developerApi';
import { useSection } from '../lib/router';
import { adminIssuerApi, type AdminIssuerProfile } from '../lib/issuerApi';
import { adminCommunityApi, communityApi } from '../lib/communityApi';
import { INDICATOR_STATUS_LABEL, KIND_LABEL, REPORT_CATEGORY_LABEL, REPORT_STATUS_LABEL, type AdminCommunityReport } from '../types/community';
import {
  BUSINESS_USES,
  DEVELOPER_INTENTS,
  DEVELOPER_ROLES,
  DEVELOPER_TYPES,
  EXPECTED_USAGE,
  INSTITUTION_CATEGORIES,
  INSTITUTION_USES,
  LEGAL_FORMS,
  TECHNOLOGIES,
  type Option,
} from '../shared/onboarding';

const optLabel = (list: Option[], v: string | null | undefined) => (v ? list.find((o) => o.value === v)?.label ?? v : '—');
import {
  ADMIN_LOCKED_EVENT,
  AdminApiError,
  adminApi,
  adminSession,
  type AdminSecurity,
  type AdminSessionStatus,
  type AdminAuditLog,
  type AdminEntry,
  type AdminFeedback,
  type AdminAnnouncement,
  type AdminNotification,
  type AdminOrg,
  type AdminOverview,
  type AdminPlan,
  type AdminUsage,
  type AdminRole,
  type AdminSetting,
  type AdminUser,
  type AdminVerification,
} from '../lib/adminApi';
import type { ProviderHealthInfo } from '../types/security';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  AlertOctagon,
  Bell,
  Building2,
  KeyRound,
  Lock,
  LogOut,
  LayoutDashboard,
  MessageSquarePlus,
  Plug,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
  Chart,
  Checklist,
  Diploma,
  Star,
  FileText,
  Globe,
  Terminal,
  type IconComponent,
} from './ui/icons';
import { RegionsTab } from './admin/RegionsTab';
import { ExperienceTab } from './admin/ExperienceTab';
import { ComplaintsTab } from './admin/ComplaintsTab';
import { DeveloperTab } from './admin/DeveloperTab';
import { StatusTab } from './admin/StatusTab';
import { OrgRequestsTab } from './admin/OrgRequestsTab';
import { RegionalPricesPanel } from './admin/RegionalPricesPanel';
import { money } from '../shared/currencies';
import { ROLE_LABEL } from '../shared/adminRoles';
import { COMPLAINT_STATUS } from '../shared/complaints';
import { LoadState, Pager, Toggle, useLoad, when } from './admin/shared';
import { printInvoice, type BillingPayment, type InvoiceResponse } from '../lib/billingApi';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  cx,
  DateInput,
  EmptyState,
  Field,
  Input,
  Notice,
  PageHeader,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Textarea,
  riskTone,
  type Tone,
} from './ui/primitives';
import { PrivateImage } from './ui/PrivateImage';
import { LOGO_BOX } from '../shared/logo';

/* ------------------------------------------------------------------ Types */

type TabId = 'overview' | 'complaints' | 'developer' | 'regions' | 'users' | 'organisations' | 'requests' | 'issuers' | 'community' | 'verifications' | 'plans' | 'billing' | 'integrations' | 'audit' | 'settings' | 'security' | 'admins' | 'support' | 'experience' | 'announcements' | 'status';

const TABS: Array<{ id: TabId; label: string; Icon: IconComponent; permission: string | null }> = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard, permission: 'analytics.read' },
  { id: 'complaints', label: 'Complaints', Icon: MessageSquarePlus, permission: 'complaints.read' },
  { id: 'developer', label: 'Developer queue', Icon: Terminal, permission: 'complaints.develop' },
  { id: 'regions', label: 'Countries', Icon: Globe, permission: 'analytics.read' },
  { id: 'users', label: 'Users', Icon: UserCheck, permission: 'users.read' },
  { id: 'organisations', label: 'Organisations', Icon: Building2, permission: 'organisations.read' },
  { id: 'requests', label: 'Organization Upgrade Requests', Icon: Diploma, permission: 'org_requests.read' },
  { id: 'issuers', label: 'Issuer profiles', Icon: Checklist, permission: 'organisations.read' },
  { id: 'community', label: 'Community reports', Icon: Users, permission: 'community.read' },
  { id: 'announcements', label: 'Announcements', Icon: Bell, permission: 'announcements.read' },
  { id: 'status', label: 'Status page', Icon: AlertOctagon, permission: 'status.manage' },
  { id: 'verifications', label: 'Verifications', Icon: ShieldCheck, permission: 'verifications.read' },
  { id: 'plans', label: 'Plans & limits', Icon: Wallet, permission: 'billing.read' },
  { id: 'billing', label: 'Billing', Icon: Chart, permission: 'billing.read' },
  { id: 'integrations', label: 'Integrations', Icon: Plug, permission: 'integrations.read' },
  { id: 'audit', label: 'Audit trail', Icon: ScrollText, permission: 'audit_logs.read' },
  { id: 'settings', label: 'Settings', Icon: Settings, permission: 'settings.read' },
  // Every admin manages their own sign-in here.
  { id: 'security', label: 'Security', Icon: Lock, permission: null },
  { id: 'admins', label: 'Admins & roles', Icon: KeyRound, permission: 'admins.manage' },
  { id: 'support', label: 'Site feedback', Icon: MessageSquarePlus, permission: 'support.read' },
  { id: 'experience', label: 'User feedback', Icon: Star, permission: 'user_feedback.read' },
];

const ROLE_SUMMARY: Record<Exclude<AdminRole, 'SUPER_ADMIN'>, string> = {
  ADMIN: 'Runs accounts and organisations: reviews upgrade requests, suspends users, answers complaints and escalates them to the Super admin.',
  SECURITY_ADMIN: 'Handles threats: decides community reports, opens report contents and manages threat providers. Sees security and privacy complaints.',
  SUPPORT_ADMIN: 'Helps users: answers complaints, escalates technical ones to the Super admin and looks up what is needed.',
  BILLING_ADMIN: 'Handles plans, subscriptions, payments and refunds. Sees payment complaints.',
};
/** What each permission lets someone do. `act` = can change something. */
const PERMISSION_INFO: Record<string, { label: string; act?: boolean }> = {
  'analytics.read': { label: 'Overview' },
  'users.read': { label: 'Users' },
  'users.update': { label: 'Give developer access', act: true },
  'users.suspend': { label: 'Suspend users', act: true },
  'users.hold': { label: 'Keep a request log for a legal matter', act: true },
  'organisations.read': { label: 'Organisations and issuer profiles' },
  'organisations.review': { label: 'Review organisations and upgrade requests', act: true },
  'organisations.approve': { label: 'Approve organisations', act: true },
  'institutions.manage': { label: 'Approve institutions', act: true },
  'verifications.read': { label: 'Verifications' },
  'verifications.read_content': { label: 'Open full report contents (logged)', act: true },
  'threats.manage': { label: 'Decide community reports', act: true },
  'integrations.read': { label: 'Integrations' },
  'integrations.manage': { label: 'Run integration checks', act: true },
  'billing.read': { label: 'Plans and billing' },
  'billing.manage': { label: 'Change plans, payments and refunds', act: true },
  'settings.read': { label: 'Settings' },
  'settings.manage': { label: 'Change settings', act: true },
  'admins.manage': { label: 'Manage admins and roles', act: true },
  'audit_logs.read': { label: 'Audit trail' },
  'support.read': { label: 'Site feedback' },
  'support.update': { label: 'Update site feedback', act: true },
  'complaints.read': { label: 'Complaints' },
  'complaints.note': { label: 'Write internal notes on complaints', act: true },
  'complaints.manage': { label: 'Answer, escalate and resolve complaints', act: true },
  'complaints.develop': { label: 'Work on escalated complaints as the developer', act: true },
  'org_requests.read': { label: 'Organization Upgrade Requests' },
  'community.read': { label: 'Community reports' },
  'user_feedback.read': { label: 'User feedback' },
  'user_feedback.manage': { label: 'Export and mark user feedback', act: true },
  'announcements.read': { label: 'Announcements' },
  'announcements.manage': { label: 'Send and remove announcements', act: true },
  'status.manage': { label: 'Post outages and planned work on the status page', act: true },
};

const ORG_TYPE_LABEL: Record<string, string> = {
  business: 'Business',
  company: 'Company',
  financial_institution: 'Financial institution',
  recruitment_agency: 'Recruitment agency',
  professional_body: 'Professional body',
  government: 'Government',
  educational_institution: 'Educational institution',
  other: 'Other',
};

const ORG_STATUS: Record<AdminOrg['verificationStatus'], { label: string; tone: Tone }> = {
  pending: { label: 'Pending review', tone: 'moderate' },
  under_review: { label: 'Under review', tone: 'brand' },
  revoked: { label: 'Revoked', tone: 'critical' },
  info_requested: { label: 'Info requested', tone: 'elevated' },
  verified: { label: 'Verified', tone: 'low' },
  rejected: { label: 'Rejected', tone: 'critical' },
  suspended: { label: 'Suspended', tone: 'high' },
};

/* ------------------------------------------------------- Shared pieces */

interface ReasonRequest {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  minLength?: number;
  /** The customer gets the reason, so what is only for staff has its own field. */
  customerSees?: boolean;
  run: (reason: string, staffNote: string) => Promise<void>;
}

/** Every sensitive action asks for a reason, which the server stores in the audit trail. */
function ReasonDialog({ request, onClose }: { request: ReasonRequest | null; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [staffNote, setStaffNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setStaffNote('');
    setError(null);
    setBusy(false);
  }, [request]);
  if (!request) return null;
  const min = request.minLength ?? 5;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await request.run(reason.trim(), staffNote.trim());
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.');
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={request.title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} block className="sm:w-auto">
            Cancel
          </Button>
          <Button
            variant={request.tone ?? 'primary'}
            onClick={submit}
            loading={busy}
            disabled={reason.trim().length < min}
            block
            className="sm:w-auto"
          >
            {request.confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {request.description && <div className="text-sm text-ink-muted leading-6">{request.description}</div>}
        <Field
          label={request.customerSees ? 'Reason, shown to the customer' : 'Reason'}
          hint={request.customerSees ? `Say clearly what happened and what they can do. At least ${min} characters.` : `Recorded in the admin audit trail. At least ${min} characters.`}
        >
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={request.customerSees ? 500 : 1000} autoFocus />
        </Field>
        {request.customerSees && (
          <Field label="Note for staff only (optional)" hint="Never sent to the customer. Put evidence, names of other people and how you found out here.">
            <Textarea rows={3} value={staffNote} onChange={(e) => setStaffNote(e.target.value)} maxLength={1000} />
          </Field>
        )}
        {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      </div>
    </Sheet>
  );
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <p className="text-[13px] text-ink-muted">{label}</p>
      <p className="text-2xl font-semibold text-ink mt-1 tabular-nums">{value}</p>
      {sub && <p className="text-xs text-ink-faint mt-1">{sub}</p>}
    </Card>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <p className="text-[13px] text-ink-muted mt-3">Nothing recorded yet.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {rows.map((r) => (
            <li key={r.label} className="text-[13px]">
              <div className="flex justify-between gap-3">
                <span className="text-ink min-w-0 truncate">{r.label}</span>
                <span className="text-ink-muted tabular-nums shrink-0">{r.value}</span>
              </div>
              <div className="h-1.5 rounded-full bg-sunken mt-1.5 overflow-hidden">
                <div className="h-full rounded-full bg-brand" style={{ width: `${(r.value / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Single-series daily bars with a hover readout and a screen-reader table. */
function TrendChart({ data }: { data: AdminOverview['trend'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.verifications));
  const total = data.reduce((s, d) => s + d.verifications, 0);
  const shown = hover !== null ? data[hover] : null;
  return (
    <Card>
      <CardHeader
        title="Verifications per day"
        description="Saved checks over the last 30 days"
        action={
          <span className="text-[13px] text-ink-muted tabular-nums">
            {shown ? `${shown.day}: ${shown.verifications} checks, ${shown.signups} sign-ups` : `${total} total`}
          </span>
        }
      />
      <div className="mt-4 h-36 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)} aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.day} className="flex-1 h-full flex items-end cursor-default" onMouseEnter={() => setHover(i)}>
            <div
              className={cx('w-full rounded-t-[4px] transition-colors', hover === i ? 'bg-brand-hover' : 'bg-brand')}
              style={{ height: d.verifications ? `${Math.max(4, (d.verifications / max) * 100)}%` : '2px', opacity: d.verifications ? 1 : 0.25 }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-ink-faint mt-2" aria-hidden="true">
        <span>{data[0]?.day}</span>
        <span>{data[data.length - 1]?.day}</span>
      </div>
      <table className="sr-only">
        <caption>Verifications and sign-ups per day</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Verifications</th>
            <th>Sign-ups</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td>
              <td>{d.verifications}</td>
              <td>{d.signups}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/* --------------------------------------------------------------- Overview */

function NotificationsPanel({ can, onOpen }: { can: (p: string) => boolean; onOpen: (tab: TabId) => void }) {
  const { data } = useLoad(() => adminApi<{ notifications: AdminNotification[] }>('/notifications'), []);
  const items = data?.notifications ?? [];
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader title={<span className="inline-flex items-center gap-2"><Bell className="size-4.5" /> Needs attention</span>} />
      <ul className="mt-3 divide-y divide-line">
        {items.map((n) => (
          <li key={n.id} className="py-3 flex items-start gap-3">
            <span
              className={cx(
                'size-8 rounded-full flex items-center justify-center shrink-0',
                n.tone === 'danger' ? 'bg-risk-critical-soft text-risk-critical-ink' : n.tone === 'warning' ? 'bg-risk-elevated-soft text-risk-elevated-ink' : 'bg-sunken text-ink-muted'
              )}
            >
              {n.tone === 'info' ? <Bell weight="bold" className="size-4" /> : <AlertTriangle weight="bold" className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">{n.title}</p>
              <p className="text-[13px] text-ink-muted wrap-anywhere">{n.detail}</p>
            </div>
            {TABS.some((t) => t.id === n.tab && (t.permission === null || can(t.permission))) && (
              <Button size="sm" variant="ghost" onClick={() => onOpen(n.tab as TabId)} className="shrink-0">
                Open
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function OverviewTab({ can, onOpen }: { can: (p: string) => boolean; onOpen: (tab: TabId) => void }) {
  const { data, error, loading, reload } = useLoad(() => adminApi<AdminOverview>('/overview'), []);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  const entries = (m: Record<string, number>, labels?: Record<string, string>) =>
    Object.entries(m)
      .map(([k, v]) => ({ label: labels?.[k] ?? k, value: v }))
      .sort((a, b) => b.value - a.value);
  const verifTotal = Object.values(data.verifications.byType).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-4">
      <NotificationsPanel can={can} onOpen={onOpen} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Users" value={data.users.total} sub={`${data.users.new_7d} new in 7 days`} />
        <Stat label="Active (30 days)" value={data.users.active_30d} sub={`${data.users.suspended} suspended`} />
        <Stat label="Verifications" value={verifTotal} sub={`${data.verifications.highRisk} high risk`} />
        <Stat label="Awaiting review" value={data.organisations.awaitingReview} sub="Organisations" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Active organisations (30 days)" value={data.growth.active_orgs_30d} sub={`${data.growth.new_orgs_30d} new in 30 days`} />
        <Stat label="Developer accounts" value={data.growth.developers} sub={`${data.growth.new_developers_30d} new in 30 days`} />
        <Stat label="Accounts with an API key" value={data.growth.accounts_with_key} />
        <Stat label="Accounts using the live API (30 days)" value={data.growth.accounts_calling_30d} sub="At least one answered request" />
      </div>
      <TrendChart data={data.trend} />
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
        <Breakdown title="Verifications by type" rows={entries(data.verifications.byType, { document: 'Documents', qr: 'QR codes', url: 'Links' })} />
        <Breakdown title="Verifications by result" rows={entries(data.verifications.byStatus)} />
        <Breakdown
          title="Organisations by status"
          rows={entries(data.organisations.byStatus, Object.fromEntries(Object.entries(ORG_STATUS).map(([k, v]) => [k, v.label])))}
        />
        <Breakdown title="Organisations by type" rows={entries(data.organisations.byType, ORG_TYPE_LABEL)} />
        <Card>
          <CardHeader title="Developer API" />
          <dl className="mt-3 text-[13px] space-y-2">
            <div className="flex justify-between gap-3"><dt className="text-ink-muted">Active keys</dt><dd className="tabular-nums">{data.apiKeys.active}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-muted">Requests served</dt><dd className="tabular-nums">{data.apiKeys.usage}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-muted">Support items (new / total)</dt><dd className="tabular-nums">{data.feedback.new} / {data.feedback.total}</dd></div>
          </dl>
        </Card>
        {can('billing.read') && <BillingSummaryCard />}
      </div>
      <p className="text-xs text-ink-faint">Live data, generated {when(data.generatedAt)}.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ Users */

function UsersTab({ can, currentUid, ask }: { can: (p: string) => boolean; currentUid: string; ask: (r: ReasonRequest) => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'suspended'>('all');
  const [accountType, setAccountType] = useState<'all' | 'personal' | 'developer' | 'business' | 'institution'>('all');
  const [onboarding, setOnboarding] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi<{ users: AdminUser[]; total: number; limit: number; offset: number }>(
        `/users?limit=25&offset=${offset}${query ? `&q=${encodeURIComponent(query)}` : ''}${status !== 'all' ? `&status=${status}` : ''}` +
          `${accountType !== 'all' ? `&accountType=${accountType}` : ''}${onboarding !== 'all' ? `&onboarding=${onboarding}` : ''}`
      ),
    [query, status, accountType, onboarding, offset]
  );

  const suspend = (u: AdminUser) =>
    ask({
      title: `Suspend ${u.email}?`,
      description: 'They are signed out everywhere and every request they make is refused until reactivated. We tell them by email, with your reason.',
      confirmLabel: 'Suspend account',
      tone: 'danger',
      customerSees: true,
      run: async (reason, staffNote) => {
        await adminApi(`/users/${u.id}/suspend`, { method: 'POST', body: { reason, staffNote } });
        reload();
      },
    });
  const reactivate = (u: AdminUser) =>
    ask({
      title: `Reactivate ${u.email}?`,
      confirmLabel: 'Reactivate',
      run: async (reason) => {
        await adminApi(`/users/${u.id}/reactivate`, { method: 'POST', body: { reason } });
        reload();
      },
    });

  const actions = (u: AdminUser) =>
    can('users.suspend') && u.id !== currentUid && u.adminRole !== 'SUPER_ADMIN' ? (
      u.status === 'suspended' ? (
        <Button size="sm" onClick={() => reactivate(u)}>Reactivate</Button>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => suspend(u)}>Suspend</Button>
      )
    ) : null;

  return (
    <Card>
      <form
        className="flex flex-col sm:flex-row gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setQuery(q.trim());
        }}
      >
        <div className="flex-1 min-w-0">
          <Input leadingIcon={Search} placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        </div>
        <Select
          value={status}
          onChange={(e) => {
            setOffset(0);
            setStatus(e.target.value as typeof status);
          }}
          aria-label="Filter by status"
          className="sm:w-40"
        >
          <option value="all">All accounts</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </Select>
        <Select
          value={accountType}
          onChange={(e) => {
            setOffset(0);
            setAccountType(e.target.value as typeof accountType);
          }}
          aria-label="Filter by account type"
          className="sm:w-40"
        >
          <option value="all">Any type</option>
          <option value="personal">Personal</option>
          <option value="developer">Developer</option>
          <option value="business">Business</option>
          <option value="institution">Institution</option>
        </Select>
        <Select
          value={onboarding}
          onChange={(e) => {
            setOffset(0);
            setOnboarding(e.target.value as typeof onboarding);
          }}
          aria-label="Filter by onboarding"
          className="sm:w-44"
        >
          <option value="all">Any setup state</option>
          <option value="complete">Setup complete</option>
          <option value="incomplete">Setup incomplete</option>
        </Select>
        <Button type="submit" variant="primary">Search</Button>
      </form>

      <div className="mt-4">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.users.length === 0 ? (
          <EmptyState icon={UserCheck} title="No users found" description="Try a different search or filter." />
        ) : (
          <>
            <ul className="md:hidden divide-y divide-line">
              {data.users.map((u) => (
                <li key={u.id} className="py-3 flex items-start gap-3">
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setDetailId(u.id)}>
                    <p className="text-sm font-medium text-ink truncate">{u.displayName}</p>
                    <p className="text-[13px] text-ink-muted truncate">{u.email}</p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      <UserBadges u={u} />
                    </div>
                  </button>
                  {actions(u)}
                </li>
              ))}
            </ul>
            <div className="hidden md:block relative overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-start text-ink-muted border-b border-line">
                    <th className="py-2.5 pe-3 font-medium">User</th>
                    <th className="py-2.5 pe-3 font-medium">Status</th>
                    <th className="py-2.5 pe-3 font-medium">Checks</th>
                    <th className="py-2.5 pe-3 font-medium">Joined</th>
                    <th className="py-2.5 pe-3 font-medium">Last seen</th>
                    <th className="py-2.5 font-medium text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pe-3 max-w-[280px]">
                        <button type="button" className="text-start min-w-0" onClick={() => setDetailId(u.id)}>
                          <p className="font-medium text-ink truncate hover:underline">{u.displayName}</p>
                          <p className="text-ink-muted truncate">{u.email}</p>
                        </button>
                      </td>
                      <td className="py-3 pe-3"><div className="flex flex-wrap gap-1.5"><UserBadges u={u} /></div></td>
                      <td className="py-3 pe-3 tabular-nums">{u.verificationCount ?? 0}</td>
                      <td className="py-3 pe-3 whitespace-nowrap text-ink-muted">{when(u.createdAtIso)}</td>
                      <td className="py-3 pe-3 whitespace-nowrap text-ink-muted">{when(u.lastSeenAtIso)}</td>
                      <td className="py-3 text-end">{actions(u)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
          </>
        )}
      </div>
      <UserDetailSheet id={detailId} can={can} currentUid={currentUid} ask={ask} onClose={() => setDetailId(null)} onChanged={reload} />
    </Card>
  );
}

const ACCOUNT_TYPE_LABEL: Record<NonNullable<AdminUser['accountType']>, string> = {
  personal: 'Personal',
  developer: 'Developer',
  business: 'Business',
  institution: 'Institution',
};

function UserBadges({ u }: { u: AdminUser }) {
  return (
    <>
      {u.status === 'suspended' ? <Badge tone="critical">Suspended</Badge> : <Badge tone="low">Active</Badge>}
      {u.adminRole && <Badge tone="brand" icon={Shield}>{ROLE_LABEL[u.adminRole]}</Badge>}
      {u.accountType && <Badge>{ACCOUNT_TYPE_LABEL[u.accountType]}</Badge>}
      {!u.adminRole && !u.onboardingCompletedAtIso && <Badge tone="elevated">Setup incomplete</Badge>}
      {u.developerEnabled && u.accountType !== 'developer' && <Badge>Developer tools</Badge>}
    </>
  );
}

interface UserDetail {
  user: AdminUser;
  organisations: Array<{ id: string; name: string; verificationStatus: AdminOrg['verificationStatus']; memberRole: string }>;
  recentVerifications: Array<{ id: string; referenceId: string; type: string; verificationStatus: string; riskScore: number; createdAtIso: string | null }>;
  activeApiKeys: number; apiSuspended: boolean; legalHoldAtIso: string | null;
  usage: AdminUsage;
  emails: Array<{ kind: string; subject: string; status: 'sending' | 'sent' | 'failed' | 'skipped'; error: string | null; attempts: number; updatedAtIso: string | null }>;
  developerIdentity: { status: IdentityStatus; accounts: Array<{ provider: IdentityProvider; username: string; profileUrl: string | null; verifiedAtIso: string }> };
  developerProfile: {
    developerType: string;
    primaryRole: string;
    primaryTechnology: string;
    intents: string[];
    projectName: string | null;
    websiteUrl: string | null;
    repositoryUrl: string | null;
    expectedUsage: string;
  } | null;
  sessions: { active: number; lastLoginIso: string | null } | null;
  /** The rest is null when this administrator's role may not see it. */
  subscription: Array<{ id: string; planName: string; audience: AdminPlan['audience']; status: AdminSubscription['status']; interval: 'monthly' | 'yearly'; provider: string; currentPeriodEndIso: string | null; cancelAtPeriodEnd: boolean; suspendedReason: string | null }> | null;
  payments: Array<{ id: string; reference: string; provider: string; status: BillingPayment['status']; totalKobo: number; refundedKobo: number; currency: string; createdAtIso: string | null }> | null;
  complaints: Array<{ id: string; reference: string; subject: string; category: string; status: string; createdAtIso: string | null }> | null;
  staffActions: Array<{ id: string; action: string; actorEmail: string; reason: string | null; staffNote: string | null; result: string; createdAtIso: string | null }> | null;
  activity: Array<{ id: string; action: string; details: string; createdAtIso: string | null }> | null;
}

function UserDetailSheet({
  id,
  can,
  currentUid,
  ask,
  onClose,
  onChanged,
}: {
  id: string | null;
  can: (p: string) => boolean;
  currentUid: string;
  ask: (r: ReasonRequest) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<string>('');
  const load = useCallback(() => {
    if (!id) return;
    setDetail(null);
    setError(null);
    adminApi<UserDetail>(`/users/${id}`)
      .then((d) => {
        setDetail(d);
        setRole(d.user.adminRole ?? '');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load user.'));
  }, [id]);
  useEffect(load, [load]);
  if (!id) return null;
  const u = detail?.user;
  const self = id === currentUid;
  return (
    <Sheet open onClose={onClose} title={u?.displayName ?? 'User'} description={u?.email} size="lg">
      {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
      {!detail && !error && <Skeleton className="h-40" />}
      {detail && u && (
        <div className="space-y-5 text-[13px]">
          <div className="flex flex-wrap gap-1.5"><UserBadges u={u} /></div>
          {u.suspendedReason && <Notice tone="elevated" icon={AlertTriangle}>Suspended: {u.suspendedReason}</Notice>}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            <Row k="User ID" v={<code className="wrap-anywhere">{u.id}</code>} />
            <Row k="Joined" v={when(u.createdAtIso)} />
            <Row k="Last seen" v={when(u.lastSeenAtIso)} />
            <Row k="Last sign-in" v={detail.sessions ? when(detail.sessions.lastLoginIso) : 'Unavailable'} />
            <Row k="Active sessions" v={detail.sessions ? detail.sessions.active : 'Unavailable'} />
            <Row k="Plan" v={detail.usage.planName} />
            <Row k="Checks this month" v={usageLabel(detail.usage, u.adminRole !== null)} />
            <Row k="Active API keys" v={detail.activeApiKeys} />
            <Row k="Developer tools" v={u.developerEnabled ? 'On' : 'Off'} />
            <Row k="Developer identity" v={detail.developerIdentity.accounts.length ? detail.developerIdentity.accounts.map((a) => `${a.provider === 'github' ? 'GitHub' : 'GitLab'} @${a.username}`).join(', ') : 'Not connected'} />
            {detail.developerIdentity.status !== 'not_started' && <Row k="Identity status" v={IDENTITY_STATUS[detail.developerIdentity.status].label} />}
            <Row k="API access" v={detail.apiSuspended ? 'Suspended' : 'Allowed'} />
            <Row k="Name" v={[u.firstName, u.lastName].filter(Boolean).join(' ') || '—'} />
            <Row k="Location" v={[u.region, u.country].filter(Boolean).join(', ') || '—'} />
            <Row k="Phone" v={u.phone ? `${u.phone}${u.phoneSource === 'google' ? ' (from Google)' : ' (entered by user)'}` : '—'} />
            <Row k="Setup completed" v={u.adminRole === 'SUPER_ADMIN' || u.adminRole === 'ADMIN' ? 'Not required (administrator)' : when(u.onboardingCompletedAtIso)} />
          </dl>
          {detail.subscription && (
            <div>
              <p className="font-medium text-ink mb-2">Subscription</p>
              {detail.subscription.length === 0 && <p className="text-ink-muted">Never subscribed.</p>}
              {detail.subscription.map((s) => (
                <div key={s.id} className="flex justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block">{s.planName} · {s.interval === 'yearly' ? 'Yearly' : 'Monthly'}</span>
                    <span className="block text-xs text-ink-faint">{s.cancelAtPeriodEnd ? 'Ends' : 'Paid until'} {when(s.currentPeriodEndIso)}</span>
                    {s.suspendedReason && <span className="block text-xs text-ink-faint wrap-anywhere">{s.suspendedReason}</span>}
                  </span>
                  <Badge tone={SUB_STATUS[s.status].tone}>{SUB_STATUS[s.status].label}</Badge>
                </div>
              ))}
            </div>
          )}
          {detail.payments && detail.payments.length > 0 && (
            <div>
              <p className="font-medium text-ink mb-2">Latest payments</p>
              <ul className="space-y-1.5">
                {detail.payments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block tabular-nums">{money(p.totalKobo, p.currency)}{p.refundedKobo > 0 && ` · ${money(p.refundedKobo, p.currency)} refunded`}</span>
                      <span className="block text-xs text-ink-faint wrap-anywhere">{p.reference} · {when(p.createdAtIso)}</span>
                    </span>
                    <Badge tone={PAY_STATUS[p.status].tone}>{PAY_STATUS[p.status].label}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {detail.complaints && (
            <div>
              <p className="font-medium text-ink mb-2">Complaints</p>
              {detail.complaints.length === 0 ? (
                <p className="text-ink-muted">None.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.complaints.map((x) => {
                    const st = COMPLAINT_STATUS[x.status as keyof typeof COMPLAINT_STATUS];
                    return (
                      <li key={x.id} className="flex justify-between gap-3">
                        <span className="min-w-0">
                          <a href={`#/admin/complaints/${x.id}`} className="block truncate text-brand hover:underline">{x.subject}</a>
                          <span className="block text-xs text-ink-faint">{x.reference} · {when(x.createdAtIso)}</span>
                        </span>
                        <Badge tone={st?.tone ?? 'neutral'}>{st?.label ?? x.status}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {detail.staffActions && (
            <div>
              <p className="font-medium text-ink mb-2">What staff did on this account</p>
              {detail.staffActions.length === 0 ? (
                <p className="text-ink-muted">Nothing.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.staffActions.map((a) => (
                    <li key={a.id}>
                      <span className="block">{humanizeCode(a.action)}{a.result !== 'success' && <> <Badge tone="elevated">{humanizeCode(a.result)}</Badge></>}</span>
                      <span className="block text-xs text-ink-faint wrap-anywhere">{a.actorEmail} · {when(a.createdAtIso)}{a.reason && ` · ${a.reason}`}</span>
                      {a.staffNote && <span className="block text-xs text-ink-faint wrap-anywhere">Staff only: {a.staffNote}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {detail.activity && detail.activity.length > 0 && (
            <div>
              <p className="font-medium text-ink mb-2">What this person did</p>
              <ul className="space-y-1.5">
                {detail.activity.map((a) => (
                  <li key={a.id}>
                    <span className="block wrap-anywhere">{a.details || humanizeCode(a.action)}</span>
                    <span className="block text-xs text-ink-faint">{when(a.createdAtIso)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="font-medium text-ink mb-2">Emails</p>
            {detail.emails.length === 0 ? (
              <p className="text-ink-muted">None sent.</p>
            ) : (
              <ul className="space-y-1.5">
                {detail.emails.map((e, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate">{e.subject}</span>
                      {e.error && <span className="block text-xs text-ink-faint wrap-anywhere">{e.error}</span>}
                    </span>
                    <Badge tone={e.status === 'sent' ? 'low' : e.status === 'failed' ? 'critical' : e.status === 'skipped' ? 'elevated' : 'neutral'}>
                      {e.status === 'sent' ? 'Sent' : e.status === 'failed' ? 'Failed' : e.status === 'skipped' ? 'Not sent' : 'Sending'}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {detail.developerProfile && (
            <div>
              <p className="font-medium text-ink mb-2">Developer profile</p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                <Row k="Type" v={optLabel(DEVELOPER_TYPES, detail.developerProfile.developerType)} />
                <Row k="Role" v={optLabel(DEVELOPER_ROLES, detail.developerProfile.primaryRole)} />
                <Row k="Technology" v={optLabel(TECHNOLOGIES, detail.developerProfile.primaryTechnology)} />
                <Row k="Expected usage" v={optLabel(EXPECTED_USAGE, detail.developerProfile.expectedUsage)} />
                <Row k="Use" v={detail.developerProfile.intents.map((i) => optLabel(DEVELOPER_INTENTS, i)).join(', ')} />
                <Row k="Project" v={detail.developerProfile.projectName ?? '—'} />
                <Row k="Website" v={<span className="wrap-anywhere">{detail.developerProfile.websiteUrl ?? '—'}</span>} />
                <Row k="Repository" v={<span className="wrap-anywhere">{detail.developerProfile.repositoryUrl ?? '—'}</span>} />
              </dl>
            </div>
          )}
          <div>
            <p className="font-medium text-ink mb-2">Organisations</p>
            {detail.organisations.length === 0 ? (
              <p className="text-ink-muted">None.</p>
            ) : (
              <ul className="space-y-1.5">
                {detail.organisations.map((o) => (
                  <li key={o.id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{o.name} <span className="text-ink-faint">({o.memberRole})</span></span>
                    <Badge tone={ORG_STATUS[o.verificationStatus]?.tone ?? 'neutral'}>{ORG_STATUS[o.verificationStatus]?.label ?? o.verificationStatus}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="font-medium text-ink mb-2">Recent verifications</p>
            {detail.recentVerifications.length === 0 ? (
              <p className="text-ink-muted">None saved.</p>
            ) : (
              <ul className="space-y-1.5">
                {detail.recentVerifications.map((v) => (
                  <li key={v.id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate font-mono text-xs">{v.referenceId}</span>
                    <Badge tone={riskTone(v.riskScore)}>{v.verificationStatus}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!self && (
            <div className="border-t border-line pt-4 space-y-3">
              {can('users.suspend') && u.adminRole !== 'SUPER_ADMIN' && (
                <Button
                  size="sm"
                  icon={RefreshCw}
                  onClick={() =>
                    ask({
                      title: 'Sign this user out everywhere?',
                      description: 'Their current sessions end. They can sign in again unless suspended.',
                      confirmLabel: 'Revoke sessions',
                      run: async (reason) => {
                        await adminApi(`/users/${u.id}/sessions/revoke`, { method: 'POST', body: { reason } });
                        load();
                      },
                    })
                  }
                >
                  Revoke sessions
                </Button>
              )}
              {can('users.update') && (
                <Button
                  size="sm"
                  icon={Plug}
                  onClick={() =>
                    ask({
                      title: u.developerEnabled ? `Turn off developer tools for ${u.email}?` : `Turn on developer tools for ${u.email}?`,
                      description: u.developerEnabled
                        ? 'Their API keys stop working and the Developers page disappears. Keys and webhooks are kept.'
                        : 'They get the Developers page and can create API keys within their plan.',
                      confirmLabel: u.developerEnabled ? 'Turn off' : 'Turn on',
                      tone: u.developerEnabled ? 'danger' : 'primary',
                      run: async (reason) => {
                        await adminApi(`/users/${u.id}/developer`, { method: 'POST', body: { enabled: !u.developerEnabled, reason } });
                        load();
                        onChanged();
                      },
                    })
                  }
                >
                  {u.developerEnabled ? 'Turn off developer tools' : 'Turn on developer tools'}
                </Button>
              )}
              {can('users.suspend') && detail.developerIdentity.status === 'verified' && (
                <Button
                  size="sm"
                  icon={UserCheck}
                  onClick={() =>
                    ask({
                      title: `Ask ${u.email} to verify again?`,
                      description: 'Their API keys are refused until they connect GitHub or GitLab again. They are told.',
                      confirmLabel: 'Ask to verify again',
                      tone: 'danger',
                      run: async (reason) => {
                        await adminApi(`/users/${u.id}/developer-identity`, { method: 'POST', body: { reason } });
                        load();
                        onChanged();
                      },
                    })
                  }
                >
                  Ask to verify identity again
                </Button>
              )}
              {can('users.suspend') && u.adminRole !== 'SUPER_ADMIN' && (u.developerEnabled || detail.apiSuspended) && (
                <Button
                  size="sm"
                  icon={Plug}
                  onClick={() =>
                    ask({
                      title: detail.apiSuspended ? `Restore API access for ${u.email}?` : `Suspend API access for ${u.email}?`,
                      description: detail.apiSuspended
                        ? 'Their API keys work again at once. They are told.'
                        : 'Their API keys are refused at once and they cannot switch this back on. The rest of the account keeps working. They are told the reason.',
                      confirmLabel: detail.apiSuspended ? 'Restore' : 'Suspend',
                      tone: detail.apiSuspended ? 'primary' : 'danger',
                      customerSees: !detail.apiSuspended,
                      run: async (reason, staffNote) => {
                        await adminApi(`/users/${u.id}/api-access`, { method: 'POST', body: { suspended: !detail.apiSuspended, reason, staffNote } });
                        load();
                        onChanged();
                      },
                    })
                  }
                >
                  {detail.apiSuspended ? 'Restore API access' : 'Suspend API access'}
                </Button>
              )}
              {can('users.hold') && (
                <div className="space-y-2">
                  {detail.legalHoldAtIso && <Notice tone="neutral" icon={AlertCircle}>Their API request log is kept for a legal matter since {when(detail.legalHoldAtIso)}.</Notice>}
                  <Button
                    size="sm"
                    onClick={() =>
                      ask({
                        title: detail.legalHoldAtIso ? 'Stop keeping the API request log?' : 'Keep the API request log for a legal matter?',
                        description: detail.legalHoldAtIso
                          ? 'The usual rules apply again: entries older than 13 months are deleted within the hour. If the account was deleted, its whole log goes now.'
                          : 'The log is then kept after 13 months, and even if they delete their account. Nothing else is kept longer. They are not told. Use this only when a law, a court or a dispute requires it.',
                        confirmLabel: detail.legalHoldAtIso ? 'Stop keeping it' : 'Keep the log',
                        tone: detail.legalHoldAtIso ? 'danger' : 'primary',
                        run: async (reason) => {
                          await adminApi(`/users/${u.id}/legal-hold`, { method: 'POST', body: { hold: !detail.legalHoldAtIso, reason } });
                          load();
                        },
                      })
                    }
                  >
                    {detail.legalHoldAtIso ? 'Stop keeping the request log' : 'Keep the request log'}
                  </Button>
                </div>
              )}
              {can('billing.manage') && <UserPlanControl userId={u.id} email={u.email} current={detail.usage.planId} ask={ask} onSaved={load} />}
              {can('admins.manage') && u.adminRole !== 'SUPER_ADMIN' && (
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                  <div className="flex-1">
                    <Field label="Admin role" hint={role && role !== 'SUPER_ADMIN' ? ROLE_SUMMARY[role as keyof typeof ROLE_SUMMARY] : 'The Super admin role can only be granted by the platform owner.'}>
                      <Select value={role} onChange={(e) => setRole(e.target.value)}>
                        <option value="">No admin role</option>
                        {(['ADMIN', 'SECURITY_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'] as AdminRole[]).map((r) => (
                          <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <Button
                    variant="primary"
                    disabled={role === (u.adminRole ?? '')}
                    onClick={() =>
                      ask({
                        title: role ? `Make ${u.email} ${ROLE_LABEL[role as AdminRole]}?` : `Remove ${u.email}'s admin role?`,
                        confirmLabel: role ? 'Save role' : 'Remove role',
                        tone: role ? 'primary' : 'danger',
                        run: async (reason) => {
                          if (role) await adminApi(`/admins/${u.id}`, { method: 'PUT', body: { role, reason } });
                          else await adminApi(`/admins/${u.id}`, { method: 'DELETE', body: { reason } });
                          load();
                          onChanged();
                        },
                      })
                    }
                  >
                    Save role
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 min-w-0">
      <dt className="text-ink-muted shrink-0">{k}</dt>
      <dd className="text-ink text-end min-w-0">{v}</dd>
    </div>
  );
}

/* ---------------------------------------------------------- Organisations */

const ORG_FILTERS = [
  { value: 'queue', label: 'Review queue' },
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'all', label: 'All' },
] as const;

function OrganisationsTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [filter, setFilter] = useState<(typeof ORG_FILTERS)[number]['value']>('queue');
  const [category, setCategory] = useState<'all' | 'business' | 'institution'>('all');
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useLoad(async () => {
    const cat = category !== 'all' ? `&category=${category}` : '';
    if (filter === 'queue') {
      const [p, u, i, s, l] = await Promise.all([
        adminApi<{ organizations: AdminOrg[]; total: number }>(`/organizations?status=pending&limit=100${cat}`),
        adminApi<{ organizations: AdminOrg[]; total: number }>(`/organizations?status=under_review&limit=100${cat}`),
        adminApi<{ organizations: AdminOrg[]; total: number }>(`/organizations?status=info_requested&limit=100${cat}`),
        adminApi<{ organizations: AdminOrg[]; total: number }>(`/organizations?reinstatement=1&limit=100${cat}`),
        adminApi<{ organizations: AdminOrg[]; total: number }>(`/organizations?logo=1&limit=100${cat}`),
      ]);
      const all = [...p.organizations, ...u.organizations, ...i.organizations, ...s.organizations, ...l.organizations];
      return { organizations: all, total: all.length, limit: 200, offset: 0 };
    }
    return adminApi<{ organizations: AdminOrg[]; total: number; limit: number; offset: number }>(
      `/organizations?limit=25&offset=${offset}${filter !== 'all' ? `&status=${filter}` : ''}${cat}`
    );
  }, [filter, category, offset]);

  const decide = (o: AdminOrg, decision: string, label: string, tone: 'primary' | 'danger' = 'primary') =>
    ask({
      title: `${label}: ${o.name}`,
      description:
        decision === 'approve'
          ? 'Approved organisations can confirm documents against their hash registry (VERIFIED results).'
          : decision === 'suspend'
          ? 'Their records stop confirming documents until reactivated.'
          : undefined,
      confirmLabel: label,
      tone,
      customerSees: true,
      run: async (reason, staffNote) => {
        await adminApi(`/organizations/${o.id}/review`, { method: 'POST', body: { decision, reason, staffNote, updatedAtIso: o.updatedAtIso } });
        reload();
      },
    });

  const decideLogo = (o: AdminOrg, decision: 'approve' | 'refuse' | 'take_down', label: string) =>
    ask({
      title: `${label}: ${o.name}`,
      description: decision === 'approve' ? 'Check that the logo belongs to this organisation and does not look like somebody else’s. Everyone can see it afterwards.' : undefined,
      confirmLabel: label,
      tone: decision === 'approve' ? 'primary' : 'danger',
      customerSees: true,
      run: async (reason, staffNote) => {
        await adminApi(`/organizations/${o.id}/logo`, { method: 'POST', body: { decision, logoId: decision === 'take_down' ? o.logoId : o.logoWaitingId, reason, staffNote } });
        reload();
      },
    });

  const actionsFor = (o: AdminOrg) => {
    const approveOk =
      can('organisations.approve') && ((o.orgType !== 'educational_institution' && o.accountCategory !== 'institution') || can('institutions.manage'));
    const out: ReactNode[] = [];
    if (['pending', 'info_requested'].includes(o.verificationStatus) && can('organisations.review'))
      out.push(<Button key="sr" size="sm" onClick={() => decide(o, 'start_review', 'Start review')}>Start review</Button>);
    if (['pending', 'under_review', 'info_requested', 'rejected'].includes(o.verificationStatus) && approveOk)
      out.push(<Button key="a" size="sm" variant="primary" onClick={() => decide(o, 'approve', 'Approve')}>Approve</Button>);
    if (['pending', 'under_review'].includes(o.verificationStatus) && can('organisations.review'))
      out.push(<Button key="i" size="sm" onClick={() => decide(o, 'request_info', 'Request info')}>Request info</Button>);
    if (['pending', 'under_review', 'info_requested'].includes(o.verificationStatus) && can('organisations.review'))
      out.push(<Button key="r" size="sm" variant="ghost" onClick={() => decide(o, 'reject', 'Reject', 'danger')}>Reject</Button>);
    if (o.verificationStatus === 'verified' && can('organisations.approve'))
      out.push(<Button key="s" size="sm" variant="ghost" onClick={() => decide(o, 'suspend', 'Suspend', 'danger')}>Suspend</Button>);
    if (o.verificationStatus === 'suspended' && can('organisations.approve'))
      out.push(<Button key="re" size="sm" onClick={() => decide(o, 'reactivate', 'Reactivate')}>Reactivate</Button>);
    if (o.reinstatementRequestedAtIso && can('organisations.approve'))
      out.push(<Button key="ks" size="sm" variant="ghost" onClick={() => decide(o, 'keep_suspended', 'Keep suspended', 'danger')}>Keep suspended</Button>);
    if (['verified', 'suspended'].includes(o.verificationStatus) && can('organisations.approve'))
      out.push(<Button key="rv" size="sm" variant="ghost" onClick={() => decide(o, 'revoke', 'Revoke issuer approval', 'danger')}>Revoke</Button>);
    return out;
  };

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Organisation filter"
        value={filter}
        onChange={(v) => {
          setOffset(0);
          setFilter(v);
        }}
        options={ORG_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
      />
      <SegmentedControl
        label="Organisation category"
        value={category}
        onChange={(v) => {
          setOffset(0);
          setCategory(v);
        }}
        options={[
          { value: 'all', label: 'Businesses and institutions' },
          { value: 'business', label: 'Businesses' },
          { value: 'institution', label: 'Institutions' },
        ]}
      />
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.organizations.length === 0 ? (
        <Card>
          <EmptyState icon={Building2} title={filter === 'queue' ? 'Review queue is empty' : 'No organisations'} description="New organisations appear here for review." />
        </Card>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            {data.organizations.map((o) => (
              <Card key={o.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-ink wrap-anywhere">{o.name}</p>
                    <p className="text-[13px] text-ink-muted wrap-anywhere">{o.officialDomain}</p>
                  </div>
                  <Badge tone={ORG_STATUS[o.verificationStatus].tone}>{ORG_STATUS[o.verificationStatus].label}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge>{o.accountCategory === 'institution' ? 'Institution' : 'Business'}</Badge>
                  {o.reinstatementRequestedAtIso && <Badge tone="elevated">Asks to lift the suspension</Badge>}
                </div>
                <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[13px]">
                  <Row k="Type" v={o.legalForm ? optLabel(LEGAL_FORMS, o.legalForm) : ORG_TYPE_LABEL[o.orgType] ?? o.orgType} />
                  <Row k="Registration" v={<span className="wrap-anywhere">{o.registrationNumber ?? (o.registrationScheme === 'none' ? 'Not registered' : '—')}</span>} />
                  <Row k="Location" v={<span className="wrap-anywhere">{[o.region, o.country].filter(Boolean).join(', ') || '—'}</span>} />
                  <Row k="Sector" v={<span className="wrap-anywhere">{o.sector}</span>} />
                  <Row k="Owner" v={<span className="wrap-anywhere">{o.ownerEmail ?? '—'}</span>} />
                  <Row k="Contact" v={<span className="wrap-anywhere">{o.contactEmail ?? '—'}</span>} />
                  <Row k="Website" v={<span className="wrap-anywhere">{o.website ?? '—'}</span>} />
                  <Row k="Controls the official domain" v={o.websiteProvedAtIso ? `Proved ${when(o.websiteProvedAtIso)}` : 'Not proved'} />
                  {o.description && <Row k="In their own words" v={<span className="wrap-anywhere">{o.description}</span>} />}
                  <Row k="Members / records" v={`${o.memberCount} / ${o.recordCount}`} />
                  <Row k="Submitted" v={when(o.createdAtIso)} />
                  <Row k="Reviewed" v={when(o.reviewedAtIso)} />
                </dl>
                {o.reviewReason && <p className="mt-3 text-[13px] text-ink-muted wrap-anywhere">Last decision: {o.reviewReason}</p>}
                {(o.logoId || o.logoWaitingId) && (
                  <ul className="mt-4 space-y-3">
                    {o.logoWaitingId && (
                      <li className="flex flex-wrap items-center gap-3">
                        <PrivateImage asAdmin path={`/api/admin/organizations/${o.id}/logo/waiting?v=${o.logoWaitingId}`} alt={`New logo of ${o.name}`} className={LOGO_BOX} />
                        <Badge tone="elevated">New logo to review</Badge>
                        {can('organisations.approve') && o.verificationStatus === 'verified' && (
                          <>
                            <Button size="sm" onClick={() => decideLogo(o, 'approve', 'Approve logo')}>Approve logo</Button>
                            <Button size="sm" variant="ghost" onClick={() => decideLogo(o, 'refuse', 'Refuse logo')}>Refuse logo</Button>
                          </>
                        )}
                      </li>
                    )}
                    {o.logoId && (
                      <li className="flex flex-wrap items-center gap-3">
                        <PrivateImage asAdmin path={`/api/admin/organizations/${o.id}/logo/live?v=${o.logoId}`} alt={`Logo of ${o.name}`} className={LOGO_BOX} />
                        <Badge>Logo on the public page</Badge>
                        {can('organisations.approve') && <Button size="sm" variant="ghost" onClick={() => decideLogo(o, 'take_down', 'Take logo down')}>Take logo down</Button>}
                      </li>
                    )}
                  </ul>
                )}
                <OrgApplication org={o} />
                {actionsFor(o).length > 0 && <div className="mt-4 flex flex-wrap gap-2">{actionsFor(o)}</div>}
              </Card>
            ))}
          </div>
          <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------- Issuer profiles */

const PROFILE_FILTERS = [
  { value: 'submitted', label: 'Awaiting review' },
  { value: 'approved', label: 'Live' },
  { value: 'rejected', label: 'Changes requested' },
  { value: 'suspended', label: 'Suspended' },
  { value: '', label: 'All' },
] as const;

const RULE_KIND_LABEL: Record<string, string> = {
  field_pattern: 'Field format',
  value_in_list: 'Accepted values',
  text_present: 'Required wording',
  signed_qr_required: 'Signed QR required',
};

function IssuerProfilesTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [filter, setFilter] = useState<(typeof PROFILE_FILTERS)[number]['value']>('submitted');
  const { data, error, loading, reload } = useLoad(() => adminIssuerApi.list(filter || undefined), [filter]);
  const decide = (p: AdminIssuerProfile, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', label: string, tone: 'primary' | 'danger' = 'primary') =>
    ask({
      title: `${label}: ${p.organizationName} · ${p.name}`,
      description:
        decision === 'approve'
          ? 'The current definition becomes the live version used when documents claim to come from this issuer. Later edits need a new review.'
          : decision === 'suspend'
          ? 'Documents stop being checked against this profile until it is reinstated.'
          : undefined,
      confirmLabel: label,
      tone,
      customerSees: true,
      run: async (reason, staffNote) => {
        await adminIssuerApi.review(p.id, decision, reason, p.updatedAtIso, staffNote);
        reload();
      },
    });
  return (
    <div className="space-y-4">
      <SegmentedControl label="Profile filter" value={filter} onChange={setFilter} options={PROFILE_FILTERS.map((f) => ({ value: f.value, label: f.label }))} />
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.profiles.length === 0 ? (
        <Card>
          <EmptyState icon={Checklist} title="Nothing here" description="Organisations submit verification profiles from their portal. They appear here for review." />
        </Card>
      ) : (
        <div className="space-y-3">
          {data.profiles.map((p) => {
            // An unsent draft is the organisation's own business: show what is live.
            const shown = p.status === 'draft' && p.approvedDefinition ? p.approvedDefinition : p.definition;
            return (
            <Card key={p.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">{p.organizationName} · {p.name}</p>
                  <p className="text-[13px] text-ink-muted">
                    {p.documentCategory} · organisation {p.organizationStatus.replace('_', ' ')} · {p.activeKeys} active key(s) · used {p.uses} time(s)
                    {p.approvedVersion > 0 && ` · live version ${p.approvedVersion}`}
                  </p>
                </div>
                <Badge tone={p.status === 'approved' ? 'low' : p.status === 'submitted' ? 'moderate' : p.status === 'suspended' ? 'critical' : 'high'}>{p.status}</Badge>
              </div>
              <div className="grid gap-3 md:grid-cols-3 text-[13px]">
                <div>
                  <div className="text-xs font-semibold text-ink-muted mb-1">Names and domains</div>
                  <p className="text-ink wrap-anywhere">{shown.aliases.join(', ')}</p>
                  <p className="text-ink-faint wrap-anywhere">{shown.domains.join(', ') || 'No domains'}</p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-ink-muted mb-1">Fields</div>
                  <ul className="space-y-0.5">
                    {shown.fields.map((f) => (
                      <li key={f.key} className="text-ink">
                        {f.label} {f.required && <span className="text-ink-faint">(required)</span>} {f.signedClaim && <span className="font-mono text-ink-faint">signed: {f.signedClaim}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="text-xs font-semibold text-ink-muted mb-1">Rules</div>
                  <ul className="space-y-0.5">
                    {shown.rules.map((r) => (
                      <li key={r.id} className="text-ink">
                        {RULE_KIND_LABEL[r.kind]}: <span className="text-ink-muted wrap-anywhere">{r.kind === 'field_pattern' ? <code className="font-mono">{r.pattern}</code> : r.kind === 'value_in_list' ? r.values.join(', ') : r.kind === 'text_present' ? r.text : 'yes'}</span>{' '}
                        <span className="text-ink-faint">({r.severity})</span>
                      </li>
                    ))}
                    {shown.rules.length === 0 && <li className="text-ink-faint">No rules</li>}
                  </ul>
                </div>
              </div>
              {p.hasUnapprovedChanges && <p className="text-[13px] text-risk-elevated-ink">The draft differs from the live version shown to users.</p>}
              {p.reviewReason && <p className="text-[13px] text-ink-muted">Last decision: {p.reviewReason}</p>}
              <div className="flex flex-wrap gap-2">
                {p.status === 'submitted' && can('organisations.approve') && (
                  <Button size="sm" variant="primary" onClick={() => decide(p, 'approve', 'Approve profile')} disabled={p.organizationStatus !== 'verified'}>Approve</Button>
                )}
                {p.status === 'submitted' && can('organisations.review') && (
                  <Button size="sm" variant="ghost" onClick={() => decide(p, 'reject', 'Request changes', 'danger')}>Request changes</Button>
                )}
                {(p.isLive || p.status === 'submitted') && can('organisations.approve') && (
                  <Button size="sm" variant="ghost" onClick={() => decide(p, 'suspend', 'Suspend profile', 'danger')}>Suspend</Button>
                )}
                {p.status === 'suspended' && p.approvedVersion > 0 && can('organisations.approve') && (
                  <Button size="sm" onClick={() => decide(p, 'reinstate', 'Reinstate profile')}>Reinstate</Button>
                )}
              </div>
            </Card>
          );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------ Community reports */

const COMMUNITY_FILTERS = [
  { value: 'submitted', label: 'Awaiting review' },
  { value: 'escalated', label: 'Escalated' },
  { value: 'needs_info', label: 'Info requested' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: '', label: 'All' },
] as const;

function CommunityTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const canDecide = can('threats.manage');
  const [filter, setFilter] = useState<(typeof COMMUNITY_FILTERS)[number]['value']>('submitted');
  const { data, error, loading, reload } = useLoad(() => adminCommunityApi.list(filter || undefined), [filter]);
  return (
    <div className="space-y-4">
      {canDecide ? (
        <Notice tone="neutral">
          Approving a report does not publish the scam. Confirm the <strong>indicator</strong> (the link, number or account) separately: only confirmed
          indicators are used to warn people. Personal details are removed from public summaries automatically.
        </Notice>
      ) : (
        <Notice tone="neutral" icon={AlertCircle}>Read-only: security admins and super admins decide these reports.</Notice>
      )}
      <SegmentedControl label="Report filter" value={filter} onChange={setFilter} options={COMMUNITY_FILTERS.map((f) => ({ value: f.value, label: f.label }))} />
      {data && (
        <p className="text-[13px] text-ink-muted">
          {data.counts.submitted} awaiting review · {data.counts.escalated} escalated · {data.counts.needs_info} waiting for the reporter
        </p>
      )}
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.reports.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title="Nothing here" description="Reports submitted from the Community page appear here for review." />
        </Card>
      ) : (
        <div className="space-y-3">
          {data.reports.map((r) => (
            <CommunityReportCard key={r.id} r={r} canDecide={canDecide} ask={ask} onChanged={reload} />
          ))}
        </div>
      )}
    </div>
  );
}

function CommunityReportCard({ r, canDecide, ask, onChanged }: { r: AdminCommunityReport; canDecide: boolean; ask: (req: ReasonRequest) => void; onChanged: () => void }) {
  const [summary, setSummary] = useState(r.publicSummary ?? r.suggestedSummary);
  const [note, setNote] = useState(r.moderatorNote ?? '');
  const [dupOf, setDupOf] = useState('');
  const [images, setImages] = useState<string[] | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const pending = ['submitted', 'needs_info', 'escalated'].includes(r.status);
  const open = canDecide && pending;

  const showEvidence = async () => {
    setImgError(null);
    try {
      setImages(await Promise.all(Array.from({ length: r.evidenceFiles }, (_, n) => communityApi.evidenceUrl(r.id, n, true))));
    } catch (e) {
      setImgError(e instanceof Error ? e.message : 'The screenshots could not be loaded.');
    }
  };
  useEffect(() => () => images?.forEach((u) => URL.revokeObjectURL(u)), [images]);

  const decide = (decision: string, label: string, tone: 'primary' | 'danger' = 'primary', description?: ReactNode) =>
    ask({
      title: `${label}: ${REPORT_CATEGORY_LABEL[r.category] ?? r.category}`,
      description,
      confirmLabel: label,
      tone,
      run: async (reason) => {
        await adminCommunityApi.reviewReport(r.id, {
          decision,
          reason,
          publicSummary: decision === 'approve' && r.visibility === 'public' ? summary : undefined,
          noteToReporter: note.trim() || undefined,
          duplicateOf: decision === 'duplicate' ? dupOf.trim() : undefined,
        });
        onChanged();
      },
    });
  const decideIndicator = (decision: 'confirm' | 'reject' | 'reopen', label: string, tone: 'primary' | 'danger' = 'primary') =>
    r.indicator &&
    ask({
      title: `${label}: ${r.indicator.value}`,
      description:
        decision === 'confirm'
          ? 'Every ChekueIT account gets an alert that names it. ChekueIT also flags it whenever anyone checks it, and lists it on the public community dashboard.'
          : decision === 'reject'
          ? 'It will not be used as evidence, however many people report it.'
          : undefined,
      confirmLabel: label,
      tone,
      run: async (reason) => {
        await adminCommunityApi.reviewIndicator(r.indicator!.id, decision, reason);
        onChanged();
      },
    });
  const ban = () =>
    ask({
      title: `Stop ${r.reporter.email} from reporting`,
      description: 'Their account keeps working; they can no longer submit community reports.',
      confirmLabel: 'Restrict reporting',
      tone: 'danger',
      run: async (reason) => {
        await adminCommunityApi.ban(r.reporter.id, reason);
        onChanged();
      },
    });
  const unban = () =>
    ask({
      title: `Allow ${r.reporter.email} to report again`,
      confirmLabel: 'Lift restriction',
      run: async (reason) => {
        await adminCommunityApi.unban(r.reporter.id, reason);
        onChanged();
      },
    });

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">{REPORT_CATEGORY_LABEL[r.category] ?? r.category}</p>
          <p className="text-[13px] text-ink-muted">
            {new Date(r.createdAtIso).toLocaleString()} · {r.visibility === 'public' ? 'Reporter allowed a public summary' : 'Private'} ·{' '}
            <span className="font-mono">{r.id}</span>
          </p>
        </div>
        <Badge tone={r.status === 'approved' ? 'low' : r.status === 'rejected' ? 'critical' : r.status === 'escalated' ? 'high' : 'moderate'}>
          {REPORT_STATUS_LABEL[r.status] ?? r.status}
        </Badge>
      </div>

      <div className="grid gap-3 md:grid-cols-2 text-[13px]">
        <div className="space-y-2 min-w-0">
          {r.subject && (
            <div>
              <div className="text-xs font-semibold text-ink-muted">{r.subjectKind ? KIND_LABEL[r.subjectKind] : 'Subject'}</div>
              <p className="font-mono text-ink wrap-anywhere">{r.subject}</p>
            </div>
          )}
          <div>
            <div className="text-xs font-semibold text-ink-muted">What happened</div>
            <p className="text-ink wrap-anywhere whitespace-pre-wrap">{r.description}</p>
          </div>
          {r.evidenceText && (
            <div>
              <div className="text-xs font-semibold text-ink-muted">Message / text</div>
              <p className="text-ink-muted wrap-anywhere whitespace-pre-wrap">{r.evidenceText}</p>
            </div>
          )}
          {r.evidenceFiles > 0 && (
            <div className="space-y-2">
              {!canDecide ? <p className="text-xs text-ink-muted">{r.evidenceFiles} screenshot(s) attached</p> : !images && <Button size="sm" variant="ghost" onClick={showEvidence}>Show {r.evidenceFiles} screenshot(s) (logged)</Button>}
              {imgError && <p className="text-xs text-risk-critical-ink">{imgError}</p>}
              {images && (
                <div className="flex flex-wrap gap-2">
                  {images.map((u, i) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer">
                      <img src={u} alt={`Evidence ${i + 1}`} className="h-28 rounded-xl border border-line object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="space-y-2 min-w-0">
          <div className="rounded-2xl bg-sunken p-3">
            <div className="text-xs font-semibold text-ink-muted">Indicator</div>
            {r.indicator ? (
              <>
                <p className="font-mono text-ink wrap-anywhere">{r.indicator.value}</p>
                <p className="text-xs text-ink-muted">
                  {INDICATOR_STATUS_LABEL[r.indicator.status] ?? r.indicator.status} · {r.indicator.reports} report(s) from {r.indicator.reporters} reporter(s)
                </p>
                {canDecide && <div className="flex flex-wrap gap-2 mt-2">
                  {['unreviewed', 'corroborated'].includes(r.indicator.status) && (
                    <>
                      <Button size="sm" variant="primary" onClick={() => decideIndicator('confirm', 'Confirm as scam')} disabled={r.status !== 'approved'} title={r.status !== 'approved' ? 'Approve this report first' : undefined}>
                        Confirm as scam
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => decideIndicator('reject', 'Mark not a scam', 'danger')}>Not a scam</Button>
                    </>
                  )}
                  {['confirmed', 'rejected'].includes(r.indicator.status) && (
                    <Button size="sm" variant="ghost" onClick={() => decideIndicator('reopen', 'Reopen indicator')}>Reopen</Button>
                  )}
                </div>}
              </>
            ) : (
              <p className="text-xs text-ink-faint">No identifier to group or confirm.</p>
            )}
          </div>
          <div className="rounded-2xl bg-sunken p-3">
            <div className="text-xs font-semibold text-ink-muted">Reporter</div>
            <p className="text-ink wrap-anywhere">{r.reporter.email}</p>
            <p className="text-xs text-ink-muted">
              {r.reporter.total} report(s), {r.reporter.rejected} rejected{r.reporter.banned ? ' · restricted from reporting' : ''}
            </p>
            {canDecide && <div className="mt-2">
              {r.reporter.banned ? (
                <Button size="sm" variant="ghost" onClick={unban}>Lift restriction</Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={ban}>Restrict reporting</Button>
              )}
            </div>}
          </div>
        </div>
      </div>

      {open && (
        <div className="grid gap-3 md:grid-cols-2">
          {r.visibility === 'public' && (
            <Field label="Public summary" htmlFor={`sum-${r.id}`} hint="Shown on the community dashboard if approved. Emails, phone and account numbers are removed on save.">
              <Textarea id={`sum-${r.id}`} rows={3} maxLength={600} value={summary} onChange={(e) => setSummary(e.target.value)} />
            </Field>
          )}
          <Field label="Note to the reporter" htmlFor={`note-${r.id}`} optional hint="Required when asking for more information.">
            <Textarea id={`note-${r.id}`} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}

      {open && <p className="text-[13px] text-ink-muted">Approving alerts nobody. Every ChekueIT account is alerted only when you confirm it as a scam.</p>}
      {r.moderatorNote && !open && <p className="text-[13px] text-ink-muted">Note to reporter: {r.moderatorNote}</p>}
      {r.duplicateOf && <p className="text-[13px] text-ink-muted">Duplicate of <span className="font-mono">{r.duplicateOf}</span></p>}

      <div className="flex flex-wrap items-center gap-2">
        {open && (
          <>
            <Button size="sm" variant="primary" onClick={() => decide('approve', 'Approve report')}>Approve</Button>
            <Button size="sm" variant="ghost" onClick={() => decide('reject', 'Reject report', 'danger')}>Reject</Button>
            {r.status !== 'needs_info' && <Button size="sm" variant="ghost" onClick={() => decide('request_info', 'Ask for more information')} disabled={!note.trim()}>Ask for info</Button>}
            {r.status !== 'escalated' && <Button size="sm" variant="ghost" onClick={() => decide('escalate', 'Escalate report')}>Escalate</Button>}
            <Input aria-label="Original report id" placeholder="crp_… (original)" value={dupOf} onChange={(e) => setDupOf(e.target.value)} className="w-48" />
            <Button size="sm" variant="ghost" onClick={() => decide('duplicate', 'Mark as duplicate')} disabled={!/^crp_[a-f0-9]{20}$/.test(dupOf.trim())}>Duplicate</Button>
          </>
        )}
        {canDecide && r.status === 'approved' && <Button size="sm" variant="ghost" onClick={() => decide('reject', 'Withdraw approval', 'danger')}>Withdraw approval</Button>}
      </div>
    </Card>
  );
}

/** Details submitted during onboarding, loaded on demand for the review. */
function OrgApplication({ org }: { org: AdminOrg }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<{
    representative: { fullName: string; jobTitle: string; email: string; phone: string } | null;
    institution: { category: string; accreditationNumber: string | null; accreditationAuthority: string | null; officialEmailDomain: string | null } | null;
    replies: Array<{ id: string; message: string; createdAtIso: string }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggle = () => {
    setOpen((v) => !v);
    if (!detail && !open) {
      adminApi<NonNullable<typeof detail>>(`/organizations/${org.id}`)
        .then(setDetail)
        .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load the application.'));
    }
  };
  const uses = org.accountCategory === 'institution' ? INSTITUTION_USES : BUSINESS_USES;
  return (
    <div className="mt-3">
      <Button size="sm" variant="ghost" icon={open ? ChevronDown : ChevronRight} onClick={toggle} aria-expanded={open}>
        Application details
      </Button>
      {open && (
        <div className="mt-2 rounded-2xl bg-sunken p-3 text-[13px] space-y-2">
          {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
          {!detail && !error && <Skeleton className="h-16" />}
          {detail && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
              <Row k="Display name" v={org.displayName ?? '—'} />
              <Row k="Address" v={<span className="wrap-anywhere">{org.address ?? '—'}</span>} />
              <Row k="Tax ID" v={org.taxId ?? '—'} />
              <Row k="Intended use" v={org.intendedUses.map((u) => optLabel(uses, u)).join(', ') || '—'} />
              {detail.institution && (
                <>
                  <Row k="Institution category" v={optLabel(INSTITUTION_CATEGORIES, detail.institution.category)} />
                  <Row k="Accreditation authority" v={detail.institution.accreditationAuthority ?? '—'} />
                  <Row k="Official email domain" v={detail.institution.officialEmailDomain ?? '—'} />
                </>
              )}
              <Row k="Representative" v={detail.representative ? `${detail.representative.fullName}, ${detail.representative.jobTitle}` : '—'} />
              <Row k="Representative contact" v={<span className="wrap-anywhere">{detail.representative ? `${detail.representative.email} · ${detail.representative.phone}` : '—'}</span>} />
            </dl>
          )}
          {detail && detail.replies.length > 0 && (
            <div>
              <p className="font-medium text-ink">Replies from the organisation</p>
              <ul className="mt-1 space-y-2">
                {detail.replies.map((r) => (
                  <li key={r.id}>
                    <p className="text-ink wrap-anywhere whitespace-pre-line">{r.message}</p>
                    <p className="text-xs text-ink-faint">{when(r.createdAtIso)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-ink-faint">Supporting documents can't be uploaded yet; ask for them through "Request info" if needed.</p>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- Verifications */

function VerificationsTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [type, setType] = useState<'all' | 'document' | 'qr' | 'url'>('all');
  const [offset, setOffset] = useState(0);
  const [content, setContent] = useState<{ referenceId: string; subjectTitle: string; summary: string; report: unknown } | null>(null);
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi<{ verifications: AdminVerification[]; total: number; limit: number; offset: number }>(
        `/verifications?limit=25&offset=${offset}${type !== 'all' ? `&type=${type}` : ''}`
      ),
    [type, offset]
  );
  const view = (v: AdminVerification) =>
    ask({
      title: `Open report ${v.referenceId}?`,
      description: 'Report content belongs to the user. Opening it is recorded in the audit trail with your reason.',
      confirmLabel: 'Open report',
      minLength: 10,
      run: async (reason) => {
        const r = await adminApi<{ referenceId: string; subjectTitle: string; summary: string; report: unknown }>(`/verifications/${v.id}/content`, {
          method: 'POST',
          body: { reason },
        });
        setContent(r);
      },
    });
  return (
    <Card>
      <SegmentedControl
        label="Verification type"
        value={type}
        onChange={(v) => {
          setOffset(0);
          setType(v);
        }}
        options={[
          { value: 'all', label: 'All' },
          { value: 'document', label: 'Documents' },
          { value: 'qr', label: 'QR codes' },
          { value: 'url', label: 'Links' },
        ]}
      />
      <p className="text-xs text-ink-faint mt-3">Metadata only. Subjects and report content are hidden unless opened with a recorded reason.</p>
      <div className="mt-3">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.verifications.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No verifications saved yet" />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {data.verifications.map((v) => (
                <li key={v.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs text-ink">{v.referenceId}</p>
                    <p className="text-ink-muted truncate">
                      {v.type.toUpperCase()} · {v.ownerEmail ?? 'unknown'} · {when(v.createdAtIso)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={riskTone(v.riskScore)}>{v.verificationStatus}</Badge>
                    <span className="tabular-nums text-ink-muted w-12 text-end">{v.riskScore}/100</span>
                    {can('verifications.read_content') && (
                      <Button size="sm" variant="ghost" translate="no" onClick={() => view(v)}>Open</Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
          </>
        )}
      </div>
      <Sheet open={!!content} onClose={() => setContent(null)} title={content?.referenceId ?? ''} description={content?.subjectTitle} size="lg">
        {content && (
          <div className="space-y-3 text-[13px]">
            <p className="text-ink wrap-anywhere">{content.summary}</p>
            <pre className="bg-sunken rounded-xl p-3 text-xs overflow-auto max-h-[50dvh]">{JSON.stringify(content.report, null, 2)}</pre>
          </div>
        )}
      </Sheet>
    </Card>
  );
}

/* ----------------------------------------------------------- Integrations */

function IntegrationsTab({ can }: { can: (p: string) => boolean }) {
  const [refresh, setRefresh] = useState(0);
  const { data, error, loading, reload } = useLoad(
    () => adminApi<{ providers: ProviderHealthInfo[]; disabled: string[]; checkedAt: string }>(`/integrations${refresh ? '?refresh=1' : ''}`),
    [refresh]
  );
  const healthTone = (h?: string): Tone => (h === 'operational' ? 'low' : h === 'degraded' ? 'elevated' : h === 'down' ? 'critical' : 'neutral');
  return (
    <Card>
      <CardHeader
        title="Providers"
        description="Configuration and live health of every external service."
        action={can('integrations.manage') ? <Button size="sm" icon={RefreshCw} loading={loading && refresh > 0} onClick={() => setRefresh((n) => n + 1)}>Run live check</Button> : undefined}
      />
      <div className="mt-4">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : (
          <ul className="divide-y divide-line">
            {data.providers.map((p) => {
              const off = data.disabled.includes(p.id);
              return (
                <li key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">{p.name}</p>
                    <p className="text-ink-muted wrap-anywhere">{p.detail ?? p.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {off && <Badge tone="elevated">Disabled by admin</Badge>}
                    {!p.configured ? (
                      <Badge tone="neutral">Not configured</Badge>
                    ) : p.health ? (
                      <Badge tone={healthTone(p.health)}>{humanizeCode(p.health)}{p.latencyMs ? ` · ${p.latencyMs} ms` : ''}</Badge>
                    ) : (
                      <Badge tone="brand">Configured</Badge>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {data && <p className="text-xs text-ink-faint mt-3">Checked {when(data.checkedAt)}. Secrets are never shown here.</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------ Audit */

type LogRow = Omit<AdminAuditLog, 'actorRole' | 'reason' | 'metadata' | 'ip' | 'result'> &
  Partial<Pick<AdminAuditLog, 'actorRole' | 'reason' | 'metadata' | 'ip' | 'result'>> & { details?: string };

const NO_AUDIT_FILTERS = { by: '', about: '', action: '', from: '', to: '' };

function AuditTab() {
  const [source, setSource] = useState<'admin' | 'activity'>('admin');
  const [result, setResult] = useState<'all' | 'success' | 'denied' | 'failed'>('all');
  const [offset, setOffset] = useState(0);
  const [typed, setTyped] = useState(NO_AUDIT_FILTERS);
  const [f, setF] = useState(NO_AUDIT_FILTERS);
  useEffect(() => {
    const timer = setTimeout(() => {
      setOffset(0);
      setF(typed);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const set = (part: Partial<typeof typed>) => setTyped((x) => ({ ...x, ...part }));
  const filters = Object.entries(f).filter(([, v]) => v.trim()).map(([k, v]) => `&${k}=${encodeURIComponent(v.trim())}`).join('');
  const { data, error, loading, reload } = useLoad<{ logs: LogRow[]; total: number; limit: number; offset: number }>(
    () =>
      source === 'admin'
        ? adminApi<{ logs: AdminAuditLog[]; total: number; limit: number; offset: number }>(
            `/audit-logs?limit=25&offset=${offset}${result !== 'all' ? `&result=${result}` : ''}${filters}`
          )
        : adminApi<{ logs: Array<{ id: string; actorEmail: string; action: string; targetType: string; targetId: string; details: string; createdAtIso: string | null }>; total: number; limit: number; offset: number }>(
            `/activity?limit=25&offset=${offset}${filters}`
          ),
    [source, result, offset, filters]
  );
  const resultTone: Record<string, Tone> = { success: 'low', denied: 'critical', failed: 'elevated' };
  return (
    <Card>
      <div className="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
        <SegmentedControl
          label="Log source"
          value={source}
          onChange={(v) => {
            setOffset(0);
            setSource(v);
          }}
          options={[
            { value: 'admin', label: 'Admin actions' },
            { value: 'activity', label: 'User activity' },
          ]}
        />
        {source === 'admin' && (
          <Select
            value={result}
            onChange={(e) => {
              setOffset(0);
              setResult(e.target.value as typeof result);
            }}
            aria-label="Filter by result"
            className="sm:w-40"
          >
            <option value="all">All results</option>
            <option value="success">Succeeded</option>
            <option value="denied">Refused</option>
            <option value="failed">Failed</option>
          </Select>
        )}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Done by" htmlFor="au-by"><Input id="au-by" placeholder="Email" value={typed.by} onChange={(e) => set({ by: e.target.value })} /></Field>
        <Field label="About" htmlFor="au-about"><Input id="au-about" placeholder="Email or ID" value={typed.about} onChange={(e) => set({ about: e.target.value })} /></Field>
        <Field label="Action" htmlFor="au-action"><Input id="au-action" placeholder="For example suspend" value={typed.action} onChange={(e) => set({ action: e.target.value })} /></Field>
        <Field label="From" htmlFor="au-from"><DateInput id="au-from" value={typed.from} max={typed.to || undefined} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label="To" htmlFor="au-to"><DateInput id="au-to" value={typed.to} min={typed.from || undefined} onChange={(e) => set({ to: e.target.value })} /></Field>
        {Object.values(typed).some(Boolean) && <div className="col-span-full"><Button size="sm" variant="ghost" onClick={() => setTyped(NO_AUDIT_FILTERS)}>Clear filters</Button></div>}
      </div>
      {source === 'admin' && <p className="text-xs text-ink-faint mt-3">Append-only: entries cannot be edited or deleted, even by a super admin.</p>}
      <div className="mt-3">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.logs.length === 0 ? (
          <EmptyState icon={ScrollText} title={filters || result !== 'all' ? 'No entries match' : 'No entries yet'} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {data.logs.map((l) => {
                const a = l;
                return (
                  <li key={l.id} className="py-3 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-ink" title={l.action}>{humanizeCode(l.action)}</span>
                      {source === 'admin' && <Badge tone={resultTone[a.result ?? ''] ?? 'neutral'}>{humanizeCode(a.result)}</Badge>}
                      {source === 'admin' && <Badge>{humanizeCode(a.actorRole)}</Badge>}
                      <span className="text-ink-faint ms-auto whitespace-nowrap">{when(l.createdAtIso)}</span>
                    </div>
                    <p className="text-ink-muted mt-1 wrap-anywhere">
                      {l.actorEmail} → {l.targetType} <code className="text-xs">{l.targetId}</code>
                      {source === 'admin' && a.ip ? ` · ${a.ip}` : ''}
                    </p>
                    {source === 'admin' && a.reason && <p className="text-ink mt-1 wrap-anywhere">“{a.reason}”</p>}
                    {source === 'admin' && typeof a.metadata?.staffNote === 'string' && <p className="text-ink-muted mt-1 wrap-anywhere">Staff only: {a.metadata.staffNote}</p>}
                    {source === 'activity' && <p className="text-ink mt-1 wrap-anywhere">{l.details}</p>}
                    {source === 'admin' && a.metadata && Object.keys(a.metadata).some((k) => k !== 'staffNote') && (
                      <p className="text-xs text-ink-faint mt-1 font-mono wrap-anywhere">{JSON.stringify({ ...a.metadata, staffNote: undefined })}</p>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
          </>
        )}
      </div>
    </Card>
  );
}

/* --------------------------------------------------------------- Settings */

const PROVIDER_NAMES: Record<string, string> = {
  urlhaus: 'URLhaus',
  openphish: 'OpenPhish',
  google_safe_browsing: 'Google Safe Browsing',
  virustotal: 'VirusTotal',
};

function SettingEditor({ s, canEdit, ask, onSaved }: { s: AdminSetting; canEdit: boolean; ask: (r: ReasonRequest) => void; onSaved: () => void }) {
  const [value, setValue] = useState<unknown>(s.value);
  useEffect(() => setValue(s.value), [s.value]);
  const dirty = JSON.stringify(value) !== JSON.stringify(s.value);
  const save = () =>
    ask({
      title: `Change “${s.label}”?`,
      description: s.sensitive ? 'This affects every user immediately (within 30 seconds).' : undefined,
      confirmLabel: 'Save setting',
      run: async (reason) => {
        await adminApi(`/settings/${s.key}`, { method: 'PUT', body: { value, reason } });
        onSaved();
      },
    });

  let control: ReactNode;
  if (s.key === 'maintenance_mode') {
    const v = value as { enabled: boolean; message: string };
    control = (
      <div className="space-y-2">
        <Toggle checked={v.enabled} disabled={!canEdit} onChange={(enabled) => setValue({ ...v, enabled })} label={v.enabled ? 'On' : 'Off'} />
        <Textarea rows={2} value={v.message} disabled={!canEdit} maxLength={300} onChange={(e) => setValue({ ...v, message: e.target.value })} aria-label="Maintenance message" />
      </div>
    );
  } else if (typeof s.default === 'boolean') {
    control = <Toggle checked={Boolean(value)} disabled={!canEdit} onChange={setValue} label={s.key === 'google_phone_enabled' || s.key === 'document_intelligence_enabled' || s.key === 'flutterwave_enabled' || s.key === 'paddle_enabled' ? (value ? 'On' : 'Off') : value ? 'Open' : 'Closed'} />;
  } else if (typeof s.default === 'number') {
    control = (
      <Input type="number" className="w-28" value={String(value)} disabled={!canEdit} onChange={(e) => setValue(Number(e.target.value))} aria-label={s.label} />
    );
  } else if (Array.isArray(s.default)) {
    const list = (value as string[]) ?? [];
    control = (
      <div className="flex flex-wrap gap-2">
        {Object.keys(PROVIDER_NAMES).map((id) => {
          const off = list.includes(id);
          return (
            <button
              key={id}
              type="button"
              disabled={!canEdit}
              onClick={() => setValue(off ? list.filter((x) => x !== id) : [...list, id])}
              className={cx(
                'h-9 sm:h-8 px-3.5 rounded-full text-[13px] font-medium border transition-colors disabled:opacity-60',
                off ? 'bg-risk-elevated-soft text-risk-elevated-ink border-transparent' : 'bg-surface text-ink border-line-strong'
              )}
              aria-pressed={off}
            >
              {PROVIDER_NAMES[id]}: {off ? 'off' : 'on'}
            </button>
          );
        })}
      </div>
    );
  } else {
    control = <Input value={String(value ?? '')} disabled={!canEdit} onChange={(e) => setValue(e.target.value)} aria-label={s.label} />;
  }

  return (
    <li className="py-4 flex flex-col lg:flex-row gap-3 lg:gap-6">
      <div className="lg:w-80 shrink-0 min-w-0">
        <p className="text-sm font-medium text-ink">{s.label}</p>
        <p className="text-[13px] text-ink-muted leading-5">{s.description}</p>
        {s.updatedAtIso && <p className="text-xs text-ink-faint mt-1 wrap-anywhere">Changed {when(s.updatedAtIso)} by {s.updatedBy ?? 'unknown'}</p>}
      </div>
      <div className="flex-1 min-w-0 flex flex-col sm:flex-row gap-2 sm:items-start">
        <div className="flex-1 min-w-0">{control}</div>
        {canEdit && (
          <Button size="sm" variant="primary" disabled={!dirty} onClick={save} className="shrink-0">
            Save
          </Button>
        )}
      </div>
    </li>
  );
}

function SettingsTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const { data, error, loading, reload } = useLoad(() => adminApi<{ settings: AdminSetting[] }>('/settings'), []);
  const canEdit = can('settings.manage');
  return (
    <Card>
      <CardHeader title="Platform settings" description="Stored in the database and enforced by the server." />
      {!canEdit && <Notice tone="neutral" icon={AlertCircle} className="mt-3">Read-only: only a super admin can change settings.</Notice>}
      <div className="mt-2">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : (
          <ul className="divide-y divide-line">
            {data.settings.map((s) => (
              <SettingEditor key={s.key} s={s} canEdit={canEdit} ask={ask} onSaved={reload} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------- Announcements */

function AnnouncementsTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const canSend = can('announcements.manage');
  const { data, error, loading, reload } = useLoad(() => adminApi<{ announcements: AdminAnnouncement[] }>('/announcements'), []);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const ready = title.trim().length >= 3 && body.trim().length >= 10;
  const send = () =>
    ask({
      title: 'Send this to every account?',
      description: `“${title.trim()}” appears in everyone's notifications.`,
      confirmLabel: 'Send to everyone',
      run: async (reason) => {
        await adminApi('/announcements', { method: 'POST', body: { title: title.trim(), body: body.trim(), reason } });
        setTitle('');
        setBody('');
        reload();
      },
    });
  const remove = (a: AdminAnnouncement) =>
    ask({
      title: `Remove “${a.title}”?`,
      description: "It disappears from everyone's notifications. People who already read it won't be told.",
      confirmLabel: 'Remove announcement',
      tone: 'danger',
      run: async (reason) => {
        await adminApi(`/announcements/${a.id}`, { method: 'DELETE', body: { reason } });
        reload();
      },
    });
  return (
    <div className="space-y-6">
      {!canSend && <Notice tone="neutral" icon={AlertCircle}>Read-only: only a super admin can send or remove announcements.</Notice>}
      {canSend && <Card>
        <CardHeader title="New announcement" description="Sends a notification to every ChekueIT account." />
        <div className="mt-4 space-y-4">
          <Field label="Title" htmlFor="ann-title">
            <Input id="ann-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Message" htmlFor="ann-body" hint={`${body.length} of 500 characters`}>
            <Textarea id="ann-body" rows={4} value={body} maxLength={500} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <Button variant="primary" disabled={!ready} onClick={send}>Send to everyone</Button>
        </div>
      </Card>}
      <Card>
        <CardHeader title="Sent" />
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.announcements.length === 0 ? (
          <p className="text-[13px] text-ink-muted mt-3">No announcements yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {data.announcements.map((a) => (
              <li key={a.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink wrap-anywhere">{a.title}</p>
                  <p className="text-[13px] text-ink-muted wrap-anywhere whitespace-pre-line">{a.body}</p>
                  <p className="text-xs text-ink-faint mt-1 wrap-anywhere">{when(a.createdAtIso)} by {a.sentBy ?? 'unknown'}</p>
                </div>
                {canSend && <Button size="sm" variant="ghost" onClick={() => remove(a)}>Remove</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ Plans */

function usageLabel(u: AdminUsage, staff: boolean): string {
  if (staff) return `${u.used.toLocaleString()} (staff: no limit)`;
  return u.limit === null ? `${u.used.toLocaleString()} (no limit)` : `${u.used.toLocaleString()} of ${u.limit.toLocaleString()}`;
}

function UserPlanControl({ userId, email, current, ask, onSaved }: { userId: string; email: string; current: string; ask: (r: ReasonRequest) => void; onSaved: () => void }) {
  const { data } = useLoad(() => adminApi<{ plans: AdminPlan[] }>('/plans'), []);
  const [planId, setPlanId] = useState(current);
  useEffect(() => setPlanId(current), [current]);
  const plans = data?.plans.filter((p) => p.active || p.id === current) ?? [];
  const chosen = plans.find((p) => p.id === planId);
  return (
    <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
      <div className="flex-1">
        <Field label="Plan" hint="Gives this plan without payment (support, pilots). A paid subscription takes priority. Takes effect on their next check.">
          <Select value={planId} onChange={(e) => setPlanId(e.target.value)} disabled={!data}>
            {(['personal', 'organization', 'developer'] as const).map((a) => (
              <optgroup key={a} label={`${AUDIENCE_LABEL[a]} plans`}>
                {plans
                  .filter((p) => p.audience === a)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {AUDIENCE_LABEL[a]} · {p.name} ({p.appMonthlyChecks === null ? 'unlimited checks' : `${p.appMonthlyChecks.toLocaleString()} checks a month`})
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      </div>
      <Button
        variant="primary"
        disabled={!data || planId === current}
        onClick={() =>
          ask({
            title: `Move ${email} to the ${chosen?.name ?? planId} plan?`,
            description: 'Checks already used this month still count toward the new limit.',
            confirmLabel: 'Change plan',
            run: async (reason) => {
              await adminApi(`/users/${userId}/plan`, { method: 'POST', body: { planId, reason } });
              onSaved();
            },
          })
        }
      >
        Change plan
      </Button>
    </div>
  );
}

type PlanDraft = {
  id: string;
  name: string;
  description: string;
  appMonthlyChecks: string;
  checksPerMinute: string;
  checksPerHour: string;
  liveMonthlyQuota: string;
  testMonthlyQuota: string;
  ratePerMinute: string;
  maxUploadMb: string;
  maxKeys: string;
  maxWebhooks: string;
  sentryMonthlyMessages: string;
  historyDays: string;
  maxMembers: string;
  activityDays: string;
  active: boolean;
  browserGuard: boolean;
  audience: AdminPlan['audience'];
  priceMonthly: string;
  priceYearly: string;
  sortOrder: string;
};

const NEW_PLAN: PlanDraft = {
  audience: 'personal',
  priceMonthly: '',
  priceYearly: '',
  sortOrder: '5',
  id: '',
  name: '',
  description: '',
  appMonthlyChecks: '100',
  checksPerMinute: '',
  checksPerHour: '',
  liveMonthlyQuota: '500',
  testMonthlyQuota: '1000',
  ratePerMinute: '30',
  maxUploadMb: '10',
  maxKeys: '10',
  maxWebhooks: '5',
  sentryMonthlyMessages: '100',
  historyDays: '',
  maxMembers: '',
  activityDays: '',
  active: true,
  browserGuard: true,
};

function draftOf(p: AdminPlan): PlanDraft {
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    appMonthlyChecks: p.appMonthlyChecks === null ? '' : String(p.appMonthlyChecks),
    checksPerMinute: p.checksPerMinute === null ? '' : String(p.checksPerMinute),
    checksPerHour: p.checksPerHour === null ? '' : String(p.checksPerHour),
    liveMonthlyQuota: String(p.liveMonthlyQuota),
    testMonthlyQuota: String(p.testMonthlyQuota),
    ratePerMinute: String(p.ratePerMinute),
    maxUploadMb: String(p.maxUploadMb),
    maxKeys: String(p.maxKeys),
    maxWebhooks: String(p.maxWebhooks),
    sentryMonthlyMessages: p.sentryMonthlyMessages === null ? '' : String(p.sentryMonthlyMessages),
    historyDays: p.historyDays === null ? '' : String(p.historyDays),
    maxMembers: p.maxMembers === null ? '' : String(p.maxMembers),
    activityDays: p.activityDays === null ? '' : String(p.activityDays),
    active: p.active,
    browserGuard: p.browserGuard,
    audience: p.audience,
    priceMonthly: p.priceMonthlyKobo ? String(p.priceMonthlyKobo / 100) : '0',
    priceYearly: p.priceYearlyKobo ? String(p.priceYearlyKobo / 100) : '0',
    sortOrder: String(p.sortOrder),
  };
}

const AUDIENCE_LABEL: Record<AdminPlan['audience'], string> = { personal: 'Personal', organization: 'Organisations', developer: 'Developers' };
const ngn = (kobo: number) => money(kobo, 'NGN');

const PLAN_NUMBERS: Array<{ key: keyof PlanDraft; label: string; hint?: string }> = [
  { key: 'appMonthlyChecks', label: 'Checks per month in the app', hint: 'Leave empty for no limit.' },
  { key: 'checksPerMinute', label: 'Checks per minute in the app', hint: 'Leave empty for no limit.' },
  { key: 'checksPerHour', label: 'Checks per hour in the app', hint: 'Leave empty for no limit.' },
  { key: 'sentryMonthlyMessages', label: 'Sentry messages per month', hint: 'Leave empty for no limit.' },
  { key: 'historyDays', label: 'Days of check history shown', hint: 'Leave empty to keep all. Older reports are deleted, but never before 90 days.' },
  { key: 'maxMembers', label: 'Team members', hint: 'Pending invites count. Leave empty for 50.' },
  { key: 'activityDays', label: 'Days of activity log shown', hint: 'Leave empty to show all.' },
  { key: 'liveMonthlyQuota', label: 'Live API requests per month' },
  { key: 'testMonthlyQuota', label: 'Sandbox API requests per month' },
  { key: 'ratePerMinute', label: 'API requests per minute' },
  { key: 'maxUploadMb', label: 'Upload limit (MB)', hint: '1 to 10.' },
  { key: 'maxKeys', label: 'API keys' },
  { key: 'maxWebhooks', label: 'Webhooks' },
];

function PlanEditor({ plan, onClose, ask, onSaved }: { plan: AdminPlan | 'new'; onClose: () => void; ask: (r: ReasonRequest) => void; onSaved: () => void }) {
  const isNew = plan === 'new';
  const [d, setD] = useState<PlanDraft>(isNew ? NEW_PLAN : draftOf(plan));
  const [fieldError, setFieldError] = useState<{ field: string; error: string } | null>(null);
  const set = (k: keyof PlanDraft, v: string | boolean) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string) => (fieldError?.field === k ? fieldError.error : undefined);
  const body = () => ({
    id: d.id.trim().toLowerCase(),
    name: d.name,
    description: d.description,
    appMonthlyChecks: d.appMonthlyChecks.trim() === '' ? null : Number(d.appMonthlyChecks),
    checksPerMinute: d.checksPerMinute.trim() === '' ? null : Number(d.checksPerMinute),
    checksPerHour: d.checksPerHour.trim() === '' ? null : Number(d.checksPerHour),
    liveMonthlyQuota: Number(d.liveMonthlyQuota),
    testMonthlyQuota: Number(d.testMonthlyQuota),
    ratePerMinute: Number(d.ratePerMinute),
    maxUploadMb: Number(d.maxUploadMb),
    maxKeys: Number(d.maxKeys),
    maxWebhooks: Number(d.maxWebhooks),
    sentryMonthlyMessages: d.sentryMonthlyMessages.trim() === '' ? null : Number(d.sentryMonthlyMessages),
    historyDays: d.historyDays.trim() === '' ? null : Number(d.historyDays),
    maxMembers: d.maxMembers.trim() === '' ? null : Number(d.maxMembers),
    activityDays: d.activityDays.trim() === '' ? null : Number(d.activityDays),
    active: d.active,
    browserGuard: d.browserGuard,
    audience: d.audience,
    priceMonthly: d.priceMonthly.trim() === '' ? 0 : Number(d.priceMonthly),
    priceYearly: d.priceYearly.trim() === '' ? 0 : Number(d.priceYearly),
    sortOrder: Number(d.sortOrder || 0),
  });
  const free = !isNew && plan.isDefault;
  const setMonthly = (v: string) =>
    setD((x) => {
      const clean = v.replace(/[^\d.]/g, '');
      const n = Number(clean);
      // Suggest yearly = 12 months less 10% (owner's pricing rule); still editable.
      return { ...x, priceMonthly: clean, priceYearly: clean && Number.isFinite(n) ? String(Math.round(n * 12 * 0.9 * 100) / 100) : x.priceYearly };
    });
  const save = () =>
    ask({
      title: isNew ? `Create the ${d.name || 'new'} plan?` : `Save changes to ${plan.name}?`,
      description: isNew ? 'People of this audience can subscribe to it straight away (if it is available).' : 'New limits apply to everyone on this plan from their next check or request. New prices apply from their next renewal.',
      confirmLabel: isNew ? 'Create plan' : 'Save plan',
      run: async (reason) => {
        setFieldError(null);
        try {
          if (isNew) await adminApi('/plans', { method: 'POST', body: { ...body(), reason } });
          else await adminApi(`/plans/${plan.id}`, { method: 'PUT', body: { ...body(), reason } });
        } catch (e) {
          if (e instanceof AdminApiError) {
            const field = e.field;
            if (field) setFieldError({ field, error: e.message });
          }
          throw e;
        }
        onSaved();
        onClose();
      },
    });
  return (
    <Sheet open onClose={onClose} title={isNew ? 'New plan' : `Edit ${AUDIENCE_LABEL[plan.audience]} ${plan.name}`} description={isNew ? undefined : `Plan id: ${plan.id}`} size="lg">
      <div className="space-y-4">
        {fieldError && <Notice tone="critical" icon={AlertCircle}>{fieldError.error}</Notice>}
        {isNew && (
          <Field label="Plan id" hint="Lowercase letters, numbers and underscores, e.g. pro_monthly. Can't be changed later." error={err('id')}>
            <Input value={d.id} onChange={(e) => set('id', e.target.value)} maxLength={32} />
          </Field>
        )}
        {isNew && (
          <Field label="Who it's for" hint="Personal accounts, business and institution accounts, or developer accounts. Can't be changed later." error={err('audience')}>
            <Select value={d.audience} onChange={(e) => set('audience', e.target.value)}>
              <option value="personal">Personal</option>
              <option value="organization">Organisations (business and institution)</option>
              <option value="developer">Developers</option>
            </Select>
          </Field>
        )}
        <Field label="Name" error={err('name')}>
          <Input value={d.name} onChange={(e) => set('name', e.target.value)} maxLength={60} />
        </Field>
        {free ? (
          <Notice tone="neutral" icon={AlertCircle}>This is the free plan for {AUDIENCE_LABEL[d.audience].toLowerCase()}. It has no price.</Notice>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Monthly price (₦)" hint="Before VAT." error={err('priceMonthly')}>
              <Input inputMode="decimal" value={d.priceMonthly} onChange={(e) => setMonthly(e.target.value)} />
            </Field>
            <Field label="Yearly price (₦)" hint="Filled in as 12 months less 10%." error={err('priceYearly')}>
              <Input inputMode="decimal" value={d.priceYearly} onChange={(e) => set('priceYearly', e.target.value.replace(/[^\d.]/g, ''))} />
            </Field>
            <Field label="Order" hint="Lower shows first." error={err('sortOrder')}>
              <Input inputMode="numeric" value={d.sortOrder} onChange={(e) => set('sortOrder', e.target.value.replace(/[^\d]/g, ''))} />
            </Field>
          </div>
        )}
        {!isNew && !free && <p className="text-xs text-ink-faint -mt-2">Price changes apply to new subscriptions and to each subscriber's next renewal.</p>}
        <Field label="Description" optional error={err('description')}>
          <Textarea value={d.description} onChange={(e) => set('description', e.target.value)} maxLength={300} rows={2} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {PLAN_NUMBERS.filter((f) =>
            ['maxMembers', 'activityDays'].includes(f.key)
              ? d.audience === 'organization'
              : d.audience !== 'personal' || ['appMonthlyChecks', 'checksPerMinute', 'checksPerHour', 'maxUploadMb', 'sentryMonthlyMessages', 'historyDays'].includes(f.key)
          ).map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} error={err(f.key)}>
              <Input inputMode="numeric" value={d[f.key] as string} onChange={(e) => set(f.key, e.target.value.replace(/[^\d]/g, ''))} />
            </Field>
          ))}
        </div>
        {!(plan !== 'new' && plan.isDefault) && (
          <>
            <Toggle checked={d.browserGuard} onChange={(v) => set('browserGuard', v)} label="Includes full Browser Guard protection" />
            <Toggle checked={d.active} onChange={(v) => set('active', v)} label="Available (switched-off plans can't be given to new accounts)" />
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>{isNew ? 'Create plan' : 'Save plan'}</Button>
        </div>
      </div>
    </Sheet>
  );
}

const AUDIENCE_ORDER: AdminPlan['audience'][] = ['personal', 'organization', 'developer'];
const AUDIENCE_HELP: Record<AdminPlan['audience'], string> = {
  personal: 'Ordinary users who only run checks. API limits are not shown to them.',
  organization: 'Business and institution accounts, and anyone who owns an organisation.',
  developer: 'Developer accounts and anyone with developer tools turned on.',
};

function PlanRow({ p, canEdit, onEdit }: { p: AdminPlan; canEdit: boolean; onEdit: () => void }) {
  const n = (v: number | null) => (v === null ? 'No limit' : v.toLocaleString());
  return (
    <li className="py-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-ink">{p.name}</span>
          <span className="text-sm text-ink tabular-nums">
            {p.isDefault ? 'Free' : `${ngn(p.priceMonthlyKobo)}/month · ${ngn(p.priceYearlyKobo)}/year`}
          </span>
          <code className="text-xs text-ink-faint">{p.id}</code>
          {!p.active && <Badge tone="neutral">Switched off</Badge>}
        </div>
        {p.description && <p className="text-[13px] text-ink-muted mt-1">{p.description}</p>}
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-muted">
          <div>App checks/month: <span className="text-ink">{n(p.appMonthlyChecks)}</span></div>
          <div>App checks/minute: <span className="text-ink">{n(p.checksPerMinute)}</span></div>
          <div>App checks/hour: <span className="text-ink">{n(p.checksPerHour)}</span></div>
          <div>Sentry messages/month: <span className="text-ink">{n(p.sentryMonthlyMessages)}</span></div>
          <div>History shown (days): <span className="text-ink">{p.historyDays ?? 'All'}</span></div>
          <div>Browser Guard: <span className="text-ink">{p.browserGuard ? 'Full' : 'Basic'}</span></div>
          {p.audience === 'organization' && (
            <>
              <div>Team members: <span className="text-ink">{p.maxMembers ?? 50}</span></div>
              <div>Activity log (days): <span className="text-ink">{p.activityDays ?? 'All'}</span></div>
            </>
          )}
          {p.audience !== 'personal' && (
            <>
              <div>Live API/month: <span className="text-ink">{n(p.liveMonthlyQuota)}</span></div>
              <div>Sandbox/month: <span className="text-ink">{n(p.testMonthlyQuota)}</span></div>
              <div>API/minute: <span className="text-ink">{n(p.ratePerMinute)}</span></div>
              <div>Keys: <span className="text-ink">{p.maxKeys}</span></div>
              <div>Webhooks: <span className="text-ink">{p.maxWebhooks}</span></div>
            </>
          )}
          <div>Accounts on it: <span className="text-ink">{(p.accounts ?? 0).toLocaleString()}</span></div>
        </dl>
      </div>
      {canEdit && <Button size="sm" onClick={onEdit}>Edit</Button>}
    </li>
  );
}

function PlansTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const { data, error, loading, reload } = useLoad(() => adminApi<{ plans: AdminPlan[] }>('/plans'), []);
  const [editing, setEditing] = useState<AdminPlan | 'new' | null>(null);
  const [filter, setFilter] = useState<'all' | AdminPlan['audience']>('all');
  const canEdit = can('billing.manage');
  const groups = AUDIENCE_ORDER.filter((a) => filter === 'all' || filter === a);
  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end gap-3 justify-between">
        <div>
          <h2 className="text-[17px] font-semibold text-ink">Plans & limits</h2>
          <p className="text-[13px] text-ink-muted mt-0.5">Plans are grouped by who can buy them. Prices are in naira, before VAT. Prices in other currencies follow them: see Billing, Regional prices.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <SegmentedControl
            label="Show plans for"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'personal', label: 'Personal' },
              { value: 'organization', label: 'Organisations' },
              { value: 'developer', label: 'Developers' },
            ]}
          />
          {canEdit && <Button variant="primary" size="sm" onClick={() => setEditing('new')}>New plan</Button>}
        </div>
      </div>
      {!canEdit && <Notice tone="neutral" icon={AlertCircle}>Read-only: changing plans needs the billing manage permission.</Notice>}
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : (
        groups.map((a) => {
          const plans = data.plans.filter((p) => p.audience === a);
          return (
            <Card key={a}>
              <CardHeader title={`${AUDIENCE_LABEL[a]} plans`} description={AUDIENCE_HELP[a]} action={<Badge tone="neutral">{plans.length} plans</Badge>} />
              {plans.length === 0 ? (
                <p className="text-[13px] text-ink-muted mt-3">No plans.</p>
              ) : (
                <ul className="mt-1 divide-y divide-line">
                  {plans.map((p) => (
                    <PlanRow key={p.id} p={p} canEdit={canEdit} onEdit={() => setEditing(p)} />
                  ))}
                </ul>
              )}
            </Card>
          );
        })
      )}
      {editing && <PlanEditor plan={editing} onClose={() => setEditing(null)} ask={ask} onSaved={reload} />}
    </div>
  );
}

/* ---------------------------------------------------------------- Billing */

interface AdminBillingOverview {
  providers: Array<{ id: string; name: string; configured: boolean; mode: 'test' | 'live' | 'unset' }>;
  revenue: {
    grossAllKobo: number;
    netOfVatAllKobo: number;
    vatAllKobo: number;
    grossThisMonthKobo: number;
    gross30dKobo: number;
    refundedAllKobo: number;
    /** Kept by the payment companies, as far as they said; feesUnknown counts the payments where they did not. */
    feesAllKobo: number;
    feesUnknown: number;
    mrrKobo: number;
    byMonth: Array<{ month: string; grossKobo: number; payments: number }>;
    /** The figures above are naira. Other currencies are listed one by one, never added up. */
    otherCurrencies: Array<{ currency: string; gross: number; month: number; last30: number; refunded: number; vat: number; net: number; fees: number; feesUnknown: number; mrr: number }>;
  };
  payments: { paid30d: number; failed30d: number; abandoned30d: number };
  subscriptions: {
    active: number;
    pastDue: number;
    cancelling: number;
    suspended: number;
    byAudience: { personal: number; organization: number; developer: number };
    byPlan: Array<{ id: string; name: string; audience: AdminPlan['audience']; subscribers: number }>;
  };
  accounts: number;
  payingAccounts: number;
  conversionPercent: number;
  /** percent is null when nobody was paying 30 days ago. */
  churn30d: { from: number; lost: number; percent: number | null };
  churn90d: { from: number; lost: number; percent: number | null };
  /** received is before refunds; refunded is what went back in the same 30 days. */
  last30Rows: Last30Row[];
}
interface Last30Row {
  currency: string;
  purpose: 'new' | 'upgrade' | 'renewal';
  audience: AdminPlan['audience'];
  provider: string;
  received: number;
  refunded: number;
  fees: number;
  feesUnknown: number;
  payments: number;
}

const PURPOSE_LABEL: Record<Last30Row['purpose'], string> = { new: 'New subscriptions', upgrade: 'Upgrades', renewal: 'Renewals' };

/** The same 30 days cut three ways. One line per currency: they are never added up. */
function Last30Card({ data }: { data: AdminBillingOverview }) {
  const [by, setBy] = useState<'purpose' | 'audience' | 'provider'>('purpose');
  const label = (r: Last30Row) => (by === 'purpose' ? PURPOSE_LABEL[r.purpose] : by === 'audience' ? AUDIENCE_LABEL[r.audience] : (data.providers.find((p) => p.id === r.provider)?.name ?? r.provider));
  const lines = new Map<string, { label: string; currency: string; received: number; refunded: number; fees: number; feesUnknown: number; payments: number }>();
  for (const r of data.last30Rows) {
    const key = `${r.currency}:${r[by]}`;
    const line = lines.get(key) ?? { label: label(r), currency: r.currency, received: 0, refunded: 0, fees: 0, feesUnknown: 0, payments: 0 };
    lines.set(key, { ...line, received: line.received + r.received, refunded: line.refunded + r.refunded, fees: line.fees + r.fees, feesUnknown: line.feesUnknown + r.feesUnknown, payments: line.payments + r.payments });
  }
  return (
    <Card>
      <CardHeader title="The last 30 days" description="Received incl. VAT, and refunds made in the same days. Fees are what payment companies kept of these payments. They are not taken off." />
      <div className="mt-3">
        <SegmentedControl label="Split by" value={by} onChange={setBy} options={[{ value: 'purpose', label: 'New or renewed' }, { value: 'audience', label: 'Audience' }, { value: 'provider', label: 'Payment company' }]} />
      </div>
      {lines.size === 0 ? (
        <p className="text-[13px] text-ink-muted mt-3">No payments in the last 30 days.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line text-[13px]">
          {[...lines].map(([key, l]) => (
            <li key={key} className="py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
              <span>{l.label} <span className="text-ink-faint">({l.payments})</span></span>
              <span className="tabular-nums text-ink-muted">{money(l.received, l.currency)}{l.refunded !== 0 && ` · ${money(l.refunded, l.currency)} refunded`}{l.payments > l.feesUnknown && ` · ${money(l.fees, l.currency)} fees`}{l.feesUnknown > 0 && ` · fee not known for ${l.feesUnknown}`}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

interface AdminSubscription {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  planName: string;
  audience: AdminPlan['audience'];
  interval: 'monthly' | 'yearly';
  priceKobo: number;
  currency: string;
  status: 'active' | 'past_due' | 'cancelled' | 'expired' | 'suspended';
  currentPeriodEndIso: string;
  cancelAtPeriodEnd: boolean;
  pendingPlanName: string | null;
  graceUntilIso: string | null;
  card: string | null;
  renewalAttempts: number;
  suspendedReason: string | null;
}

const SUB_STATUS: Record<AdminSubscription['status'], { label: string; tone: 'low' | 'elevated' | 'neutral' | 'critical' }> = {
  active: { label: 'Active', tone: 'low' },
  past_due: { label: 'Past due', tone: 'elevated' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'critical' },
};

const PAY_STATUS: Record<BillingPayment['status'], { label: string; tone: 'low' | 'elevated' | 'neutral' | 'critical' }> = {
  pending: { label: 'Pending', tone: 'neutral' },
  success: { label: 'Paid', tone: 'low' },
  failed: { label: 'Failed', tone: 'critical' },
  abandoned: { label: 'Abandoned', tone: 'neutral' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  partially_refunded: { label: 'Part refunded', tone: 'elevated' },
};

/** Small card on the Overview tab. Hidden for admins without billing access. */
function BillingSummaryCard() {
  const { data, error } = useLoad(() => adminApi<AdminBillingOverview>('/billing/overview'), []);
  if (error) return null;
  return (
    <Card>
      <CardHeader title="Billing" />
      {!data ? (
        <Skeleton className="h-16 mt-3" />
      ) : (
        <dl className="mt-3 text-[13px] space-y-2">
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Monthly recurring revenue</dt><dd className="tabular-nums">{ngn(data.revenue.mrrKobo)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Collected this month</dt><dd className="tabular-nums">{ngn(data.revenue.grossThisMonthKobo)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Paying accounts</dt><dd className="tabular-nums">{data.payingAccounts}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Past due</dt><dd className="tabular-nums">{data.subscriptions.pastDue}</dd></div>
          {data.providers.some((p) => p.mode === 'test') && <p className="text-xs text-ink-faint pt-1">{testProviders(data)} in test mode: figures include test payments.</p>}
        </dl>
      )}
    </Card>
  );
}

const testProviders = (d: AdminBillingOverview) => d.providers.filter((p) => p.mode === 'test').map((p) => p.name).join(' and ');

function BillingOverviewPanel() {
  const { data, error, loading, reload } = useLoad(() => adminApi<AdminBillingOverview>('/billing/overview'), []);
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  const r = data.revenue;
  const maxMonth = Math.max(1, ...r.byMonth.map((m) => m.grossKobo));
  return (
    <div className="space-y-4">
      {!data.providers.some((p) => p.configured) ? (
        <Notice tone="elevated" icon={AlertCircle}>No payment company is set up: add the PAYSTACK_SECRET_KEY or FLUTTERWAVE_SECRET_KEY Worker secret. Nobody can pay until then.</Notice>
      ) : data.providers.some((p) => p.mode === 'test') ? (
        <Notice tone="neutral" icon={AlertCircle}>In test mode: {testProviders(data)}. Test payments are included in these figures; no real money moved for them.</Notice>
      ) : null}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Monthly recurring revenue" value={ngn(r.mrrKobo)} sub="Active plans not set to cancel, before VAT" />
        <Stat label="Annual recurring revenue" value={ngn(r.mrrKobo * 12)} sub="Monthly recurring revenue × 12" />
        <Stat label="Collected this month" value={ngn(r.grossThisMonthKobo)} sub={`${ngn(r.gross30dKobo)} in the last 30 days`} />
        <Stat label="Collected all time" value={ngn(r.grossAllKobo)} sub={`${ngn(r.vatAllKobo)} VAT · ${ngn(r.refundedAllKobo)} refunded`} />
        <Stat label="Left after VAT and fees" value={ngn(r.netOfVatAllKobo - r.feesAllKobo)} sub={r.feesUnknown ? `${ngn(r.feesAllKobo)} fees · not known for ${r.feesUnknown} payments` : `${ngn(r.feesAllKobo)} kept by payment companies`} />
        <Stat label="Paying accounts" value={data.payingAccounts} sub={`${data.conversionPercent}% of ${data.accounts} accounts`} />
        <Stat label="Past due" value={data.subscriptions.pastDue} sub="In their grace period" />
        <Stat label="Ending" value={data.subscriptions.cancelling} sub="Cancelled, active until period end" />
        <Stat label="Churn (30 days)" value={data.churn30d.percent === null ? '—' : `${data.churn30d.percent}%`} sub={data.churn30d.from ? `${data.churn30d.lost} of ${data.churn30d.from} who paid 30 days ago left` : 'Nobody was paying 30 days ago'} />
        <Stat label="Kept (90 days)" value={data.churn90d.percent === null ? '—' : `${Math.round((100 - data.churn90d.percent) * 10) / 10}%`} sub={data.churn90d.from ? `${data.churn90d.from - data.churn90d.lost} of ${data.churn90d.from} who paid 90 days ago still pay` : 'Nobody was paying 90 days ago'} />
        <Stat label="Failed payments (30 days)" value={data.payments.failed30d} sub={`${data.payments.abandoned30d} checkouts not completed`} />
      </div>
      {r.otherCurrencies.length > 0 && (
        <Card>
          <CardHeader title="Other currencies" description="The figures above are naira only. Each currency is counted on its own." />
          <ul className="mt-3 divide-y divide-line text-[13px]">
            {r.otherCurrencies.map((o) => (
              <li key={o.currency} className="py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                <span className="font-medium text-ink">{o.currency}</span>
                <span className="tabular-nums text-ink-muted">{`${money(o.mrr, o.currency)} recurring a month · ${money(o.last30, o.currency)} in 30 days · ${money(o.gross, o.currency)} all time · ${money(o.refunded, o.currency)} refunded · ${money(o.fees, o.currency)} fees`}{o.feesUnknown > 0 && ` · fee not known for ${o.feesUnknown}`}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Last30Card data={data} />
      <div className="grid md:grid-cols-2 gap-3">
        <Card>
          <CardHeader title="Collected by month" description="Naira received less refunds made that month, incl. VAT. The last 12 months, Lagos time." />
          {r.byMonth.length === 0 ? (
            <p className="text-[13px] text-ink-muted mt-3">No payments yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {r.byMonth.map((m) => (
                <li key={m.month} className="text-[13px]">
                  <div className="flex justify-between"><span>{m.month}</span><span className="tabular-nums">{ngn(m.grossKobo)} · {m.payments} payments</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-sunken overflow-hidden"><div className="h-full bg-brand rounded-full" style={{ width: `${Math.max(0, Math.round((m.grossKobo / maxMonth) * 100))}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Subscribers by plan" description={`Personal ${data.subscriptions.byAudience.personal} · Organisations ${data.subscriptions.byAudience.organization} · Developers ${data.subscriptions.byAudience.developer}`} />
          <ul className="mt-3 divide-y divide-line text-[13px]">
            {data.subscriptions.byPlan.map((p) => (
              <li key={p.id} className="py-1.5 flex justify-between gap-3">
                <span>{AUDIENCE_LABEL[p.audience]} · {p.name}</span>
                <span className="tabular-nums">{p.subscribers}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function SubscriptionsPanel({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [status, setStatus] = useState<'all' | AdminSubscription['status']>('all');
  const [audience, setAudience] = useState<'all' | AdminPlan['audience']>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi<{ subscriptions: AdminSubscription[]; total: number; limit: number; offset: number }>(
        `/billing/subscriptions?limit=25&offset=${offset}${status !== 'all' ? `&status=${status}` : ''}${audience !== 'all' ? `&audience=${audience}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`
      ),
    [status, audience, query, offset]
  );
  const suspend = (s: AdminSubscription) =>
    ask({
      title: `Suspend ${s.email}'s ${s.planName} plan?`,
      description: 'They lose the paid plan straight away and it will not renew until you restore it. No money is refunded by this action.',
      confirmLabel: 'Suspend plan',
      tone: 'danger',
      customerSees: true,
      run: async (reason, staffNote) => {
        await adminApi(`/billing/subscriptions/${s.id}/suspend`, { method: 'POST', body: { reason, staffNote } });
        reload();
      },
    });
  const unsuspend = (s: AdminSubscription) =>
    ask({
      title: `Restore ${s.email}'s ${s.planName} plan?`,
      description: 'If their paid period is still running, the plan becomes active again. Otherwise it ends.',
      confirmLabel: 'Restore plan',
      run: async (reason) => {
        await adminApi(`/billing/subscriptions/${s.id}/unsuspend`, { method: 'POST', body: { reason } });
        reload();
      },
    });
  return (
    <Card>
      <CardHeader title="Subscriptions" description="One per account. Suspending removes the paid plan at once; refunds are on the Payments list." />
      <div className="mt-3 flex flex-col lg:flex-row gap-2">
        <form className="flex-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); setOffset(0); setQuery(q.trim()); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by email or name" leadingIcon={Search} />
          <Button type="submit">Search</Button>
        </form>
        <Select value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value as typeof status); }} aria-label="Status">
          <option value="all">All statuses</option>
          {Object.entries(SUB_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Select value={audience} onChange={(e) => { setOffset(0); setAudience(e.target.value as typeof audience); }} aria-label="Audience">
          <option value="all">All audiences</option>
          {Object.entries(AUDIENCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </div>
      <div className="mt-3">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.subscriptions.length === 0 ? (
          <p className="text-[13px] text-ink-muted py-4">No subscriptions match.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.subscriptions.map((s) => (
              <li key={s.id} className="py-3 flex flex-col lg:flex-row lg:items-center gap-2 justify-between">
                <div className="min-w-0 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink truncate">{s.email}</span>
                    <Badge tone={SUB_STATUS[s.status].tone}>{SUB_STATUS[s.status].label}</Badge>
                    {s.cancelAtPeriodEnd && s.status === 'active' && <Badge tone="neutral">Ending</Badge>}
                  </div>
                  <div className="text-ink-muted mt-0.5">
                    {AUDIENCE_LABEL[s.audience]} {s.planName} · {money(s.priceKobo, s.currency)} {s.interval} · {s.status === 'past_due' ? `grace until ${when(s.graceUntilIso)}` : `period ends ${when(s.currentPeriodEndIso)}`}
                    {s.pendingPlanName ? ` · switching to ${s.pendingPlanName}` : ''} · {s.card ?? 'no saved card'}
                    {s.suspendedReason ? ` · ${s.suspendedReason}` : ''}
                  </div>
                </div>
                {can('billing.manage') && (s.status === 'active' || s.status === 'past_due') && <Button size="sm" variant="danger" onClick={() => suspend(s)}>Suspend</Button>}
                {can('billing.manage') && s.status === 'suspended' && <Button size="sm" onClick={() => unsuspend(s)}>Restore</Button>}
              </li>
            ))}
          </ul>
        )}
        {data && <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />}
      </div>
    </Card>
  );
}

function PaymentsPanel({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [status, setStatus] = useState<'all' | BillingPayment['status']>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi<{ payments: BillingPayment[]; total: number; limit: number; offset: number }>(
        `/billing/payments?limit=25&offset=${offset}${status !== 'all' ? `&status=${status}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`
      ),
    [status, query, offset]
  );
  const providerName = (p: BillingPayment) => ({ paystack: 'Paystack', flutterwave: 'Flutterwave', paddle: 'Paddle' })[p.provider];
  const refund = (p: BillingPayment, endSubscription: boolean) =>
    ask({
      title: `Refund ${money(p.totalKobo, p.currency)} to ${p.email}?`,
      description: endSubscription
        ? `${providerName(p)} refunds the full amount to the payer, and the plan this payment paid for ends now. This cannot be undone.`
        : `${providerName(p)} refunds the full amount to the payer. Their plan stays as it is. This cannot be undone.`,
      confirmLabel: endSubscription ? 'Refund and end plan' : 'Refund',
      tone: 'danger',
      run: async (reason) => {
        const r = await adminApi<{ providerStatus: string; subscriptionEnded: boolean }>(`/billing/payments/${p.id}/refund`, { method: 'POST', body: { reason, endSubscription } });
        setNote(`Refund sent to ${providerName(p)} (${r.providerStatus}).${r.subscriptionEnded ? ' The plan has ended.' : ''}`);
        reload();
      },
    });
  const reconcile = async (p: BillingPayment) => {
    setNote(null);
    try {
      const r = await adminApi<{ outcome: string }>(`/billing/payments/${p.id}/verify`, { method: 'POST', body: {} });
      setNote(`Checked with ${providerName(p)}: ${r.outcome.replace(/_/g, ' ')}.`);
      reload();
    } catch (e) {
      setNote(e instanceof Error ? e.message : `Could not check with ${providerName(p)}.`);
    }
  };
  const invoice = async (id: string) => {
    try {
      printInvoice(await adminApi<InvoiceResponse>(`/billing/invoices/${id}`));
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not open the invoice.');
    }
  };
  return (
    <Card>
      <CardHeader title="Payments" description="Every checkout, renewal and refund, straight from the payments ledger." />
      {note && <Notice tone="neutral" icon={AlertCircle} className="mt-3">{note}</Notice>}
      <div className="mt-3 flex flex-col lg:flex-row gap-2">
        <form className="flex-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); setOffset(0); setQuery(q.trim()); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Email, payment reference or invoice number" leadingIcon={Search} />
          <Button type="submit">Search</Button>
        </form>
        <Select value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value as typeof status); }} aria-label="Status">
          <option value="all">All payments</option>
          {Object.entries(PAY_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
      </div>
      <div className="mt-3">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.payments.length === 0 ? (
          <p className="text-[13px] text-ink-muted py-4">No payments match.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.payments.map((p) => (
              <li key={p.id} className="py-3 flex flex-col lg:flex-row lg:items-center gap-2 justify-between">
                <div className="min-w-0 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink tabular-nums">{money(p.totalKobo, p.currency)}</span>
                    <Badge tone={PAY_STATUS[p.status].tone}>{PAY_STATUS[p.status].label}</Badge>
                    <span className="text-ink-muted truncate">{p.email}</span>
                  </div>
                  <div className="text-ink-muted mt-0.5">
                    {p.planName} {p.interval} · {p.purpose}{p.initiatedBy === 'system' ? ' (automatic)' : ''} · {when(p.paidAtIso ?? p.createdAtIso)} · {money(p.subtotalKobo, p.currency)} + {money(p.vatKobo, p.currency)} VAT{typeof p.feeKobo === 'number' ? ` · ${money(p.feeKobo, p.currency)} fee` : ''}
                    {p.creditKobo > 0 ? ` · ${money(p.creditKobo, p.currency)} credit` : ''} · {providerName(p)} <code className="text-ink-faint">{p.reference}</code>
                    {p.failureReason ? ` · ${p.failureReason}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {p.invoiceId && <Button size="sm" icon={FileText} onClick={() => void invoice(p.invoiceId!)}>{p.invoiceNumber}</Button>}
                  {can('billing.manage') && ['pending', 'abandoned', 'failed'].includes(p.status) && <Button size="sm" onClick={() => void reconcile(p)}>Check with {providerName(p)}</Button>}
                  {can('billing.manage') && p.status === 'success' && (
                    <>
                      <Button size="sm" onClick={() => refund(p, false)}>Refund</Button>
                      <Button size="sm" variant="danger" onClick={() => refund(p, true)}>Refund and end plan</Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data && <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />}
      </div>
    </Card>
  );
}

function BillingTab({ can, ask }: { can: (p: string) => boolean; ask: (r: ReasonRequest) => void }) {
  const [view, setView] = useState<'overview' | 'subscriptions' | 'payments' | 'regional'>('overview');
  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Billing view"
        value={view}
        onChange={setView}
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'subscriptions', label: 'Subscriptions' },
          { value: 'payments', label: 'Payments' },
          { value: 'regional', label: 'Regional prices' },
        ]}
      />
      {view === 'overview' && <BillingOverviewPanel />}
      {view === 'subscriptions' && <SubscriptionsPanel can={can} ask={ask} />}
      {view === 'payments' && <PaymentsPanel can={can} ask={ask} />}
      {view === 'regional' && <RegionalPricesPanel can={can} ask={ask} />}
    </div>
  );
}

/* --------------------------------------------------------------- Security */

function SecurityTab() {
  const { data, error, loading, reload } = useLoad(() => adminApi<AdminSecurity>('/security'), []);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'low' | 'critical'; text: string } | null>(null);

  const saveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (next && next !== confirm) {
      setMsg({ tone: 'critical', text: 'The new passwords do not match.' });
      return;
    }
    setSaving(true);
    try {
      await adminApi('/security/credentials', {
        method: 'PUT',
        body: { currentPassword: current, newPassword: next || undefined, newEmail: newEmail.trim() || undefined },
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      setNewEmail('');
      setMsg({ tone: 'low', text: 'Saved. Other unlocked admin sessions were ended.' });
      reload();
    } catch (err) {
      setMsg({ tone: 'critical', text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader
          title="Admin sign-in"
          description={`Second step after Google sign-in. Signed in as ${data.loginEmail ?? 'not set'}; password changed ${when(data.passwordUpdatedAtIso)}.`}
        />
        <form onSubmit={saveCredentials} className="mt-4 space-y-3">
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </Field>
          <Field label="New password" optional hint="At least 12 characters, mixing three of: lowercase, uppercase, numbers, symbols.">
            <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          {next && (
            <Field label="Confirm new password">
              <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          )}
          <Field label="New admin email" optional>
            <Input type="email" autoComplete="off" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder={data.loginEmail ?? ''} />
          </Field>
          {msg && <Notice tone={msg.tone} icon={msg.tone === 'low' ? ShieldCheck : AlertCircle}>{msg.text}</Notice>}
          <Button type="submit" variant="primary" loading={saving} disabled={!current || (!next && !newEmail.trim())}>
            Save changes
          </Button>
        </form>
      </Card>

    </div>
  );
}

/* ----------------------------------------------------------------- Admins */

function AdminsTab({ currentUid, ask }: { currentUid: string; ask: (r: ReasonRequest) => void }) {
  const { data, error, loading, reload } = useLoad(
    () => adminApi<{ admins: AdminEntry[]; roles: Array<{ role: AdminRole; permissions: string[] }> }>('/admins'),
    []
  );
  const resetSignIn = (a: AdminEntry) =>
    ask({
      title: `Reset ${a.email}'s admin sign-in?`,
      description: 'Use this if they forgot their password. They are signed out of Administration and choose a new email and password the next time they open it.',
      confirmLabel: 'Reset sign-in',
      tone: 'danger',
      run: async (reason) => {
        await adminApi(`/admins/${a.userId}/credentials`, { method: 'DELETE', body: { reason } });
        reload();
      },
    });
  const remove = (a: AdminEntry) =>
    ask({
      title: `Remove ${a.email}'s ${ROLE_LABEL[a.role]} role?`,
      confirmLabel: 'Remove role',
      tone: 'danger',
      run: async (reason) => {
        await adminApi(`/admins/${a.userId}`, { method: 'DELETE', body: { reason } });
        reload();
      },
    });
  if (!data) return <LoadState loading={loading} error={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Administrators" description="To give someone a role, open them from the Users tab. They create their own admin sign-in the first time they open Administration." />
        <ul className="mt-3 divide-y divide-line">
          {data.admins.map((a) => (
            <li key={a.userId} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 text-[13px]">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink truncate">{a.displayName} {a.userId === currentUid && <span className="text-ink-faint">(you)</span>}</p>
                <p className="text-ink-muted truncate">{a.email} · granted {when(a.grantedAtIso)}{a.grantedBy ? ` by ${a.grantedBy}` : ''}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!a.hasCredentials && <Badge tone="neutral">Not set up yet</Badge>}
                <Badge tone="brand" icon={Shield}>{ROLE_LABEL[a.role]}</Badge>
                {a.hasCredentials && a.userId !== currentUid && a.role !== 'SUPER_ADMIN' && (
                  <Button size="sm" variant="ghost" onClick={() => resetSignIn(a)}>Reset sign-in</Button>
                )}
                {a.userId !== currentUid && a.role !== 'SUPER_ADMIN' && (
                  <Button size="sm" variant="ghost" onClick={() => remove(a)}>Remove</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader title="Role permissions" description="Checked by the server on every request." />
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {data.roles.filter((r) => r.role !== 'SUPER_ADMIN').map((r) => (
            <div key={r.role} className="rounded-xl bg-sunken p-3">
              <p className="text-sm font-medium text-ink">{ROLE_LABEL[r.role]}</p>
              <p className="text-[13px] text-ink-muted mt-0.5">{ROLE_SUMMARY[r.role as keyof typeof ROLE_SUMMARY]}</p>
              {([['Can view', false], ['Can do', true]] as const).map(([title, act]) => (
                <div key={title} className="mt-3">
                  <p className="text-xs font-medium text-ink-muted">{title}</p>
                  <ul className="flex flex-wrap gap-1 mt-1">
                    {r.permissions.filter((p) => !!PERMISSION_INFO[p]?.act === act).map((p) => (
                      <li key={p} className="text-xs px-2 py-0.5 rounded-full bg-surface text-ink">{PERMISSION_INFO[p]?.label ?? p}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------- Support */

function SupportTab({ can }: { can: (p: string) => boolean }) {
  const [status, setStatus] = useState<'all' | 'new' | 'reviewed' | 'resolved'>('new');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error2, setError2] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad(
    () =>
      adminApi<{ feedback: AdminFeedback[]; total: number; limit: number; offset: number }>(
        `/feedback?limit=25&offset=${offset}${status !== 'all' ? `&status=${status}` : ''}`
      ),
    [status, offset]
  );
  const setItem = async (id: string, next: string) => {
    setBusy(id);
    setError2(null);
    try {
      await adminApi(`/feedback/${id}`, { method: 'PATCH', body: { status: next } });
      reload();
    } catch (e) {
      setError2(e instanceof Error ? e.message : 'Update failed.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <SegmentedControl
        label="Support filter"
        value={status}
        onChange={(v) => {
          setOffset(0);
          setStatus(v);
        }}
        options={[
          { value: 'new', label: 'New' },
          { value: 'reviewed', label: 'Reviewed' },
          { value: 'resolved', label: 'Resolved' },
          { value: 'all', label: 'All' },
        ]}
      />
      {error2 && <Notice tone="critical" icon={AlertCircle} className="mt-3">{error2}</Notice>}
      <div className="mt-3">
        {!data ? (
          <LoadState loading={loading} error={error} onRetry={reload} />
        ) : data.feedback.length === 0 ? (
          <EmptyState icon={MessageSquarePlus} title="Nothing here" description="Feedback sent from the app appears here." />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {data.feedback.map((f) => (
                <li key={f.id} className="py-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={f.category === 'bug_report' ? 'elevated' : 'brand'}>{f.category === 'bug_report' ? 'Bug' : f.category === 'support_request' ? 'Support' : 'Feature'}</Badge>
                    <Badge tone={f.priority === 'high' ? 'critical' : f.priority === 'medium' ? 'moderate' : 'neutral'}>{humanizeCode(f.priority)}</Badge>
                    <span className="text-ink-faint ms-auto whitespace-nowrap">{when(f.createdAtIso)}</span>
                  </div>
                  <p className="font-medium text-ink mt-1.5 wrap-anywhere">{f.subject}</p>
                  <p className="text-ink-muted mt-1 wrap-anywhere whitespace-pre-line">{f.message}</p>
                  <p className="text-xs text-ink-faint mt-1 wrap-anywhere">
                    {f.contactEmail ?? 'No contact'} · from {f.pageContext}
                  </p>
                  {can('support.update') && (
                    <div className="flex gap-2 mt-2">
                      {(['new', 'reviewed', 'resolved'] as const)
                        .filter((s) => s !== f.status)
                        .map((s) => (
                          <Button key={s} size="sm" variant={s === 'resolved' ? 'primary' : 'secondary'} loading={busy === f.id} onClick={() => setItem(f.id, s)}>
                            Mark {s}
                          </Button>
                        ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
          </>
        )}
      </div>
    </Card>
  );
}

/* ----------------------------------------------------------------- Unlock */

function UnlockScreen({ status, isSuperAdmin, onUnlocked }: { status: AdminSessionStatus; isSuperAdmin: boolean; onUnlocked: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi<{ token: string; expiresAtIso: string }>('/session', { method: 'POST', body: { email, password } });
      adminSession.set(r.token);
      setPassword('');
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlock.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-md mx-auto pt-6 sm:pt-12">
      <Card>
        <div className="size-12 rounded-full bg-brand-soft text-brand-soft-ink flex items-center justify-center mb-4">
          <Lock weight="bold" className="size-6" />
        </div>
        <h1 className="text-xl font-semibold text-ink">Unlock administration</h1>
        <p className="text-[13px] text-ink-muted mt-1 leading-5">
          Enter your admin email and password. The panel stays unlocked for 30 minutes on this tab.
        </p>
        {!status.credentialsConfigured ? (
          <Notice tone="elevated" icon={AlertTriangle} className="mt-4">
            Admin sign-in is not set up for this account. A super admin sets it with <code>npm run admin:credentials</code>.
          </Notice>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-3" data-guest-allow>
            <Field label="Admin email">
              <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </Field>
            <Field label="Password">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {(error || status.lockedUntilIso) && (
              <Notice tone="critical" icon={AlertCircle}>
                {error ?? `Too many failed attempts. Try again after ${when(status.lockedUntilIso)}.`}
              </Notice>
            )}
            <Button type="submit" variant="primary" block loading={busy} disabled={!email || !password}>
              Unlock
            </Button>
            {!isSuperAdmin && <p className="text-xs text-ink-faint text-center">Forgot your password? Ask a super admin to reset your sign-in.</p>}
          </form>
        )}
      </Card>
    </div>
  );
}

/** First visit after being given a role: choose a sign-in and go straight in. */
function CreateSignInScreen({ onCreated }: { onCreated: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi<{ token: string; expiresAtIso: string }>('/session/setup', { method: 'POST', body: { email, password } });
      adminSession.set(r.token);
      onCreated();
    } catch (err) {
      // Already created, for example in another tab: show the normal sign-in.
      if (err instanceof AdminApiError && err.code === 'credentials_exist') onCreated();
      else setError(err instanceof Error ? err.message : 'Could not create your sign-in.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-md mx-auto pt-6 sm:pt-12">
      <Card>
        <div className="size-12 rounded-full bg-brand-soft text-brand-soft-ink flex items-center justify-center mb-4">
          <KeyRound weight="bold" className="size-6" />
        </div>
        <h1 className="text-xl font-semibold text-ink">Create your admin sign-in</h1>
        <p className="text-[13px] text-ink-muted mt-1 leading-5">
          You've been given an admin role. Choose the email and password you'll use to open Administration from now on.
        </p>
        <form onSubmit={submit} className="mt-5 space-y-3">
          <Field label="Admin email" htmlFor="admin-new-email">
            <Input id="admin-new-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </Field>
          <Field label="Password" htmlFor="admin-new-password" hint="At least 12 characters, mixing three of: lowercase, uppercase, numbers, symbols.">
            <Input id="admin-new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Field label="Confirm password" htmlFor="admin-confirm-password">
            <Input id="admin-confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          {error && <Notice tone="critical" icon={AlertCircle}>{error}</Notice>}
          <Button type="submit" variant="primary" block loading={busy} disabled={!email || !password || !confirm}>
            Create and sign in
          </Button>
        </form>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------- Root */

export function AdminView({ adminRole, permissions, currentUid }: { adminRole: AdminRole | null; permissions: string[]; currentUid: string | null }) {
  const [status, setStatus] = useState<AdminSessionStatus | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [checkTick, setCheckTick] = useState(0);
  const recheck = useCallback(() => setCheckTick((n) => n + 1), []);

  useEffect(() => {
    if (!adminRole) return;
    let alive = true;
    adminApi<AdminSessionStatus>('/session')
      .then((s) => {
        if (!alive) return;
        if (!s.unlocked) adminSession.clear();
        setStatus(s);
        setBlocked(null);
      })
      .catch((e: unknown) => alive && setBlocked(e instanceof AdminApiError || e instanceof Error ? e.message : 'Administration is unavailable.'));
    return () => {
      alive = false;
    };
  }, [adminRole, checkTick]);

  useEffect(() => {
    window.addEventListener(ADMIN_LOCKED_EVENT, recheck);
    return () => window.removeEventListener(ADMIN_LOCKED_EVENT, recheck);
  }, [recheck]);

  if (!adminRole || !currentUid) {
    return (
      <Card>
        <EmptyState icon={Shield} title="Administrators only" description="This area needs an administrator role." />
      </Card>
    );
  }
  if (blocked) {
    return (
      <Card>
        <EmptyState icon={Shield} title="Administration unavailable" description={blocked} />
      </Card>
    );
  }
  if (!status) return <LoadState loading error={null} onRetry={recheck} />;
  if (!status.unlocked && status.canCreateCredentials) return <CreateSignInScreen onCreated={recheck} />;
  if (!status.unlocked) return <UnlockScreen status={status} isSuperAdmin={adminRole === 'SUPER_ADMIN'} onUnlocked={recheck} />;

  const lock = async () => {
    await adminApi('/session', { method: 'DELETE' }).catch(() => {});
    adminSession.clear();
    recheck();
  };
  return <AdminPanel adminRole={adminRole} permissions={permissions} currentUid={currentUid} expiresAtIso={status.expiresAtIso} onLock={lock} />;
}

function AdminPanel({
  adminRole,
  permissions,
  currentUid,
  expiresAtIso,
  onLock,
}: {
  adminRole: AdminRole;
  permissions: string[];
  currentUid: string;
  expiresAtIso: string | null;
  onLock: () => void;
}) {
  const can = useCallback((p: string) => permissions.includes(p), [permissions]);
  const tabs = useMemo(() => TABS.filter((t) => t.permission === null || can(t.permission)), [can]);
  // The section is in the address, so notifications can open one complaint.
  const [[section, item], open] = useSection('admin');
  const tab: TabId = tabs.find((t) => t.id === section)?.id ?? tabs[0]?.id ?? 'overview';
  const setTab = (id: TabId) => open(id);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  // Opening one of these sections clears its "Needs attention" item until something newer arrives.
  useEffect(() => {
    if (tab === 'support' || tab === 'audit' || tab === 'verifications') {
      adminApi('/notifications/seen', { method: 'POST', body: { tab } }).catch(() => {}); // it just stays listed
    }
  }, [tab]);

  const active = TABS.find((t) => t.id === tab);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<span className="inline-flex items-center gap-1.5"><Shield className="size-3.5" /> {ROLE_LABEL[adminRole]}</span>}
        title="Administration"
        description="Platform users, organisations, verifications and settings. Every change is recorded in the audit trail."
        actions={
          <>
            {expiresAtIso && <span className="text-xs text-ink-faint">Unlocked until {new Date(expiresAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
            <Button size="sm" icon={LogOut} onClick={onLock}>Lock</Button>
          </>
        }
      />
      <div className="-mx-4 px-4 sm:mx-0 sm:px-0">
        <SegmentedControl label="Admin sections" value={tab} onChange={setTab} options={tabs.map((t) => ({ value: t.id, label: t.label, icon: t.Icon }))} />
      </div>
      <section aria-label={active?.label}>
        {tab === 'overview' && <OverviewTab can={can} onOpen={setTab} />}
        {tab === 'complaints' && <ComplaintsTab can={can} currentUid={currentUid} selected={item ?? null} onSelect={(id) => (id ? open('complaints', id) : open('complaints'))} />}
        {tab === 'developer' && <DeveloperTab selected={item ?? null} onSelect={(id) => (id ? open('developer', id) : open('developer'))} onOpenComplaint={(id) => open('complaints', id)} />}
        {tab === 'regions' && <RegionsTab />}
        {tab === 'users' && <UsersTab can={can} currentUid={currentUid} ask={setRequest} />}
        {tab === 'organisations' && <OrganisationsTab can={can} ask={setRequest} />}
        {tab === 'requests' && <OrgRequestsTab can={can} currentUid={currentUid} />}
        {tab === 'issuers' && <IssuerProfilesTab can={can} ask={setRequest} />}
        {tab === 'community' && <CommunityTab can={can} ask={setRequest} />}
        {tab === 'status' && <StatusTab />}
        {tab === 'announcements' && <AnnouncementsTab can={can} ask={setRequest} />}
        {tab === 'verifications' && <VerificationsTab can={can} ask={setRequest} />}
        {tab === 'plans' && <PlansTab can={can} ask={setRequest} />}
        {tab === 'billing' && <BillingTab can={can} ask={setRequest} />}
        {tab === 'integrations' && <IntegrationsTab can={can} />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'settings' && <SettingsTab can={can} ask={setRequest} />}
        {tab === 'security' && <SecurityTab />}
        {tab === 'admins' && <AdminsTab currentUid={currentUid} ask={setRequest} />}
        {tab === 'support' && <SupportTab can={can} />}
        {tab === 'experience' && <ExperienceTab can={can} />}
      </section>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </div>
  );
}
