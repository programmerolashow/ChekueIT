/** Small helpers shared by the popup and the guard page. Text only: never innerHTML with data. */
import type { CheckSummary } from './shared.ts';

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
    ...(s.findings.length ? [el('ul', {}, ...s.findings.map((f) => el('li', { className: 'muted', textContent: f })))] : []),
    ...(s.actions.length ? [el('div', {}, el('strong', { textContent: 'What to do' }), el('ul', {}, ...s.actions.map((a) => el('li', { textContent: a }))))] : []),
    el('p', { className: 'faint', textContent: `Reference ${s.referenceId} · checked ${new Date(s.at).toLocaleTimeString()}` })
  );
}
