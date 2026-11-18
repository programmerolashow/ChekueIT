/**
 * Minimal Firestore REST client for Cloudflare Workers.
 *
 * firebase-admin does not run on Workers (it needs gRPC and Node's http stack),
 * so the handful of server-side Firestore operations ChekueIT needs are done
 * over the Firestore REST API, authenticated as a service account with a
 * self-signed JWT exchanged for an OAuth access token (WebCrypto via jose).
 *
 * Secrets: FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (PEM; "\n" escapes allowed).
 */
import { importPKCS8, SignJWT } from 'jose';
import { config } from './config.ts';

const SCOPE = 'https://www.googleapis.com/auth/datastore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cachedToken: { value: string; expiresAt: number } | null = null;

export function isFirestoreConfigured(): boolean {
  return Boolean(config.firebase.projectId && config.firebase.clientEmail && config.firebase.privateKey);
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const { clientEmail, privateKey } = config.firebase;
  if (!clientEmail || !privateKey) {
    throw new Error('Firestore is not configured: set FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.');
  }
  const key = await importPKCS8(privateKey.replace(/\\n/g, '\n'), 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience(TOKEN_URL)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(`Service account token exchange failed (${json.error || res.status}).`);
  }
  cachedToken = { value: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return cachedToken.value;
}

function databaseName(): string {
  return `projects/${config.firebase.projectId}/databases/${config.firebase.firestoreDatabaseId || '(default)'}`;
}

function documentsRoot(): string {
  return `${databaseName()}/documents`;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const token = await getAccessToken();
  const res = await fetch(`https://firestore.googleapis.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T;
  if (!res.ok && res.status !== 404) {
    const msg = (json as { error?: { message?: string } })?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Firestore ${method} ${path.split('/documents')[1] ?? path} failed: ${msg}`);
  }
  return { status: res.status, json };
}

// ─── Value encoding ─────────────────────────────────────────────────────────
type FsValue = Record<string, unknown>;

export function encodeValue(v: unknown): FsValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === 'object') return { mapValue: { fields: encodeFields(v as Record<string, unknown>) } };
  return { stringValue: String(v) };
}

export function encodeFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const out: Record<string, FsValue> = {};
  for (const [k, val] of Object.entries(obj)) {
    if (val !== undefined) out[k] = encodeValue(val);
  }
  return out;
}

export function decodeValue(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  if ('arrayValue' in v) {
    const values = (v.arrayValue as { values?: FsValue[] }).values ?? [];
    return values.map(decodeValue);
  }
  if ('mapValue' in v) return decodeFields((v.mapValue as { fields?: Record<string, FsValue> }).fields);
  return undefined;
}

export function decodeFields(fields: Record<string, FsValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(fields ?? {})) out[k] = decodeValue(val);
  return out;
}

// ─── Operations ─────────────────────────────────────────────────────────────
export interface FsDoc {
  id: string;
  /** Full resource name, e.g. projects/p/databases/d/documents/apiKeys/abc */
  name: string;
  data: Record<string, unknown>;
}

interface RawDoc {
  name: string;
  fields?: Record<string, FsValue>;
}

function toDoc(raw: RawDoc): FsDoc {
  return { id: raw.name.split('/').pop() ?? '', name: raw.name, data: decodeFields(raw.fields) };
}

/** GET a document by path relative to /documents (e.g. "organizations/abc"). Null when missing. */
export async function getDocument(path: string): Promise<FsDoc | null> {
  const { status, json } = await call<RawDoc>('GET', `${documentsRoot()}/${path}`);
  return status === 404 ? null : toDoc(json);
}

export type WhereOp = 'EQUAL' | 'NOT_EQUAL' | 'LESS_THAN' | 'GREATER_THAN';

export interface QueryOptions {
  collection: string;
  /** Query every collection with this id at any depth (collectionGroup). */
  allDescendants?: boolean;
  where?: [field: string, op: WhereOp, value: unknown][];
  orderBy?: [field: string, direction: 'ASCENDING' | 'DESCENDING'][];
  select?: string[];
  limit?: number;
}

export async function runQuery(q: QueryOptions): Promise<FsDoc[]> {
  const filters = (q.where ?? []).map(([field, op, value]) => ({
    fieldFilter: { field: { fieldPath: field }, op, value: encodeValue(value) },
  }));
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: q.collection, allDescendants: Boolean(q.allDescendants) }],
  };
  if (filters.length === 1) structuredQuery.where = filters[0];
  else if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters } };
  if (q.orderBy?.length) {
    structuredQuery.orderBy = q.orderBy.map(([field, direction]) => ({ field: { fieldPath: field }, direction }));
  }
  if (q.select) structuredQuery.select = { fields: q.select.map((fieldPath) => ({ fieldPath })) };
  if (q.limit) structuredQuery.limit = q.limit;

  const { json } = await call<{ document?: RawDoc }[]>('POST', `${documentsRoot()}:runQuery`, { structuredQuery });
  return (Array.isArray(json) ? json : []).filter((r) => r.document).map((r) => toDoc(r.document!));
}

/**
 * Create or overwrite a document. Fields listed in serverTimestampFields are
 * set to the commit time on the server (FieldValue.serverTimestamp()).
 */
export async function setDocument(
  path: string,
  data: Record<string, unknown>,
  serverTimestampFields: string[] = []
): Promise<void> {
  await call('POST', `${documentsRoot()}:commit`, {
    writes: [
      {
        update: { name: `${documentsRoot()}/${path}`, fields: encodeFields(data) },
        ...(serverTimestampFields.length
          ? { updateTransforms: serverTimestampFields.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) }
          : {}),
      },
    ],
  });
}

/** Atomic numeric increments and server timestamps on an existing document (by full name). */
export async function transformDocument(
  documentName: string,
  increments: Record<string, number>,
  serverTimestampFields: string[] = []
): Promise<void> {
  const fieldTransforms = [
    ...Object.entries(increments).map(([fieldPath, by]) => ({ fieldPath, increment: encodeValue(by) })),
    ...serverTimestampFields.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })),
  ];
  await call('POST', `${documentsRoot()}:commit`, {
    writes: [{ transform: { document: documentName, fieldTransforms }, currentDocument: { exists: true } }],
  });
}
