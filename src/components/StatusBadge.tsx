import type { RiskClassification, VerificationStatus } from '../types/security';
import { AlertOctagon, AlertTriangle, CheckCircle2, HelpCircle, ShieldCheck, XCircle, type IconComponent } from './ui/icons';
import { Badge, cx, riskTone, type Tone } from './ui/primitives';

const STATUS_CONFIG: Record<VerificationStatus, { label: string; tone: Tone; Icon: IconComponent }> = {
  VERIFIED: { label: 'Verified', tone: 'low', Icon: ShieldCheck },
  'SAFE INDICATORS': { label: 'Safe indicators', tone: 'moderate', Icon: CheckCircle2 },
  UNVERIFIED: { label: 'Unverified', tone: 'neutral', Icon: HelpCircle },
  SUSPICIOUS: { label: 'Suspicious', tone: 'elevated', Icon: AlertTriangle },
  'HIGH RISK': { label: 'High risk', tone: 'critical', Icon: AlertOctagon },
  'ANALYSIS FAILED': { label: 'Analysis failed', tone: 'neutral', Icon: XCircle },
};

export function VerificationStatusBadge({ status }: { status: VerificationStatus }) {
  const { label, tone, Icon } = STATUS_CONFIG[status] || STATUS_CONFIG.UNVERIFIED;
  return (
    <Badge tone={tone} icon={Icon}>
      {label}
    </Badge>
  );
}

const SCORE_TEXT: Record<Tone, string> = {
  neutral: 'text-ink-muted',
  brand: 'text-brand',
  low: 'text-risk-low-ink',
  moderate: 'text-risk-moderate-ink',
  elevated: 'text-risk-elevated-ink',
  high: 'text-risk-high-ink',
  critical: 'text-risk-critical-ink',
};

const SCORE_BAR: Record<Tone, string> = {
  neutral: 'bg-ink-faint',
  brand: 'bg-brand',
  low: 'bg-risk-low',
  moderate: 'bg-risk-moderate',
  elevated: 'bg-risk-elevated',
  high: 'bg-risk-high',
  critical: 'bg-risk-critical',
};

/** Compact score readout: number + 0–100 meter + classification. */
export function RiskScorePill({
  score,
  classification,
  compact,
}: {
  score: number;
  classification: RiskClassification;
  compact?: boolean;
}) {
  const tone = riskTone(score);
  const pct = Math.min(100, Math.max(0, score));
  return (
    <span className="relative inline-flex items-center gap-2 whitespace-nowrap shrink-0" title={`${score}/100 · ${classification}`}>
      <span className={cx('font-mono text-[13px] font-semibold tabular-nums w-6 text-right', SCORE_TEXT[tone])}>{score}</span>
      <span className="relative h-1.5 w-12 rounded-full bg-sunken overflow-hidden" aria-hidden="true">
        <span className={cx('absolute inset-y-0 left-0 rounded-full', SCORE_BAR[tone])} style={{ width: `${Math.max(4, pct)}%` }} />
      </span>
      {!compact && <span className="text-xs text-ink-muted">{classification.replace(' Risk', '')}</span>}
      <span className="sr-only">{`Risk score ${score} of 100, ${classification}`}</span>
    </span>
  );
}

export function RiskMeterLarge({ score, classification }: { score: number; classification: RiskClassification }) {
  const tone = riskTone(score);
  const pct = Math.min(100, Math.max(0, score));
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-1.5">
        <span className={cx('font-mono text-4xl font-semibold tabular-nums leading-none', SCORE_TEXT[tone])}>{score}</span>
        <span className="text-sm text-ink-faint">/100</span>
      </div>
      <div className="mt-3 flex gap-1" aria-hidden="true">
        {[20, 40, 60, 80, 100].map((edge, i) => {
          const segTone: Tone = (['low', 'moderate', 'elevated', 'high', 'critical'] as Tone[])[i];
          const filled = pct >= edge - 20;
          return <span key={edge} className={cx('h-1.5 flex-1 rounded-full', filled ? SCORE_BAR[segTone] : 'bg-sunken')} />;
        })}
      </div>
      <div className={cx('mt-2 text-sm font-medium', SCORE_TEXT[tone])}>{classification}</div>
    </div>
  );
}
