/**
 * Warns beside a link before it is opened. Runs inside web pages, once the person allowed it.
 *
 * It asks the extension about the link under the pointer or the keyboard focus. The
 * answer comes from this device: the link is not sent to ChekueIT. Nothing is drawn when
 * nothing is known, because silence is not a promise that a link is safe.
 */
export interface HoverQuestion { type: 'hover'; url: string; text: string }
export interface HoverAnswer {
  level: 'danger' | 'caution';
  host: string;
  text: string;
  official: string | null;
}

const WAIT = 120;
const known = new Map<string, HoverAnswer | null>();
let current: HTMLAnchorElement | null = null;
let timer = 0;
let box: HTMLElement | null = null;

const stop = new AbortController();
const on = (type: string, fn: (e: Event) => void) => addEventListener(type, fn, { capture: true, passive: true, signal: stop.signal });

function hide(): void {
  clearTimeout(timer);
  current = null;
  box?.remove();
  box = null;
}

const style = (e: HTMLElement, css: Record<string, string>) => {
  for (const [k, v] of Object.entries(css)) e.style.setProperty(k, v, 'important');
};
function draw(a: HTMLAnchorElement, answer: HoverAnswer): void {
  box?.remove();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const danger = answer.level === 'danger';
  box = document.createElement('div');
  box.setAttribute('role', 'tooltip');
  // Above everything, and out of the way of clicks.
  if ('popover' in box) box.popover = 'manual';
  style(box, { all: 'initial', position: 'fixed', inset: 'auto', margin: '0', 'z-index': '2147483647', 'pointer-events': 'none', 'max-width': '320px' });
  // Closed, so the page cannot read or restyle the words.
  const root = box.attachShadow({ mode: 'closed' });
  const card = document.createElement('div');
  style(card, {
    font: '13px/1.45 system-ui, sans-serif', padding: '10px 14px', 'border-radius': '16px', 'overflow-wrap': 'anywhere',
    border: `1px solid ${danger ? '#c4284f' : '#c9721a'}`, background: dark ? '#17201e' : '#ffffff', color: dark ? '#eef3f1' : '#14201c',
  });
  const line = (text: string, css: Record<string, string> = {}) => {
    const p = document.createElement('div');
    p.textContent = text;
    style(p, css);
    card.append(p);
  };
  line(`ChekueIT: ${danger ? 'do not open this link' : 'be careful'}`, { 'font-weight': '600', color: danger ? (dark ? '#ff9db3' : '#9c1c38') : dark ? '#ffc48a' : '#8f3a06' });
  line(answer.text);
  if (answer.official) line(`Official website: ${answer.official}`, { 'margin-top': '4px' });
  root.append(card);
  document.documentElement.append(box);
  try {
    box.showPopover?.();
  } catch {
    /* drawn as an ordinary element */
  }
  const r = a.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const below = r.bottom + 6 + b.height <= innerHeight;
  style(box, { left: `${Math.max(8, Math.min(r.left, innerWidth - b.width - 8))}px`, top: `${Math.max(8, below ? r.bottom + 6 : r.top - b.height - 6)}px` });
}

async function ask(a: HTMLAnchorElement): Promise<void> {
  const text = (a.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const key = `${a.href}\n${text}`;
  let answer = known.get(key);
  if (answer === undefined) {
    try {
      answer = ((await chrome.runtime.sendMessage({ type: 'hover', url: a.href, text } satisfies HoverQuestion)) as HoverAnswer | null) ?? null;
    } catch {
      // Browser Guard was updated or removed: this copy can no longer ask.
      if (!chrome.runtime?.id) stop.abort();
      return;
    }
    if (known.size > 500) known.clear();
    if (answer) known.set(key, answer); // without a warning, ask again: a check may have finished since
  }
  if (answer && current === a && a.isConnected) draw(a, answer);
}

function enter(e: Event): void {
  const a = (e.composedPath()[0] as Element | undefined)?.closest?.('a[href]') as HTMLAnchorElement | null | undefined;
  if (a === current) return;
  hide();
  if (!a || typeof a.href !== 'string' || !/^https?:/i.test(a.href) || a.hostname === location.hostname) return;
  current = a;
  timer = window.setTimeout(() => void ask(a), WAIT);
}
on('mouseover', enter);
on('focusin', enter);
on('focusout', hide);
on('scroll', hide);
on('blur', hide);
on('pagehide', hide);
on('keydown', (e) => (e as KeyboardEvent).key === 'Escape' && hide());
document.documentElement.addEventListener('mouseleave', hide, { signal: stop.signal });
