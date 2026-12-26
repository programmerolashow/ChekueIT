/**
 * Agreement Risk Score: computed by the server from verified findings, never
 * chosen by the AI. Length does not count: only what the findings say.
 *
 *   high concern 15 points, potentially unfavorable 8, deserves attention 3,
 *   standard 0; missing or unclear information 2 each (at most 8);
 *   contradictions 3 each (at most 6).
 *
 * Points are combined on a saturating curve, score = 100 × (1 − e^(−points/50)),
 * so one high-concern clause gives 26, and 100 needs many serious findings.
 */
import {
  CATEGORY_LABEL,
  FINDING_CATEGORIES,
  riskBandFor,
  type AgreementFinding,
  type AgreementScoreFactor,
  type ConcernLevel,
  type FindingCategory,
  type RiskBand,
} from '../../types/agreements.ts';

export const CONCERN_POINTS: Record<ConcernLevel, number> = { standard: 0, attention: 3, unfavorable: 8, high: 15 };
const MISSING_POINTS = 2;
const MISSING_CAP = 8;
const CONTRADICTION_POINTS = 3;
const CONTRADICTION_CAP = 6;
const CURVE = 50;

export function curveScore(points: number): number {
  if (points <= 0) return 0;
  return Math.min(100, Math.round(100 * (1 - Math.exp(-points / CURVE))));
}

export function scoreAgreement(input: {
  findings: Pick<AgreementFinding, 'category' | 'concern'>[];
  missingCount: number;
  contradictionCount: number;
}): { score: number; band: RiskBand; factors: AgreementScoreFactor[]; rawPoints: number } {
  const factors: AgreementScoreFactor[] = [];
  let raw = 0;

  const byCat = new Map<FindingCategory, Record<ConcernLevel, number>>();
  for (const f of input.findings) {
    const m = byCat.get(f.category) ?? { standard: 0, attention: 0, unfavorable: 0, high: 0 };
    m[f.concern]++;
    byCat.set(f.category, m);
  }
  for (const cat of FINDING_CATEGORIES) {
    const m = byCat.get(cat);
    if (!m) continue;
    const points = m.high * CONCERN_POINTS.high + m.unfavorable * CONCERN_POINTS.unfavorable + m.attention * CONCERN_POINTS.attention;
    if (points === 0) continue;
    const parts: string[] = [];
    if (m.high) parts.push(`${m.high} high concern`);
    if (m.unfavorable) parts.push(`${m.unfavorable} potentially unfavorable`);
    if (m.attention) parts.push(`${m.attention} deserving attention`);
    factors.push({ label: CATEGORY_LABEL[cat], points, detail: parts.join(', ') });
    raw += points;
  }

  if (input.missingCount > 0) {
    const points = Math.min(MISSING_CAP, input.missingCount * MISSING_POINTS);
    factors.push({
      label: 'Missing or unclear information',
      points,
      detail: input.missingCount === 1 ? '1 important topic is not clearly explained' : `${input.missingCount} important topics are not clearly explained`,
    });
    raw += points;
  }
  if (input.contradictionCount > 0) {
    const points = Math.min(CONTRADICTION_CAP, input.contradictionCount * CONTRADICTION_POINTS);
    factors.push({ label: 'Contradictions', points, detail: `${input.contradictionCount} place${input.contradictionCount === 1 ? '' : 's'} where the document contradicts itself` });
    raw += points;
  }

  factors.sort((a, b) => b.points - a.points);
  const score = curveScore(raw);
  return { score, band: riskBandFor(score), factors, rawPoints: raw };
}
