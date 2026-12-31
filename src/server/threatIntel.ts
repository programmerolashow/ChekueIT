import { getDomain } from 'tldts';
import { geminiKeys } from './geminiClient.ts';
import type { ProviderHealthInfo, ThreatProviderResult } from '../types/security.ts';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const urlIntelCache = new Map<string, CacheEntry<ThreatProviderResult[]>>();
export interface RdapInfo {
  domainAgeDays: number | null;
  registrar?: string;
  createdDate?: string;
  expiresDate?: string;
  nameservers?: string[];
  status: string;
}

const rdapCache = new Map<string, CacheEntry<RdapInfo>>();
let openPhishFeedCache: { hosts: Set<string>; urls: Set<string>; expiresAt: number } | null = null;

const INTEL_TTL_MS = 10 * 60 * 1000;
const FEED_TTL_MS = 30 * 60 * 1000;
const RDAP_TTL_MS = 60 * 60 * 1000;

/** abuse.ch issues free Auth-Keys; when URLHAUS_AUTH_KEY is set it is sent on every request. */
export function urlhausHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const authKey = process.env.URLHAUS_AUTH_KEY?.trim();
  if (authKey) headers['Auth-Key'] = authKey;
  return headers;
}

/**
 * Some providers (notably rdap.org) answer HTTP 403 to Node's default
 * User-Agent, which silently disabled domain-age checks. Identify ourselves.
 */
