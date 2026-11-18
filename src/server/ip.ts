/** IP literal helpers (replacement for node:net isIP/isIPv4/isIPv6 on Workers). */

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function isIPv4(s: string): boolean {
  return IPV4.test(s);
}

export function isIPv6(s: string): boolean {
  if (!s.includes(':') || /[^0-9a-fA-F:.%]/.test(s.split('%')[0])) return false;
  try {
    // The WHATWG URL parser validates IPv6 literals exactly.
    new URL(`http://[${s.split('%')[0]}]/`);
    return true;
  } catch {
    return false;
  }
}

/** 4, 6, or 0 (not an IP), like node:net isIP. */
export function isIP(s: string): 0 | 4 | 6 {
  return isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0;
}
