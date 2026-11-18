import { isIP, isIPv4, isIPv6 } from './ip.ts';

export interface SsrfValidationResult {
  safe: boolean;
  resolvedIps: string[];
  blockedReason?: string;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inIpv4Cidr(ip: string, cidrBase: string, prefixLen: number): boolean {
  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(cidrBase);
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase();
  if (isIPv4(cleaned)) {
    const blockedRanges: Array<[string, number]> = [
      ['0.0.0.0', 8],       // "This" network
      ['10.0.0.0', 8],      // Private RFC1918
      ['100.64.0.0', 10],   // CGNAT RFC6598
      ['127.0.0.0', 8],     // Loopback
      ['169.254.0.0', 16],  // Link-local & Cloud Metadata (169.254.169.254)
      ['172.16.0.0', 12],   // Private RFC1918
      ['192.0.0.0', 24],    // IETF Protocol Assignments
      ['192.0.2.0', 24],    // TEST-NET-1
      ['192.168.0.0', 16],  // Private RFC1918
      ['198.18.0.0', 15],   // Benchmarking
      ['198.51.100.0', 24], // TEST-NET-2
      ['203.0.113.0', 24],  // TEST-NET-3
      ['224.0.0.0', 4],     // Multicast
      ['240.0.0.0', 4],     // Reserved / Broadcast
    ];
    return blockedRanges.some(([base, prefix]) => inIpv4Cidr(cleaned, base, prefix));
  }

  if (isIPv6(cleaned)) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
    if (cleaned.startsWith('::ffff:')) {
      const mapped = cleaned.slice(7);
      if (isIPv4(mapped)) {
        return isPrivateOrReservedIp(mapped);
      }
    }
    if (cleaned === '::' || cleaned === '::1') return true;
    // fc00::/7 Unique Local Addresses (fc.. or fd..)
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true;
    // fe80::/10 Link-local
    if (cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
      return true;
    }
    // ff00::/8 Multicast
    if (cleaned.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export async function validateUrlForSsrf(rawUrl: string): Promise<SsrfValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, resolvedIps: [], blockedReason: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      safe: false,
      resolvedIps: [],
      blockedReason: `Protocol "${parsed.protocol}" is blocked; only http and https are permitted for remote inspection.`,
    };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) {
    return { safe: false, resolvedIps: [], blockedReason: 'Missing destination hostname.' };
  }

  const blockedHostnames = new Set([
    'localhost',
    'localhost.localdomain',
    'metadata.google.internal',
    'metadata',
    '169.254.169.254',
  ]);
  if (blockedHostnames.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return {
      safe: false,
      resolvedIps: [],
      blockedReason: `Hostname "${host}" resolves to a restricted local or internal metadata namespace.`,
    };
  }

  if (isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return {
        safe: false,
        resolvedIps: [host],
        blockedReason: `Direct IP "${host}" belongs to a private, loopback, or reserved network range (SSRF blocked).`,
      };
    }
    return { safe: true, resolvedIps: [host] };
  }

  try {
    const ips = await resolveHost(host);
    if (!ips.length) {
      return { safe: false, resolvedIps: [], blockedReason: `DNS lookup returned no addresses for "${host}".` };
    }
    const blockedIp = ips.find((ip) => isPrivateOrReservedIp(ip));
    if (blockedIp) {
      return {
        safe: false,
        resolvedIps: ips,
        blockedReason: `Hostname "${host}" resolved to restricted IP "${blockedIp}" (SSRF blocked).`,
      };
    }
    return { safe: true, resolvedIps: ips };
  } catch (err) {
    return {
      safe: false,
      resolvedIps: [],
      blockedReason: `DNS resolution failed for "${host}": ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

/**
 * A + AAAA lookup over DNS-over-HTTPS (Workers has no system resolver).
 * Workers cannot reach private networks anyway, so this is defence in depth.
 */
async function resolveHost(host: string): Promise<string[]> {
  const lookup = async (type: 'A' | 'AAAA'): Promise<string[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { Accept: 'application/dns-json' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
      const json = (await res.json()) as { Status: number; Answer?: { type: number; data: string }[] };
      if (json.Status === 3) return []; // NXDOMAIN
      if (json.Status !== 0) throw new Error(`DNS status ${json.Status}`);
      const wanted = type === 'A' ? 1 : 28;
      return (json.Answer ?? []).filter((a) => a.type === wanted).map((a) => a.data);
    } finally {
      clearTimeout(timer);
    }
  };
  const [v4, v6] = await Promise.allSettled([lookup('A'), lookup('AAAA')]);
  if (v4.status === 'rejected' && v6.status === 'rejected') throw v4.reason;
  return [...(v4.status === 'fulfilled' ? v4.value : []), ...(v6.status === 'fulfilled' ? v6.value : [])];
}
