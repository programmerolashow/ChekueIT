import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { DocumentContext } from '../lib/analysisApi';
import { relativeTime } from '../lib/clipboard';
import type { BulkVerificationJob, UnifiedVerificationRecord, UserRole } from '../types/security';
import { BulkUploadProgressCard } from './BulkUploadProgressCard';
import { DocumentScanPanel } from './scan/DocumentScanPanel';
import { QrScanPanel } from './scan/QrScanPanel';
import { ScanResultCard } from './scan/ScanShared';
import type { SaveReportFn } from './scan/UrlScanPanel';
import { UrlScanPanel } from './scan/UrlScanPanel';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';
import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  FileCheck2,
  Globe,
  LogIn,
  QrCode,
  ShieldAlert,
  type IconComponent,
} from './ui/icons';
import { Button, Card, CardHeader, cx, EmptyState, PageHeader, SegmentedControl } from './ui/primitives';

export type NavPage =
  | 'dashboard'
  | 'documents'
  | 'qr'
  | 'url'
  | 'identity'
  | 'community'
  | 'extension'
  | 'agreements'
  | 'history'
  | 'reports'
  | 'organization'
  | 'integrations'
  | 'audit'
  | 'admin'
  | 'billing'
  | 'settings';

const TYPE_META: Record<UnifiedVerificationRecord['type'], { label: string; Icon: IconComponent }> = {
  document: { label: 'Document', Icon: FileCheck2 },
  qr: { label: 'QR code', Icon: QrCode },
  url: { label: 'Link', Icon: Globe },
};

const BANDS = [
  { key: 'low', label: 'Low', range: '0–19', min: 0, max: 19 },
  { key: 'moderate', label: 'Moderate', range: '20–39', min: 20, max: 39 },
  { key: 'elevated', label: 'Elevated', range: '40–59', min: 40, max: 59 },
  { key: 'high', label: 'High', range: '60–79', min: 60, max: 79 },
  { key: 'critical', label: 'Critical', range: '80–100', min: 80, max: 100 },
] as const;

/** Recharts needs concrete colours; read them from the theme tokens. */
function useChartTokens(isDark: boolean) {
  const [tokens, setTokens] = useState({ grid: '#e8ebef', axis: '#7d8696', total: '#3a6fd0', flagged: '#cf4d12', surface: '#ffffff' });
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    setTokens({
      grid: v('--chart-grid', '#e8ebef'),
      axis: v('--chart-axis', '#7d8696'),
      total: v('--chart-total', '#3a6fd0'),
      flagged: v('--chart-flagged', '#cf4d12'),
      surface: v('--surface', '#ffffff'),
    });
  }, [isDark]);
  return tokens;
}

export function DashboardView({
  records,
  role,
  isSignedIn,
  authToken,
  isDark,
  bulkJobs,
  onDismissBulkJob,
  onNavigate,
  onSelectReport,
  onSaveReport,
  onStartBulkDocumentUpload,
  onSignIn,
}: {
  records: UnifiedVerificationRecord[];
  role: UserRole;
  isSignedIn: boolean;
  authToken: string | null;
  isDark: boolean;
  bulkJobs: BulkVerificationJob[];
  onDismissBulkJob: (jobId: string) => void;
  onNavigate: (page: NavPage) => void;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
  onSaveReport: SaveReportFn;
  onStartBulkDocumentUpload: (files: File[], options?: DocumentContext) => void;
  onSignIn: () => void;
}) {
  const stats = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400_000;
    const recent = (r: UnifiedVerificationRecord) => new Date(r.createdAtIso).getTime() >= weekAgo;
    const docs = records.filter((r) => r.type === 'document');
    const qrs = records.filter((r) => r.type === 'qr');
    const threats = records.filter((r) => r.verificationStatus === 'HIGH RISK' || r.riskScore >= 60);
    const suspiciousDocs = docs.filter((r) => r.verificationStatus === 'SUSPICIOUS' || r.verificationStatus === 'HIGH RISK');
    return {
      docs: docs.length,
      docsWeek: docs.filter(recent).length,
      qrs: qrs.length,
      qrsWeek: qrs.filter(recent).length,
      threats: threats.length,
      threatsWeek: threats.filter(recent).length,
      suspiciousDocs: suspiciousDocs.length,
      suspiciousWeek: suspiciousDocs.filter(recent).length,
    };
  }, [records]);

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Overview"
        description={
          isSignedIn
            ? `Verification activity for your ${role === 'business' ? 'organisation' : role === 'admin' ? 'platform' : 'account'}.`
            : 'Check documents, QR codes and links for fraud before you trust them.'
        }
      />

      {!isSignedIn && (
        <Card className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 bg-brand-soft border-brand/30">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">You're in guest mode</p>
            <p className="text-[13px] text-ink-muted mt-0.5">Your last 30 checks stay in this browser only. Sign in to keep history across devices and share reports.</p>
          </div>
          <Button variant="primary" icon={LogIn} onClick={onSignIn} className="shrink-0">
            Sign in
          </Button>
        </Card>
      )}

      <QuickActions onNavigate={onNavigate} />

      <section aria-label="Key figures" className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <StatTile label="Documents analysed" value={stats.docs} week={stats.docsWeek} />
        <StatTile label="QR codes scanned" value={stats.qrs} week={stats.qrsWeek} />
        <StatTile label="Threats detected" value={stats.threats} week={stats.threatsWeek} tone="critical" hint="High or critical risk" />
        <StatTile label="Suspicious documents" value={stats.suspiciousDocs} week={stats.suspiciousWeek} tone="elevated" hint="Inconsistencies or edits" />
      </section>

      <BulkUploadProgressCard jobs={bulkJobs} onDismissJob={onDismissBulkJob} onSelectReport={onSelectReport} />

      <QuickCheck
        authToken={authToken}
        onSaveReport={onSaveReport}
        onSelectReport={onSelectReport}
        onStartBulkDocumentUpload={onStartBulkDocumentUpload}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <RiskMix records={records} />
        <TrendChart records={records} isDark={isDark} />
      </div>

      <RecentActivity records={records} isSignedIn={isSignedIn} onSelectReport={onSelectReport} onNavigate={onNavigate} />
    </div>
  );
}