const PROVIDER_USER_AGENT = 'ChekueIT/1.0 (security verification service)';

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = new Headers(init.headers);
  if (!headers.has('User-Agent')) headers.set('User-Agent', PROVIDER_USER_AGENT);
  try {
    return await fetch(url, { ...init, headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** The part someone registers, by the public suffix list: "greenfield.sch.ng", not "sch.ng". */
export function extractRegistrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return getDomain(host) ?? host;
}

export async function lookupRdapDomainAge(hostname: string): Promise<RdapInfo> {
  const domain = extractRegistrableDomain(hostname);
  const now = Date.now();
  const cached = rdapCache.get(domain);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  try {
    const res = await fetchWithTimeout(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      headers: { Accept: 'application/rdap+json, application/json' },
    }, 4500);

    if (!res.ok) {
      const result = { domainAgeDays: null, status: `RDAP lookup returned HTTP ${res.status}` };
      rdapCache.set(domain, { value: result, expiresAt: now + 15 * 60 * 1000 });
      return result;
    }

    const data = (await res.json()) as {
      events?: Array<{ eventAction?: string; eventDate?: string }>;
      entities?: Array<{ roles?: string[]; vcardArray?: unknown[] }>;
      nameservers?: Array<{ ldhName?: string }>;
    };

    const regEvent = data.events?.find((e) => e.eventAction === 'registration');
    let domainAgeDays: number | null = null;
    if (regEvent?.eventDate) {
      const createdMs = Date.parse(regEvent.eventDate);
      if (!Number.isNaN(createdMs)) {
        domainAgeDays = Math.max(0, Math.floor((now - createdMs) / (1000 * 60 * 60 * 24)));
      }
    }

    let registrar: string | undefined;
    const registrarEntity = data.entities?.find((e) => e.roles?.includes('registrar'));
    if (registrarEntity && Array.isArray(registrarEntity.vcardArray) && Array.isArray(registrarEntity.vcardArray[1])) {
      const fnEntry = (registrarEntity.vcardArray[1] as unknown[]).find(
        (item) => Array.isArray(item) && item[0] === 'fn'
      ) as unknown[] | undefined;
      if (fnEntry && typeof fnEntry[3] === 'string') {
        registrar = fnEntry[3];
      }
    }

    const result = {
      domainAgeDays,
      registrar,
      createdDate: regEvent?.eventDate,
      expiresDate: data.events?.find((e) => e.eventAction === 'expiration')?.eventDate,
      nameservers: (data.nameservers ?? []).map((n) => String(n.ldhName ?? '').toLowerCase()).filter(Boolean).slice(0, 6),
      status: domainAgeDays !== null ? 'Resolved via RDAP' : 'RDAP record lacked registration date',
    };
    rdapCache.set(domain, { value: result, expiresAt: now + RDAP_TTL_MS });
    return result;
  } catch (err) {
    return {
      domainAgeDays: null,
      status: 'Domain registration details could not be retrieved this time.',
    };
  }
}

async function checkUrlhaus(targetUrl: string, hostname: string): Promise<ThreatProviderResult> {
  const checkedAt = new Date().toISOString();
  try {
    const form = new URLSearchParams();
    form.set('url', targetUrl);
    const res = await fetchWithTimeout('https://urlhaus-api.abuse.ch/v1/url/', {
      method: 'POST',
      headers: urlhausHeaders(),
      body: form.toString(),
    }, 3500);

    if (!res.ok) {
      return {
        provider: 'URLhaus (abuse.ch)',
        configured: true,
        status: 'unavailable',
        details: 'URLhaus could not answer this time, so it was not checked.',
        checkedAt,
      };
    }

    const data = (await res.json()) as { query_status?: string; threat?: string; url_status?: string };
    if (data.query_status === 'ok') {
      return {
        provider: 'URLhaus (abuse.ch)',
        configured: true,
        status: 'malicious',
        details: `Matched URLhaus malware database (${data.threat || 'malware_download'}, status: ${data.url_status || 'active'}).`,
        checkedAt,
      };
    }

    // Any other answer ("invalid_url", an error, an empty body) is not a clean result.
    if (data.query_status !== 'no_results') {
      return {
        provider: 'URLhaus (abuse.ch)',
        configured: true,
        status: 'unavailable',
        details: 'URLhaus could not answer this time, so it was not checked.',
        checkedAt,
      };
    }

    // Also check host
    const hostForm = new URLSearchParams();
    hostForm.set('host', hostname);
    const hostRes = await fetchWithTimeout('https://urlhaus-api.abuse.ch/v1/host/', {
      method: 'POST',
      headers: urlhausHeaders(),
      body: hostForm.toString(),
    }, 3500);

    const hostData = (hostRes.ok ? await hostRes.json().catch(() => ({})) : {}) as { query_status?: string; url_count?: number };
    if (hostData.query_status !== 'ok' && hostData.query_status !== 'no_results') {
      return {
        provider: 'URLhaus (abuse.ch)',
        configured: true,
        status: 'unknown',
        details: 'The link is not on URLhaus. The website itself could not be looked up this time, so it was not checked.',
        checkedAt,
      };
    }
    if (hostData.query_status === 'ok' && Number(hostData.url_count ?? 0) > 0) {
      return {
        provider: 'URLhaus (abuse.ch)',
        configured: true,
        status: 'suspicious',
        details: `Host "${hostname}" has ${hostData.url_count} malicious URLs catalogued on URLhaus.`,
        checkedAt,
      };
    }

    return {
      provider: 'URLhaus (abuse.ch)',
      configured: true,
      status: 'clean',
      details: 'No active malware distribution records found for URL or host.',
      checkedAt,
    };
  } catch (err) {
    return {
      provider: 'URLhaus (abuse.ch)',
      configured: true,
      status: 'unavailable',
      details: 'URLhaus could not be reached, so it was not checked.',
      checkedAt,
    };
  }
}

async function checkOpenPhish(targetUrl: string, hostname: string): Promise<ThreatProviderResult> {
  const checkedAt = new Date().toISOString();
  const now = Date.now();

  try {
    if (!openPhishFeedCache || openPhishFeedCache.expiresAt <= now) {
      const res = await fetchWithTimeout('https://openphish.com/feed.txt', {}, 4000);
      if (!res.ok) {
        return {
          provider: 'OpenPhish Feed',
          configured: true,
          status: 'unavailable',
          details: 'The OpenPhish list could not be loaded this time, so it was not checked.',
          checkedAt,
        };
      }
      const text = await res.text();
      const urls = new Set<string>();
      const hosts = new Set<string>();
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        urls.add(trimmed);
        try {
          hosts.add(new URL(trimmed).hostname.toLowerCase());
        } catch {
          // ignore malformed line
        }
      }
      // A maintenance page or an empty file is not a list with nothing on it.
      if (!hosts.size || (hosts.size < urls.size / 2 && !/^https?:/i.test(text.trim()))) {
        return {
          provider: 'OpenPhish Feed',
          configured: true,
          status: 'unavailable',
          details: 'The OpenPhish list could not be loaded this time, so it was not checked.',
          checkedAt,
        };
      }
      openPhishFeedCache = { urls, hosts, expiresAt: now + FEED_TTL_MS };
    }

    const normalizedUrl = targetUrl.trim();
    const normalizedHost = hostname.toLowerCase();
    if (openPhishFeedCache.urls.has(normalizedUrl)) {
      return {
        provider: 'OpenPhish Feed',
        configured: true,
        status: 'malicious',
        details: 'Exact URL matched active OpenPhish community phishing feed.',
        cached: true,
        checkedAt,
      };
    }
    if (openPhishFeedCache.hosts.has(normalizedHost)) {
      return {
        provider: 'OpenPhish Feed',
        configured: true,
        status: 'suspicious',
        details: `Host "${normalizedHost}" appears in active OpenPhish phishing feed.`,
        cached: true,
        checkedAt,
      };
    }

    return {
      provider: 'OpenPhish Feed',
      configured: true,
      status: 'clean',
      details: `Not listed in cached OpenPhish community feed (${openPhishFeedCache.urls.size} active signatures).`,
      cached: true,
      checkedAt,
    };
  } catch (err) {
    return {
      provider: 'OpenPhish Feed',
      configured: true,
      status: 'unavailable',
      details: 'The OpenPhish list could not be reached, so it was not checked.',
      checkedAt,
    };
  }
}

