/**
 * Neon Auth (Managed Better Auth) JWT verification for the Worker.
 * Tokens are EdDSA-signed, expire after 15 minutes, and carry iss = aud = the
 * origin of NEON_AUTH_BASE_URL. https://neon.com/docs/auth/guides/plugins/jwt
 */
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.ts';

export interface AuthUser extends JWTPayload {
  uid: string;
  email?: string;
  name?: string;
  emailVerified?: boolean;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export async function verifyNeonAuthToken(token: string): Promise<AuthUser> {
  const base = config.neonAuth.baseUrl;
  if (!base) {
    console.error('[config] NEON_AUTH_BASE_URL is not set.');
    throw new Error('Sign-in is not available right now.');
  }
  jwks ??= createRemoteJWKSet(new URL(`${base}/.well-known/jwks.json`));
  const origin = new URL(base).origin;
  const { payload } = await jwtVerify(token, jwks, {
    algorithms: ['EdDSA'],
    issuer: origin,
    audience: origin,
  });
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Token has no subject.');
  return { ...payload, uid: payload.sub } as AuthUser;
}