/* ------------------------------------------------------------ Quick actions */

function QuickActions({ onNavigate }: { onNavigate: (p: NavPage) => void }) {
  const actions: Array<{ page: NavPage; label: string; short: string; text: string; Icon: IconComponent }> = [
    { page: 'documents', label: 'Verify a document', short: 'Document', text: 'Certificates, IDs, letters, receipts', Icon: FileCheck2 },
    { page: 'qr', label: 'Scan a QR code', short: 'QR code', text: 'Camera, photo or PDF', Icon: QrCode },
    { page: 'url', label: 'Check a link', short: 'Link', text: 'SMS, email or WhatsApp links', Icon: Globe },
  ];
  return (
    <nav aria-label="Start a verification" className="grid grid-cols-3 gap-2.5 sm:gap-4">
      {actions.map(({ page, label, short, text, Icon }) => (
        <button
          key={page}
          type="button"
          onClick={() => onNavigate(page)}
          className="group bg-surface border border-line rounded-2xl p-3 sm:p-5 text-left hover:border-line-strong active:bg-sunken transition-colors flex flex-col items-center sm:items-start gap-2 sm:gap-3"
        >
          <span className="size-11 sm:size-10 rounded-full bg-brand-soft text-brand flex items-center justify-center">
            <Icon weight="bold" className="size-5" />
          </span>
          <span className="min-w-0 text-center sm:text-left">
            <span className="block text-[13px] sm:text-[15px] font-medium text-ink">
              <span className="sm:hidden">{short}</span>
              <span className="hidden sm:inline">{label}</span>
            </span>
            <span className="hidden sm:block text-[13px] text-ink-muted mt-0.5">{text}</span>
          </span>
          <ArrowRight className="hidden sm:block size-4 text-ink-faint mt-auto self-end group-hover:text-ink transition-colors" />
        </button>
      ))}
    </nav>
  );
}

/* --------------------------------------------------------------- Stat tile */

function StatTile({
  label,
  value,
  week,
  tone,
  hint,
}: {
  label: string;
  value: number;
  week: number;
  tone?: 'critical' | 'elevated';
  hint?: string;
}) {
  return (
    <Card className="flex flex-col gap-1.5 sm:gap-2">
      <span className="text-[13px] text-ink-muted leading-tight">{label}</span>
      <span
        className={cx(
          'text-[28px] sm:text-[32px] leading-none font-semibold tabular-nums tracking-tight',
          tone === 'critical' && value > 0 ? 'text-risk-critical-ink' : tone === 'elevated' && value > 0 ? 'text-risk-elevated-ink' : 'text-ink'
        )}
      >
        {value.toLocaleString()}
      </span>
      <span className="text-xs text-ink-faint">
        {week > 0 ? `+${week} in the last 7 days` : hint ?? 'None in the last 7 days'}
      </span>
    </Card>
  );
}

/* -------------------------------------------------------------- Quick check */

