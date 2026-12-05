import { humanizeCode } from '../lib/labels';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Download,
  KeyRound,
  LogIn,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
} from './ui/icons';
import { Badge, Card, EmptyState, Skeleton, type Tone } from './ui/primitives';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAuditLogs, type AuditLogDoc } from '../lib/storageService';
import type { UserRole } from '../types/security';

type AuditCategory =
  | 'all'
  | 'security_alerts'
  | 'auth_account'
  | 'organization'
  | 'api_keys'
  | 'verifications';

type DateRangeFilter = 'all' | 'today' | '7d' | '30d' | 'custom';

type SortField = 'createdAtIso' | 'category' | 'action' | 'actorEmail' | 'targetId';
type SortDirection = 'asc' | 'desc';

function classifyAuditEvent(log: AuditLogDoc): Exclude<AuditCategory, 'all'> {
  const action = log.action.toUpperCase();
  const target = log.targetType.toLowerCase();

  if (target === 'securityalert' || action.includes('ALERT')) {
    return 'security_alerts';
  }
  if (
    target === 'usersession' ||
    target === 'userprofile' ||
    action.startsWith('USER_')
  ) {
    return 'auth_account';
  }
  if (
    target === 'organization' ||
    target === 'authoritativerecord' ||
    action.startsWith('ORG_') ||
    action.startsWith('AUTHORITATIVE_')
  ) {
    return 'organization';
  }
  if (target === 'apikey' || action.startsWith('API_KEY_')) {
    return 'api_keys';
  }
  return 'verifications';
}

function getCategoryLabel(cat: Exclude<AuditCategory, 'all'>): string {
  switch (cat) {
    case 'security_alerts':
      return 'Security Alert';
    case 'auth_account':
      return 'Login & Account';
    case 'organization':
      return 'Org Management';
    case 'api_keys':
      return 'API Keys';
    case 'verifications':
      return 'Verification';
  }
}

const CATEGORY_TONE: Record<Exclude<AuditCategory, 'all'>, Tone> = {
  security_alerts: 'critical',
  auth_account: 'moderate',
  organization: 'low',
  api_keys: 'elevated',
  verifications: 'neutral',
};

const CATEGORY_ICON = {
  security_alerts: ShieldAlert,
  auth_account: LogIn,
  organization: Building2,
  api_keys: KeyRound,
  verifications: ShieldCheck,
} as const;

function CategoryBadge({ category }: { category: Exclude<AuditCategory, 'all'> }) {
  return (
    <Badge tone={CATEGORY_TONE[category]} icon={CATEGORY_ICON[category]}>
      {getCategoryLabel(category)}
    </Badge>
  );
}

