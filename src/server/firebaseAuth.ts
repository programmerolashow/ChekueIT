/**
 * Firebase ID token verification without firebase-admin (Workers-compatible).
 * Follows https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.ts';

const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export interface FirebaseUser extends JWTPayload {
  uid: string;
  email?: string;
}

export async function verifyFirebaseIdToken(token: string): Promise<FirebaseUser> {
  const projectId = config.firebase.projectId;
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not set.');
  const { payload } = await jwtVerify(token, JWKS, {
    algorithms: ['RS256'],
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Token has no subject.');
  if (typeof payload.auth_time === 'number' && payload.auth_time * 1000 > Date.now() + 60_000) {
    throw new Error('Token auth_time is in the future.');
  }
  return { ...payload, uid: payload.sub } as FirebaseUser;
}
