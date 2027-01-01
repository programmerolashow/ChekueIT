/**
 * ChekueIT API client for JavaScript and TypeScript (Node 18+, Deno, Bun,
 * Cloudflare Workers). No dependencies: uses fetch, FormData and WebCrypto.
 * Server-side use only: never ship an API key to browsers or mobile apps.
 */

export type Environment = 'test' | 'live';
export type Verdict = 'verified' | 'safe_indicators' | 'suspicious' | 'high_risk' | 'inconclusive' | 'analysis_failed';
export type VerificationType = 'url' | 'qr' | 'document' | 'issuer_document';
export type VerificationStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface Finding {
  type: string;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  description: string;
  source: string;
  impact: number;
}

export interface Result {
  verdict: Verdict;
  risk_score: number;
  classification: 'low_risk' | 'moderate_risk' | 'elevated_risk' | 'high_risk' | 'critical_risk';
  summary: string;
  findings: Finding[];
  recommendations: string[];
  providers: Array<{ name: string; status: string; details: string }>;
  provider_coverage: { answered: number; total: number } | null;
  limitations: string[];
  reference_id: string;
  report_signature: string | null;
  details: Record<string, unknown>;
}

export interface Verification {
  id: string;
  object: 'verification';
  type: VerificationType;
  status: VerificationStatus;
  environment: Environment;
  input: Record<string, unknown>;
  metadata: Record<string, string>;
  result: Result | null;
  error: { code: string; message: string } | null;
  created_at: string;
  completed_at: string | null;
}

export interface WebhookEndpoint {
  id: string;
  object: 'webhook_endpoint';
  url: string;
  description: string | null;
  events: string[];
  environment: Environment;
  status: 'active' | 'disabled';
  disabled_reason: string | null;
  secret_prefix: string;
  created_at: string;
}

export interface Meta {
  request_id: string;
  timestamp: string;
  environment: Environment | null;
}

export class ChekueITError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly requestId: string | null,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ChekueITError';
  }
}

export interface ClientOptions {
  apiKey: string;
  /** Default https://<your deployment>/api/v1 must be given explicitly until a public host is published. */
  baseUrl: string;
  /** Per-request timeout in ms (default 180000; document analysis can take over a minute). */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface CommonOptions {
  /** Return 202 immediately; poll with waitForVerification or use webhooks. */
  async?: boolean;
  metadata?: Record<string, string>;
  /** Safe retries: same key + same body within 24 h returns the original response. */
  idempotencyKey?: string;
}

type FileInput = Blob | Uint8Array | ArrayBuffer;

export class ChekueIT {
  private readonly key: string;
  private readonly base: string;
  private readonly timeout: number;
  private readonly f: typeof fetch;

  constructor(opts: ClientOptions) {
    if (!/^chk_(test|live)_[a-f0-9]{48}$/.test(opts.apiKey ?? '')) throw new Error('apiKey must be a ChekueIT key (chk_test_… or chk_live_…).');
    if (typeof window !== 'undefined' && typeof (globalThis as { document?: unknown }).document !== 'undefined') {
      console.warn('[chekueit] API keys must not be used in browsers. Call the API from your server.');
    }
    this.key = opts.apiKey;
    this.base = opts.baseUrl.replace(/\/$/, '');
    this.timeout = opts.timeoutMs ?? 180_000;
    this.f = opts.fetch ?? fetch;
  }

  /** Environment of the configured key. */
  get environment(): Environment {
    return this.key.startsWith('chk_live_') ? 'live' : 'test';
  }

