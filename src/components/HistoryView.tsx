import { dateLocale, inZone } from '../i18n';
import { Archive, ClipboardList, Download, Search, ShieldAlert, Trash2, X } from './ui/icons';
import { DateInput, Button, Card, cx, EmptyState, IconButton, Input, Notice, SegmentedControl, Select } from './ui/primitives';
import { useEffect, useRef, useState } from 'react';
import { exportBulkVerificationReportsZip } from '../lib/pdfExport';
import { span } from '../lib/planText';
import { hiddenReports } from '../lib/storageService';
import { canReport, draftFromRecord, startReport } from '../lib/reportDraft';
import type {
  RiskClassification,
  UnifiedVerificationRecord,
  VerificationStatus,
  VerificationType,
} from '../types/security';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';

/** On every risky check, however old: opens the scam report already filled in. */
function ReportButton({ rec, className }: { rec: UnifiedVerificationRecord; className?: string }) {
  if (!canReport(rec)) return null;
  return (
    <Button
      size="sm"
      icon={ShieldAlert}
      aria-label={`Report ${rec.subjectTitle} as a scam`}
      className={className}
      onClick={() => {
        const draft = draftFromRecord(rec);
        if (draft) startReport(draft);
      }}
    >
      Report
    </Button>
  );
}

type DateRangeFilter = 'all' | 'today' | '7d' | '30d' | 'custom';

