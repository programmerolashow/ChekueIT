import { createElement, Fragment as ReactFragment, isValidElement, type ReactNode } from 'react';
import { MARK_CLOSE, MARK_OPEN, type Translator } from './core.ts';

const isText = (c: unknown): c is string | number => typeof c === 'string' || typeof c === 'number';
const isOuter = (c: unknown) => c === null || c === undefined || typeof c === 'boolean' || isValidElement(c);

function fromMarks(text: string, kids: unknown[]): ReactNode[] {
  return text.split(new RegExp(`${MARK_OPEN}(\\d+)${MARK_CLOSE}`)).map((part, i) => {
    if (i % 2 === 0) return part;
    const kid = kids[Number(part)] as ReactNode;
    // A stable key keeps the element's state when its place in the sentence moves.
    return isValidElement(kid) ? createElement(ReactFragment, { key: `s${part}` }, kid) : kid;
  });
}

/** The children of one element, translated as whole sentences where possible. Unchanged input is returned as is. */
export function translateChildren(kids: unknown, tr: Translator): unknown {
  if (typeof kids === 'string') return tr.lookup(kids) ?? kids;
  if (!Array.isArray(kids) || !kids.some((k) => typeof k === 'string')) return kids;
  // Try the whole sentence, without elements that only stand before or after it.
  let from = 0;
  let to = kids.length;
  while (from < to && isOuter(kids[from])) from++;
  while (to > from && isOuter(kids[to - 1])) to--;
  const mark = (a: number, b: number) => kids.slice(a, b).map((k, i) => (isText(k) ? String(k) : `${MARK_OPEN}${a + i}${MARK_CLOSE}`)).join('');
  for (const [a, b] of from === 0 && to === kids.length ? [[from, to]] : [[from, to], [0, kids.length]]) {
    if (b - a < 2 && !isText(kids[a])) continue;
    const found = tr.lookup(mark(a, b));
    // One slot for the sentence, the rest empty: neighbours keep their place, so React keeps their state.
    if (found !== null) return [...kids.slice(0, a), fromMarks(found, kids), ...Array(b - a - 1).fill(null), ...kids.slice(b)];
  }
  let changed = false;
  const out = kids.map((k) => {
    const found = typeof k === 'string' ? tr.lookup(k) : null;
    if (found !== null) changed = true;
    return found ?? k;
  });
  return changed ? out : kids;
}
