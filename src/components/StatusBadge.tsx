import { AlertOctagon, AlertTriangle, CheckCircle2, HelpCircle, ShieldCheck, XCircle } from 'lucide-react';
import type { RiskClassification, VerificationStatus } from '../types/security';

export function VerificationStatusBadge({ status }: { status: VerificationStatus }) {
  const config: Record<
    VerificationStatus,
    { label: string; classes: string; Icon: typeof ShieldCheck }
  > = {
    VERIFIED: {
      label: 'VERIFIED',
      classes: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80',
      Icon: ShieldCheck,
    },
    'SAFE INDICATORS': {
      label: 'SAFE INDICATORS',
      classes: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/80',
      Icon: CheckCircle2,
    },
    UNVERIFIED: {
      label: 'UNVERIFIED',
      classes: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
      Icon: HelpCircle,
    },
    SUSPICIOUS: {
      label: 'SUSPICIOUS',
      classes: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80',
      Icon: AlertTriangle,
    },
    'HIGH RISK': {
      label: 'HIGH RISK',
      classes: 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800/80',
      Icon: AlertOctagon,
    },
    'ANALYSIS FAILED': {
      label: 'ANALYSIS FAILED',
      classes: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
      Icon: XCircle,
    },
  };

  const { label, classes, Icon } = config[status] || config.UNVERIFIED;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold tracking-tight border rounded-md whitespace-nowrap shrink-0 ${classes}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function RiskScorePill({
  score,
  classification,
}: {
  score: number;
  classification: RiskClassification;
}) {
  let colorClass = 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80';
  if (score >= 80) colorClass = 'text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80';
  else if (score >= 60) colorClass = 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80';
  else if (score >= 40) colorClass = 'text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/60 border-orange-200 dark:border-orange-800/80';
  else if (score >= 20) colorClass = 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800/80';

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border rounded-md whitespace-nowrap shrink-0 tabular-nums ${colorClass}`}
    >
      <span className="font-mono font-semibold">{score}/100</span>
      <span aria-hidden="true">·</span>
      <span>{classification}</span>
    </span>
  );
}
