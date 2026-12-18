/** Warning page (#block?u=) for confirmed scams, and result page (#check?u=) for right-click checks. */
import type { CheckSummary } from './shared.ts';
import { el, renderSummary, send } from './ui.ts';

const $ = (id: string) => document.getElementById(id)!;
const [mode, query] = location.hash.slice(1).split('?');
const url = new URLSearchParams(query ?? '').get('u') ?? '';

function safeUrl(u: string): string | null {
  try {
    const p = new URL(u);
    return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : null;
  } catch {
    return null;
  }
}

async function runCheck(target: HTMLElement, force = false) {
  target.replaceChildren(el('p', { className: 'muted', textContent: 'Running a full ChekueIT check… this can take up to 30 seconds.' }));
  try {
    const s = await send<CheckSummary>({ type: 'check', url, force });
    renderSummary(target, s);
  } catch (e) {
    target.replaceChildren(el('p', { className: 'error', textContent: e instanceof Error ? e.message : 'The check failed.' }));
  }
}

function main() {
  const target = safeUrl(url);
  $('url').textContent = url;
  if (!target) {
    $('title').textContent = 'Nothing to check';
    return;
  }
  const body = $('body');
  const actions = $('actions');
  if (mode === 'block') {
    document.title = 'Warning: confirmed scam · ChekueIT';
    $('title').textContent = 'This page is a confirmed scam';
    $('subtitle').textContent = 'ChekueIT stopped it before it loaded.';
    body.replaceChildren(
      el('span', { className: 'badge tone-critical', textContent: 'Confirmed by ChekueIT moderators' }),
      el('p', { textContent: 'People reported this address and a ChekueIT moderator confirmed it as a scam. Pages like this usually try to steal bank logins, card details, OTPs or money.' }),
      el('p', { className: 'muted', textContent: 'Do not enter passwords, PINs, OTPs, BVN or card details. If you already did, call your bank on the number printed on your card.' })
    );
    const detail = el('div', { className: 'stack' });
    actions.replaceChildren(
      el('button', { className: 'btn-primary', textContent: 'Go back to safety', onclick: () => (history.length > 1 ? history.back() : location.replace('about:blank')) }),
      el('button', { className: 'btn-secondary', textContent: 'See full check', onclick: () => void runCheck(detail) }),
      el('button', {
        className: 'btn-ghost',
        textContent: 'Open anyway (not recommended)',
        onclick: async () => {
          if (confirm('This page was confirmed as a scam. Open it anyway for this browser session?')) await send({ type: 'allow', url: target });
        },
      })
    );
    body.append(detail);
  } else {
    document.title = 'Link check · ChekueIT';
    $('title').textContent = 'Link check';
    $('subtitle').textContent = 'Full ChekueIT check of the link you chose.';
    void runCheck(body);
    actions.replaceChildren(el('button', { className: 'btn-secondary', textContent: 'Check again', onclick: () => void runCheck(body, true) }));
  }
}
main();
