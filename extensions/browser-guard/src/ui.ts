/** Small helpers shared by the popup and the guard page. Text only: never innerHTML with data. */
import { NO_OFFICIAL_TEXT, type CheckSummary } from './shared.ts';

export async function send<T>(msg: unknown): Promise<T> {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r?.ok) throw new Error(r?.error || 'Something went wrong.');
  return r.data as T;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Array<Node | string>) {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) e.append(c);
  return e;
}

export function renderSummary(target: HTMLElement, s: CheckSummary) {
  target.replaceChildren(
    el('div', { className: 'row' }, el('span', { className: `badge tone-${s.tone}`, textContent: s.verdictLabel }), el('span', { className: 'faint', textContent: `Risk ${s.score}/100` })),
    el('p', { textContent: s.summary }),
    ...(s.leadsTo ? [el('p', {}, el('strong', { textContent: 'Where it leads: ' }), s.leadsTo)] : []),
    ...(s.redirects?.length ? [el('ul', {}, ...s.redirects.map((f) => el('li', { className: 'muted', textContent: f })))] : []),
    ...(s.official
      ? [
          el('div', {},
            el('strong', { textContent: 'Find the legitimate website' }),
            el('p', {}, el('a', { href: s.official.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Visit official ${s.official.organisation} ${s.official.label}` })),
            el('p', { className: 'faint', textContent: s.official.url }),
            ...(s.official.note ? [el('p', { className: 'muted', textContent: s.official.note })] : []),
            ...s.official.evidence.map((e) => el('p', { className: 'faint', textContent: e }))),
        ]
      : s.noOfficialFound ? [el('p', { className: 'muted', textContent: NO_OFFICIAL_TEXT })] : []),
    ...(s.findings.length ? [el('ul', {}, ...s.findings.map((f) => el('li', { className: 'muted', textContent: f })))] : []),
    ...(s.actions.length ? [el('div', {}, el('strong', { textContent: 'What to do' }), el('ul', {}, ...s.actions.map((a) => el('li', { textContent: a }))))] : []),
    ...(s.reportUrl ? [el('p', {}, el('a', { href: s.reportUrl, target: '_blank', rel: 'noopener noreferrer', textContent: 'Report this link' }))] : []),
    el('p', { className: 'faint', textContent: `Reference ${s.referenceId} · checked ${new Date(s.at).toLocaleTimeString()}` })
  );
}
