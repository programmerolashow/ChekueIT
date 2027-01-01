/** What came of each link in a batch. A check that ran but could not tell is never counted as a good result. */
export const LINK_OUTCOMES = ['dangerous', 'suspicious', 'safe', 'noAnswer', 'failed', 'waiting'] as const;
export type LinkOutcome = (typeof LINK_OUTCOMES)[number];
export type LinkCounts = Record<LinkOutcome, number>;

type Item = { status: string; verificationStatus: string | null; riskClassification: string | null };

export function linkOutcome(i: Item): LinkOutcome {
  if (i.status === 'failed') return 'failed';
  if (i.status !== 'done') return 'waiting';
  if (i.verificationStatus === 'HIGH RISK' || i.riskClassification === 'High Risk' || i.riskClassification === 'Critical Risk') return 'dangerous';
  if (i.verificationStatus === 'SUSPICIOUS') return 'suspicious';
  return i.verificationStatus === 'VERIFIED' || i.verificationStatus === 'SAFE INDICATORS' ? 'safe' : 'noAnswer';
}

export function countLinks(items: Array<Item & { n?: number }>): LinkCounts {
  const counts = Object.fromEntries(LINK_OUTCOMES.map((o) => [o, 0])) as LinkCounts;
  for (const i of items) counts[linkOutcome(i)] += i.n ?? 1;
  return counts;
}