export function HistoryView({
  records,
  onLoadOlder,
  onSelectReport,
  onDeleteRecord,
}: {
  records: UnifiedVerificationRecord[];
  /** Loads the next page of older records; null when all are loaded. */
  onLoadOlder: (() => Promise<void>) | null;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
  onDeleteRecord: (id: string) => Promise<void>;
}) {
  const [hidden, setHidden] = useState<{ count: number; days: number | null } | null>(null);
  useEffect(() => {
    hiddenReports().then(setHidden).catch(() => undefined);
  }, []);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const loadOlder = async () => {
    if (!onLoadOlder || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      await onLoadOlder();
    } catch (err) {
      setOlderError(err instanceof Error ? err.message : 'Older records could not be loaded.');
    } finally {
      setLoadingOlder(false);
    }
  };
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

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(dateLocale(), inZone({ dateStyle: 'medium', timeStyle: 'short' }));

  const checkbox =
    'size-4.5 shrink-0 rounded border-line-strong accent-[var(--brand)] cursor-pointer';

  const exportLabel = bulkExporting
    ? bulkProgress
      ? `Packing ${bulkProgress.completed}/${bulkProgress.total}`
      : 'Preparing ZIP'
    : `Export PDFs${selectedRecords.length > 0 ? ` (${selectedRecords.length})` : ''}`;

  return (
    <div className="space-y-4 min-w-0">
      {hidden && hidden.count > 0 && hidden.days && (
        <Notice tone="neutral" action={<a href="#/billing" className="text-sm font-medium underline underline-offset-2 whitespace-nowrap">See plans</a>}>
          {`Your plan shows the last ${span(hidden.days)}. ${hidden.count} older ${hidden.count === 1 ? 'report is' : 'reports are'} still saved and will show again on a larger plan.`}
        </Notice>
      )}
      {/* ------------------------------------------------------- Filters */}
      <Card className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1 lg:max-w-md">
            <Input
              type="search"
              leadingIcon={Search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, reference, date or risk"
              aria-label="Search verification records"
            />
          </div>
          <div className="min-w-0 lg:ms-auto">
            <SegmentedControl
              label="Filter by type"
              value={typeFilter}
              onChange={setTypeFilter}
              fill
              options={[
                { value: 'all', label: 'All' },
                { value: 'document', label: 'Documents' },
                { value: 'qr', label: 'QR' },
                { value: 'url', label: 'Links' },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Select
            aria-label="Filter by risk classification"
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value as 'all' | RiskClassification)}
          >
            <option value="all">All risk levels</option>
            <option value="Low Risk">Low (0–19)</option>
            <option value="Moderate Risk">Moderate (20–39)</option>
            <option value="Elevated Risk">Elevated (40–59)</option>
            <option value="High Risk">High (60–79)</option>
            <option value="Critical Risk">Critical (80–100)</option>
          </Select>
          <Select
            aria-label="Filter by verification status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | VerificationStatus)}
          >
            <option value="all">All statuses</option>
            <option value="VERIFIED">Verified</option>
            <option value="SAFE INDICATORS">Safe indicators</option>
            <option value="UNVERIFIED">Unverified</option>
            <option value="SUSPICIOUS">Suspicious</option>
            <option value="HIGH RISK">High risk</option>
          </Select>
          <Select
            aria-label="Filter by date range"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
          >
            <option value="all">All dates</option>
            <option value="today">Today</option>
            <option value="7d">Past 7 days</option>
            <option value="30d">Past 30 days</option>
            <option value="custom">Specific date</option>
          </Select>
          {dateRange === 'custom' && (
            <DateInput
              aria-label="Select exact date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              className="sm:col-span-3"
            />
          )}
        </div>

        <div className="flex flex-col gap-3 pt-3 border-t border-line sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 text-[13px] text-ink-muted">
            <span className="tabular-nums">
              {filtered.length} of {records.length} records
            </span>
            {hasActiveFilters && (
              <button type="button" onClick={resetFilters} className="font-medium text-brand hover:underline">
                Reset filters
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button
              size="sm"
              variant="primary"
              icon={Archive}
              loading={bulkExporting}
              disabled={selectedRecords.length === 0}
              onClick={() => void handleBulkExportZip()}
            >
              {exportLabel}
            </Button>
            <Button size="sm" icon={Download} disabled={filtered.length === 0} onClick={handleExportCsv}>
              Export CSV
            </Button>
          </div>
        </div>

        {selectedRecords.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-brand-soft text-brand-soft-ink rounded-2xl text-[13px]">
            <span className="min-w-0 font-medium tabular-nums">
              {selectedRecords.length} {selectedRecords.length === 1 ? 'record' : 'records'} selected
            </span>
            <button type="button" onClick={clearSelection} className="inline-flex items-center gap-1 font-medium shrink-0">
              <X className="size-4" />
              Clear
            </button>
          </div>
        )}

        {bulkError && (
          <div role="alert" className="px-3.5 py-2.5 bg-risk-critical-soft text-risk-critical-ink rounded-2xl text-[13px] wrap-break-word">
            {bulkError}
          </div>
        )}
      </Card>

      {/* ------------------------------------------------------- Results */}
      <Card padded={false} className="overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={records.length === 0 ? 'No verifications yet' : 'No matching records'}
            description={
              records.length === 0
                ? 'Documents, QR codes and links you check will be listed here.'
                : 'Try a different search or clear the filters.'
            }
            action={
              hasActiveFilters ? (
                <Button size="sm" onClick={resetFilters}>
                  Reset filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Phones & small tablets: stacked cards, nothing scrolls sideways */}
            <div className="md:hidden">
              <label className="flex items-center gap-3 px-4 py-3 border-b border-line text-[13px] font-medium text-ink-muted">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllFiltered}
                  className={checkbox}
                />
                Select all
              </label>
              <ul className="divide-y divide-line">
                {filtered.map((rec) => {
                  const isSelected = selectedIds.has(rec.id);
                  return (
                    <li key={rec.id} className={cx('flex items-start gap-3 px-4 py-3.5', isSelected && 'bg-brand-soft/50')}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${rec.referenceId}`}
                        checked={isSelected}
                        onChange={() => toggleSelectOne(rec.id)}
                        className={cx(checkbox, 'mt-1')}
                      />
                      <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onSelectReport(rec)}
                        className="w-full text-start"
                      >
                        <span dir="auto" className="block text-sm font-medium text-ink truncate">{rec.subjectTitle}</span>
                        <span className="block mt-0.5 font-mono text-[11.5px] text-ink-faint truncate">
                          {rec.referenceId} · {rec.type.toUpperCase()}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2">
                          <VerificationStatusBadge status={rec.verificationStatus} />
                          <RiskScorePill score={rec.riskScore} classification={rec.riskClassification} compact />
                        </span>
                        <span className="block mt-1.5 text-xs text-ink-faint tabular-nums">{formatDate(rec.createdAtIso)}</span>
                      </button>
                      <ReportButton rec={rec} className="mt-2.5" />
                      </div>
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        label="Delete verification record"
                        disabled={deletingId === rec.id}
                        onClick={() => void handleDelete(rec.id)}
                        className="-me-1.5 hover:text-risk-critical-ink"
                      />
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Tablet landscape & desktop: table, scrolls inside its own box */}
            <div className="hidden md:block relative overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="bg-sunken text-xs font-medium text-ink-muted">
                    <th scope="col" className="py-3 ps-5 pe-2 w-10">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all filtered verification records"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAllFiltered}
                        className={checkbox}
                      />
                    </th>
                    <th scope="col" className="py-3 px-3">Subject</th>
                    <th scope="col" className="py-3 px-3">Status</th>
                    <th scope="col" className="py-3 px-3">Risk</th>
                    <th scope="col" className="py-3 px-3 hidden xl:table-cell">Reference</th>
                    <th scope="col" className="py-3 px-3">Date</th>
                    <th scope="col" className="py-3 ps-3 pe-5 w-12"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {filtered.map((rec) => {
                    const isSelected = selectedIds.has(rec.id);
                    return (
                      <tr
                        key={rec.id}
                        onClick={() => onSelectReport(rec)}
                        className={cx('cursor-pointer transition-colors', isSelected ? 'bg-brand-soft/50' : 'hover:bg-sunken')}
                      >
                        <td className="py-3 ps-5 pe-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${rec.referenceId}`}
                            checked={isSelected}
                            onChange={() => toggleSelectOne(rec.id)}
                            className={checkbox}
                          />
                        </td>
                        <td className="py-3 px-3 max-w-[18rem]">
                          <span dir="auto" className="block font-medium text-ink truncate">{rec.subjectTitle}</span>
                          <span className="block text-xs text-ink-faint uppercase">{rec.type}</span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <VerificationStatusBadge status={rec.verificationStatus} />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <RiskScorePill score={rec.riskScore} classification={rec.riskClassification} />
                        </td>
                        <td className="py-3 px-3 font-mono text-xs text-ink-muted whitespace-nowrap hidden xl:table-cell">
                          {rec.referenceId}
                        </td>
                        <td className="py-3 px-3 text-ink-muted tabular-nums whitespace-nowrap">{formatDate(rec.createdAtIso)}</td>
                        <td className="py-3 ps-3 pe-5 text-end" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                          <ReportButton rec={rec} />
                          <IconButton
                            icon={Trash2}
                            size="sm"
                            label="Delete verification record"
                            disabled={deletingId === rec.id}
                            onClick={() => void handleDelete(rec.id)}
                            className="hover:text-risk-critical-ink"
                          />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {onLoadOlder && (
          <div className="flex flex-col items-center gap-2.5 px-4 py-4 border-t border-line text-center">
            <p className="text-[13px] text-ink-muted">Search, filters and export cover only the records loaded so far.</p>
            {olderError && <p role="alert" className="text-[13px] text-risk-critical-ink">{olderError}</p>}
            <Button size="sm" loading={loadingOlder} onClick={() => void loadOlder()}>
              Show older records
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
