/**
 * Turns English interface text into another language. No browser or React code,
 * so the Worker (emails) and the tests use the same rules.
 *
 * A catalogue maps English text to its translation. "{0}" marks a value:
 *   "{0} of {1} checks used" -> "{0} nínú {1} àyẹ̀wò ..."
 * Text that is not in the catalogue is returned unchanged, so what people typed,
 * links, codes and evidence are left alone.
 */
export type Catalogue = Record<string, string>;

const SLOT = /\{(\d+)\}/g;
/** Stands for a React element inside a sentence. Private-use characters, never in real text. */
export const MARK_OPEN = '\uE000';
export const MARK_CLOSE = '\uE001';
const MARKS = /\uE000\d+\uE001/g;

interface Pattern { re: RegExp; slots: number[]; probe: string; short: boolean; to: string }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Letters outside the slots: how much of a pattern is really text. */
export const staticLetters = (key: string) => (key.replace(SLOT, '').match(/\p{L}/gu) ?? []).length;
/** A pattern this short could match ordinary writing, so its values must be numbers, elements or known words. */
const SHORT = 12;
const PLAIN_VALUE = /^(?:[\s\d.,:%/₦+\-–—]|CHK-[\w-]+|\uE000\d+\uE001)*$/;

export function createTranslator(catalogue: Catalogue) {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [from, to] of Object.entries(catalogue)) {
    if (!to) continue;
    if (!/\{\d+\}/.test(from)) {
      exact.set(from, to);
      continue;
    }
    const slots: number[] = [];
    const parts = from.split(SLOT); // text, slot, text, slot, text
    let re = '^';
    parts.forEach((p, i) => {
      if (i % 2) {
        slots.push(Number(p));
        re += '([\\s\\S]*?)';
      } else re += escapeRe(p).replace(/ /g, '\\s+');
    });
    const probe = parts.filter((_, i) => i % 2 === 0).sort((a, b) => b.length - a.length)[0];
    patterns.push({ re: new RegExp(`${re}$`, 'u'), slots, probe: probe.trim(), short: staticLetters(from) <= SHORT, to });
  }
  // The most specific sentence wins.
  patterns.sort((a, b) => b.probe.length - a.probe.length);

  const seen = new Map<string, string | null>();

  function find(text: string, depth: number): string | null {
    const hit = exact.get(text);
    if (hit !== undefined) return hit;
    if (depth > 2 || text.length > 1200) return null;
    for (const p of patterns) {
      if (!text.includes(p.probe)) continue;
      const m = p.re.exec(text);
      if (!m) continue;
      const values = new Map<number, string>();
      let ok = true;
      p.slots.forEach((slot, i) => {
        const raw = m[i + 1];
        const inner = clean(raw);
        const known = inner && !PLAIN_VALUE.test(inner) ? (find(inner, depth + 1) ?? midSentence(inner, depth + 1)) : null;
        if (p.short && known === null && !PLAIN_VALUE.test(raw)) ok = false;
        values.set(slot, known === null ? raw : raw.replace(raw.trim(), () => known));
      });
      if (ok) return p.to.replace(SLOT, (_, n) => values.get(Number(n)) ?? '');
    }
    return null;
  }

  /** A known phrase placed inside a sentence with a small first letter: "The most important: open network." */
  function midSentence(text: string, depth: number): string | null {
    if (!/^\p{Ll}\S* /u.test(text)) return null;
    const found = find(text[0].toUpperCase() + text.slice(1), depth);
    // Abbreviations such as WPA2 keep their capitals.
    return found && (/^\p{Lu}[\p{Lu}\d]/u.test(found) ? found : found[0].toLowerCase() + found.slice(1));
  }

  /** The translation, or null when this text is not interface text. */
  function lookup(text: string): string | null {
    if (!/\p{L}/u.test(text.replace(MARKS, ''))) return null;
    const cached = seen.get(text);
    if (cached !== undefined) return cached;
    const key = clean(text);
    const found = find(key, 0);
    // Keep the spaces around the text: they separate it from its neighbours.
    const out = found === null ? null : (/^\s/.test(text) ? ' ' : '') + found + (/\s$/.test(text) ? ' ' : '');
    if (seen.size > 5000) seen.clear();
    seen.set(text, out);
    return out;
  }
  return { lookup, t: (text: string) => lookup(text) ?? text };
}
export type Translator = ReturnType<typeof createTranslator>;