async function checkGoogleSafeBrowsing(targetUrl: string): Promise<ThreatProviderResult> {
  const checkedAt = new Date().toISOString();
  const apiKey = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  if (!apiKey) {
    return {
      provider: 'Google Safe Browsing',
      configured: false,
      status: 'unconfigured',
      details: 'Not set up yet, so this check was skipped.',
      checkedAt,
    };
  }

  try {
    const res = await fetchWithTimeout(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: { clientId: 'chekueit', clientVersion: '1.0.0' },
          threatInfo: {
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: [{ url: targetUrl }],
          },
        }),
      },
      4000
    );

    if (!res.ok) {
      return {
        provider: 'Google Safe Browsing',
        configured: true,
        status: 'unavailable',
        details: 'Google Safe Browsing could not answer this time, so it was not checked.',
        checkedAt,
      };
    }

    const data = (await res.json()) as { matches?: Array<{ threatType?: string }> };
    if (data.matches && data.matches.length > 0) {
      const types = data.matches.map((m) => m.threatType).filter(Boolean).join(', ');
      return {
        provider: 'Google Safe Browsing',
        configured: true,
        status: 'malicious',
        details: `Flagged by Safe Browsing: ${types}.`,
        checkedAt,
      };
    }

    return {
      provider: 'Google Safe Browsing',
      configured: true,
      status: 'clean',
      details: 'No threat matches returned by Google Safe Browsing v4.',
      checkedAt,
    };
  } catch (err) {
    return {
      provider: 'Google Safe Browsing',
      configured: true,
      status: 'unavailable',
      details: 'Google Safe Browsing could not be reached, so it was not checked.',
      checkedAt,
    };
  }
}

async function checkVirusTotal(targetUrl: string): Promise<ThreatProviderResult> {
  const checkedAt = new Date().toISOString();
  const apiKey = process.env.VIRUSTOTAL_API_KEY;
  if (!apiKey) {
    return {
      provider: 'VirusTotal v3',
      configured: false,
      status: 'unconfigured',
      details: 'Not set up yet, so this check was skipped.',
      checkedAt,
    };
  }

  try {
    const urlId = Buffer.from(targetUrl).toString('base64url');
    const res = await fetchWithTimeout(`https://www.virustotal.com/api/v3/urls/${urlId}`, {
      headers: { 'x-apikey': apiKey },
    }, 4000);

    if (res.status === 404) {
      return {
        provider: 'VirusTotal v3',
        configured: true,
        status: 'unknown',
        details: 'VirusTotal has never analysed this URL, so it offers no verdict either way.',
        checkedAt,
      };
    }
    if (!res.ok) {
      return {
        provider: 'VirusTotal v3',
        configured: true,
        status: 'unavailable',
        details: 'VirusTotal could not answer this time, so it was not checked.',
        checkedAt,
      };
    }

    const data = (await res.json()) as {
      data?: { attributes?: { last_analysis_stats?: { malicious?: number; suspicious?: number; harmless?: number; undetected?: number } } };
    };
    const stats = data.data?.attributes?.last_analysis_stats;
    const malicious = stats?.malicious ?? 0;
    const suspicious = stats?.suspicious ?? 0;

    if (malicious > 0) {
      return {
        provider: 'VirusTotal v3',
        configured: true,
        status: 'malicious',
        details: `${malicious} security vendors flagged this URL as malicious (${suspicious} suspicious).`,
        checkedAt,
      };
    }
    if (suspicious > 0) {
      return {
        provider: 'VirusTotal v3',
        configured: true,
        status: 'suspicious',
        details: `${suspicious} security vendors flagged this URL as suspicious.`,
        checkedAt,
      };
    }

    // Nobody gave an opinion (every scan timed out, or none ran yet).
    if (!((stats?.harmless ?? 0) + (stats?.undetected ?? 0))) {
      return {
        provider: 'VirusTotal v3',
        configured: true,
        status: 'unknown',
        details: 'VirusTotal has no finished analysis of this URL, so it offers no verdict either way.',
        checkedAt,
      };
    }

    return {
      provider: 'VirusTotal v3',
      configured: true,
      status: 'clean',
      details: '0 vendors flagged this URL on VirusTotal.',
      checkedAt,
    };
  } catch (err) {
    return {
      provider: 'VirusTotal v3',
      configured: true,
      status: 'unavailable',
      details: 'VirusTotal could not be reached, so it was not checked.',
      checkedAt,
    };
  }
}

