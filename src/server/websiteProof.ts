/**
 * Proof that an organisation controls its official website: a TXT record with
 * its own token. It says who runs the domain, not who the organisation is, so
 * it helps the reviewer and never verifies anybody by itself.
 */
export const proofHost = (domain: string) => `_chekueit.${domain.toLowerCase().replace(/^www\./, '')}`;
export const proofValue = (token: string) => `chekueit-site=${token}`;

/** 'unavailable' when DNS gave no answer: never reported as a missing record. */
export async function lookUpProof(domain: string, token: string): Promise<'found' | 'missing' | 'different' | 'unavailable'> {
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(proofHost(domain))}&type=TXT`, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return 'unavailable';
    const json = (await res.json()) as { Status: number; Answer?: Array<{ type: number; data: string }> };
    if (json.Status === 3) return 'missing';
    if (json.Status !== 0) return 'unavailable';
    // Long records arrive as several quoted pieces.
    const texts = (json.Answer ?? []).filter((a) => a.type === 16).map((a) => a.data.replace(/"\s+"/g, '').replace(/^"|"$/g, '').trim());
    if (!texts.length) return 'missing';
    return texts.includes(proofValue(token)) ? 'found' : 'different';
  } catch {
    return 'unavailable';
  }
}
