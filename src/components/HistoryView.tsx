import { Archive, Download, Loader2, Search, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { exportBulkVerificationReportsZip } from '../lib/pdfExport';
import type {
  RiskClassification,
  UnifiedVerificationRecord,
  VerificationStatus,
  VerificationType,
} from '../types/security';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';

type DateRangeFilter = 'all' | 'today' | '7d' | '30d' | 'custom';

export function HistoryView({
  records,
  onSelectReport,
  onDeleteRecord,
}: {
  records: UnifiedVerificationRecord[];
  onSelectReport: (record: UnifiedVerificationRecord) => void;
  onDeleteRecord: (id: string) => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | VerificationType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | VerificationStatus>('all');
  const [riskFilter, setRiskFilter] = useState<'all' | RiskClassification>('all');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [customDate, setCustomDate] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkExporting, setBulkExporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ completed: number; total: number } | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const validIds = new Set(records.map((r) => r.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [records]);

  const now = new Date();
  const todayIsoDate = now.toISOString().slice(0, 10);

  const filtered = records.filter((rec) => {
    if (typeFilter !== 'all' && rec.type !== typeFilter) return false;
    if (statusFilter !== 'all' && rec.verificationStatus !== statusFilter) return false;
    if (riskFilter !== 'all' && rec.riskClassification !== riskFilter) return false;

    const recDateIso = rec.createdAtIso.slice(0, 10);
    if (dateRange === 'today' && recDateIso !== todayIsoDate) return false;
    if (dateRange === '7d') {
      const diffDays = (now.getTime() - new Date(rec.createdAtIso).getTime()) / (1000 * 60 * 24 * 60);
      if (diffDays > 7) return false;
    }
    if (dateRange === '30d') {
      const diffDays = (now.getTime() - new Date(rec.createdAtIso).getTime()) / (1000 * 60 * 60 * 24);
      if (diffDays > 30) return false;
    }
    if (dateRange === 'custom' && customDate && recDateIso !== customDate) return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const dateStr = new Date(rec.createdAtIso).toLocaleDateString().toLowerCase();
      return (
        rec.subjectTitle.toLowerCase().includes(q) ||
        rec.referenceId.toLowerCase().includes(q) ||
        rec.summary.toLowerCase().includes(q) ||
        rec.riskClassification.toLowerCase().includes(q) ||
        recDateIso.includes(q) ||
        dateStr.includes(q)
      );
    }
    return true;
  });

  const filteredSelectedCount = filtered.filter((r) => selectedIds.has(r.id)).length;
  const allFilteredSelected = filtered.length > 0 && filteredSelectedCount === filtered.length;
  const someFilteredSelected = filteredSelectedCount > 0 && filteredSelectedCount < filtered.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filtered.forEach((r) => next.delete(r.id));
      } else {
        filtered.forEach((r) => next.add(r.id));
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    typeFilter !== 'all' ||
    statusFilter !== 'all' ||
    riskFilter !== 'all' ||
    dateRange !== 'all';

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setStatusFilter('all');
    setRiskFilter('all');
    setDateRange('all');
    setCustomDate('');
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteRecord(id);
    } finally {
      setDeletingId(null);
    }
  };

  const escapeCsvField = (value: string | number): string => {
    const str = String(value ?? '');
    // Prevent spreadsheet formula injection on leading =, +, -, @
    const safeStr = /^[=+\-@]/.test(str) ? `'${str}` : str;
    if (/[",\r\n]/.test(safeStr)) {
      return `"${safeStr.replace(/"/g, '""')}"`;
    }
    return safeStr;
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      'Reference ID',
      'Type',
      'Subject',
      'Verification Status',
      'Risk Score',
      'Risk Classification',
      'Summary',
      'Timestamp (ISO)',
    ];
    const rows = filtered.map((rec) =>
      [
        rec.referenceId,
        rec.type.toUpperCase(),
        rec.subjectTitle,
        rec.verificationStatus,
        rec.riskScore,
        rec.riskClassification,
        rec.summary,
        rec.createdAtIso,
      ]
        .map(escapeCsvField)
        .join(',')
    );
    const csvContent = [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chekueit-verifications-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectedRecords = records.filter((r) => selectedIds.has(r.id));

  const handleBulkExportZip = async () => {
    if (selectedRecords.length === 0 || bulkExporting) return;
    setBulkExporting(true);
    setBulkError(null);
    setBulkProgress({ completed: 0, total: selectedRecords.length });
    try {
      await exportBulkVerificationReportsZip(selectedRecords, (completed, total) => {
        setBulkProgress({ completed, total });
      });
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Unable to generate bulk PDF ZIP archive.');
    } finally {
      setBulkExporting(false);
      setBulkProgress(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, reference ID, date, or risk level..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-md self-start lg:self-auto">
            {(['all', 'document', 'qr', 'url'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === t
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t === 'all' ? 'All Types' : t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by risk classification"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as 'all' | RiskClassification)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Risk Classifications</option>
              <option value="Low Risk">Low Risk (0–19)</option>
              <option value="Moderate Risk">Moderate Risk (20–39)</option>
              <option value="Elevated Risk">Elevated Risk (40–59)</option>
              <option value="High Risk">High Risk (60–79)</option>
              <option value="Critical Risk">Critical Risk (80–100)</option>
            </select>

            <select
              aria-label="Filter by verification status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | VerificationStatus)}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Statuses</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="SAFE INDICATORS">SAFE INDICATORS</option>
              <option value="UNVERIFIED">UNVERIFIED</option>
              <option value="SUSPICIOUS">SUSPICIOUS</option>
              <option value="HIGH RISK">HIGH RISK</option>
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
                aria-label="Select exact date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="px-2.5 py-1 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              {filtered.length} / {records.length} records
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
              disabled={selectedRecords.length === 0 || bulkExporting}
              onClick={() => void handleBulkExportZip()}
              className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {bulkExporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {bulkProgress
                      ? `Packing PDFs (${bulkProgress.completed}/${bulkProgress.total})...`
                      : 'Generating ZIP...'}
                  </span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5" />
                  <span>
                    Export PDFs (ZIP){selectedRecords.length > 0 ? ` · ${selectedRecords.length}` : ''}
                  </span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={handleExportCsv}
              className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export to CSV</span>
            </button>
          </div>
        </div>

        {selectedRecords.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md text-xs">
            <span className="text-slate-700 dark:text-slate-200 font-medium tabular-nums">
              {selectedRecords.length} verification {selectedRecords.length === 1 ? 'record' : 'records'} selected for bulk PDF export
            </span>
            <button
              type="button"
              onClick={clearSelection}
              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear Selection</span>
            </button>
          </div>
        )}

        {bulkError && (
          <div className="px-3 py-2 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-md text-xs text-red-800 dark:text-red-300">
            {bulkError}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No verification records match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#11192C] border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 pl-4 pr-2 w-10">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="Select all filtered verification records"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-[#0F172A] text-blue-700 focus:ring-2 focus:ring-blue-600 cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-4">Reference</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Risk Score</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {filtered.map((rec) => {
                  const isSelected = selectedIds.has(rec.id);
                  return (
                    <tr
                      key={rec.id}
                      onClick={() => onSelectReport(rec)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/30 hover:bg-blue-50 dark:hover:bg-blue-950/45'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td
                        className="py-2.5 pl-4 pr-2 w-10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select ${rec.referenceId}`}
                          checked={isSelected}
                          onChange={() => toggleSelectOne(rec.id)}
                          className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-[#0F172A] text-blue-700 focus:ring-2 focus:ring-blue-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">{rec.referenceId}</td>
                      <td className="py-2.5 px-4 font-mono uppercase text-slate-600 dark:text-slate-400 whitespace-nowrap">{rec.type}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 max-w-xs truncate">{rec.subjectTitle}</td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <VerificationStatusBadge status={rec.verificationStatus} />
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <RiskScorePill score={rec.riskScore} classification={rec.riskClassification} />
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(rec.createdAtIso).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={deletingId === rec.id}
                          onClick={() => void handleDelete(rec.id)}
                          title="Delete verification record"
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/60 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

