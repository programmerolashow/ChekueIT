/** Stand-ins for the threat sources, domain records and AI. A website's NAME decides the answer. Nothing leaves this computer except database calls. */
export const asked: string[] = [];
export const feeds = { down: false, /** What the AI answers about a document; null = the AI does not work. */ document: null as object | null };
import './steady-net.mts';

const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const host = new URL(url).hostname;
  if (host === '127.0.0.1' || host.endsWith('.neon.tech')) return real(input, init);
  asked.push(host);
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  if (feeds.down) return json({}, 503);
  const body = String(init?.body ?? '');
  if (host === 'urlhaus-api.abuse.ch') return json({ query_status: 'no_results' });
  if (host === 'openphish.com') return new Response('https://listed-elsewhere.example.com/x\n');
  if (host === 'safebrowsing.googleapis.com') return json(/evil-[a-f0-9]+/.test(body) ? { matches: [{ threatType: 'SOCIAL_ENGINEERING' }] } : {});
  if (host === 'www.virustotal.com') return json({}, 404);
  if (host === 'rdap.org') return json({ events: [{ eventAction: 'registration', eventDate: new Date(Date.now() - (url.includes('young') ? 5 : 3000) * 864e5).toISOString() }] });
  if (feeds.document && host === 'generativelanguage.googleapis.com') return json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(feeds.document) }] }, finishReason: 'STOP' }] });
  return json({}, 503); // the AI included: Sentry then gives its standard answer
}) as typeof fetch;