export function AuditLogsView({
  uid,
  role,
  onSignIn,
}: {
  uid: string | null;
  role: UserRole;
  onSignIn: () => void;
}) {
  const [logs, setLogs] = useState<AuditLogDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<AuditCategory>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [customDate, setCustomDate] = useState('');

  const [sortField, setSortField] = useState<SortField>('createdAtIso');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const loadLogs = useCallback(async () => {
    if (!uid || role !== 'admin') return;
    setLoading(true);
    setError(null);
    try {
      const items = await fetchAuditLogs(uid, role, 250);
      setLogs(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch platform audit logs.');
    } finally {
      setLoading(false);
    }
  }, [uid, role]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const distinctActions = useMemo(() => {
    const set = new Set(logs.map((l) => l.action));
    return Array.from(set).sort();
  }, [logs]);

  const counts = useMemo(() => {
    let securityAlerts = 0;
    let authEvents = 0;
    let orgEvents = 0;
    for (const log of logs) {
      const cat = classifyAuditEvent(log);
      if (cat === 'security_alerts') securityAlerts += 1;
      else if (cat === 'auth_account') authEvents += 1;
      else if (cat === 'organization' || cat === 'api_keys') orgEvents += 1;
    }
    return {
      total: logs.length,
      securityAlerts,
      authEvents,
      orgEvents,
    };
  }, [logs]);

  const filteredAndSorted = useMemo(() => {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);

    const filtered = logs.filter((log) => {
      const cat = classifyAuditEvent(log);
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      if (actionFilter !== 'all' && log.action !== actionFilter) return false;

      const logDateIso = log.createdAtIso.slice(0, 10);
      if (dateRange === 'today' && logDateIso !== todayIso) return false;
      if (dateRange === '7d') {
        const diffDays = (now.getTime() - new Date(log.createdAtIso).getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > 7) return false;
      }
      if (dateRange === '30d') {
        const diffDays = (now.getTime() - new Date(log.createdAtIso).getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > 30) return false;
      }
      if (dateRange === 'custom' && customDate && logDateIso !== customDate) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          log.actorEmail.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          log.targetType.toLowerCase().includes(q) ||
          log.targetId.toLowerCase().includes(q) ||
          log.details.toLowerCase().includes(q) ||
          getCategoryLabel(cat).toLowerCase().includes(q)
        );
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'createdAtIso') {
        cmp = new Date(a.createdAtIso).getTime() - new Date(b.createdAtIso).getTime();
      } else if (sortField === 'category') {
        cmp = getCategoryLabel(classifyAuditEvent(a)).localeCompare(
          getCategoryLabel(classifyAuditEvent(b))
        );
      } else if (sortField === 'action') {
        cmp = a.action.localeCompare(b.action);
      } else if (sortField === 'actorEmail') {
        cmp = a.actorEmail.localeCompare(b.actorEmail);
      } else if (sortField === 'targetId') {
        cmp = a.targetId.localeCompare(b.targetId);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [logs, categoryFilter, actionFilter, dateRange, customDate, search, sortField, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'createdAtIso' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="size-3.5 text-ink-faint" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="size-3.5 text-brand" />
    ) : (
      <ArrowDown className="size-3.5 text-brand" />
    );
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'all' ||
    actionFilter !== 'all' ||
    dateRange !== 'all';

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setActionFilter('all');
    setDateRange('all');
    setCustomDate('');
  };

  const escapeCsvField = (value: string | number): string => {
    const str = String(value ?? '');
    const safeStr = /^[=+\-@]/.test(str) ? `'${str}` : str;
    if (/[",\r\n]/.test(safeStr)) {
      return `"${safeStr.replace(/"/g, '""')}"`;
    }
    return safeStr;
  };

  const handleExportCsv = () => {
    if (filteredAndSorted.length === 0) return;
    const headers = [
      'Timestamp (ISO)',
      'Category',
      'Action',
      'Actor Email',
      'Actor UID',
      'Target Type',
      'Target ID',
      'Details',
    ];
    const rows = filteredAndSorted.map((log) =>
      [
        log.createdAtIso,
        getCategoryLabel(classifyAuditEvent(log)),
        log.action,
        log.actorEmail,
        log.actorUid,
        log.targetType,
        log.targetId,
        log.details,
      ]
        .map(escapeCsvField)
        .join(',')
    );
    const csvContent = [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chekueit-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!uid) {
    return (
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center max-w-2xl mx-auto">
        <ScrollText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Administrator Sign-In Required</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 mb-6">
          Sign in with an authorized Administrator account to inspect platform-wide security alerts, user logins, and organization management logs.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-5 py-2.5 text-sm font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  if (role !== 'admin') {
    return (
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center max-w-2xl mx-auto">
        <ShieldAlert className="w-10 h-10 text-amber-600 dark:text-amber-400 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Administrator Access Required</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Your current role (<span className="font-mono uppercase font-semibold">{role}</span>) does not permit viewing platform-wide audit logs. You can inspect your personal activity trail under Settings.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Audit Events</span>
            <ScrollText className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-3xl font-semibold text-slate-900 dark:text-white mt-2 font-mono tabular-nums">
            {counts.total}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">Immutable Postgres ledger</div>
        </div>

        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Security Alerts</span>
            <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
          </div>
          <div className="text-3xl font-semibold text-red-700 dark:text-red-400 mt-2 font-mono tabular-nums">
            {counts.securityAlerts}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">High & critical risk detections</div>
        </div>

        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Logins & Sessions</span>
            <LogIn className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-3xl font-semibold text-slate-900 dark:text-white mt-2 font-mono tabular-nums">
            {counts.authEvents}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">Sign-ins, sign-outs & profile updates</div>
        </div>

        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Org & Key Changes</span>
            <Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-3xl font-semibold text-slate-900 dark:text-white mt-2 font-mono tabular-nums">
            {counts.orgEvents}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">Orgs, registry hashes & API keys</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor email, action, target ID, or details..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-md self-start lg:self-auto">
            {(
              [
                { id: 'all', label: 'All Events' },
                { id: 'security_alerts', label: 'Security Alerts' },
                { id: 'auth_account', label: 'Logins' },
                { id: 'organization', label: 'Org Changes' },
                { id: 'api_keys', label: 'API Keys' },
                { id: 'verifications', label: 'Scans' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  categoryFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by audit action"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Action Types</option>
              {distinctActions.map((act) => (
                <option key={act} value={act}>
                  {humanizeCode(act)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by date range"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="7d">Past 7 Days</option>
              <option value="30d">Past 30 Days</option>
              <option value="custom">Specific Date</option>
            </select>

            {dateRange === 'custom' && (
              <input
                type="date"
                aria-label="Select exact audit date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="px-2.5 py-1 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              {filteredAndSorted.length} / {logs.length} events
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="font-sans font-medium text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 whitespace-nowrap"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadLogs()}
              className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              disabled={filteredAndSorted.length === 0}
              onClick={handleExportCsv}
              className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="px-3 py-2 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-md text-xs text-red-800 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Audit events */}
      <Card padded={false} className="overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-4 sm:p-5 space-y-3" aria-busy="true" aria-label="Loading audit events">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={logs.length === 0 ? 'No audit events yet' : 'No matching events'}
            description={logs.length === 0 ? 'Account, organisation and security events will be recorded here.' : 'Try a different search or clear the filters.'}
          />
        ) : (
          <>
            {/* Phones & small tablets */}
            <ul className="md:hidden divide-y divide-line">
              {filteredAndSorted.map((log) => {
                const category = classifyAuditEvent(log);
                return (
                  <li key={log.id} className="px-4 py-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <CategoryBadge category={category} />
                      <time dateTime={log.createdAtIso} className="text-xs text-ink-faint tabular-nums shrink-0">
                        {new Date(log.createdAtIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                      </time>
                    </div>
                    <div className="text-[13px] font-semibold text-ink wrap-anywhere" title={log.action}>{humanizeCode(log.action)}</div>
                    {log.details && <p className="text-[13px] text-ink-muted leading-5">{log.details}</p>}
                    <div className="text-xs text-ink-faint wrap-anywhere">
                      {log.actorEmail} · <span>{humanizeCode(log.targetType)}</span> <span className="font-mono">{log.targetId.slice(0, 18)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Tablet landscape & desktop */}
            <div className="hidden md:block relative overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-sunken text-xs font-medium text-ink-muted">
                    <th scope="col" className="py-3 px-4 whitespace-nowrap" aria-sort={sortField === 'createdAtIso' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort('createdAtIso')} className="inline-flex items-center gap-1 hover:text-ink">
                        Timestamp
                        {renderSortIcon('createdAtIso')}
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4 whitespace-nowrap" aria-sort={sortField === 'category' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort('category')} className="inline-flex items-center gap-1 hover:text-ink">
                        Category
                        {renderSortIcon('category')}
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4 whitespace-nowrap" aria-sort={sortField === 'action' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort('action')} className="inline-flex items-center gap-1 hover:text-ink">
                        Action
                        {renderSortIcon('action')}
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4 whitespace-nowrap" aria-sort={sortField === 'actorEmail' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort('actorEmail')} className="inline-flex items-center gap-1 hover:text-ink">
                        Actor
                        {renderSortIcon('actorEmail')}
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4 whitespace-nowrap" aria-sort={sortField === 'targetId' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort('targetId')} className="inline-flex items-center gap-1 hover:text-ink">
                        Target
                        {renderSortIcon('targetId')}
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {filteredAndSorted.map((log) => (
                    <tr key={log.id} className="hover:bg-sunken transition-colors align-top">
                      <td className="py-3 px-4 text-ink-muted tabular-nums whitespace-nowrap">
                        {new Date(log.createdAtIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <CategoryBadge category={classifyAuditEvent(log)} />
                      </td>
                      <td className="py-3 px-4 text-[13px] font-semibold text-ink whitespace-nowrap" title={log.action}>{humanizeCode(log.action)}</td>
                      <td className="py-3 px-4 text-ink whitespace-nowrap">{log.actorEmail}</td>
                      <td className="py-3 px-4 font-mono text-xs text-ink-muted whitespace-nowrap">
                        <span className="text-ink-faint font-sans">{humanizeCode(log.targetType)}</span> {log.targetId.slice(0, 18)}
                      </td>
                      <td className="py-3 px-4 text-ink-muted min-w-[16rem]">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
