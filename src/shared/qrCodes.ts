/** QR codes an organisation made: how each one is recognised later without keeping what is in it. Used by the browser and the Worker. */
import { SIGNED_QR_PREFIX } from '../types/issuer.ts';

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const linkFingerprint = (reference: string) => sha256(`link:${reference.trim().toLowerCase()}`);

/** Of the part the key signed. The signature itself can be written in more than one way, so it is left out. */
export const signedFingerprint = (payload: string) => sha256(payload.trim().slice(SIGNED_QR_PREFIX.length).split('.').slice(0, 2).join('.'));
