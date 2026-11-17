import type { ProviderHealthInfo } from '../types/security.ts';
import { fetchWithTimeout, getOpenPhishCachedSize, getProviderHealthStatus, urlhausHeaders } from './threatIntel.ts';

/**
 * Live provider health probes.
 *
 * Each provider gets one harmless request (about example.com) and we report what
 * actually happened: reachability, latency, and whether the API key is accepted.
 * Results are cached for 60 s; a forced refresh is honoured at most every 15 s
 * so the endpoint can't be used to hammer third-party APIs. Concurrent callers
 * share one in-flight probe.
 */

const PROBE_TTL_MS = 60_000;
const PROBE_MIN_REFRESH_MS = 15_000;
const PROBE_TIMEOUT_MS = 5_000;
const PROBE_URL = 'https://example.com/';

type ProbeOutcome = Pick<ProviderHealthInfo, 'health' | 'detail' | 'httpStatus'>;

let probeCache: { at: number; value: ProviderHealthInfo[] } | null = null;
let probeInFlight: Promise<ProviderHealthInfo[]> | null = null;

async function timed(run: () => Promise<ProbeOutcome>): Promise<ProbeOutcome & { latencyMs: number }> {
  const started = Date.now();
  try {
    const outcome = await run();
    return { ...outcome, latencyMs: Date.now() - started };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      health: 'down',
      detail: aborted ? 'No response within 5 seconds.' : `Network error: ${err instanceof Error ? err.message : 'unknown'}.`,
      latencyMs: Date.now() - started,
    };
  }
}

function fromStatus(status: number, okDetail: string, authDetail: string): ProbeOutcome {
  if (status >= 200 && status < 300) return { health: 'operational', detail: okDetail, httpStatus: status };
  if (status === 401 || status === 403) return { health: 'down', detail: authDetail, httpStatus: status };
  if (status === 429) {
    return { health: 'degraded', detail: 'Provider is rate limiting requests (HTTP 429); some lookups will be skipped.', httpStatus: status };
  }
  if (status >= 500) return { health: 'degraded', detail: `Provider returned a server error (HTTP ${status}).`, httpStatus: status };
  return { health: 'degraded', detail: `Unexpected response (HTTP ${status}).`, httpStatus: status };
}

const PROBES: Record<string, () => Promise<ProbeOutcome>> = {
  async gemini_forensics() {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return { health: 'not_configured', detail: 'Set GEMINI_API_KEY on the server to enable document forensics.' };
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`,
      {},
      PROBE_TIMEOUT_MS
    );
    if (res.status === 400) return { health: 'down', detail: 'Gemini rejected GEMINI_API_KEY (HTTP 400).', httpStatus: 400 };
    return fromStatus(res.status, 'API key accepted; model endpoint reachable.', 'Gemini rejected GEMINI_API_KEY.');
  },

  async urlhaus() {
    const res = await fetchWithTimeout(
      'https://urlhaus-api.abuse.ch/v1/url/',
      { method: 'POST', headers: urlhausHeaders(), body: new URLSearchParams({ url: PROBE_URL }).toString() },
      PROBE_TIMEOUT_MS
    );
    if (res.status === 401 || res.status === 403) {
      return {
        health: 'down',
        httpStatus: res.status,
        detail: process.env.URLHAUS_AUTH_KEY
          ? 'abuse.ch rejected URLHAUS_AUTH_KEY. Check the key at auth.abuse.ch.'
          : 'abuse.ch requires an Auth-Key. Create a free one at auth.abuse.ch and set URLHAUS_AUTH_KEY.',
      };
    }
    return fromStatus(res.status, 'Lookup API reachable.', 'Lookup rejected.');
  },

  async openphish() {
    const cached = getOpenPhishCachedSize();
    if (cached !== null) return { health: 'operational', detail: `Feed cached with ${cached.toLocaleString()} phishing URLs.` };
    let res = await fetchWithTimeout('https://openphish.com/feed.txt', { method: 'HEAD' }, PROBE_TIMEOUT_MS);
    if (res.status === 405) res = await fetchWithTimeout('https://openphish.com/feed.txt', {}, PROBE_TIMEOUT_MS);
    return fromStatus(res.status, 'Community feed reachable.', 'Feed access denied.');
  },

  async rdap() {
    const res = await fetchWithTimeout('https://rdap.org/domain/example.com', { headers: { Accept: 'application/rdap+json' } }, PROBE_TIMEOUT_MS);
    return fromStatus(res.status, 'Registry bootstrap reachable.', 'RDAP access denied.');
  },

  async safe_browsing() {
    const key = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
    if (!key) return { health: 'not_configured', detail: 'Optional. Set GOOGLE_SAFE_BROWSING_API_KEY to enable.' };
    const res = await fetchWithTimeout(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: { clientId: 'chekueit', clientVersion: '1.0.0' },
          threatInfo: {
            threatTypes: ['MALWARE'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: [{ url: PROBE_URL }],
          },
        }),
      },
      PROBE_TIMEOUT_MS
    );
    if (res.status === 400) return { health: 'down', detail: 'Safe Browsing rejected the key or request (HTTP 400).', httpStatus: 400 };
    return fromStatus(res.status, 'API key accepted.', 'Safe Browsing rejected GOOGLE_SAFE_BROWSING_API_KEY.');
  },

  async virustotal() {
    const key = process.env.VIRUSTOTAL_API_KEY;
    if (!key) return { health: 'not_configured', detail: 'Optional. Set VIRUSTOTAL_API_KEY to enable.' };
    const res = await fetchWithTimeout(
      `https://www.virustotal.com/api/v3/urls/${Buffer.from(PROBE_URL).toString('base64url')}`,
      { headers: { 'x-apikey': key } },
      PROBE_TIMEOUT_MS
    );
    // 404 = key accepted, URL simply never submitted.
    if (res.status === 404) return { health: 'operational', detail: 'API key accepted.', httpStatus: 404 };
    return fromStatus(res.status, 'API key accepted.', 'VirusTotal rejected VIRUSTOTAL_API_KEY.');
  },
};

async function runProbes(): Promise<ProviderHealthInfo[]> {
  const checkedAt = new Date().toISOString();
  return Promise.all(
    getProviderHealthStatus().map(async (provider) => {
      const probe = PROBES[provider.id];
      if (!probe) return { ...provider, checkedAt };
      return { ...provider, ...(await timed(probe)), checkedAt };
    })
  );
}

export async function probeProviderHealth(force = false): Promise<ProviderHealthInfo[]> {
  const age = probeCache ? Date.now() - probeCache.at : Infinity;
  if (probeCache && (age < PROBE_MIN_REFRESH_MS || (!force && age < PROBE_TTL_MS))) {
    return probeCache.value;
  }
  if (!probeInFlight) {
    probeInFlight = runProbes()
      .then((value) => {
        probeCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        probeInFlight = null;
      });
  }
  return probeInFlight;
}