type QuickTab = 'url' | 'qr' | 'document';

function QuickCheck({
  authToken,
  onSaveReport,
  onSelectReport,
  onStartBulkDocumentUpload,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onSelectReport: (r: UnifiedVerificationRecord) => void;
  onStartBulkDocumentUpload: (files: File[], options?: DocumentContext) => void;
}) {
  const [tab, setTab] = useState<QuickTab>('url');
  const [result, setResult] = useState<UnifiedVerificationRecord | null>(null);

  return (
    <Card className="space-y-4">
      <CardHeader title="Quick check" description="Run a check without leaving the overview." />
      {result ? (
        <ScanResultCard record={result} onOpenReport={() => onSelectReport(result)} onReset={() => setResult(null)} />
      ) : (
        <>
          <SegmentedControl
            label="Quick check type"
            value={tab}
            onChange={setTab}
            fill
            options={[
              { value: 'url', label: 'Link', icon: Globe },
              { value: 'qr', label: 'QR code', icon: QrCode },
              { value: 'document', label: 'Document', icon: FileCheck2 },
            ]}
          />
          {tab === 'url' && <UrlScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={setResult} compact />}
          {tab === 'qr' && <QrScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={setResult} compact />}
          {tab === 'document' && (
            <DocumentScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={setResult} onStartBulk={onStartBulkDocumentUpload} compact />
          )}
        </>
      )}
    </Card>
  );
}

/* ----------------------------------------------------------------- Risk mix */

/**
 * Part-to-whole of five ordered severity bands: one segmented bar (2px surface
 * gaps) plus a labelled row per band, so identity never relies on colour alone.
 */
