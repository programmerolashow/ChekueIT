/**
 * The language of this browser tab. The account's saved language decides once
 * the person is signed in; localStorage only avoids a flash of English.
 */
import { DEFAULT_LANGUAGE, isLanguage, languageOf } from '../shared/languages';
import { isCountry, isTimeZone } from '../shared/regions';
import { activeTranslator, setActiveTranslator } from './active';
import { createTranslator, type Catalogue, type Translator } from './core';
import { rightToLeft } from './direction';

const KEY = 'chekueit_language_v1';
// One small file per language, downloaded only when chosen.
const files = import.meta.glob<{ default: Catalogue }>('./locales/*.json');

let code = DEFAULT_LANGUAGE;
const listeners = new Set<() => void>();

export const currentLanguage = () => code;
/** The account's country and time zone, set by App from the profile. Empty when signed out. */
let country: string | null = null;
let zone: string | null = null;
export function setRegion(nextCountry?: string | null, nextZone?: string | null) {
  country = isCountry(nextCountry) ? nextCountry : null;
  zone = isTimeZone(nextZone) ? nextZone : null;
}
/**
 * Locale for dates: the language, written the way the person's country writes it.
 * English without a country keeps what the page asked for, or the device's setting.
 */
export function dateLocale(english?: string): string | undefined {
  if (code === DEFAULT_LANGUAGE) return country ? `en-${country}` : english;
  if (code === 'fr' && country) return `fr-${country}`;
  return languageOf(code).locale;
}
/** Outside Nigeria, examples use names and amounts known everywhere. */
export const abroad = () => country !== null && country !== 'NG';
/** Date options in the person's chosen time zone, or the device's own. Times are stored in UTC. */
export const inZone = (options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormatOptions => (zone ? { ...options, timeZone: zone } : options);
/** Locale for plain numbers. Other languages keep the grouping their translations were made with. */
export const numberLocale = () => (code === DEFAULT_LANGUAGE && country ? `en-${country}` : 'en-NG');
export const subscribeLanguage = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
/** For text that is not drawn by React: page titles, alerts, files. */
export const t = (text: string) => activeTranslator()?.t(text) ?? text;

/**
 * For longer built-in texts made of several sentences or a list, such as
 * Sentry's standard answers. Lines and sentences without a translation stay.
 */
export function tLong(text: string): string {
  const tr = activeTranslator();
  if (!tr) return text;
  return text
    .split('\n')
    .map((line) => {
      const bullet = /^(• |- )?/.exec(line)![0];
      const rest = line.slice(bullet.length);
      return bullet + (tr.lookup(rest) ?? rest.split(/(?<=[.!?]) (?=[A-Z0-9])/).map(tr.t).join(' '));
    })
    .join('\n');
}

const loaded = new Map<string, Translator>();
async function load(next: string): Promise<Translator | null> {
  if (next === DEFAULT_LANGUAGE) return null;
  const ready = loaded.get(next);
  if (ready) return ready;
  const file = files[`./locales/${next}.json`];
  if (!file) throw new Error(`No translation file for ${next}`);
  const plain = createTranslator((await file()).default);
  const made = languageOf(next).dir === 'rtl' ? rightToLeft(plain) : plain;
  loaded.set(next, made);
  return made;
}

/** Shows the app in this language. Keeps the old one, and throws, when the file cannot be downloaded. */
export async function showLanguage(next: string): Promise<void> {
  if (!isLanguage(next)) throw new Error('Unknown language');
  const ready = await load(next);
  setActiveTranslator(ready);
  code = next;
  const l = languageOf(next);
  document.documentElement.lang = l.code;
  // Never `dir`: that would mirror the whole layout. index.css turns only the text.
  document.documentElement.dataset.textDir = l.dir;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // storage blocked
  }
  listeners.forEach((fn) => fn());
}

export function rememberedLanguage(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

/** Before the first drawing. Never blocks the app: English if anything fails. */
export async function startLanguage(): Promise<void> {
  const saved = rememberedLanguage();
  if (saved && saved !== DEFAULT_LANGUAGE) await showLanguage(saved).catch((e) => console.warn('[language]', e));
}

/** A sample line in a language that is not active yet (onboarding preview). */
export async function preview(next: string, text: string): Promise<string> {
  return (await load(next).catch(() => null))?.t(text) ?? text;
}
