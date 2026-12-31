/**
 * QR codes for certificates, made entirely in the browser. A signed code is
 * "CHKV1:" plus a compact JWS; the private key is read from a file on this
 * device, used here and never sent anywhere.
 */
import { CompactSign, importJWK } from 'jose';
import { SIGNED_QR_PREFIX, type IssuerSigningKeyRow } from '../types/issuer.ts';

export const certificateLink = (origin: string, orgId: string, reference: string) => `${origin}/issuers/${encodeURIComponent(orgId)}#ref=${encodeURIComponent(reference)}`;

export type Signer = { kid: string; sign: (claims: Record<string, string>) => Promise<string> };

/** Loads a private JWK and finds the registered public key it belongs to. */
export async function loadSigner(text: string, keys: IssuerSigningKeyRow[]): Promise<Signer> {
  let jwk: JsonWebKey;
  try {
    jwk = JSON.parse(text) as JsonWebKey;
  } catch {
    throw new Error('This is not a key file. Choose the .jwk.json file that was downloaded when the key was created.');
  }
  if (!jwk?.d) throw new Error('This file has no private key in it. Choose the PRIVATE key file.');
  // Same field order, and so same fingerprint, as publicJwkFrom() on the server.
  const pub = jwk.kty === 'EC' ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(pub)));
  const fingerprint = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const row = keys.find((k) => k.fingerprint === fingerprint);
  if (!row) throw new Error('This key is not registered to your organisation. Register its public key under Recognition, Signing keys.');
  if (row.status === 'retired') throw new Error(`Key ${row.kid} is retired. Use an active key.`);
  if (row.status !== 'active') throw new Error(`Key ${row.kid} was revoked. Use an active key.`);
  const key = await importJWK(jwk as Parameters<typeof importJWK>[0], row.alg);
  return {
    kid: row.kid,
    sign: async (claims) => SIGNED_QR_PREFIX + (await new CompactSign(new TextEncoder().encode(JSON.stringify(claims))).setProtectedHeader({ alg: row.alg, kid: row.kid }).sign(key)),
  };
}
