import type { CheckSummary, LocalVerdict, ServerId } from './shared.ts';
import { el, renderSummary, send } from './ui.ts';

interface Status {
  settings: { server: ServerId; protection: boolean };
  account: { email: string | null; name: string | null } | null;
  local: LocalVerdict;
  lastCheck: CheckSummary | null;
  blocklist: { count: number; fetchedAt: number } | null;
  link: { userCode: string; expiresAt: number } | null;
}

const $ = (id: string) => document.getElementById(id)!;
let tabUrl = '';
let pollTimer: number | undefined;

function showError(msg: string | null) {
  $('error').textContent = msg ?? '';
  $('error').classList.toggle('hidden', !msg);
}

function renderLocal(v: LocalVerdict) {
  const box = $('local');
  if (v.kind === 'not_web') {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'Browser Guard checks web pages (http and https) only.' }));
    ($('check') as HTMLButtonElement).disabled = true;
    return;
  }
  if (v.kind === 'confirmed_scam') {
    box.replaceChildren(el('span', { className: 'badge tone-critical', textContent: 'Confirmed scam' }), el('p', { className: 'muted', textContent: 'ChekueIT moderators confirmed community reports about this address. Do not enter any details here.' }));
  } else if (v.kind === 'lookalike') {
    box.replaceChildren(
      el('span', { className: 'badge tone-elevated', textContent: `May be imitating ${v.match.brand}` }),
      el('p', { className: 'muted', textContent: `${v.match.evidence} ${v.match.brand}'s official site: ${v.match.officialDomains.join(', ')}.` })
    );
  } else {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'Not on ChekueIT\'s confirmed-scam list. That does not prove the page is safe: run a full check if you are unsure.' }));
  }
}

function renderAccount(s: Status) {
  $('acct-linked').classList.toggle('hidden', !s.account);
  $('acct-guest').classList.toggle('hidden', !!s.account || !!s.link);
  $('acct-pending').classList.toggle('hidden', !s.link || !!s.account);
  if (s.account) $('acct-name').textContent = `Linked to ${s.account.name ?? ''} (${s.account.email ?? 'ChekueIT account'})`;
  if (s.link && !s.account) {
    $('code').textContent = s.link.userCode;
    startPolling();
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = window.setInterval(async () => {
    try {
      const r = await send<{ status: string }>({ type: 'link:poll' });
      if (r.status === 'approved' || r.status === 'expired' || r.status === 'none') {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
        if (r.status === 'expired') $('pending-note').textContent = 'The code expired. Start again.';
        await refresh();
      }
    } catch (e) {
      $('pending-note').textContent = e instanceof Error ? e.message : 'Could not reach ChekueIT.';
    }
  }, 3000);
}

async function refresh() {
  const s = await send<Status>({ type: 'status', url: tabUrl });
  renderLocal(s.local);
  renderAccount(s);
  ($('protection') as HTMLInputElement).checked = s.settings.protection;
  ($('server') as HTMLSelectElement).value = s.settings.server;
  $('list-info').textContent = s.blocklist
    ? `${s.blocklist.count} confirmed scam ${s.blocklist.count === 1 ? 'address' : 'addresses'} · updated ${new Date(s.blocklist.fetchedAt).toLocaleTimeString()}`
    : 'Scam list not downloaded yet (ChekueIT unreachable).';
  if (s.lastCheck) {
    $('result').classList.remove('hidden');
    renderSummary($('result'), s.lastCheck);
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabUrl = tab?.url ?? '';
  try {
    $('page-host').textContent = new URL(tabUrl).hostname || tabUrl;
  } catch {
    $('page-host').textContent = tabUrl || 'Unknown page';
  }
  $('check').addEventListener('click', async () => {
    const btn = $('check') as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = 'Checking… (up to 30 s)';
    showError(null);
    try {
      const r = await send<CheckSummary>({ type: 'check', url: tabUrl, force: true });
      $('result').classList.remove('hidden');
      renderSummary($('result'), r);
    } catch (e) {
      showError(e instanceof Error ? e.message : 'The check failed.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check again';
    }
  });
  $('link').addEventListener('click', async () => {
    showError(null);
    try {
      await send({ type: 'link:start' });
      await refresh();
    } catch (e) {
      showError(e instanceof Error ? e.message : 'Could not start linking.');
    }
  });
  $('cancel-link').addEventListener('click', async () => {
    await send({ type: 'link:cancel' });
    window.clearInterval(pollTimer);
    pollTimer = undefined;
    await refresh();
  });
  $('unlink').addEventListener('click', async () => {
    await send({ type: 'unlink' });
    await refresh();
  });
  $('protection').addEventListener('change', async (e) => {
    await send({ type: 'settings', patch: { protection: (e.target as HTMLInputElement).checked } });
  });
  $('server').addEventListener('change', async (e) => {
    await send({ type: 'settings', patch: { server: (e.target as HTMLSelectElement).value } });
    await refresh();
  });
  await refresh();
}

void init().catch((e) => showError(e instanceof Error ? e.message : String(e)));