function RiskMix({ records }: { records: UnifiedVerificationRecord[] }) {
  const total = records.length;
  const rows = BANDS.map((b) => {
    const count = records.filter((r) => r.riskScore >= b.min && r.riskScore <= b.max).length;
    return { ...b, count, pct: total ? (count / total) * 100 : 0 };
  });

  return (
    <Card className="space-y-5">
      <CardHeader title="Risk mix" description={total ? `${total.toLocaleString()} checks by risk score` : 'Risk score distribution'} />
      {total === 0 ? (
        <EmptyState icon={ShieldAlert} title="No checks yet" description="Run your first check to see how risk is distributed." className="py-6!" />
      ) : (
        <>
          <div className="flex h-3 gap-0.5 rounded-full overflow-hidden" role="img" aria-label={rows.map((r) => `${r.label} ${r.count}`).join(', ')}>
            {rows
              .filter((r) => r.count > 0)
              .map((r) => (
                <span key={r.key} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${r.pct}%`, background: `var(--risk-${r.key})` }} title={`${r.label}: ${r.count}`} />
              ))}
          </div>
          <dl className="divide-y divide-line">
            {rows.map((r) => (
              <div key={r.key} className="flex items-center gap-3 py-2.5">
                <span className="size-2.5 rounded-full shrink-0" style={{ background: `var(--risk-${r.key})` }} aria-hidden="true" />
                <dt className="text-sm text-ink flex-1">
                  {r.label} <span className="text-ink-faint text-xs font-mono">{r.range}</span>
                </dt>
                <dd className="text-sm font-mono tabular-nums text-ink">{r.count.toLocaleString()}</dd>
                <dd className="text-xs font-mono tabular-nums text-ink-faint w-10 text-right">{Math.round(r.pct)}%</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------- Trend */

function TrendChart({ records, isDark }: { records: UnifiedVerificationRecord[]; isDark: boolean }) {
  const t = useChartTokens(isDark);
  const days = useMemo(() => {
    const today = new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() - (6 - i));
      const key = d.toLocaleDateString('en-CA'); // local YYYY-MM-DD
      const dayRecords = records.filter((r) => new Date(r.createdAtIso).toLocaleDateString('en-CA') === key);
      return {
        key,
        label: d.toLocaleDateString(undefined, { weekday: 'short' }),
        full: d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }),
        total: dayRecords.length,
        flagged: dayRecords.filter((r) => r.riskScore >= 40).length,
      };
    });
  }, [records]);
  const weekTotal = days.reduce((s, d) => s + d.total, 0);
  const weekFlagged = days.reduce((s, d) => s + d.flagged, 0);

  return (
    <Card className="space-y-4">
      <CardHeader title="Last 7 days" description={`${weekTotal} checks · ${weekFlagged} elevated or worse`} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted" aria-hidden="true">
        <LegendItem color={t.total} label="All checks" />
        <LegendItem color={t.flagged} label="Elevated or worse (40+)" />
      </div>
      <div className="h-52 sm:h-56 -ml-3" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={t.grid} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: t.axis }} axisLine={false} tickLine={false} interval={0} />
            <YAxis allowDecimals={false} width={32} tick={{ fontSize: 11, fill: t.axis }} axisLine={false} tickLine={false} />
            <Tooltip content={<TrendTooltip totalColor={t.total} flaggedColor={t.flagged} />} cursor={{ stroke: t.axis, strokeDasharray: '3 3' }} />
            <Line type="monotone" dataKey="total" name="All checks" stroke={t.total} strokeWidth={2} dot={{ r: 4, fill: t.total, stroke: t.surface, strokeWidth: 2 }} activeDot={{ r: 5, stroke: t.surface, strokeWidth: 2 }} isAnimationActive={false} />
            <Line type="monotone" dataKey="flagged" name="Elevated or worse" stroke={t.flagged} strokeWidth={2} dot={{ r: 4, fill: t.flagged, stroke: t.surface, strokeWidth: 2 }} activeDot={{ r: 5, stroke: t.surface, strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      {/* Screen-reader equivalent of the chart */}
      <div className="sr-only">
      <table>
        <caption>Checks per day, last 7 days</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">All checks</th>
            <th scope="col">Elevated or worse</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.key}>
              <th scope="row">{d.full}</th>
              <td>{d.total}</td>
              <td>{d.flagged}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </Card>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-0.5 w-4 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function TrendTooltip({
  active,
  payload,
  totalColor,
  flaggedColor,
}: Partial<TooltipContentProps<number, string>> & { totalColor: string; flaggedColor: string }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as { full: string; total: number; flagged: number };
  return (
    <div className="bg-surface border border-line rounded-xl px-3 py-2 text-xs">
      <div className="font-medium text-ink mb-1">{d.full}</div>
      <div className="flex items-center gap-2 text-ink-muted">
        <span className="size-2 rounded-full" style={{ background: totalColor }} /> All checks
        <span className="ml-auto pl-3 font-mono tabular-nums text-ink">{d.total}</span>
      </div>
      <div className="flex items-center gap-2 text-ink-muted">
        <span className="size-2 rounded-full" style={{ background: flaggedColor }} /> Elevated or worse
        <span className="ml-auto pl-3 font-mono tabular-nums text-ink">{d.flagged}</span>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- Recent activity */

function RecentActivity({
  records,
  isSignedIn,
  onSelectReport,
  onNavigate,
}: {
  records: UnifiedVerificationRecord[];
  isSignedIn: boolean;
  onSelectReport: (r: UnifiedVerificationRecord) => void;
  onNavigate: (p: NavPage) => void;
}) {
  const recent = records.slice(0, 8);
  return (
    <Card padded={false}>
      <div className="p-4 sm:p-5">
        <CardHeader
          title="Recent activity"
          description={isSignedIn ? 'Synced to your account' : 'Stored in this browser only'}
          action={
            records.length > 0 ? (
              <Button size="sm" variant="ghost" iconRight={ChevronRight} onClick={() => onNavigate('history')}>
                View all
              </Button>
            ) : undefined
          }
        />
      </div>
      {recent.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title="No checks yet"
          description="Results from documents, QR codes and links you check will appear here."
          className="border-t border-line"
          action={
            <Button variant="primary" onClick={() => onNavigate('url')}>
              Check a link
            </Button>
          }
        />
      ) : (
        <ul className="border-t border-line divide-y divide-line">
          {recent.map((r) => {
            const meta = TYPE_META[r.type];
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onSelectReport(r)}
                  className="w-full flex items-center gap-3 px-4 sm:px-5 py-3 text-left hover:bg-sunken active:bg-sunken transition-colors"
                >
                  <span className="size-10 rounded-full bg-sunken flex items-center justify-center shrink-0" title={meta.label}>
                    <meta.Icon className="size-4.5 text-ink-muted" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink truncate">{r.subjectTitle}</span>
                    <span className="flex items-center gap-2 mt-1 flex-wrap">
                      <VerificationStatusBadge status={r.verificationStatus} />
                      <span className="text-xs text-ink-faint">
                        {meta.label} · {relativeTime(r.createdAtIso)}
                      </span>
                    </span>
                  </span>
                  <span className="hidden sm:block">
                    <RiskScorePill score={r.riskScore} classification={r.riskClassification} />
                  </span>
                  <span className="sm:hidden">
                    <RiskScorePill score={r.riskScore} classification={r.riskClassification} compact />
                  </span>
                  <ChevronRight className="size-4 text-ink-faint shrink-0" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
