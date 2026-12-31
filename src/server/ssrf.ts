import { isIP, isIPv4, isIPv6, parseIpv6 } from './ip.ts';

export interface SsrfValidationResult {
  safe: boolean;
  resolvedIps: string[];
  blockedReason?: string;
  /**
   * Why it is not safe. 'unresolved' = the name has no address or the lookup
   * failed: nothing dangerous was contacted, the site just cannot be reached.
   * Anything else is a real SSRF block.
   */
  failure?: 'blocked' | 'unresolved';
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
    const b = parseIpv6(cleaned);
    if (!b) return true;
    const v4At = (offset: number) => `${b[offset]}.${b[offset + 1]}.${b[offset + 2]}.${b[offset + 3]}`;
    const zeroUpTo = (n: number) => b.slice(0, n).every((x) => x === 0);

    // ::/128 unspecified, ::1/128 loopback, and ::/96 IPv4-compatible (deprecated): block all.
    if (zeroUpTo(12)) return true;
    // ::ffff:0:0/96 IPv4-mapped (any spelling, incl. the hex form ::ffff:7f00:1).
    if (zeroUpTo(10) && b[10] === 0xff && b[11] === 0xff) return isPrivateOrReservedIp(v4At(12));
    // 64:ff9b::/96 NAT64 well-known prefix: judge the embedded IPv4.
    if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) {
      return isPrivateOrReservedIp(v4At(12));
    }
    // 64:ff9b:1::/48 local-use NAT64: block.
    if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0x00 && b[5] === 0x01) return true;
    // 2002::/16 6to4: judge the embedded IPv4.
    if (b[0] === 0x20 && b[1] === 0x02) return isPrivateOrReservedIp(v4At(2));
    // 2001::/32 Teredo (embeds an obfuscated IPv4): block.
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true;
    // 2001:db8::/32 documentation.
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;
    // 100::/64 discard-only.
    if (b[0] === 0x01 && b[1] === 0x00 && b.slice(2, 8).every((x) => x === 0)) return true;
    // fc00::/7 unique local.
    if ((b[0] & 0xfe) === 0xfc) return true;
    // fe80::/10 link-local and fec0::/10 site-local (deprecated).
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;
    // ff00::/8 multicast.
    if (b[0] === 0xff) return true;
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

  // "localhost." with a final dot is still localhost.
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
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
      return { safe: false, resolvedIps: [], blockedReason: `DNS lookup returned no addresses for "${host}".`, failure: 'unresolved' };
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
      blockedReason: `The address of "${host}" could not be looked up, so the website was not opened.`,
      failure: 'unresolved',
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
