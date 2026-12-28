/** Network & device security engine (npm run test:security). No network, no database. */
import assert from 'node:assert/strict';
import { assessDevice, assessWifi, compareAssessments, parseDeviceInput, parseWifiInput, SecurityInputError } from '../src/server/security/assess.ts';
import { buildOverview } from '../src/server/security/overview.ts';
import { CHECKLISTS } from '../src/shared/securityChecklists.ts';
import { sentryTurn, type SavedSecurity } from '../src/server/assistant/sentry.ts';

let passed = 0;
const t = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); passed++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; }
};
const wifi = (b: Record<string, unknown>, m = {}) => assessWifi(parseWifiInput(b), m);
const titles = (r: { findings: Array<{ title: string }> }) => r.findings.map((f) => f.title).join(' | ');

await t('no answers: inconclusive with no score, never low', () => {
  for (const r of [wifi({}), wifi({ place: 'home' }), wifi({ place: 'airport', ssid: 'Lagos Lounge' })]) {
    assert.equal(r.level, 'inconclusive');
    assert.equal(r.score, null);
  }
});
await t('home WPA3 is low, and is not called safe', () => {
  const r = wifi({ place: 'home', security: 'wpa3', ssid: 'Bello' });
  assert.equal(r.level, 'low');
  assert.match(r.summary, /not proof/);
});
await t('the summary names the main warning without breaking abbreviations', () => {
  assert.match(wifi({ place: 'home', security: 'open' }).summary, /: open network\.$/);
  assert.match(wifi({ place: 'home', security: 'wep' }).summary, /: WEP security is broken\.$/);
});
await t('risk grows in the expected order', () => {
  const cafe = wifi({ place: 'restaurant', security: 'open', nameConfirmed: 'yes' });
  const unconfirmed = wifi({ place: 'restaurant', security: 'open', nameConfirmed: 'no' });
  const codes = wifi({ place: 'restaurant', security: 'open', nameConfirmed: 'no', portalRequests: ['codes'] });
  assert.deepEqual([cafe.level, unconfirmed.level, codes.level], ['moderate', 'high', 'critical']);
  assert.ok(cafe.score! < unconfirmed.score! && unconfirmed.score! < codes.score!);
  assert.equal(wifi({ place: 'home', security: 'wep' }).level, 'high');
});
await t('a strong warning still counts when the rest is unknown', () => assert.equal(wifi({ place: 'hotel', portalRequests: ['password'] }).level, 'high'));
await t('names: exact, near and different', () => {
  assert.match(titles(wifi({ ssid: 'EkoHotel', officialName: 'EkoHotel' })), /The name matches/);
  assert.match(titles(wifi({ ssid: 'Ek0Hotel', officialName: 'EkoHotel' })), /close, but not the same/);
  assert.match(titles(wifi({ ssid: 'FastNet', officialName: 'EkoHotel' })), /different from the one/);
  assert.match(titles(wifi({ ssid: 'PALMPAY_Lounge', place: 'mall' })), /mentions PalmPay/);
  assert.match(titles(wifi({ ssid: 'Pa1mpay Lounge', place: 'mall' })), /imitates PalmPay/);
  assert.match(titles(wifi({ ssid: 'Free Airport WiFi', place: 'airport' })), /anyone could use/);
});
await t('a matching name never calls the network genuine', () => {
  const r = wifi({ ssid: 'EkoHotel', officialName: 'EkoHotel', nameConfirmed: 'yes', place: 'hotel', security: 'wpa2' });
  assert.equal(r.findings.find((f) => f.title === 'The name matches')!.severity, 'info');
  assert.doesNotMatch(JSON.stringify(r).replace('That is not proof that the network is safe.', ''), /\b(is safe|genuine|legitimate|no threats)\b/i);
});
await t('sign-in page: local, imitation, unencrypted, invalid', () => {
  assert.match(titles(wifi({ portalUrl: 'http://192.168.1.1/login' })), /on the local network/);
  assert.match(titles(wifi({ portalUrl: 'https://paypa1.com/wifi' })), /imitates PayPal/);
  assert.match(titles(wifi({ portalUrl: 'http://wifi.example.com', portalRequests: ['password'] })), /not encrypted/);
  assert.doesNotMatch(titles(wifi({ portalUrl: 'wifi.example.com', portalRequests: ['password'] })), /not encrypted/);
  assert.throws(() => wifi({ portalUrl: 'javascript:alert(1)' }), SecurityInputError);
  assert.doesNotMatch(JSON.stringify(wifi({ portalUrl: 'https://wifi.example.com/?token=SECRET' })), /SECRET/);
});
await t('measured only when it was, and not over mobile data', () => {
  const m = { tlsVersion: 'TLSv1.3' };
  const has = (r: { findings: Array<{ source: string }> }) => r.findings.some((f) => f.source === 'measured');
  assert.equal(has(wifi({ connectedNow: true }, m)), true);
  assert.equal(has(wifi({ connectedNow: false }, m)), false);
  assert.equal(has(wifi({ connectedNow: true, connectionType: 'cellular' }, m)), false);
  assert.equal(has(wifi({ connectedNow: true })), false);
});
await t('bad input is refused, hidden characters are removed', () => {
  assert.throws(() => parseWifiInput({ security: 'wpa9' }), SecurityInputError);
  assert.throws(() => parseWifiInput(null), SecurityInputError);
  assert.throws(() => parseDeviceInput({}), SecurityInputError);
  assert.equal(parseWifiInput({ ssid: 'A\u202Eb\u0000c' }).ssid, 'Abc');
});
await t('device: unanswered is a gap, risky answers bring steps for that device', () => {
  const none = assessDevice(parseDeviceInput({ platform: 'ios' }));
  assert.deepEqual([none.level, none.score], ['inconclusive', null]);
  const good = assessDevice(parseDeviceInput({ platform: 'ios', answers: { sharing: 'no', auto_join: 'no', updates: 'yes', screen_lock: 'yes' } }));
  assert.deepEqual([good.level, good.score], ['low', 0]);
  const bad = assessDevice(parseDeviceInput({ platform: 'windows', answers: { firewall: 'no', remote: 'yes' } }));
  assert.equal(bad.level, 'high');
  assert.ok(bad.actions.some((a) => /Windows Security/.test(a)));
  assert.equal(assessDevice(parseDeviceInput({ platform: 'ios', answers: { firewall: 'no' } })).findings.length, 0, 'not asked on iPhone');
});
await t('centre: missing, inconclusive and old checks never change the score', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const a = (kind: 'wifi' | 'device_exposure', score: number | null, days = 1) => ({ id: 'x', kind, subject: 's', level: score === null ? 'inconclusive' as const : 'low' as const, score, createdAtIso: new Date(now - days * 86_400_000).toISOString() });
  const o = (w: ReturnType<typeof a> | null, d: ReturnType<typeof a> | null, g: string | null = null) => buildOverview({ latest: [w, d].filter((x) => x !== null), guardLastUsedIso: g }, now);
  assert.equal(o(null, null).score, null);
  assert.equal(o(a('wifi', 10), null).score, null, 'one area is not an overall score');
  assert.equal(o(a('wifi', 10), a('device_exposure', 30)).score, 80);
  assert.equal(o(a('wifi', 10), a('device_exposure', null)).score, null);
  assert.equal(o(a('wifi', 10, 31), a('device_exposure', 30)).areas[0].status, 'out_of_date');
  assert.equal(o(a('wifi', 10), a('device_exposure', 30), new Date(now).toISOString()).score, 80, 'Browser Guard is shown, not scored');
  assert.equal(o(null, null).areas.find((x) => x.id === 'breaches')!.status, 'not_available');
});
await t('every checklist: unanswered is inconclusive, all safe answers are low, every step exists', () => {
  for (const c of CHECKLISTS) for (const platform of ['android', 'ios', 'windows', 'mac'] as const) {
    const qs = c.questions.filter((q) => platform in q.how);
    assert.ok(qs.length >= 3, `${c.kind} ${platform}`);
    const run = (answers: Record<string, string>) => assessDevice(parseDeviceInput({ kind: c.kind, platform, answers }));
    assert.equal(run({}).score, null);
    assert.deepEqual([run(Object.fromEntries(qs.map((q) => [q.id, q.good]))).score, run({}).kind], [0, c.kind]);
    const bad = run(Object.fromEntries(qs.map((q) => [q.id, q.good === 'yes' ? 'no' : 'yes'])));
    assert.ok(bad.score! >= 55 && bad.actions.length === qs.length);
  }
  assert.throws(() => parseDeviceInput({ kind: 'nope', platform: 'ios' }), SecurityInputError);
});
await t('changes: a skipped question is never called gone', () => {
  const run = (answers: Record<string, string>) => assessDevice(parseDeviceInput({ kind: 'dns', platform: 'android', answers }));
  const before = { ...run({ changed: 'yes', router: 'no' }), createdAtIso: '2026-12-01T00:00:00.000Z' };
  const c = compareAssessments(run({ router: 'yes', redirects: 'yes' }), before);
  assert.deepEqual([c.added.length, c.gone.length], [1, 1]);
  assert.match(c.gone[0], /router/);
});
await t('Sentry reviews saved checks only for the signed-in person, and never calls them a scan', async () => {
  delete process.env.GEMINI_API_KEY;
  const no = async () => { throw new Error('not expected'); };
  const saved = { score: 60, notChecked: ['DNS'], checks: [{ label: 'Wi-Fi and network', status: 'assessed', level: 'high', checkedOn: '2026-12-26', riskScore: 60, warnings: ['Open network'], actions: ['Use mobile data.'], added: ['Open network'], gone: [] }] };
  const ask = (message: string, mySecurity?: () => Promise<SavedSecurity>) => sentryTurn({ message, history: [], tools: { checkLink: no, checkIdentity: no, mySecurity } });
  const out = await ask('What should I fix first in my security checks?', async () => saved);
  assert.equal(out.toolResults[0].tool, 'my_security');
  assert.match(out.reply, /60 out of 100[^]*not a new scan[^]*Open network[^]*Use mobile data/);
  assert.equal((await ask('What should I fix first in my security checks?')).toolResults.length, 0);
  assert.equal((await ask('Is this public Wi-Fi safe?', no)).toolResults.length, 0);
  const none = await ask('What is my security score?', async () => ({ score: null, checks: [], notChecked: [] }));
  assert.match(none.reply, /No security checks yet/);
});
await t('Sentry without AI: no invented Wi-Fi result', async () => {
  delete process.env.GEMINI_API_KEY;
  const no = async () => { throw new Error('not expected'); };
  const out = await sentryTurn({ message: 'Is this public Wi-Fi safe?', history: [], tools: { checkLink: no, checkIdentity: no } });
  assert.equal(out.toolResults.length, 0);
  assert.match(out.reply, /cannot see the network/);
});
console.log(`${passed} passed`);
process.exit();
