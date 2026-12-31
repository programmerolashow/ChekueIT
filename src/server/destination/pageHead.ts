/**
 * Reads the few facts a page states about itself from raw HTML text.
 * Pattern matching only: nothing is rendered, run or downloaded.
 */
import { firstInner, openTags } from '../htmlScan.ts';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const text = (s: string, max: number): string | undefined =>
  s
    .replace(/&#x([0-9a-f]{1,6});|&#(\d{1,7});|&([a-z]+);/gi, (m, hex, dec, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? m;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    // Control and direction-override characters could disguise what is shown.
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max) || undefined;

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

export interface PageHead {
  title?: string;
  description?: string;
  siteName?: string;
  /** Different host a <meta http-equiv="refresh"> sends visitors to. */
  redirectHost?: string;
}

export function inspectHead(html: string, pageUrl: string): PageHead {
  const out: PageHead = {};
  const title = firstInner(html, 'title');
  if (title !== null) out.title = text(title, 140);
  let ogDescription: string | undefined;
  for (const { tag } of openTags(html, ['meta'])) {
    if (tag.length > 2000) continue;
    const key = (attr(tag, 'name') ?? attr(tag, 'property') ?? '').toLowerCase();
    const content = attr(tag, 'content');
    if (!content) continue;
    if (key === 'description') out.description ??= text(content, 300);
    else if (key === 'og:description') ogDescription ??= text(content, 300);
    else if (key === 'og:site_name') out.siteName ??= text(content, 80);
    else if ((attr(tag, 'http-equiv') ?? '').toLowerCase() === 'refresh') {
      const to = /url\s*=\s*['"]?([^'"\s>]+)/i.exec(content)?.[1];
      try {
        const u = to ? new URL(to.replace(/&amp;/gi, '&'), pageUrl) : null;
        if (u && /^https?:$/.test(u.protocol) && u.hostname !== new URL(pageUrl).hostname) out.redirectHost ??= u.hostname;
      } catch {
        /* not a usable address */
      }
    }
  }
  out.description ??= ogDescription;
  return out;
}
