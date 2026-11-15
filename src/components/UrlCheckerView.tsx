import { AlertCircle, Globe, Loader2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { UnifiedVerificationRecord, UrlAnalysisReport } from '../types/security';
import { ReportDetailView } from './ReportDetailView';

export function UrlCheckerView({
  authToken,
  onSaveReport,
}: {
  authToken: string | null;
  onSaveReport: (
    type: 'url',
    subjectTitle: string,
    report: UrlAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
}) {
  const [urlInput, setUrlInput] = useState('');
  const [intendedPurpose, setIntendedPurpose] = useState('');
  const [expectedDomain, setExpectedDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestRecord, setLatestRecord] = useState<UnifiedVerificationRecord | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/analyze/url', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: urlInput.trim(),
          intendedPurpose: intendedPurpose.trim() || undefined,
          expectedDomain: expectedDomain.trim() || undefined,
        }),
      });

      const data = (await res.json()) as { report?: UrlAnalysisReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'URL inspection failed.');
      }

      const saved = await onSaveReport('url', data.report.destinationDomain || urlInput.trim(), data.report);
      setLatestRecord(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete URL check.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
        <div className="flex items-start gap-3">
          <Globe className="w-5 h-5 text-blue-700 dark:text-blue-400 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">URL Security & Phishing Inspector</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Safely traces redirect chains with SSRF protection, checks TLS certificates, inspects Punycode/homographs, queries RDAP domain age, and evaluates URLhaus & OpenPhish threat feeds.
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Target URL</label>
            <input
              type="text"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.org/verify?ref=123"
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Stated Purpose (Optional Context Check)
              </label>
              <input
                type="text"
                value={intendedPurpose}
                onChange={(e) => setIntendedPurpose(e.target.value)}
                placeholder="e.g., Bank invoice payment portal"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Expected Official Domain (Optional)
              </label>
              <input
                type="text"
                value={expectedDomain}
                onChange={(e) => setExpectedDomain(e.target.value)}
                placeholder="e.g., portal.institution.edu"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md flex items-start gap-2 text-xs text-red-800 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Server blocks private, loopback, and metadata IP ranges before fetching.
          </span>
          <button
            type="submit"
            disabled={loading || !urlInput.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Inspecting URL...</span>
              </>
            ) : (
              <span>Analyze URL</span>
            )}
          </button>
        </div>
      </form>

      {latestRecord && <ReportDetailView record={latestRecord} authToken={authToken} />}
    </div>
  );
}