const PROVIDER_LABELS: Record<string, string> = {
  urlhaus: 'URLhaus (abuse.ch)',
  openphish: 'OpenPhish Feed',
  google_safe_browsing: 'Google Safe Browsing',
  virustotal: 'VirusTotal v3',
};

/**
 * Runs every enabled provider. Providers an administrator disabled are skipped
 * and reported as switched off ('unconfigured'), never as clean.
 */
export async function runThreatIntelligence(
  targetUrl: string,
  hostname: string,
  disabled: readonly string[] = [],
  /** Sources not asked at all this time, to save their daily allowance. Reported as not set up. */
  skip: ReadonlyArray<'virustotal'> = []
): Promise<ThreatProviderResult[]> {
  const off = new Set([...disabled, ...skip]);
  const cacheKey = `${targetUrl}::${hostname}${skip.length ? '::quick' : ''}`;
  const now = Date.now();
  const cached = urlIntelCache.get(cacheKey);
  let results: ThreatProviderResult[];
  if (cached && cached.expiresAt > now) {
    results = cached.value.map((item) => ({ ...item, cached: true }));
  } else {
    results = await Promise.all([
      checkUrlhaus(targetUrl, hostname),
      checkOpenPhish(targetUrl, hostname),
      checkGoogleSafeBrowsing(targetUrl),
      skip.includes('virustotal')
        ? { provider: PROVIDER_LABELS.virustotal, configured: false, status: 'unconfigured' as const, details: 'Not asked for this quick check.', checkedAt: new Date().toISOString() }
        : checkVirusTotal(targetUrl),
    ]);
    // Never replay a transient failure for the whole TTL: only cache complete answers.
    if (!results.some((r) => r.status === 'unavailable')) {
      if (urlIntelCache.size > 500) urlIntelCache.clear();
      urlIntelCache.set(cacheKey, { value: results, expiresAt: now + INTEL_TTL_MS });
    }
  }
  if (!off.size) return results;
  const offLabels = new Set([...off].map((id) => PROVIDER_LABELS[id]).filter(Boolean));
  return results.map((r) =>
    offLabels.has(r.provider)
      ? { provider: r.provider, configured: false, status: 'unconfigured', details: 'Disabled by an administrator.', checkedAt: new Date().toISOString() }
      : r
  );
}

export function getProviderHealthStatus(): ProviderHealthInfo[] {
  return [
    {
      id: 'gemini_forensics',
      name: 'Gemini Multimodal Forensic Engine',
      category: 'ai_engine',
      configured: geminiKeys().length > 0,
      mode: geminiKeys().length ? 'Active' : 'Not set up',
      description: 'Performs document OCR, layout/forgery analysis, and QR context-to-destination intent matching.',
      cacheEntries: 0,
    },
    {
      id: 'urlhaus',
      name: 'URLhaus (abuse.ch)',
      category: 'threat_intel',
      configured: true,
      mode: 'Live lookups',
      description: 'Checks URLs and hosts against active malware distribution intelligence.',
      cacheEntries: urlIntelCache.size,
    },
    {
      id: 'openphish',
      name: 'OpenPhish Community Feed',
      category: 'threat_intel',
      configured: true,
      mode: 'Public list, refreshed every 30 minutes',
      description: 'Cross-references decoded URLs and hostnames against active phishing signatures.',
      cacheEntries: openPhishFeedCache ? openPhishFeedCache.urls.size : 0,
    },
    {
      id: 'rdap',
      name: 'RDAP Domain Age & Registrar',
      category: 'domain_intel',
      configured: true,
      mode: 'Live lookups',
      description: 'Queries authoritative RDAP registries to detect newly registered or ephemeral domains.',
      cacheEntries: rdapCache.size,
    },
    {
      id: 'safe_browsing',
      name: 'Google Safe Browsing v4',
      category: 'threat_intel',
      configured: Boolean(process.env.GOOGLE_SAFE_BROWSING_API_KEY),
      mode: process.env.GOOGLE_SAFE_BROWSING_API_KEY ? 'Active' : 'Not set up',
      description: 'Evaluates URLs against Google social engineering, malware, and unwanted software lists.',
      cacheEntries: urlIntelCache.size,
    },
    {
      id: 'virustotal',
      name: 'VirusTotal URL Analysis v3',
      category: 'threat_intel',
      configured: Boolean(process.env.VIRUSTOTAL_API_KEY),
      mode: process.env.VIRUSTOTAL_API_KEY ? 'Active' : 'Not set up',
      description: 'Combines the opinions of many security vendors about a link, when this service is set up.',
      cacheEntries: urlIntelCache.size,
    },
  ];
}

/** Number of URLs in the cached OpenPhish feed, or null when not cached / expired. */
export function getOpenPhishCachedSize(): number | null {
  return openPhishFeedCache && openPhishFeedCache.expiresAt > Date.now() ? openPhishFeedCache.urls.size : null;
}
