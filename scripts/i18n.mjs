/**
 * Translation files: src/i18n/locales/<code>.json, English text -> translation.
 *
 *   npm run i18n:extract                      refresh src/i18n/catalog.json from the code
 *   npm run i18n:check                        validate every file, print coverage, fail on errors
 *   node scripts/i18n.mjs todo <dir> <areas>  write <dir>/todo-<n>.txt (id<TAB>English), e.g. core,email
 *   node scripts/i18n.mjs import <code> <dir> <file...>
 *                                             merge id<TAB>translation files; bad lines are refused and listed
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const catalog = JSON.parse(fs.readFileSync('src/i18n/catalog.json', 'utf8'));
const all = new Set(Object.values(catalog).flat());
const id = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 6);
const codes = [...fs.readFileSync('src/shared/languages.ts', 'utf8').matchAll(/code: '(\w+)'/g)].map((m) => m[1]).filter((c) => c !== 'en');
const file = (code) => `src/i18n/locales/${code}.json`;
const read = (code) => (fs.existsSync(file(code)) ? JSON.parse(fs.readFileSync(file(code), 'utf8')) : {});

const slots = (s) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]);
/** Endings such as the "s" in "check{1}" may be left out; every other value must be kept. */
const endings = (s) => new Set([...s.matchAll(/\p{L}\{(\d+)\}/gu)].map((m) => m[1]));
const KEEP = /https?:\/\/[^\s"<>)]+|chk_\w+|#\/\w+|\b(?:ChekueIT|SHA-256|WPA[23]?|WEP|DNS|QR|BVN|OTP|NIN|PDF|API|HTTPS)\b|\*[\d*]+#/g;

/** Several imports may run at once: never leave a half-written file. */
const write = (f, text) => {
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(tmp, f);
    } catch (e) {
      // Windows refuses while another program (a dev server, an editor) has the file open.
      if (i >= 20) { fs.rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
};

/** What is wrong with a translation, or null. */
export function problem(en, tr) {
  if (typeof tr !== 'string' || !tr.trim()) return 'empty';
  if (tr !== tr.trim() || /[\t\n\uE000\uE001]/.test(tr)) return 'spaces around the text or control characters';
  const want = slots(en);
  const got = slots(tr);
  const optional = endings(en);
  for (const s of new Set(want)) if (!got.includes(s) && !optional.has(s)) return `value {${s}} is missing`;
  for (const s of got) if (!want.includes(s)) return `value {${s}} does not exist`;
  if (/<\/?[a-z]+/i.test(tr) && !/<\/?[a-z]+/i.test(en)) return 'contains HTML';
  for (const k of new Set(en.match(KEEP) ?? [])) if (!tr.includes(k)) return `"${k}" must stay as it is`;
  if (en.length > 25 && (tr.length > en.length * 3.5 || tr.length < en.length * 0.25)) return 'length looks wrong';
  return null;
}

const [cmd = 'check', ...args] = process.argv.slice(2);
if (cmd === 'todo') {
  const [dir, areas] = args;
  fs.mkdirSync(dir, { recursive: true });
  const list = areas.split(',').flatMap((a) => catalog[a]);
  const size = Math.ceil(list.length / Math.ceil(list.length / 460));
  for (let i = 0, n = 1; i < list.length; i += size, n++) {
    fs.writeFileSync(path.join(dir, `todo-${n}.txt`), `${list.slice(i, i + size).map((s) => `${id(s)}\t${s}`).join('\n')}\n`);
    console.log(`todo-${n}.txt`, Math.min(size, list.length - i));
  }
} else if (cmd === 'import') {
  const [code, dir, ...names] = args;
  if (!codes.includes(code)) throw new Error(`Unknown language ${code}`);
  const byId = new Map([...all].map((s) => [id(s), s]));
  const out = read(code);
  const bad = [];
  let added = 0;
  for (const name of names) {
    for (const line of fs.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const at = line.indexOf('\t');
      const en = byId.get(line.slice(0, at));
      const tr = line.slice(at + 1).trim().normalize('NFC');
      if (!en) { bad.push(`${line.slice(0, 40)}: unknown id`); continue; }
      if (tr === '=') { out[en] = en; added++; continue; } // looked at: the same in this language, or not text for people
      const p = problem(en, tr);
      if (p) bad.push(`${id(en)}: ${p}\n     EN ${en}\n     -> ${tr}`);
      else { out[en] = tr; added++; }
    }
  }
  const sorted = Object.fromEntries(Object.entries(out).filter(([k]) => all.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
  write(file(code), `${JSON.stringify(sorted, null, 1)}\n`);
  writeEmails();
  console.log(`${code}: ${added} saved, ${bad.length} refused`);
  if (bad.length) console.log(bad.join('\n'));
} else {
  let errors = 0;
  const areas = Object.keys(catalog);
  console.log(['', ...areas, 'all'].map((x) => x.padStart(10)).join(''));
  for (const code of codes) {
    const tr = read(code);
    for (const [en, t] of Object.entries(tr)) {
      const p = all.has(en) ? problem(en, t) : 'no longer in the app: run import or remove it';
      if (p) { errors++; console.error(`${code}: ${p}: ${en}`); }
    }
    const pct = (list) => `${Math.floor((100 * list.filter((s) => tr[s]).length) / Math.max(1, list.length))}%`;
    console.log([code, ...areas.map((a) => pct(catalog[a])), pct([...all])].map((x) => x.padStart(10)).join(''));
  }
  console.log(errors ? `${errors} problem(s)` : 'Translation files are valid.');
  process.exit(errors ? 1 : 0);
}

/** The Worker carries only the email texts. */
function writeEmails() {
  const out = {};
  for (const code of codes) {
    const tr = read(code);
    const part = Object.fromEntries([...catalog.email, 'Verify Before You Trust'].filter((s) => tr[s]).map((s) => [s, tr[s]]));
    if (Object.keys(part).length) out[code] = part;
  }
  write('src/server/emailText.json', `${JSON.stringify(out, null, 1)}\n`);
}
