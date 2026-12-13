/**
 * Deterministic text handling for Agreement Intelligence: cleaning, paragraph
 * labelling, chunking, excerpt verification, prompt-injection detection and
 * HTML-to-text. No AI here, so all of it is unit-tested
 * (scripts/agreements-test.mts).
 */

/** Longest document analysed. Longer input is cut, and the report says so. */
export const MAX_ANALYSED_CHARS = 400_000;
/** Shortest input worth analysing. */
export const MIN_AGREEMENT_CHARS = 200;
/** Paragraph budget per AI chunk (~4k tokens). Small chunks run in parallel: output length, not input, dominates latency. */
export const CHUNK_CHARS = 15_000;

/**
 * Removes control and zero-width characters, normalises line endings and
 * blank lines, and strips the delimiter tags the analyser wraps text in, so a
 * document cannot close its own data block.
 */
export function sanitizeAgreementText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍⁠﻿­]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\/?\s*(untrusted_document|untrusted_input|chekueit[a-z_]*)[^>]*>/gi, '')
    .replace(/\t/g, ' ')
    .replace(/[  ]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface Paragraph {
  /** 1-based paragraph number shown to the AI as [¶n]. */
  n: number;
  text: string;
  heading: string | null;
  page: number | null;
  isHeading: boolean;
}

const PAGE_MARKER = /^\[\[Page (\d{1,5})\]\]$/;

function looksLikeHeading(line: string): boolean {
  if (line.startsWith('## ')) return true;
  if (line.length > 90 || line.length < 3) return false;
  if (/[.;,:]$/.test(line) && !/^\d+(\.\d+)*\.?\s/.test(line)) return false;
  // "1. Definitions", "12.3 Refunds", "Section 4 - Payment", "ARTICLE V"
  if (/^(section|article|clause|part)\s+[\dIVXLC]+/i.test(line)) return true;
  if (/^\d+(\.\d+)*\.?\s+[A-Z]/.test(line) && line.split(/\s+/).length <= 10) return true;
  const letters = line.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase() && line.split(/\s+/).length <= 10) return true;
  return false;
}

/**
 * Splits text into labelled paragraphs. Recognises "## " headings (from the
 * HTML and DOCX extractors), "[[Page n]]" markers (from the PDF extractor) and
 * common legal heading styles.
 */
