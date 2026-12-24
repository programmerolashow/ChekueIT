/** Feedback form: questions, validation, themes and totals, shared by the browser and the Worker. Lists match migrations/0030. */
import type { AccountType, Option } from './onboarding.ts';

export const STAR_LABELS = ['Very poor', 'Poor', 'Average', 'Good', 'Excellent'] as const;

export const EXPECTATIONS: Option[] = [
  { value: 'exceeds', label: 'Exceeds my expectations' }, { value: 'meets', label: 'Meets my expectations' },
  { value: 'partial', label: 'Partially meets my expectations' }, { value: 'does_not_meet', label: 'Does not meet my expectations' },
];
export const EASE: Option[] = [
  { value: 'very_easy', label: 'Very easy' }, { value: 'easy', label: 'Easy' }, { value: 'average', label: 'Average' }, { value: 'difficult', label: 'Difficult' }, { value: 'very_difficult', label: 'Very difficult' },
];
export const HELPFULNESS: Option[] = [
  { value: 'extremely', label: 'Extremely helpful' }, { value: 'very', label: 'Very helpful' }, { value: 'moderately', label: 'Moderately helpful' }, { value: 'slightly', label: 'Slightly helpful' }, { value: 'not_yet', label: 'Not helpful yet' },
];
export const RECOMMENDATION: Option[] = [
  { value: 'definitely', label: 'Definitely' }, { value: 'probably', label: 'Probably' }, { value: 'not_sure', label: 'Not sure' }, { value: 'probably_not', label: 'Probably not' }, { value: 'definitely_not', label: 'Definitely not' },
];
export const YES_NO: Option[] = [{ value: 'yes', label: 'Yes' }, { value: 'partly', label: 'Partly' }, { value: 'no', label: 'No' }];

/** `area`: 'wish' and 'problem' answers also count towards the themes. */
export interface CategoryQuestion { id: string; kind: 'stars' | 'yesno' | 'text'; label: string; area?: 'wish' | 'problem' }
export const CATEGORY_QUESTIONS: Record<AccountType, CategoryQuestion[]> = {
  personal: [
    { id: 'identify_threats', kind: 'stars', label: 'How helpful is ChekueIT at identifying suspicious links, QR codes, documents and scams?' },
    { id: 'understand_results', kind: 'stars', label: 'How easy is it to understand the results?' },
    { id: 'sentry', kind: 'stars', label: 'How useful is Sentry?' },
    { id: 'safer_decisions', kind: 'yesno', label: 'Does ChekueIT help you make safer decisions online?' },
    { id: 'confidence', kind: 'yesno', label: 'Do you feel more confident before you click, scan or share?' },
    { id: 'everyday', kind: 'text', label: 'What would make ChekueIT more helpful in your everyday life?', area: 'wish' },
  ],
  developer: [
    { id: 'getting_started', kind: 'stars', label: 'How easy was it to get started with the Developer Portal?' },
    { id: 'docs', kind: 'stars', label: 'How clear is the API documentation?' },
    { id: 'api_keys', kind: 'stars', label: 'How easy is it to create and manage API keys?' },
    { id: 'playground_logs', kind: 'stars', label: 'How helpful are the playground and request logs?' },
    { id: 'resources', kind: 'yesno', label: 'Are the SDKs, endpoints and integration resources enough for your needs?' },
    { id: 'responses', kind: 'yesno', label: 'Are API responses and errors easy to understand?' },
    { id: 'more_tools', kind: 'text', label: 'Which other APIs, SDKs or tools would you like?', area: 'wish' },
    { id: 'challenges', kind: 'text', label: 'What was difficult about integrating ChekueIT?', area: 'problem' },
  ],
  business: [
    { id: 'usefulness', kind: 'stars', label: "How useful is ChekueIT for your organisation's verification needs?" },
    { id: 'workspace_bulk', kind: 'stars', label: 'How useful are the workspace and bulk verification?' },
    { id: 'reports', kind: 'stars', label: 'How easy are the dashboard and reports to understand?' },
    { id: 'fraud', kind: 'yesno', label: 'Does ChekueIT help you identify fraudulent information?' },
    { id: 'requirements', kind: 'yesno', label: 'Does ChekueIT meet your operational requirements?' },
    { id: 'more_features', kind: 'text', label: 'Which other business features do you need?', area: 'wish' },
    { id: 'challenges', kind: 'text', label: 'What challenges have you had using ChekueIT at work?', area: 'problem' },
  ],
  institution: [
    { id: 'documents', kind: 'stars', label: 'How useful is ChekueIT for registering and verifying the documents you issue?' },
    { id: 'profiles', kind: 'stars', label: 'How easy is it to manage issuer profiles and records?' },
    { id: 'network', kind: 'stars', label: 'How useful is the Issuer Verification Network?' },
    { id: 'workflows', kind: 'yesno', label: 'Are the document verification workflows clear?' },
    { id: 'trust', kind: 'yesno', label: 'Does ChekueIT help people trust the documents you issue?' },
    { id: 'improve_documents', kind: 'text', label: 'What would improve document registration, QR code creation or document management?', area: 'wish' },
    { id: 'challenges', kind: 'text', label: 'What challenges have you had as an issuer?', area: 'problem' },
  ],
};

