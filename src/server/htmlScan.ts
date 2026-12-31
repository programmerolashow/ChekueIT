/**
 * Finds tags in HTML we did not write, in one pass. Patterns such as
 * /<title[^>]*>([\s\S]*?)<\/title>/ re-read the rest of the page at every
 * "<title", so a small hostile page can keep the Worker busy for many seconds.
 */
export interface OpenTag {
  name: string;
  /** The whole tag, "<" to ">". */
  tag: string;
  start: number;
  end: number;
}

export function* openTags(html: string, names: string[]): Generator<OpenTag> {
  const re = new RegExp(`<(${names.join('|')})(?=[\\s/>])`, 'gi');
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const close = html.indexOf('>', m.index);
    if (close < 0) return; // nothing after this can be closed either
    yield { name: m[1].toLowerCase(), tag: html.slice(m.index, close + 1), start: m.index, end: close + 1 };
    re.lastIndex = close + 1;
  }
}

/** Where the next closing tag starts and ends, or null. */
function closing(html: string, name: string, from: number): { start: number; end: number } | null {
  const re = new RegExp(`</${name}\\s*>`, 'gi');
  re.lastIndex = from;
  const m = re.exec(html);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/** What is inside the first <name>...</name>, or null. */
export function firstInner(html: string, name: string): string | null {
  for (const open of openTags(html, [name])) {
    const end = closing(html, name, open.end);
    return end ? html.slice(open.end, end.start) : null;
  }
  return null;
}

/** Replaces each element, content included. An element that is never closed loses only its tag. */
export function replaceElements(html: string, names: string[], by: (inner: string) => string = () => ' ', only?: (tag: string) => boolean): string {
  let out = '';
  let pos = 0;
  const unclosed = new Set<string>();
  for (const open of openTags(html, names)) {
    if (open.start < pos || (only && !only(open.tag))) continue;
    const end = unclosed.has(open.name) ? null : closing(html, open.name, open.end);
    if (!end) unclosed.add(open.name);
    out += html.slice(pos, open.start) + (end ? by(html.slice(open.end, end.start)) : ' ');
    pos = end ? end.end : open.end;
  }
  return out + html.slice(pos);
}

export function removeComments(html: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = html.indexOf('<!--', pos);
    const end = start < 0 ? -1 : html.indexOf('-->', start + 4);
    if (end < 0) return out + html.slice(pos);
    out += `${html.slice(pos, start)} `;
    pos = end + 3;
  }
}

/** Replaces every "<...>". A "<" that is never closed is text, as is "<>". */
export function replaceTags(html: string, by: (tag: string) => string = () => ' '): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = html.indexOf('<', pos);
    const end = start < 0 ? -1 : html.indexOf('>', start);
    if (end < 0) return out + html.slice(pos);
    out += html.slice(pos, start) + (end === start + 1 ? '<>' : by(html.slice(start, end + 1)));
    pos = end + 1;
  }
}

export function hasPasswordInput(html: string): boolean {
  for (const { tag } of openTags(html, ['input'])) if (/type\s*=\s*["']?password/i.test(tag)) return true;
  return false;
}