  private async request<T>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<{ data: T; meta: Meta }> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.key}`, Accept: 'application/json', ...extraHeaders };
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await this.f(`${this.base}${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(this.timeout) });
    const json = (await res.json().catch(() => null)) as
      | { success: true; data: T; meta: Meta }
      | { success: false; error: { code: string; message: string; details?: Record<string, unknown> }; meta: Meta }
      | { error: string }
      | null;
    // Refusals from in front of the API (for example by a proxy) may be plain text.
    if (json && typeof (json as { error?: unknown }).error === 'string') {
      const code = res.status === 429 ? 'RATE_LIMIT_EXCEEDED' : res.status === 413 ? 'FILE_TOO_LARGE' : res.status === 503 ? 'SERVICE_MAINTENANCE' : 'UNKNOWN';
      throw new ChekueITError(code, (json as { error: string }).error, res.status, res.headers.get('x-request-id'));
    }
    if (!json || !('success' in json)) throw new ChekueITError('INVALID_RESPONSE', `Unexpected response (HTTP ${res.status}).`, res.status, res.headers.get('x-request-id'));
    if (!json.success) throw new ChekueITError(json.error.code, json.error.message, res.status, json.meta?.request_id ?? null, json.error.details);
    return { data: json.data, meta: json.meta };
  }

  private idem(o?: CommonOptions): Record<string, string> {
    return o?.idempotencyKey ? { 'Idempotency-Key': o.idempotencyKey } : {};
  }

  /** Options every upload accepts. The API reads metadata in a form as JSON text. */
  private static common(form: FormData, o: CommonOptions): void {
    if (o.async) form.append('async', 'true');
    if (o.metadata) form.append('metadata', JSON.stringify(o.metadata));
  }

  private static toBlob(file: FileInput): Blob {
    if (file instanceof Blob) return file;
    // Copy into a fresh ArrayBuffer-backed view (BlobPart excludes SharedArrayBuffer).
    return new Blob([file instanceof ArrayBuffer ? new Uint8Array(file) : new Uint8Array(file as Uint8Array)]);
  }

  async verifyUrl(url: string, o: CommonOptions & { intendedPurpose?: string; expectedDomain?: string } = {}): Promise<Verification> {
    const body = { url, intended_purpose: o.intendedPurpose, expected_domain: o.expectedDomain, async: o.async, metadata: o.metadata };
    return (await this.request<Verification>('POST', '/verify/url', body, this.idem(o))).data;
  }

  /** Pass the decoded text as `payload`, or an image (PNG/JPEG) as `image`. */
  async verifyQr(
    input: { payload: string } | { image: FileInput; fileName?: string },
    o: CommonOptions & { intendedPurpose?: string; expectedDomain?: string } = {},
  ): Promise<Verification> {
    if ('payload' in input) {
      const body = { payload: input.payload, intended_purpose: o.intendedPurpose, expected_domain: o.expectedDomain, async: o.async, metadata: o.metadata };
      return (await this.request<Verification>('POST', '/verify/qr', body, this.idem(o))).data;
    }
    const form = new FormData();
    form.append('file', ChekueIT.toBlob(input.image), input.fileName ?? 'qr.png');
    ChekueIT.common(form, o);
    if (o.intendedPurpose) form.append('intended_purpose', o.intendedPurpose);
    if (o.expectedDomain) form.append('expected_domain', o.expectedDomain);
    return (await this.request<Verification>('POST', '/verify/qr', form, this.idem(o))).data;
  }

  /** PDF, PNG or JPEG. Typically 60–150 s; consider { async: true } with webhooks or waitForVerification. */
  async verifyDocument(
    file: FileInput,
    o: CommonOptions & { fileName?: string; claimedCategory?: string; expectedIssuer?: string; expectedDomain?: string } = {},
  ): Promise<Verification> {
    const form = new FormData();
    form.append('file', ChekueIT.toBlob(file), o.fileName ?? 'document');
    ChekueIT.common(form, o);
    if (o.claimedCategory) form.append('claimed_category', o.claimedCategory);
    if (o.expectedIssuer) form.append('expected_issuer', o.expectedIssuer);
    if (o.expectedDomain) form.append('expected_domain', o.expectedDomain);
    return (await this.request<Verification>('POST', '/verify/document', form, this.idem(o))).data;
  }

  /** Exact check against records from verified issuers, by SHA-256 (hex) or file. */
  async verifyIssuerDocument(input: { sha256: string } | { file: FileInput; fileName?: string }, o: CommonOptions = {}): Promise<Verification> {
    if ('sha256' in input) {
      return (await this.request<Verification>('POST', '/issuers/verify-document', { sha256: input.sha256, metadata: o.metadata, async: o.async }, this.idem(o))).data;
    }
    const form = new FormData();
    form.append('file', ChekueIT.toBlob(input.file), input.fileName ?? 'document');
    ChekueIT.common(form, o);
    return (await this.request<Verification>('POST', '/issuers/verify-document', form, this.idem(o))).data;
  }

  async getVerification(id: string): Promise<Verification> {
    return (await this.request<Verification>('GET', `/verifications/${encodeURIComponent(id)}`)).data;
  }

  async listVerifications(q: { limit?: number; type?: VerificationType; status?: VerificationStatus; startingAfter?: string } = {}) {
    const p = new URLSearchParams();
    if (q.limit) p.set('limit', String(q.limit));
    if (q.type) p.set('type', q.type);
    if (q.status) p.set('status', q.status);
    if (q.startingAfter) p.set('starting_after', q.startingAfter);
    const qs = p.toString();
    return (await this.request<{ object: 'list'; data: Verification[]; has_more: boolean; next_cursor: string | null }>('GET', `/verifications${qs ? `?${qs}` : ''}`)).data;
  }

  /** Polls until the verification is completed or failed. */
  async waitForVerification(id: string, o: { intervalMs?: number; timeoutMs?: number } = {}): Promise<Verification> {
    const deadline = Date.now() + (o.timeoutMs ?? 20 * 60_000);
    const interval = Math.max(2000, o.intervalMs ?? 5000);
    for (;;) {
      const v = await this.getVerification(id);
      if (v.status === 'completed' || v.status === 'failed') return v;
      if (Date.now() > deadline) throw new ChekueITError('WAIT_TIMEOUT', `Verification ${id} is still ${v.status}.`, 0, null);
      await new Promise((r) => setTimeout(r, interval));
    }
  }

  async account() {
    return (await this.request<Record<string, unknown>>('GET', '/account')).data;
  }

  async usage() {
    return (await this.request<Record<string, unknown>>('GET', '/usage')).data;
  }

  readonly webhooks = {
    create: async (o: { url: string; events: string[]; description?: string }) =>
      (await this.request<WebhookEndpoint & { secret: string }>('POST', '/webhooks', o)).data,
    list: async () => (await this.request<{ object: 'list'; data: WebhookEndpoint[] }>('GET', '/webhooks')).data.data,
    get: async (id: string) => (await this.request<WebhookEndpoint>('GET', `/webhooks/${encodeURIComponent(id)}`)).data,
    delete: async (id: string) => (await this.request<{ id: string; deleted: true }>('DELETE', `/webhooks/${encodeURIComponent(id)}`)).data,
    test: async (id: string) =>
      (await this.request<{ delivery_id: string | null; status: string; response_status: number | null }>('POST', `/webhooks/${encodeURIComponent(id)}/test`)).data,
  };
}

