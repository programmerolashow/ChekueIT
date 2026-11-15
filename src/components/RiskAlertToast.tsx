import { AlertOctagon, ArrowRight, ShieldAlert, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { UnifiedVerificationRecord } from '../types/security';

export interface RiskAlertItem {
  alertId: string;
  record: UnifiedVerificationRecord;
}

export function isHighOrCriticalRisk(record: UnifiedVerificationRecord): boolean {
  return (
    record.riskScore >= 60 ||
    record.riskClassification === 'High Risk' ||
    record.riskClassification === 'Critical Risk' ||
    record.verificationStatus === 'HIGH RISK'
  );
}

export function RiskAlertToast({
  alerts,
  onViewReport,
  onDismiss,
}: {
  alerts: RiskAlertItem[];
  onViewReport: (record: UnifiedVerificationRecord, alertId: string) => void;
  onDismiss: (alertId: string) => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [paused, setPaused] = useState(false);

  const latestAlert = alerts[0] || null;

  useEffect(() => {
    if (!latestAlert || paused) return;
    const timer = window.setTimeout(() => {
      onDismiss(latestAlert.alertId);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [latestAlert, paused, onDismiss]);

  return (
    <div
      className="fixed top-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-md pointer-events-none space-y-2.5 print:hidden"
      aria-live="assertive"
      aria-atomic="true"
    >
      <AnimatePresence initial={false}>
        {alerts.map((item) => {
          const { record, alertId } = item;
          const isCritical =
            record.riskScore >= 80 || record.riskClassification === 'Critical Risk';

          return (
            <motion.div
              key={alertId}
              role="alert"
              onMouseEnter={() => setPaused(true)}
              onMouseLeave={() => setPaused(false)}
              onFocus={() => setPaused(true)}
              onBlur={() => setPaused(false)}
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.98 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className={`pointer-events-auto rounded-lg bg-[#0B1220] text-slate-100 shadow-xl border ${
                isCritical ? 'border-red-500/80' : 'border-amber-500/75'
              }`}
            >
              <div className="p-4 flex items-start gap-3">
                <div
                  className={`p-2 rounded-md shrink-0 ${
                    isCritical
                      ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {isCritical ? (
                    <AlertOctagon className="w-5 h-5" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`text-xs font-bold uppercase tracking-wider ${
                          isCritical ? 'text-red-400' : 'text-amber-300'
                        }`}
                      >
                        {isCritical ? 'Critical Risk Alert' : 'High Risk Alert'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded tabular-nums ${
                          isCritical
                            ? 'bg-red-950 text-red-200 border border-red-700/60'
                            : 'bg-amber-950 text-amber-200 border border-amber-700/60'
                        }`}
                      >
                        {record.riskScore}/100
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDismiss(alertId)}
                      aria-label="Dismiss risk alert"
                      className="p-1 text-slate-400 hover:text-white rounded transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="text-sm font-semibold text-white truncate" title={record.subjectTitle}>
                    {record.subjectTitle}
                  </div>

                  <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">
                    {record.summary}
                  </p>

                  <div className="pt-1 flex items-center justify-between gap-3">
                    <span className="text-[11px] font-mono text-slate-400 uppercase">
                      {record.referenceId} · {record.type}
                    </span>
                    <button
                      type="button"
                      onClick={() => onViewReport(record, alertId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-950 bg-white rounded hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>View Report</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
