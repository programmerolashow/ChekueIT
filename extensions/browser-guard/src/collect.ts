import type { FieldKind, PageDigest, PhraseRule } from '../../../src/server/pageSignals.ts';

/**
 * Runs inside the page, so it cannot use anything outside itself.
 * It reads names and labels of fields, never their values.
 */
export function collect(phrases: PhraseRule[]): PageDigest {
  const cut = (s: string | null | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const meta = (name: string) => cut(document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content'), 120);
  const shown = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
  };

  const fields = new Set<FieldKind>();
  const sendsTo = new Set<string>();
  for (const e of Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')).slice(0, 400)) {
    const type = (e.getAttribute('type') ?? 'text').toLowerCase();
    if (/^(hidden|submit|button|reset|checkbox|radio|file|image|range|color|search)$/.test(type) || !shown(e)) continue;
    const label = Array.from(e.labels ?? []).map((l) => cut(l.textContent, 80)).join(' ');
    const auto = (e.getAttribute('autocomplete') ?? '').toLowerCase();
    const hint = [e.getAttribute('name'), e.id, e.getAttribute('placeholder'), e.getAttribute('aria-label'), label]
      .join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' ').toLowerCase();
    let kind: FieldKind | null = null;
    if (/(seed|recovery|secret|mnemonic|backup) ?(phrase|words)|\bmnemonic\b/.test(hint)) kind = 'seed';
    else if (auto.includes('cc-csc') || /\b(cvv2?|cvc2?|csc)\b|security code on/.test(hint)) kind = 'cvv';
    else if (auto.includes('cc-number') || /\bcard ?(number|no|num)\b|\bcardnumber\b/.test(hint)) kind = 'card';
    else if (auto.includes('one-time-code') || /\botp\b|one ?time ?(password|code|pin)/.test(hint)) kind = 'otp';
    else if (/\bpin\b(?! ?code)/.test(hint)) kind = 'pin';
    else if (/\bbvn\b|bank verification number/.test(hint)) kind = 'bvn';
    else if (/\bnin\b|national identi(ty|fication) number/.test(hint)) kind = 'nin';
    else if (/\bssn\b|social security n/.test(hint)) kind = 'ssn';
    else if (type === 'password') kind = 'password';
    if (!kind) continue;
    fields.add(kind);
    const action = e.form?.getAttribute('action');
    if (action) {
      try {
        const u = new URL(action, document.baseURI);
        if (/^https?:$/.test(u.protocol)) sendsTo.add(u.origin);
      } catch {
        /* not an address */
      }
    }
  }

  const links = new Map<string, { href: string; text: string }>();
  for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).slice(0, 3000)) {
    if (!/^https?:/i.test(a.href) || a.hostname === location.hostname) continue;
    const text = cut(a.textContent, 80);
    const key = `${a.hostname}|${/^(https?:\/\/|www\.)|\.[a-z]{2,}(\/|$)/i.test(text) ? text : ''}`;
    if (!links.has(key) && links.size < 300) links.set(key, { href: a.href.slice(0, 2048), text });
  }

  const body = (document.body?.innerText ?? '').slice(0, 200_000).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  const found = phrases.filter((p) => p.groups.every((g) => g.some((x) => body.includes(x)))).map((p) => p.id);

  const pictures: PageDigest['pictures'] = [];
  let unreadPictures = 0;
  const looksLike = (e: Element) => /\bqr|qr ?code|qrcode/i.test(`${e.getAttribute('alt') ?? ''} ${(e.getAttribute('src') ?? '').slice(0, 300)} ${e.id} ${e.getAttribute('class') ?? ''}`);
  const candidates = Array.from(document.querySelectorAll<HTMLImageElement | HTMLCanvasElement>('img, canvas')).slice(0, 500).filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width >= 80 && r.width / r.height > 0.8 && r.width / r.height < 1.25 && (!(e instanceof HTMLImageElement) || (e.complete && e.naturalWidth >= 60));
  }).sort((a, b) => Number(looksLike(b)) - Number(looksLike(a))).slice(0, 5);
  for (const e of candidates) {
    try {
      const nw = e instanceof HTMLImageElement ? e.naturalWidth : e.width;
      const nh = e instanceof HTMLImageElement ? e.naturalHeight : e.height;
      const scale = Math.min(1, 480 / Math.max(nw, nh));
      const w = Math.max(1, Math.round(nw * scale));
      const h = Math.max(1, Math.round(nh * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      g.drawImage(e, 0, 0, w, h);
      const { data } = g.getImageData(0, 0, w, h);
      let grey = '';
      for (let i = 0; i < data.length; i += 4) grey += String.fromCharCode((data[i]! * 3 + data[i + 1]! * 6 + data[i + 2]!) / 10);
      pictures.push({ w, h, grey: btoa(grey) });
    } catch {
      if (looksLike(e)) unreadPictures++;
    }
  }

  return {
    title: cut(document.title, 200), siteName: meta('og:site_name') || meta('application-name'), heading: cut(document.querySelector('h1')?.textContent, 120),
    article: /article/i.test(meta('og:type')) || document.querySelectorAll('article').length === 1,
    fields: [...fields], sendsTo: [...sendsTo].slice(0, 5), links: [...links.values()], phrases: found, pictures, unreadPictures,
  };
}