export const TEXT_MAX = 1000;
export type CategoryResponses = Record<string, number | string>;
export interface FeedbackInput {
  overallRating: number;
  expectationLevel: string | null;
  easeOfUse: string | null;
  helpfulness: string | null;
  recommendation: string | null;
  favouriteFeatures: string | null;
  improvementSuggestions: string | null;
  requestedFeatures: string | null;
  additionalComments: string | null;
  categoryResponses: CategoryResponses;
}

/** Passwords, codes and card numbers don't belong in feedback, so they are refused rather than stored. */
export function looksSecret(text: string): boolean {
  if (/\b(password|passcode|otp|pin|cvv|cvc|secret key|one[- ]time code)\b\s*(is|:|=)\s*(?=\S*\d)\S{3,}/i.test(text) || /\bchk_(live|test)_\w{8,}/.test(text)) return true;
  for (const m of text.match(/(?:\d[ -]?){13,19}/g) ?? []) {
    const d = m.replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
      let n = Number(d[d.length - 1 - i]);
      if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      sum += n;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** The account type comes from the server; answers to another type's questions are dropped. */
export function parseFeedback(raw: unknown, type: AccountType): { ok: true; value: FeedbackInput } | { ok: false; field: string; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rating = o.overallRating;
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, field: 'overallRating', error: 'Choose a star rating from 1 to 5.' };
  let bad: { field: string; error: string } | null = null;
  const pick = (field: string, list: Option[]) => {
    const v = o[field];
    if (v === undefined || v === null || v === '') return null;
    if (list.some((x) => x.value === v)) return v as string;
    bad ??= { field, error: 'Choose one of the listed answers.' };
    return null;
  };
  const words = (field: string, v: unknown) => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) return null;
    if (s.length > TEXT_MAX) bad ??= { field, error: `Keep each answer under ${TEXT_MAX} characters.` };
    else if (looksSecret(s)) bad ??= { field, error: 'Remove passwords, codes and card numbers from your answer. We never need them.' };
    return s;
  };
  const answers = (o.categoryResponses && typeof o.categoryResponses === 'object' ? o.categoryResponses : {}) as Record<string, unknown>;
  const categoryResponses: CategoryResponses = {};
  for (const q of CATEGORY_QUESTIONS[type]) {
    const v = answers[q.id];
    if (v === undefined || v === null || v === '') continue;
    if (q.kind === 'text') {
      const s = words(q.id, v);
      if (s) categoryResponses[q.id] = s;
    } else if (q.kind === 'stars' ? Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 : YES_NO.some((x) => x.value === v)) {
      categoryResponses[q.id] = v as number | string;
    } else bad ??= { field: q.id, error: 'Choose one of the listed answers.' };
  }
  const value: FeedbackInput = {
    overallRating: rating,
    expectationLevel: pick('expectationLevel', EXPECTATIONS), easeOfUse: pick('easeOfUse', EASE), helpfulness: pick('helpfulness', HELPFULNESS), recommendation: pick('recommendation', RECOMMENDATION),
    favouriteFeatures: words('favouriteFeatures', o.favouriteFeatures), improvementSuggestions: words('improvementSuggestions', o.improvementSuggestions),
    requestedFeatures: words('requestedFeatures', o.requestedFeatures), additionalComments: words('additionalComments', o.additionalComments),
    categoryResponses,
  };
  return bad ? { ok: false, ...(bad as { field: string; error: string }) } : { ok: true, value };
}

// ─── Themes ─────────────────────────────────────────────────────────────────
// Plain keyword matching, no AI. It only groups; the original words are always kept and shown.