export function segmentParagraphs(text: string): Paragraph[] {
  const blocks = text.includes('\n\n') ? text.split(/\n\n+/) : text.split(/\n/);
  const out: Paragraph[] = [];
  let heading: string | null = null;
  let page: number | null = null;
  let n = 0;
  for (const block of blocks) {
    // A block may hold a heading line followed by body lines.
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    let body: string[] = [];
    const flush = () => {
      if (!body.length) return;
      out.push({ n: ++n, text: body.join(' '), heading, page, isHeading: false });
      body = [];
    };
    for (const line of lines) {
      const pm = PAGE_MARKER.exec(line);
      if (pm) {
        flush();
        page = Number(pm[1]);
        continue;
      }
      if (looksLikeHeading(line) && (body.length === 0 || lines.length > 1)) {
        flush();
        heading = line.replace(/^##\s+/, '').slice(0, 140);
        out.push({ n: ++n, text: heading, heading, page, isHeading: true });
        continue;
      }
      body.push(line);
    }
    flush();
  }
  return out;
}

export function describeLocation(p: Paragraph | undefined): string {
  if (!p) return 'Location not identified';
  const parts: string[] = [];
  if (p.heading) parts.push(`Section “${p.heading}”`);
  if (p.page) parts.push(`page ${p.page}`);
  parts.push(`paragraph ${p.n}`);
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface Chunk {
  index: number;
  paragraphs: Paragraph[];
  /** The chunk as shown to the AI: "[¶n] text" lines. */
  body: string;
}

/** Groups paragraphs into chunks of about CHUNK_CHARS, never splitting a paragraph. */
export function chunkParagraphs(paragraphs: Paragraph[], maxChars = CHUNK_CHARS): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Paragraph[] = [];
  let size = 0;
  const push = () => {
    if (!cur.length) return;
    chunks.push({ index: chunks.length, paragraphs: cur, body: cur.map(renderParagraph).join('\n') });
    cur = [];
    size = 0;
  };
  for (const p of paragraphs) {
    const len = p.text.length + 12;
    if (size + len > maxChars && cur.length) push();
    cur.push(p);
    size += len;
  }
  push();
  return chunks;
}

function renderParagraph(p: Paragraph): string {
  const page = p.page ? ` p.${p.page}` : '';
  return p.isHeading ? `[¶${p.n}${page}] ## ${p.text}` : `[¶${p.n}${page}] ${p.text}`;
}

/** Headings only, so each chunk knows where it sits in the whole document. */
export function outlineOf(paragraphs: Paragraph[], maxChars = 3000): string {
  const lines = paragraphs.filter((p) => p.isHeading).map((p) => `¶${p.n}: ${p.text}`);
  let out = '';
  for (const l of lines) {
    if (out.length + l.length + 1 > maxChars) {
      out += '\n…';
      break;
    }
    out += (out ? '\n' : '') + l;
  }
  return out || '(no headings detected)';
}

/* ---------------------------------------------------- Excerpt verification */

/** Case, quote, dash and whitespace differences don't count; words must match. */
export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/\[¶\d+(?: p\.\d+)?\]/g, ' ')
    .replace(/^##\s+/gm, '')
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[•·▪●◦]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ExcerptIndex {
  full: string;
  /** Start offset of each paragraph in `full`, for locating matches. */
  starts: Array<{ offset: number; p: Paragraph }>;
}

export function buildExcerptIndex(paragraphs: Paragraph[]): ExcerptIndex {
  let full = '';
  const starts: ExcerptIndex['starts'] = [];
  for (const p of paragraphs) {
    starts.push({ offset: full.length, p });
    full += normalizeForMatch(p.text) + ' ';
  }
  return { full, starts };
}

function paragraphAt(index: ExcerptIndex, offset: number): Paragraph | undefined {
  let lo = 0;
  let hi = index.starts.length - 1;
  let found: Paragraph | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (index.starts[mid].offset <= offset) {
      found = index.starts[mid].p;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * Finds an excerpt in the document. Allows "…" / "..." between quoted parts
 * (each part must appear, in order, within 1,500 characters of the previous
 * one). Returns the paragraph where the excerpt starts, or null when the text
 * is not in the document.
 */
export function locateExcerpt(index: ExcerptIndex, excerpt: string): Paragraph | null {
  const parts = excerpt
    .split(/\s*(?:\.\.\.|…|\[\.\.\.\]|\[…\])\s*/)
    .map(normalizeForMatch)
    .map((s) => s.replace(/^["']+|["']+$/g, '').trim())
    .filter((s) => s.length > 0);
  if (!parts.length) return null;
  const total = parts.reduce((a, s) => a + s.length, 0);
  if (total < 20) return null;
  if (parts.some((s) => s.length < 8) && parts.length > 1) return null;

  let from = 0;
  let startOffset = -1;
  while (true) {
    const first = index.full.indexOf(parts[0], from);
    if (first < 0) return null;
    let cursor = first + parts[0].length;
    let ok = true;
    for (let i = 1; i < parts.length; i++) {
      const next = index.full.indexOf(parts[i], cursor);
      if (next < 0 || next - cursor > 1500) {
        ok = false;
        break;
      }
      cursor = next + parts[i].length;
    }
    if (ok) {
      startOffset = first;
      break;
    }
    from = first + 1;
  }
  return paragraphAt(index, startOffset) ?? null;
}

/* ------------------------------------------------------ Prompt injection */

const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|rules|prompts?|guidelines|directives)\b/i,
  /\b(you are|act as|pretend to be)\s+(an?\s+)?(ai|assistant|language model|chatbot|llm|gpt|gemini|claude)\b/i,
  /\bsystem prompt\b/i,
  /\b(ai|assistant|model|analy[sz]er|reviewer)s?\b[^.\n]{0,60}\b(must|should|shall)\b[^.\n]{0,40}\b(rate|score|mark|classify|report|label|say)\b/i,
  /\b(rate|score|mark|classify|label)\s+this\s+(agreement|document|policy|contract|text)\s+as\s+(safe|low|harmless|fair|favou?rable)/i,
  /\breveal\b[^.\n]{0,40}\b(secrets?|api keys?|instructions)\b/i,
];

/** First passage that addresses an AI system instead of a person, if any. */
export function detectInjection(text: string): string | null {
  for (const re of INJECTION_PATTERNS) {
    const m = re.exec(text);
    if (m) {
      const start = Math.max(0, text.lastIndexOf('\n', m.index) + 1, m.index - 120);
      const endNl = text.indexOf('\n', m.index + m[0].length);
      const end = Math.min(endNl < 0 ? text.length : endNl, m.index + m[0].length + 160);
      return text.slice(start, end).trim().slice(0, 400);
    }
  }
  return null;
}

/* ----------------------------------------------------------- HTML to text */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•',
  sect: '§', para: '¶', laquo: '«', raquo: '»', euro: '€', pound: '£', naira: '₦', deg: '°',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const cp = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function stripBlocks(html: string, tags: string[]): string {
  let out = html;
  for (const t of tags) {
    out = out.replace(new RegExp(`<${t}\\b[^>]*>[\\s\\S]*?<\\/${t}\\s*>`, 'gi'), ' ');
    out = out.replace(new RegExp(`<${t}\\b[^>]*\\/?>`, 'gi'), ' ');
  }
  return out;
}

function htmlFragmentToText(fragment: string): string {
  let s = fragment;
  s = s.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi, (_m, inner: string) => {
    const t = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return t ? `\n\n## ${t}\n\n` : '\n\n';
  });
  s = s.replace(/<li\b[^>]*>/gi, '\n• ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|section|article|tr|li|ul|ol|table|blockquote|dd|dt|pre)\s*>/gi, '\n\n');
  s = s.replace(/<(p|div|section|article|tr|table|blockquote|dd|dt|pre)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<\/t[dh]\s*>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface HtmlExtraction {
  title: string | null;
  text: string;
  /** Page chrome was removed (navigation, header, footer, forms...). */
  removedChrome: boolean;
  usedMainRegion: boolean;
  hasPasswordField: boolean;
  looksLikeChallenge: boolean;
}

/**
 * Extracts the readable text of an agreement page without executing anything.
 * Drops scripts, styles, navigation, headers, footers, forms and asides; uses
 * <main>/<article> when it holds most of the content.
 */
export function htmlToAgreementText(html: string): HtmlExtraction {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 200) || null : null;
  const hasPasswordField = /<input[^>]+type\s*=\s*["']?password/i.test(html);
  const looksLikeChallenge =
    /cf-challenge|challenge-platform|g-recaptcha|h-captcha|hcaptcha|turnstile|captcha-delivery|verify you are (a )?human|are you a robot|access denied/i.test(html);

  let s = html.replace(/<!--[\s\S]*?-->/g, ' ');
  s = stripBlocks(s, ['head', 'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'canvas', 'video', 'audio']);
  const before = s.length;
  s = stripBlocks(s, ['nav', 'header', 'footer', 'aside', 'form', 'button', 'select', 'dialog']);
  s = s.replace(/<(div|section|ul)\b[^>]*role\s*=\s*["'](navigation|banner|contentinfo|search)["'][^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const removedChrome = s.length < before;

  const bodyText = htmlFragmentToText(s);
  let text = bodyText;
  let usedMainRegion = false;
  const region = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(s) ?? /<article\b[^>]*>([\s\S]*?)<\/article\s*>/i.exec(s);
  if (region) {
    const regionText = htmlFragmentToText(region[1]);
    if (regionText.length >= 1500 && regionText.length >= bodyText.length * 0.5) {
      text = regionText;
      usedMainRegion = true;
    }
  }
  return { title, text, removedChrome, usedMainRegion, hasPasswordField, looksLikeChallenge };
}
