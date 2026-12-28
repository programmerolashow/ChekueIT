/**
 * Right-to-left text without right-to-left layout. The page always stays
 * left-to-right, so panels, icons and buttons keep their places in every
 * language. Only the text runs the other way: index.css lets each text find its
 * own direction, and these invisible marks tell it (and any plain text box, such
 * as a tooltip) that a translated sentence is right-to-left even when it starts
 * with a Latin name, a number or a link.
 */
import type { Translator } from './core.ts';

/** Right-to-left mark: the direction of the whole paragraph. */
const RLM = '\u200F';
/** Right-to-left isolate and its end: the order inside the sentence. */
const RLI = '\u2067';
const PDI = '\u2069';
/** A name such as "ChekueIT" stays in Latin letters in every language. */
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/** True when an element directly holds a marked sentence, so index.css can line it up. */
export const holdsRtlText = (kids: unknown): boolean =>
  typeof kids === 'string' ? kids.includes(RLM) : Array.isArray(kids) && kids.some((k) => (Array.isArray(k) ? holdsRtlText(k) : typeof k === 'string' && k.includes(RLM)));

const LINE = new Set(['p', 'li', 'dd', 'div', 'a', 'span', 'h1', 'h2', 'h3', 'h4']);
const INLINE = new Set(['span', 'strong', 'b', 'em', 'a', 'bdi', 'code']);
interface Drawn { type?: unknown; props?: Record<string, unknown> }

/**
 * True for a line of words made of several pieces, such as an Arabic label
 * followed by a web address: the pieces must follow each other from the right.
 * Anything that places parts (flex, grid, icons, components) is left alone.
 */
export function isRtlLine(type: string, props: Record<string, unknown>): boolean {
  const kids = props.children;
  if (!LINE.has(type) || !Array.isArray(kids) || /\b(flex|inline-flex|grid)\b/.test(String(props.className ?? ''))) return false;
  let marked = false;
  for (const k of kids.flat() as unknown[]) {
    if (typeof k === 'string') marked ||= k.includes(RLM);
    else if (k && typeof k === 'object') {
      const el = k as Drawn;
      if (typeof el.type !== 'string' || !INLINE.has(el.type) || /\b(flex|inline-flex|grid|block|absolute)\b/.test(String(el.props?.className ?? ''))) return false;
      marked ||= el.props?.['data-rtl'] !== undefined;
    }
  }
  return marked;
}

export function rightToLeft(tr: Translator): Translator {
  const mark = (found: string): string => {
    if (!RTL_LETTER.test(found)) return found;
    const text = found.trim();
    // The spaces around the text separate it from its neighbours, so they stay outside.
    return found.replace(text, () => `${RLM}${RLI}${text}${PDI}`);
  };
  const lookup = (text: string): string | null => {
    const found = tr.lookup(text);
    return found === null ? null : mark(found);
  };
  return { lookup, t: (text) => lookup(text) ?? text };
}