const THEMES: Array<[string, RegExp]> = [
  ['Speed and reliability', /\b(slow\w*|speed|fast\w*|quick\w*|loading|lag\w*|timeout|crash\w*|freez\w*|performance|offline|outage)\b/i],
  ['Languages', /\b(languages?|yoruba|hausa|igbo|pidgin|french|arabic|translat\w*|locali[sz]\w*)\b/i],
  ['API and documentation', /\b(apis?|sdks?|docs?|documentation|endpoints?|webhooks?|playground|integrat\w*|api keys?)\b/i],
  ['Issuers and document records', /\b(issuers?|issu(?:e|ed|ing) (?:documents?|certificates?)|certificates?|records?|signing keys?|registration)\b/i],
  ['Document checks', /\b(documents?|pdfs?|ocr|uploads?)\b/i],
  ['QR codes', /\b(qr|scan\w*|camera)\b/i],
  ['Links and scam detection', /\b(links?|urls?|websites?|phishing|scams?|fraud\w*|whatsapp|sms)\b/i],
  ['Accuracy of results', /\b(accura\w*|wrong|incorrect|false (?:positives?|alarms?)|mistakes?|reliable results?)\b/i],
  ['Teams and bulk checks', /\b(teams?|members?|workspaces?|bulk|batch\w*|roles?)\b/i],
  ['Design and ease of use', /\b(design|layout|confus\w*|navigat\w*|buttons?|interface|ui|ux|dark mode|easier|difficult to use|complicated)\b/i],
  ['Mobile app', /\b(mobile|android|ios|iphone|app store|play store|phone app)\b/i],
  ['Browser extension', /\b(extension|browser guard|chrome|firefox)\b/i],
  ['Sentry', /\b(sentry|chat ?bot|assistant)\b/i],
  ['Prices and limits', /\b(pric\w*|cost\w*|expensive|cheap\w*|plans?|limits?|quota|free|subscription|payments?)\b/i],
  ['Account and sign-in', /\b(sign[- ]?in|log[- ]?in|account|password|google)\b/i],
  ['Alerts and reports', /\b(notif\w*|alerts?|emails?|reports?|export\w*|dashboard)\b/i],
];
export function themesOf(text: string): string[] {
  const out = THEMES.filter(([, re]) => re.test(text)).map(([name]) => name);
  return out.length ? out : ['Other'];
}

// ─── Totals ─────────────────────────────────────────────────────────────────

/** Below this many answers a percentage says more about chance than about users, so only counts are shown. */
export const MIN_SAMPLE = 5;
export const percent = (part: number, whole: number): number | null => (whole >= MIN_SAMPLE ? Math.round((part / whole) * 100) : null);

export interface FeedbackRow extends FeedbackInput { accountType: AccountType; createdAtIso: string }
export interface Share { count: number; answered: number; percent: number | null }
export interface FeedbackSummary {
  total: number;
  average: number | null;
  satisfied: Share;
  expectationsMet: Share;
  stars: Array<{ rating: number; count: number }>;
  expectations: Array<{ value: string; count: number }>;
  recommendation: Array<{ value: string; count: number }>;
  byType: Array<{ accountType: AccountType; count: number; average: number | null }>;
  trend: Array<{ month: string; count: number; average: number }>;
  improvements: Array<{ theme: string; count: number }>;
  requests: Array<{ theme: string; count: number }>;
}
const mean = (n: number[]) => (n.length ? Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10) / 10 : null);

export function summarise(rows: FeedbackRow[]): FeedbackSummary {
  const count = (list: Option[], key: 'expectationLevel' | 'recommendation') => list.map((o) => ({ value: o.value, count: rows.filter((r) => r[key] === o.value).length }));
  const share = (n: number, answered: number): Share => ({ count: n, answered, percent: percent(n, answered) });
  const themes = (area: 'wish' | 'problem', key: 'requestedFeatures' | 'improvementSuggestions') => {
    const tally = new Map<string, number>();
    for (const r of rows) {
      const text = [r[key], ...CATEGORY_QUESTIONS[r.accountType].filter((q) => q.area === area).map((q) => r.categoryResponses[q.id])].filter((x): x is string => typeof x === 'string' && !!x).join('\n');
      // Each person counts once per theme, however often they mention it.
      if (text) for (const t of themesOf(text)) tally.set(t, (tally.get(t) ?? 0) + 1);
    }
    return [...tally].map(([theme, n]) => ({ theme, count: n })).sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
  };
  const months = [...new Set(rows.map((r) => r.createdAtIso.slice(0, 7)))].sort();
  const expected = rows.filter((r) => r.expectationLevel);
  return {
    total: rows.length,
    average: mean(rows.map((r) => r.overallRating)),
    satisfied: share(rows.filter((r) => r.overallRating >= 4).length, rows.length),
    expectationsMet: share(expected.filter((r) => r.expectationLevel === 'exceeds' || r.expectationLevel === 'meets').length, expected.length),
    stars: [5, 4, 3, 2, 1].map((rating) => ({ rating, count: rows.filter((r) => r.overallRating === rating).length })),
    expectations: count(EXPECTATIONS, 'expectationLevel'),
    recommendation: count(RECOMMENDATION, 'recommendation'),
    byType: (['personal', 'developer', 'business', 'institution'] as const).map((accountType) => {
      const own = rows.filter((r) => r.accountType === accountType);
      return { accountType, count: own.length, average: mean(own.map((r) => r.overallRating)) };
    }),
    trend: months.map((month) => {
      const own = rows.filter((r) => r.createdAtIso.startsWith(month));
      return { month, count: own.length, average: mean(own.map((r) => r.overallRating))! };
    }),
    improvements: themes('problem', 'improvementSuggestions'),
    requests: themes('wish', 'requestedFeatures'),
  };
}

export interface MyFeedback {
  accountType: AccountType;
  canSubmit: boolean;
  /** Ask, inside the page, for a rating / whether a result helped. */
  askRating: boolean;
  askResult: boolean;
  mine: Array<{ id: string; overallRating: number; createdAtIso: string }>;
}
