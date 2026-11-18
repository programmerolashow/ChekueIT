import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';

/**
 * Firebase is initialised at runtime from GET /api/public-config, so no API
 * keys or project IDs are compiled into the frontend bundle, and the same build
 * runs against staging and production. Call initFirebase() before rendering.
 *
 * `auth`, `db` and `googleProvider` are ES-module live bindings: they are
 * assigned once by initFirebase() and every importer sees the value.
 */
export let auth: Auth;
export let db: Firestore;
export let googleProvider: GoogleAuthProvider;

let initPromise: Promise<void> | null = null;

export function initFirebase(): Promise<void> {
  initPromise ??= (async () => {
    const res = await fetch('/api/public-config', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Configuration request failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { firebase?: FirebaseOptions; firestoreDatabaseId?: string };
    const options = data.firebase;
    if (!options?.apiKey || !options.authDomain || !options.projectId || !options.appId) {
      throw new Error('Sign-in is not configured on the server (Firebase web config is incomplete).');
    }
    const app = initializeApp(options);
    auth = getAuth(app);
    // Firestore is the app's data store; a named database is optional.
    db = data.firestoreDatabaseId ? getFirestore(app, data.firestoreDatabaseId) : getFirestore(app);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    void testFirestoreConnection();
  })();
  return initPromise;
}

export type OperationType = 'create' | 'update' | 'delete' | 'list' | 'get' | 'write';

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore client appears offline. Verify Firebase configuration.');
    }
  }
}

