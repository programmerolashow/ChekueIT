import { ArrowUpRight, FileSearch, Link2, QrCode, ShieldAlert } from 'lucide-react';
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  BulkVerificationJob,
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
  UserRole,
} from '../types/security';
import { BulkUploadProgressCard } from './BulkUploadProgressCard';
import { QuickScanWidget } from './QuickScanWidget';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';

export type NavPage =
  | 'dashboard'
  | 'documents'
  | 'qr'
  | 'url'
  | 'history'
  | 'reports'
  | 'organization'
  | 'integrations'
  | 'audit'
  | 'settings';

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
  onSaveReport: (
    type: 'document' | 'qr',
    subjectTitle: string,
    report: DocumentAnalysisReport | UrlAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
  onStartBulkDocumentUpload: (
    files: File[],
    options?: { expectedIssuer?: string }
  ) => void;
}) {
  const docsAnalyzed = records.filter((r) => r.type === 'document').length;
  const qrScanned = records.filter((r) => r.type === 'qr').length;
  const threatsDetected = records.filter(
    (r) => r.verificationStatus === 'HIGH RISK' || r.riskScore >= 60
  ).length;
  const suspiciousDocs = records.filter(
    (r) => r.type === 'document' && (r.verificationStatus === 'SUSPICIOUS' || r.verificationStatus === 'HIGH RISK')
  ).length;

  const riskBuckets = [
    { name: 'Low (0–19)', count: records.filter((r) => r.riskScore <= 19).length, hex: '#059669' },
    { name: 'Moderate (20–39)', count: records.filter((r) => r.riskScore >= 20 && r.riskScore <= 39).length, hex: '#0284c7' },
    { name: 'Elevated (40–59)', count: records.filter((r) => r.riskScore >= 40 && r.riskScore <= 59).length, hex: '#d97706' },
    { name: 'High (60–79)', count: records.filter((r) => r.riskScore >= 60 && r.riskScore <= 79).length, hex: '#ea580c' },
    { name: 'Critical (80–100)', count: records.filter((r) => r.riskScore >= 80).length, hex: '#dc2626' },
  ];
  const nonEmptyRiskBuckets = riskBuckets.filter((b) => b.count > 0);

  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (6 - i));
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const dayRecords = records.filter((r) => r.createdAtIso.slice(0, 10) === key);
    return {
      key,
      label,
      total: dayRecords.length,
      flagged: dayRecords.filter((r) => r.riskScore >= 40).length,
    };
  });

  const recentRecords = records.slice(0, 8);

  return (
    <div className="space-y-6">
      {/* Quick Verification Launch Strip */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Verification Workspace</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Inspect uploaded documents, decode camera or file QR codes, and evaluate destination URLs against live threat intelligence and context-mismatch checks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('documents')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors whitespace-nowrap shrink-0"
          >
            <FileSearch className="w-4 h-4" />
            <span>Verify Document</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('qr')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <QrCode className="w-4 h-4" />
            <span>Scan QR Code</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('url')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Link2 className="w-4 h-4" />
            <span>Check URL</span>
          </button>
        </div>
      </div>

      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Documents Analysed</div>
          <div className="text-3xl font-semibold text-slate-900 dark:text-white mt-2 font-mono tabular-nums">{docsAnalyzed}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">PDF, PNG & JPEG forensic scans</div>
        </div>
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total QR Codes Scanned</div>
          <div className="text-3xl font-semibold text-slate-900 dark:text-white mt-2 font-mono tabular-nums">{qrScanned}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">Camera, upload & payload audits</div>
        </div>
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Threats Detected</div>
          <div className="text-3xl font-semibold text-red-700 dark:text-red-400 mt-2 font-mono tabular-nums">{threatsDetected}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">High or critical risk verdicts</div>
        </div>
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Suspicious Documents</div>
          <div className="text-3xl font-semibold text-amber-700 dark:text-amber-400 mt-2 font-mono tabular-nums">{suspiciousDocs}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">Inconsistencies or anomalies flagged</div>
        </div>
      </div>

      {/* Live Bulk Verification Upload Progress Indicator */}
      <BulkUploadProgressCard
        jobs={bulkJobs}
        onDismissJob={onDismissBulkJob}
        onSelectReport={onSelectReport}
      />

      {/* Inline Quick Scan Widget (Document Uploader & QR Scanner) */}
      <QuickScanWidget
        authToken={authToken}
        onSaveReport={onSaveReport}
        onSelectReport={onSelectReport}
        onOpenFullTool={(page) => onNavigate(page)}
        onStartBulkDocumentUpload={onStartBulkDocumentUpload}
      />

      {/* Risk Severity Distribution & 7-Day Verification Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Risk Severity Distribution</h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">{records.length} total scans</span>
          </div>
          {records.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
              No verification records yet. Run a document, QR, or URL check to populate risk severity distribution.
            </div>
          ) : (
            <div className="h-52 w-full grid grid-cols-1 sm:grid-cols-12 items-center gap-4">
              <div className="sm:col-span-6 h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={nonEmptyRiskBuckets}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={44}
                      outerRadius={74}
                      paddingAngle={2}
                      stroke={isDark ? '#0B1220' : '#ffffff'}
                      strokeWidth={2}
                    >
                      {nonEmptyRiskBuckets.map((entry) => (
                        <Cell key={entry.name} fill={entry.hex} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid #1e293b',
                        borderRadius: '6px',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                      itemStyle={{ color: '#f8fafc' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="sm:col-span-6 space-y-2">
                {riskBuckets.map((bucket) => {
                  const pct = records.length > 0 ? Math.round((bucket.count / records.length) * 100) : 0;
                  return (
                    <div key={bucket.name} className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: bucket.hex }}
                          aria-hidden="true"
                        />
                        <span className="text-slate-700 dark:text-slate-200 font-medium truncate">{bucket.name}</span>
                      </div>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                        {bucket.count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Verification Trends (7 Days)</h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Activity Intensity</span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={days} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#1e293b' : '#e2e8f0'} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }}
                  axisLine={{ stroke: isDark ? '#1e293b' : '#e2e8f0' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid #1e293b',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                  labelStyle={{ color: '#cbd5e1', fontWeight: 600 }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px', color: isDark ? '#cbd5e1' : '#334155' }} />
                <Line
                  type="monotone"
                  dataKey="total"
                  name="Total Scans"
                  stroke={isDark ? '#3b82f6' : '#1d4ed8'}
                  strokeWidth={2}
                  dot={{ r: 3.5, fill: isDark ? '#3b82f6' : '#1d4ed8', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="flagged"
                  name="Elevated / High Risk"
                  stroke={isDark ? '#f87171' : '#dc2626'}
                  strokeWidth={2}
                  dot={{ r: 3.5, fill: isDark ? '#f87171' : '#dc2626', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Verification Activity Table */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Verification Activity</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isSignedIn
                ? `Synced to your ${role} account history`
                : 'Session-local guest history · Sign in with Google to persist across devices'}
            </p>
          </div>
          {records.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
            >
              <span>View All</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {recentRecords.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">No verifications recorded yet</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Use Quick Scan above or open a verification workspace to inspect a document, QR code, or URL.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('documents')}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
            >
              Start First Verification
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#11192C] border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-4">Reference</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Risk Score</th>
                  <th className="py-2.5 px-4 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {recentRecords.map((rec) => (
                  <tr
                    key={rec.id}
                    onClick={() => onSelectReport(rec)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">{rec.referenceId}</td>
                    <td className="py-2.5 px-4 uppercase font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">{rec.type}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 max-w-xs truncate">{rec.subjectTitle}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <VerificationStatusBadge status={rec.verificationStatus} />
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <RiskScorePill score={rec.riskScore} classification={rec.riskClassification} />
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(rec.createdAtIso).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