/* ------------------------------------------------------------ Webhooks */

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifies the ChekueIT-Signature header (t=<unix>,v1=<hex HMAC-SHA256 of "t.rawBody">).
 * There are two v1 values for a day after you replace the secret; either may match.
 * Pass the raw request body exactly as received.
 */
export async function verifyWebhookSignature(rawBody: string, header: string | null | undefined, secret: string, toleranceSec = 300): Promise<boolean> {
  const parts = (header ?? '').split(',').map((p) => p.split('=', 2));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k, v]) => k === 'v1' && v).map(([, v]) => v);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${rawBody}`)));
  return signatures.some((s) => safeEqual(sig, s));
}

export interface WebhookEvent {
  id: string;
  object: 'event';
  type: string;
  created: number;
  livemode: boolean;
  data: { verification?: Verification; message?: string };
}

/** Verifies the signature, then parses the event. Throws if the signature is invalid. */
export async function constructWebhookEvent(rawBody: string, header: string | null | undefined, secret: string, toleranceSec = 300): Promise<WebhookEvent> {
  if (!(await verifyWebhookSignature(rawBody, header, secret, toleranceSec))) throw new ChekueITError('INVALID_SIGNATURE', 'Webhook signature verification failed.', 400, null);
  return JSON.parse(rawBody) as WebhookEvent;
}
