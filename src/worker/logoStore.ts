/** Organisation logos in the private bucket. The public gets one only through the issuer routes, once ChekueIT approved it. */
import { LOGO_MAX_BYTES, LOGO_MAX_SIDE, LOGO_MIN_SIDE } from '../shared/logo.ts';
import { evidenceBucket, sniffImage } from './evidenceStore.ts';

const key = (orgId: string, logoId: string) => (/^[a-zA-Z0-9_-]{1,128}$/.test(orgId) && /^lgo_[a-f0-9]{20}$/.test(logoId) ? ['logos', orgId, logoId].join('/') + '.png' : null);

/** Why this cannot be a logo, or null. The browser makes every picture a small PNG first, which also drops hidden details such as where a photo was taken. */
export function logoProblem(bytes: Uint8Array): string | null {
  if (!bytes.length) return 'The file could not be read.';
  if (bytes.length > LOGO_MAX_BYTES) return 'This picture is too large.';
  if (bytes.length < 33 || sniffImage(bytes) !== 'image/png' || String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return 'Send the logo as a PNG picture.';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [w, h] = [view.getUint32(16), view.getUint32(20)];
  if (!w || !h || Math.max(w, h) > LOGO_MAX_SIDE || Math.max(w, h) < LOGO_MIN_SIDE) return `The longer side must be ${LOGO_MIN_SIDE} to ${LOGO_MAX_SIDE} pixels.`;
  return null;
}

export async function saveLogo(orgId: string, logoId: string, bytes: Uint8Array): Promise<boolean> {
  const bucket = evidenceBucket();
  const k = key(orgId, logoId);
  if (!bucket || !k) return false;
  await bucket.put(k, bytes, { httpMetadata: { contentType: 'image/png' } });
  return true;
}

/** The row no longer names these files, so a failure leaves a file nobody can reach. */
export async function dropLogos(orgId: string, ...ids: unknown[]): Promise<void> {
  for (const id of ids) {
    const k = id ? key(orgId, String(id)) : null;
    if (k) await evidenceBucket()?.delete(k).catch((err) => console.error('[logo] file delete failed:', err));
  }
}

export async function logoResponse(orgId: string, logoId: unknown): Promise<Response | null> {
  const k = logoId ? key(orgId, String(logoId)) : null;
  const obj = k ? await evidenceBucket()?.get(k) : null;
  return obj ? new Response(obj.body, { headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' } }) : null;
}
