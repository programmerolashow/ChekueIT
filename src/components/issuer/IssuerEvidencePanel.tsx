/**
 * Issuer Verification Network evidence on a document report. Shows what kind
 * of evidence each check is (structural, cryptographic, authoritative) so a
 * pattern match is never read as proof.
 */
import type { IssuerCheck, IssuerEvaluation, IssuerResult } from '../../types/issuer';
import { Badge, Card, cx, type Tone } from '../ui/primitives';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  KeyRound,
  Layers,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  type IconComponent,
} from '../ui/icons';

const RESULT_TONE: Record<IssuerResult, Tone> = {
  issuer_confirmed: 'low',
  signature_valid: 'low',
  pattern_matched: 'brand',
  inconclusive: 'neutral',
  suspicious_indicators: 'elevated',
  tampering_detected: 'critical',
  issuer_verification_failed: 'high',
};

const RESULT_ICON: Record<IssuerResult, IconComponent> = {
  issuer_confirmed: ShieldCheck,
  signature_valid: ShieldCheck,
  pattern_matched: Layers,
  inconclusive: HelpCircle,
  suspicious_indicators: AlertTriangle,
  tampering_detected: AlertOctagon,
  issuer_verification_failed: ShieldAlert,
};

const LAYER: Record<IssuerCheck['layer'], { label: string; note: string }> = {
  authoritative: { label: 'Issuer records', note: 'Confirmed by the issuer itself' },
  cryptographic: { label: 'Digital signature', note: 'Proves who signed and that signed values were not changed' },
  structural: { label: 'Format and fields', note: "Consistency with the issuer's approved profile. Not proof on its own" },
};

const MATCHED_BY: Record<IssuerEvaluation['matchedBy'], string> = {
  signed_qr: 'Identified from the signed verification code',
  expected_issuer: 'Identified from the issuer you named',
  document_text: 'Identified from the issuer name printed on the document',
  test: 'Profile test run (draft rules, not saved to history)',
  none: '',
};

function OutcomeIcon({ outcome }: { outcome: IssuerCheck['outcome'] }) {
  if (outcome === 'pass') return <CheckCircle2 weight="bold" className="size-4 text-risk-low-ink shrink-0 mt-0.5" aria-label="Passed" />;
  if (outcome === 'fail') return <XCircle weight="bold" className="size-4 text-risk-high-ink shrink-0 mt-0.5" aria-label="Failed" />;
  return <HelpCircle className="size-4 text-ink-faint shrink-0 mt-0.5" aria-label="Not checked" />;
}

export function IssuerEvidencePanel({ evaluation }: { evaluation: IssuerEvaluation }) {
  const Icon = RESULT_ICON[evaluation.result];
  const layers = (['authoritative', 'cryptographic', 'structural'] as const).filter((l) => evaluation.checks.some((c) => c.layer === l));
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-ink-faint">Issuer Verification Network</div>
          <h3 className="text-[15px] font-semibold text-ink leading-6 mt-0.5">
            {evaluation.organizationName ?? evaluation.claimedIssuer ?? 'Claimed issuer'}
            {evaluation.profileName && <span className="text-ink-muted font-normal"> · {evaluation.profileName}</span>}
          </h3>
          {MATCHED_BY[evaluation.matchedBy] && <p className="text-xs text-ink-muted mt-0.5">{MATCHED_BY[evaluation.matchedBy]}</p>}
        </div>
        <Badge tone={RESULT_TONE[evaluation.result]} icon={Icon}>
          {evaluation.headline}
        </Badge>
      </div>

      <p className="text-sm text-ink leading-6">{evaluation.explanation}</p>

      {evaluation.signature.status !== 'absent' && evaluation.signature.claims && (
        <div className="rounded-xl bg-sunken px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
            <KeyRound className="size-3.5" /> Values the issuer signed (key {evaluation.signature.kid})
          </div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
            {Object.entries(evaluation.signature.claims).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-faint font-mono">{k}</dt>
                <dd className="text-ink font-mono break-all">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {layers.map((layer) => (
        <div key={layer} className="space-y-2">
          <div>
            <div className="text-[13px] font-semibold text-ink">{LAYER[layer].label}</div>
            <div className="text-xs text-ink-faint">{LAYER[layer].note}</div>
          </div>
          <ul className="space-y-1.5">
            {evaluation.checks
              .filter((c) => c.layer === layer)
              .map((c) => (
                <li key={c.id} className="flex items-start gap-2.5 text-[13px] leading-5">
                  <OutcomeIcon outcome={c.outcome} />
                  <div className="min-w-0">
                    <span className={cx('font-medium', c.outcome === 'fail' ? 'text-risk-high-ink' : 'text-ink')}>{c.label}</span>
                    <span className="text-ink-muted"> · {c.detail}</span>
                  </div>
                </li>
              ))}
          </ul>
        </div>
      ))}

      {(evaluation.verified.length > 0 || evaluation.notVerified.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2 pt-1">
          {evaluation.verified.length > 0 && (
            <div className="rounded-xl border border-line p-3.5">
              <div className="text-xs font-semibold text-risk-low-ink">What was verified</div>
              <ul className="mt-1.5 space-y-1 text-[13px] text-ink-muted list-disc pl-4">
                {evaluation.verified.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>
          )}
          <div className="rounded-xl border border-line p-3.5">
            <div className="text-xs font-semibold text-ink-muted">What was not verified</div>
            <ul className="mt-1.5 space-y-1 text-[13px] text-ink-muted list-disc pl-4">
              {evaluation.notVerified.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
        </div>
      )}
      {evaluation.variant && <p className="text-xs text-ink-faint">Layout recognised: {evaluation.variant}</p>}
    </Card>
  );
}
