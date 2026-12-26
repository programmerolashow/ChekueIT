/**
 * Personal Security Centre. The score uses finished, recent assessments only:
 * missing, inconclusive and old ones are left out, not counted as good or bad.
 */
import { FRESH_DAYS, type AssessmentKind, type SecurityArea, type SecurityOverview, type SecuritySummary } from '../../shared/networkSecurity.ts';

const DAY = 86_400_000;

const AREAS: Array<[AssessmentKind, string, string]> = [
  ['wifi', 'Wi-Fi and network', 'Check a network you use.'],
  ['device_exposure', 'Device exposure', 'Answer a few questions about your device.'],
  ['dns', 'DNS', 'Check that nothing changes where sites open.'],
  ['privacy', 'App privacy', 'Check what your apps can reach.'],
  ['bluetooth', 'Bluetooth', 'Check what is paired with your device.'],
];

function assessed(id: AssessmentKind, label: string, a: SecuritySummary | null, now: number, empty: string): SecurityArea {
  const base = { id, label, assessment: a, score: null, level: null };
  if (!a) return { ...base, status: 'not_assessed', note: empty };
  if (now - Date.parse(a.createdAtIso) > FRESH_DAYS * DAY) return { ...base, status: 'out_of_date', note: `Last checked more than ${FRESH_DAYS} days ago. Check again to count it.` };
  if (a.score === null) return { ...base, status: 'inconclusive', level: a.level, note: 'The last check did not have enough information.' };
  return { ...base, status: 'assessed', score: 100 - a.score, level: a.level, note: `Latest check: ${a.subject}` };
}

export function buildOverview(d: { latest: SecuritySummary[]; guardLastUsedIso: string | null; reminders?: boolean }, now = Date.now()): SecurityOverview {
  const guardOn = !!d.guardLastUsedIso && now - Date.parse(d.guardLastUsedIso) <= FRESH_DAYS * DAY;
  const later = (id: SecurityArea['id'], label: string, note: string): SecurityArea => ({ id, label, status: 'not_available', score: null, level: null, note, assessment: null });
  const areas: SecurityArea[] = [
    ...AREAS.map(([id, label, empty]) => assessed(id, label, d.latest.find((x) => x.kind === id) ?? null, now, empty)),
    {
      id: 'browser', label: 'Browser protection', score: null, level: null, assessment: null,
      status: guardOn ? 'active' : 'not_assessed',
      note: guardOn ? `Browser Guard was used in the last ${FRESH_DAYS} days. Shown for information, not scored.` : 'Browser Guard has not been used recently. This is not counted against you.',
    },
    later('identity', 'Identity security', 'Not built yet.'),
    later('accounts', 'Account security', 'Not built yet.'),
    later('breaches', 'Data breach monitoring', 'Needs a data breach service.'),
  ];
  const scored = areas.filter((a) => a.score !== null);
  const score = scored.length >= 2 ? Math.round(scored.reduce((n, a) => n + a.score!, 0) / scored.length) : null;
  return {
    score,
    scoredAreas: scored.length,
    explanation: score === null
      ? 'Your score appears after two areas have a finished check. Areas without one are never counted as good or bad.'
      : `The average of ${scored.map((a) => `${a.label} (${a.score})`).join(', ')}. Each is 100 minus the risk found in its latest check. Areas without a finished check from the last ${FRESH_DAYS} days are left out.`,
    areas,
    reminders: d.reminders === true,
  };
}
