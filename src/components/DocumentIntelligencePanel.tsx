import { AlertTriangle, Info } from 'lucide-react';
import type { DocumentIntelligenceReport } from '../types/security';

const FRAUD_LINE: Record<DocumentIntelligenceReport['fraudAnalysis'], string> = {
  included: 'No signs of editing were reported.',
  not_included: 'Not checked. The provider only read the text.',
  not_run: 'Not checked.',
};

/** A second reading of a receipt, invoice or bill by an outside provider. */
export function DocumentIntelligencePanel({ report }: { report: DocumentIntelligenceReport }) {
  const tampering = report.signals.filter((s) => s.kind === 'tampering');
  const context = report.signals.filter((s) => s.kind === 'context');
  const agrees = new Map(report.comparison.map((c) => [c.label, c.agrees]));
  return (
    <section className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 chekueit-print-card">
      <div>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Second reading by {report.provider}</h3>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">One source of evidence. The final result also uses ChekueIT's own checks.</p>
      </div>

      {report.status === 'completed' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div>
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">What it read</h4>
            {report.fields.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No details were read.</p>
            ) : (
              <dl className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {report.fields.map((f) => (
                  <div key={f.key} className="py-2 flex items-start justify-between gap-3">
                    <dt className="shrink-0 text-slate-500 dark:text-slate-400">{f.label}</dt>
                    <dd className="min-w-0 text-right font-medium text-slate-900 dark:text-slate-100 wrap-anywhere">
                      {f.value}
                      {agrees.has(f.label) && (
                        <span className={`block font-normal ${agrees.get(f.label) ? 'text-slate-500 dark:text-slate-400' : 'text-amber-800 dark:text-amber-300'}`}>
                          {agrees.get(f.label) ? "Same as ChekueIT's reading" : "ChekueIT's reading differs. Check it on the document."}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <div>
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Signs of editing</h4>
            {tampering.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">{FRAUD_LINE[report.fraudAnalysis]}</p>
            ) : (
              <ul className="space-y-2">
                {tampering.map((s) => (
                  <li key={s.title} className="flex items-start gap-2 text-xs">
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-red-700 dark:text-red-400" />
                    <span className="min-w-0 wrap-anywhere">
                      <strong className="font-semibold text-slate-900 dark:text-slate-100">{s.title}.</strong>{' '}
                      <span className="text-slate-600 dark:text-slate-400">{s.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {context.length > 0 && (
              <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">Also noted, and normal for genuine receipts: {context.map((s) => s.title.toLowerCase()).join(', ')}.</p>
            )}
          </div>
        </div>
      )}

      <ul className="space-y-1">
        {report.limitations.map((l) => (
          <li key={l} className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
            <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="min-w-0">{l}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
