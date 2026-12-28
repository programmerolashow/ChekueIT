import { geminiKeys } from './geminiClient.ts';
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
export const PROBE_TIMEOUT_MS = 5_000;
const PROBE_URL = 'https://example.com/';

export type ProbeOutcome = Pick<ProviderHealthInfo, 'health' | 'detail' | 'httpStatus'>;

export async function timed(run: () => Promise<ProbeOutcome>): Promise<ProbeOutcome & { latencyMs: number }> {
  const started = Date.now();
  try {
    const outcome = await run();
    return { ...outcome, latencyMs: Date.now() - started };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      health: 'down',
      detail: aborted ? 'No response within 5 seconds.' : 'The service could not be reached.',
      latencyMs: Date.now() - started,
    };
  }
}

export function fromStatus(status: number, okDetail: string, authDetail: string): ProbeOutcome {
  if (status >= 200 && status < 300) return { health: 'operational', detail: okDetail, httpStatus: status };
  if (status === 401 || status === 403) return { health: 'down', detail: authDetail, httpStatus: status };
  if (status === 429) {
    return { health: 'degraded', detail: 'The service is limiting how many checks we can make right now; some lookups will be skipped.', httpStatus: status };
  }
  if (status >= 500) return { health: 'degraded', detail: 'The service is having problems on its side.', httpStatus: status };
  return { health: 'degraded', detail: 'The service gave an unexpected answer.', httpStatus: status };
}

const PROBES: Record<string, () => Promise<ProbeOutcome>> = {
  async gemini_forensics() {
    const keys = geminiKeys();
    if (!keys.length) return { health: 'not_configured', detail: 'Document analysis has not been set up yet.' };
    const answers = await Promise.all(
      keys.map((key) => fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key } }, PROBE_TIMEOUT_MS))
    );
    const refused = answers.filter((r) => [400, 401, 403].includes(r.status)).length;
    if (refused && refused < keys.length) {
      return { health: 'degraded', detail: `Working, but ${refused} of ${keys.length} access keys were not accepted.`, httpStatus: 200 };
    }
    const res = answers.find((r) => r.ok) ?? answers[0];
    if (res.status === 400) return { health: 'down', detail: 'The document analysis service did not accept our access credentials.', httpStatus: 400 };
    return fromStatus(res.status, 'Connected and responding.', 'The document analysis service did not accept our access credentials.');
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
          ? 'URLhaus did not accept our access credentials.'
          : 'URLhaus needs access credentials that have not been set up yet.',
      };
    }
    return fromStatus(res.status, 'Connected and responding.', 'URLhaus refused the lookup.');
  },

  async openphish() {
    const cached = getOpenPhishCachedSize();
    if (cached !== null) return { health: 'operational', detail: `Feed cached with ${cached.toLocaleString()} phishing URLs.` };
    let res = await fetchWithTimeout('https://openphish.com/feed.txt', { method: 'HEAD' }, PROBE_TIMEOUT_MS);
    if (res.status === 405) res = await fetchWithTimeout('https://openphish.com/feed.txt', {}, PROBE_TIMEOUT_MS);
    return fromStatus(res.status, 'Connected and responding.', 'OpenPhish refused access to its feed.');
  },

  async rdap() {
    const res = await fetchWithTimeout('https://rdap.org/domain/example.com', { headers: { Accept: 'application/rdap+json' } }, PROBE_TIMEOUT_MS);
    return fromStatus(res.status, 'Connected and responding.', 'The domain registry lookup refused access.');
  },

  async safe_browsing() {
    const key = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
    if (!key) return { health: 'not_configured', detail: 'Optional service, not set up yet.' };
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
    if (res.status === 400) return { health: 'down', detail: 'Google Safe Browsing did not accept our request or access credentials.', httpStatus: 400 };
    return fromStatus(res.status, 'Connected and responding.', 'Google Safe Browsing did not accept our access credentials.');
  },

  async virustotal() {
    const key = process.env.VIRUSTOTAL_API_KEY;
    if (!key) return { health: 'not_configured', detail: 'Optional service, not set up yet.' };
    const res = await fetchWithTimeout(
      `https://www.virustotal.com/api/v3/urls/${Buffer.from(PROBE_URL).toString('base64url')}`,
      { headers: { 'x-apikey': key } },
      PROBE_TIMEOUT_MS
    );
    // 404 = key accepted, URL simply never submitted.
    if (res.status === 404) return { health: 'operational', detail: 'Connected and responding.', httpStatus: 404 };
    return fromStatus(res.status, 'Connected and responding.', 'VirusTotal did not accept our access credentials.');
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

/** One shared result for everyone who asks: 60 s old at most, or 15 s when a fresh check is asked for. */
export function cachedProbes(run: () => Promise<ProviderHealthInfo[]>): (force?: boolean) => Promise<ProviderHealthInfo[]> {
  let cache: { at: number; value: ProviderHealthInfo[] } | null = null;
  let inFlight: Promise<ProviderHealthInfo[]> | null = null;
  return async (force = false) => {
    const age = cache ? Date.now() - cache.at : Infinity;
    if (cache && (age < PROBE_MIN_REFRESH_MS || (!force && age < PROBE_TTL_MS))) return cache.value;
    inFlight ??= run()
      .then((value) => {
        cache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}

export const probeProviderHealth = cachedProbes(runProbes);
