/**
 * Private evidence storage (Cloudflare R2, binding EVIDENCE_BUCKET).
 * Objects are never public: they are read only through authorised Worker
 * routes (the reporter, or an unlocked admin with threats.manage).
 */
import { env } from 'cloudflare:workers';

export const EVIDENCE_MIME = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const EVIDENCE_MAX_BYTES = 3 * 1024 * 1024;

export function evidenceBucket(): R2Bucket | null {
  return (env as unknown as { EVIDENCE_BUCKET?: R2Bucket }).EVIDENCE_BUCKET ?? null;
}

/** Detects the real image type from magic bytes; the declared type is ignored. */
export function sniffImage(bytes: Uint8Array): (typeof EVIDENCE_MIME)[number] | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** A file attached to an organisation application or a complaint. Files download instead of opening in the page. */
export async function readPrivateFile(key: string, name: string): Promise<Response | null> {
  const bucket = evidenceBucket();
  if (!bucket || !/^(applications\/oap_[a-f0-9]{20}\/oad|complaints\/cmp_[a-f0-9]{20}\/cma)_[a-f0-9]{20}\.(pdf|png|jpg|webp|mp4|mov|webm)$/.test(key)) return null;
  const obj = await bucket.get(key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    },
  });
}

export async function readEvidence(key: string): Promise<Response | null> {
  const bucket = evidenceBucket();
  if (!bucket || !/^community\/crp_[a-f0-9]{20}\/[0-2]\.(png|jpg|webp)$/.test(key)) return null;
  const obj = await bucket.get(key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
}
