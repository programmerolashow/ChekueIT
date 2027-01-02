/**
 * OpenAPI 3.1 description of the ChekueIT public API v1: the single source of
 * truth for the published spec (/api/v1/openapi.json), the API reference in the
 * developer portal and the contract tests (scripts/contract-test.mts).
 *
 * Only endpoints that exist in src/worker/publicApi.ts are described here.
 * Pure data: imported by both the Worker and the browser bundle.
 */

export const API_VERSION_DATE = '2026-12-05';

export const SCOPES = [
  { id: 'urls:verify', description: 'Submit URLs for threat analysis' },
  { id: 'qr:verify', description: 'Submit QR images or payloads' },
  { id: 'documents:verify', description: 'Submit PDF, PNG or JPEG documents' },
  { id: 'issuers:verify', description: 'Check a document fingerprint against verified issuers' },
  { id: 'verifications:read', description: 'Read verification results and history' },
  { id: 'usage:read', description: 'Read account, plan and usage' },
  { id: 'webhooks:manage', description: 'Create, list, test and delete webhook endpoints' },
] as const;

export const EVENTS = [
  { id: 'verification.completed', description: 'Any verification finished with a result' },
  { id: 'verification.failed', description: 'A verification could not be completed' },
  { id: 'verification.high_risk', description: 'A result was classified high_risk (any type)' },
  { id: 'document.verified', description: 'A document matched a verified issuer record' },
  { id: 'document.suspicious', description: 'A document was classified suspicious or high_risk' },
  { id: 'url.high_risk', description: 'A URL verification was classified high_risk' },
  { id: 'qr.suspicious', description: 'A QR verification was classified suspicious or high_risk' },
] as const;

/** Every error code the API returns, with its HTTP status. Checked against the server by the contract test. */
export const ERROR_CODES: Array<{ code: string; status: number; description: string; retry: string }> = [
  { code: 'INVALID_API_KEY', status: 401, description: 'The key is missing, malformed or unknown.', retry: 'No. Check the Authorization header.' },
  { code: 'API_KEY_REVOKED', status: 401, description: 'The key was revoked or rotated.', retry: 'No. Use a current key.' },
  { code: 'API_KEY_EXPIRED', status: 401, description: 'The key passed its expiry date.', retry: 'No. Create or rotate a key.' },
  { code: 'ACCOUNT_SUSPENDED', status: 403, description: 'The account or organisation that owns the key is suspended.', retry: 'No. Contact support.' },
  { code: 'API_ACCESS_SUSPENDED', status: 403, description: 'API access is off for this account: developer tools are turned off, or an administrator suspended access.', retry: 'No. Turn developer tools back on in Settings, or contact support.' },
  { code: 'DEVELOPER_NOT_VERIFIED', status: 403, description: 'The owner of this key has no verified GitHub or GitLab account.', retry: 'No. Verify in the dashboard under Developers, Identity. The key then works again.' },
  { code: 'INSUFFICIENT_PERMISSIONS', status: 403, description: 'The key lacks the scope this endpoint needs (details.required_scope).', retry: 'No. Use a key with the scope.' },
  { code: 'RATE_LIMIT_EXCEEDED', status: 429, description: 'Too many requests for this key in the last minute.', retry: 'Yes, after Retry-After seconds.' },
  { code: 'QUOTA_EXCEEDED', status: 429, description: 'The monthly request quota for this environment is used up.', retry: 'After the reset date (details.resets_at).' },
  { code: 'INVALID_REQUEST', status: 400, description: 'The body or a parameter is missing or invalid; the message says which.', retry: 'No. Fix the request.' },
  { code: 'UNSUPPORTED_FILE_TYPE', status: 415, description: 'The file is not PDF, PNG or JPEG (detected from content).', retry: 'No.' },
  { code: 'FILE_TOO_LARGE', status: 413, description: 'The file exceeds the upload limit (details.max_bytes).', retry: 'No.' },
  { code: 'QR_NOT_FOUND', status: 422, description: 'No QR code could be found in the image.', retry: 'With a clearer image.' },
  { code: 'VERIFICATION_NOT_FOUND', status: 404, description: 'No verification with this id is visible to this key and environment.', retry: 'No.' },
  { code: 'WEBHOOK_NOT_FOUND', status: 404, description: 'No webhook endpoint with this id in this environment.', retry: 'No.' },
  { code: 'NOT_FOUND', status: 404, description: 'The endpoint does not exist.', retry: 'No.' },
  { code: 'IDEMPOTENCY_CONFLICT', status: 409, description: 'The Idempotency-Key was used with a different body, or that request is still running.', retry: 'Use a new key, or wait.' },
  { code: 'LIMIT_REACHED', status: 409, description: 'A plan limit was reached (for example webhook endpoints).', retry: 'No.' },
  { code: 'SERVICE_MAINTENANCE', status: 503, description: 'ChekueIT is in maintenance mode; new verifications are paused.', retry: 'Yes, later. See /status.' },
  { code: 'PROVIDER_UNAVAILABLE', status: 503, description: 'A required analysis provider is unavailable.', retry: 'Yes, with backoff.' },
  { code: 'INTERNAL_SERVER_ERROR', status: 500, description: 'Unexpected server error.', retry: 'Yes, with backoff. Quote the request_id to support.' },
];

/* ------------------------------------------------------------- Helpers */

type Schema = Record<string, unknown>;
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const str = (description?: string, extra: Schema = {}): Schema => ({ type: 'string', ...(description ? { description } : {}), ...extra });
const int = (description?: string, extra: Schema = {}): Schema => ({ type: 'integer', ...(description ? { description } : {}), ...extra });
const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) });
const nullable = (s: Schema): Schema => ({ ...s, type: [s.type as string, 'null'] });
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties), extra: Schema = {}): Schema => ({
  type: 'object',
  properties,
  required,
  ...extra,
});

/** Wraps a data schema in the success envelope. */
const envelope = (data: Schema): Schema => obj({ success: { const: true }, data, meta: ref('Meta') });

const json = (schema: Schema, example?: unknown) => ({ 'application/json': { schema, ...(example !== undefined ? { example } : {}) } });

const errorResponses = (...codes: Array<'400' | '401' | '403' | '404' | '409' | '413' | '415' | '422' | '429' | '503'>) => {
  const desc: Record<string, string> = {
    '400': 'Invalid request',
    '401': 'Missing, invalid, revoked or expired API key',
    '403': 'Missing scope, or account / API access suspended',
    '404': 'Not found',
    '409': 'Idempotency conflict or plan limit',
    '413': 'File too large',
    '415': 'Unsupported file type',
    '422': 'No QR code found in the image',
    '429': 'Rate limit or monthly quota exceeded',
    '503': 'Maintenance mode or provider unavailable',
  };
  const out: Record<string, unknown> = {};
  for (const c of ['401', '403', '429', ...codes]) out[c] = { $ref: `#/components/responses/E${c}`, description: desc[c] };
  return out;
};

export const exampleMeta = { request_id: 'req_3f9c1a7b2e4d6f8a0b1c2d3e', timestamp: '2026-12-05T10:15:02.114Z', environment: 'test' };

export const exampleUrlVerification = {
  id: 'ver_6024a2b547fbeda4dae13eb7',
  object: 'verification',
  type: 'url',
  status: 'completed',
  environment: 'test',
  input: { url: 'https://example.com', intended_purpose: 'Company homepage', expected_domain: null },
  metadata: {},
  result: {
    verdict: 'safe_indicators',
    risk_score: 8,
    classification: 'low_risk',
    summary: 'No threat-intelligence provider flagged this destination and the page shows no credential capture.',
    findings: [],
    recommendations: ['Continue to treat unexpected payment or login requests with caution.'],
    providers: [{ name: 'Google Safe Browsing', status: 'clean', details: 'No match.' }],
    provider_coverage: { answered: 4, total: 4 },
    limitations: [],
    reference_id: 'CHK-20261205-7A2F9C',
    report_signature: null,
    details: { final_url: 'https://example.com/', destination_domain: 'example.com' },
  },
  error: null,
  created_at: '2026-12-05T10:14:58.902Z',
  completed_at: '2026-12-05T10:15:02.101Z',
};

const verifyResponses = (example: unknown) => ({
  '200': {
    description: 'Completed synchronously (status completed or failed).',
    content: json(envelope(ref('Verification')), { success: true, data: example, meta: exampleMeta }),
  },
  '202': {
    description: 'Accepted with async: true. Poll GET /verifications/{id} or wait for a webhook.',
    content: json(envelope(ref('Verification'))),
  },
});

const idempotency = { $ref: '#/components/parameters/IdempotencyKey' };

const asyncField = bool('Return 202 immediately and finish in the background. Documents are queued and start within about a minute.');
const metadataField: Schema = {
  type: 'object',
  description: 'Up to 20 string values (keys ≤ 40 chars, values ≤ 500 chars) echoed back on the verification and in webhooks. In a form upload, send it as JSON text.',
  additionalProperties: { type: 'string' },
};

/* ---------------------------------------------------------------- Spec */

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'ChekueIT API',
    version: API_VERSION_DATE,
    summary: 'Verify URLs, QR codes and documents from your own systems.',
    description:
      'Every response uses one envelope. Success: `{ success: true, data, meta }`. Error: `{ success: false, error: { code, message, details? }, meta }`. ' +
      '`meta.request_id` identifies the request for support. Authenticate with `Authorization: Bearer <key>`; keys starting `chk_test_` use the test environment and quota, `chk_live_` the live ones. ' +
      'Results never claim more certainty than the evidence: unavailable providers are listed under `limitations`, never counted as clean.',
    contact: { name: 'ChekueIT developer support', url: '/developers' },
  },
  servers: [{ url: '/api/v1', description: 'This deployment' }],
  security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
  tags: [
    { name: 'Verification', description: 'Submit URLs, QR codes and documents.' },
    { name: 'Issuers', description: 'Confirm documents against records published by verified issuers.' },
    { name: 'Results', description: 'Read verification results.' },
    { name: 'Account', description: 'Account, plan and usage.' },
    { name: 'Webhooks', description: 'Manage endpoints that receive signed events.' },
    { name: 'Meta', description: 'Discovery.' },
  ],
  paths: {
    '/': {
      get: {
        tags: ['Meta'],
        operationId: 'getApiIndex',
        summary: 'API index',
        description: 'Version and links to the documentation, spec and status page. No authentication.',
        security: [],
        responses: {
          '200': {
            description: 'Index',
            content: json(
              envelope(obj({ name: str(), version: str(), api_version: str(), documentation: str(), openapi: str(), status: str() })),
            ),
          },
        },
      },
    },
    '/openapi.json': {
      get: {
        tags: ['Meta'],
        operationId: 'getOpenApiSpec',
        summary: 'OpenAPI specification',
        description: 'This document, as JSON. No authentication. Not wrapped in the envelope.',
        security: [],
        responses: { '200': { description: 'OpenAPI 3.1 document', content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    },
    '/verify/url': {
      post: {
        tags: ['Verification'],
        operationId: 'verifyUrl',
        summary: 'Verify a URL',
        description:
          'Follows redirects safely (private networks are never fetched), checks TLS, domain age and lexical signals, and queries the configured threat-intelligence providers. ' +
          'Typical duration 3–15 s. Counts toward the monthly quota when accepted. A check that ends as failed does not count.',
        'x-required-scope': 'urls:verify',
        'x-billable': true,
        parameters: [idempotency],
        requestBody: {
          required: true,
          content: json(
            obj(
              {
                url: str('The URL or bare domain to check.', { maxLength: 4096 }),
                intended_purpose: str('What the link claims to be, for context matching (e.g. "Bank login").', { maxLength: 300 }),
                expected_domain: str('The domain you expect, e.g. "mybank.com".', { maxLength: 200 }),
                async: asyncField,
                metadata: metadataField,
              },
              ['url'],
            ),
            { url: 'https://example.com', intended_purpose: 'Company homepage' },
          ),
        },
        responses: { ...verifyResponses(exampleUrlVerification), ...errorResponses('400', '409', '503') },
      },
    },
    '/verify/qr': {
      post: {
        tags: ['Verification'],
        operationId: 'verifyQr',
        summary: 'Verify a QR code',
        description:
          'Send either the decoded `payload`, or the image (PNG/JPEG, up to 4 megapixels) as multipart field `file` or JSON field `image_base64`; the server decodes it. ' +
          'The payload is then analysed like a URL. `details.qr_payload` and `details.decoded_from` describe the input. ' +
          'A signed ChekueIT code (`CHKV1:…`) is checked against the issuer’s registered key instead: `details.issuer_code` holds the `status` (`valid`, `invalid`, `revoked_key`, `revoked_document`, `unknown_key` or `malformed`), the issuer and the signed `claims`. A genuine code answers `safe_indicators`, never `verified`, because it can be copied onto another document: compare the claims.',
        'x-required-scope': 'qr:verify',
        'x-billable': true,
        parameters: [idempotency],
        requestBody: {
          required: true,
          content: {
            ...json(
              obj(
                {
                  payload: str('The decoded QR text.', { maxLength: 4096 }),
                  image_base64: str('PNG or JPEG image, base64 (a data: URL prefix is accepted).'),
                  intended_purpose: str(undefined, { maxLength: 300 }),
                  expected_domain: str(undefined, { maxLength: 200 }),
                  async: asyncField,
                  metadata: metadataField,
                },
                [],
              ),
              { payload: 'https://example.com/pay' },
            ),
            'multipart/form-data': {
              schema: obj({ file: str('PNG or JPEG image', { format: 'binary' }), async: str('"true" for async'), intended_purpose: str(), expected_domain: str() }, ['file']),
            },
          },
        },
        responses: { ...verifyResponses(undefined), ...errorResponses('400', '409', '413', '415', '422', '503') },
      },
    },
    '/verify/document': {
      post: {
        tags: ['Verification'],
        operationId: 'verifyDocument',
        summary: 'Verify a document',
        description:
          'Forensic analysis of the exact file (PDF, PNG or JPEG, detected from content) plus a lookup of issuer records. ' +
          'A visual analysis alone never returns `verified`; only an exact match with a record from a ChekueIT-verified issuer does. ' +
          'Typical duration 60–150 s, so `async: true` is recommended. QR codes inside images are decoded and reported; QR codes inside PDFs are not yet extracted (stated in `limitations`).',
        'x-required-scope': 'documents:verify',
        'x-billable': true,
        parameters: [idempotency],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: obj(
                {
                  file: str('The document', { format: 'binary' }),
                  async: str('"true" for async'),
                  claimed_category: str('What the document claims to be, e.g. "Bank statement".'),
                  expected_issuer: str('Organisation expected to have issued it.'),
                  expected_domain: str('That organisation’s domain.'),
                },
                ['file'],
              ),
            },
            ...json(
              obj(
                {
                  file_base64: str('The document, base64.'),
                  file_name: str(undefined, { maxLength: 200 }),
                  claimed_category: str(undefined, { maxLength: 100 }),
                  expected_issuer: str(undefined, { maxLength: 140 }),
                  expected_domain: str(undefined, { maxLength: 200 }),
                  async: asyncField,
                  metadata: metadataField,
                },
                ['file_base64'],
              ),
            ),
          },
        },
        responses: { ...verifyResponses(undefined), ...errorResponses('400', '409', '413', '415', '503') },
      },
    },
    '/issuers/verify-document': {
      post: {
        tags: ['Issuers'],
        operationId: 'verifyIssuerDocument',
        summary: 'Check a document against issuer records',
        description:
          'Fast, exact check: is this file (or its SHA-256) registered by a ChekueIT-verified organisation? ' +
          'Returns `verified` for an active record, `high_risk` when the issuer revoked it, otherwise `inconclusive`. No AI analysis.',
        'x-required-scope': 'issuers:verify',
        'x-billable': true,
        parameters: [idempotency],
        requestBody: {
          required: true,
          content: {
            ...json(
              obj({ sha256: str('Lowercase hex SHA-256 of the exact file.', { pattern: '^[0-9a-f]{64}$' }), file_base64: str(), metadata: metadataField, async: asyncField }, []),
              { sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
            ),
            'multipart/form-data': { schema: obj({ file: str(undefined, { format: 'binary' }) }, ['file']) },
          },
        },
        responses: { ...verifyResponses(undefined), ...errorResponses('400', '409', '413', '415', '503') },
      },
    },
    '/verifications': {
      get: {
        tags: ['Results'],
        operationId: 'listVerifications',
        summary: 'List verifications',
        description: 'Newest first. Paginate with `starting_after` = the previous page’s `next_cursor`. Only this key’s environment (and organisation, for organisation keys) is visible.',
        'x-required-scope': 'verifications:read',
        parameters: [
          { name: 'limit', in: 'query', schema: int(undefined, { minimum: 1, maximum: 100, default: 20 }) },
          { name: 'type', in: 'query', schema: str(undefined, { enum: ['url', 'qr', 'document', 'issuer_document'] }) },
          { name: 'status', in: 'query', schema: str(undefined, { enum: ['queued', 'processing', 'completed', 'failed'] }) },
          { name: 'starting_after', in: 'query', schema: str('A verification id', { pattern: '^ver_[a-f0-9]{24}$' }) },
        ],
        responses: {
          '200': { description: 'A page of verifications', content: json(envelope(ref('VerificationList'))) },
          ...errorResponses('400'),
        },
      },
    },
    '/verifications/{id}': {
      get: {
        tags: ['Results'],
        operationId: 'getVerification',
        summary: 'Get a verification',
        description: 'Jobs that do not finish in 5 minutes are reported as failed with VERIFICATION_TIMEOUT. Documents get 15 minutes once they start, and can wait up to 60 minutes for their turn.',
        'x-required-scope': 'verifications:read',
        parameters: [{ $ref: '#/components/parameters/VerificationId' }],
        responses: {
          '200': { description: 'The verification', content: json(envelope(ref('Verification')), { success: true, data: exampleUrlVerification, meta: exampleMeta }) },
          ...errorResponses('404'),
        },
      },
    },
    '/verify/url/{id}': {
      get: {
        tags: ['Results'],
        operationId: 'getUrlVerification',
        summary: 'Get a URL verification',
        description: 'Same as GET /verifications/{id}, restricted to type url.',
        'x-required-scope': 'verifications:read',
        parameters: [{ $ref: '#/components/parameters/VerificationId' }],
        responses: { '200': { description: 'The verification', content: json(envelope(ref('Verification'))) }, ...errorResponses('404') },
      },
    },
    '/verify/qr/{id}': {
      get: {
        tags: ['Results'],
        operationId: 'getQrVerification',
        summary: 'Get a QR verification',
        description: 'Same as GET /verifications/{id}, restricted to type qr.',
        'x-required-scope': 'verifications:read',
        parameters: [{ $ref: '#/components/parameters/VerificationId' }],
        responses: { '200': { description: 'The verification', content: json(envelope(ref('Verification'))) }, ...errorResponses('404') },
      },
    },
    '/verify/document/{id}': {
      get: {
        tags: ['Results'],
        operationId: 'getDocumentVerification',
        summary: 'Get a document verification',
        description: 'Same as GET /verifications/{id}, restricted to type document.',
        'x-required-scope': 'verifications:read',
        parameters: [{ $ref: '#/components/parameters/VerificationId' }],
        responses: { '200': { description: 'The verification', content: json(envelope(ref('Verification'))) }, ...errorResponses('404') },
      },
    },
    '/account': {
      get: {
        tags: ['Account'],
        operationId: 'getAccount',
        summary: 'Account, key and plan',
        'x-required-scope': 'usage:read',
        responses: { '200': { description: 'Account', content: json(envelope(ref('Account'))) }, ...errorResponses() },
      },
    },
    '/usage': {
      get: {
        tags: ['Account'],
        operationId: 'getUsage',
        summary: 'Usage this month',
        description: 'The current month of the plan (see period). Every accepted request counts toward the quota, reads included. Checks that failed do not count.',
        'x-required-scope': 'usage:read',
        responses: { '200': { description: 'Usage', content: json(envelope(ref('Usage'))) }, ...errorResponses() },
      },
    },
    '/usage/history': {
      get: {
        tags: ['Account'],
        operationId: 'getUsageHistory',
        summary: 'Daily usage',
        'x-required-scope': 'usage:read',
        parameters: [{ name: 'days', in: 'query', schema: int(undefined, { minimum: 1, maximum: 90, default: 30 }) }],
        responses: {
          '200': {
            description: 'One row per UTC day',
            content: json(
              envelope(obj({ object: { const: 'list' }, environment: ref('Environment'), data: { type: 'array', items: obj({ date: str(undefined, { format: 'date' }), requests: int(), billable: int(), failed: int() }) } })),
            ),
          },
          ...errorResponses(),
        },
      },
    },
    '/webhooks': {
      post: {
        tags: ['Webhooks'],
        operationId: 'createWebhookEndpoint',
        summary: 'Create a webhook endpoint',
        description: 'HTTPS only; private and internal addresses are refused. The response contains the signing `secret` once.',
        'x-required-scope': 'webhooks:manage',
        requestBody: {
          required: true,
          content: json(
            obj(
              {
                url: str('HTTPS URL', { format: 'uri' }),
                events: { type: 'array', items: str(undefined, { enum: EVENTS.map((e) => e.id) }), minItems: 1 },
                description: str(undefined, { maxLength: 200 }),
              },
              ['url', 'events'],
            ),
            { url: 'https://example.com/webhooks/chekueit', events: ['verification.completed', 'verification.failed'] },
          ),
        },
        responses: {
          '201': { description: 'Created', content: json(envelope({ allOf: [ref('WebhookEndpoint'), obj({ secret: str('Signing secret (whsec_…). Shown once.') })] })) },
          ...errorResponses('400', '409'),
        },
      },
      get: {
        tags: ['Webhooks'],
        operationId: 'listWebhookEndpoints',
        summary: 'List webhook endpoints',
        description: 'Endpoints in this key’s environment.',
        'x-required-scope': 'webhooks:manage',
        responses: {
          '200': { description: 'Endpoints', content: json(envelope(obj({ object: { const: 'list' }, data: { type: 'array', items: ref('WebhookEndpoint') }, has_more: bool() }))) },
          ...errorResponses(),
        },
      },
    },
    '/webhooks/{id}': {
      get: {
        tags: ['Webhooks'],
        operationId: 'getWebhookEndpoint',
        summary: 'Get a webhook endpoint',
        'x-required-scope': 'webhooks:manage',
        parameters: [{ $ref: '#/components/parameters/WebhookId' }],
        responses: { '200': { description: 'Endpoint', content: json(envelope(ref('WebhookEndpoint'))) }, ...errorResponses('404') },
      },
      delete: {
        tags: ['Webhooks'],
        operationId: 'deleteWebhookEndpoint',
        summary: 'Delete a webhook endpoint',
        'x-required-scope': 'webhooks:manage',
        parameters: [{ $ref: '#/components/parameters/WebhookId' }],
        responses: {
          '200': { description: 'Deleted', content: json(envelope(obj({ id: str(), object: { const: 'webhook_endpoint' }, deleted: { const: true } }))) },
          ...errorResponses('404'),
        },
      },
    },
    '/webhooks/{id}/test': {
      post: {
        tags: ['Webhooks'],
        operationId: 'testWebhookEndpoint',
        summary: 'Send a test event',
        description: 'Sends a signed `webhook.test` event now and reports the outcome. A failed test is retried like any delivery.',
        'x-required-scope': 'webhooks:manage',
        parameters: [{ $ref: '#/components/parameters/WebhookId' }],
        responses: {
          '200': {
            description: 'Outcome of the first attempt',
            content: json(envelope(obj({ delivery_id: nullable(str()), status: str(undefined, { enum: ['succeeded', 'pending', 'failed'] }), response_status: nullable(int()) }))),
          },
          ...errorResponses('404'),
        },
      },
    },
    '/verify': {
      post: {
        tags: ['Verification'],
        operationId: 'verifyLegacy',
        summary: 'Verify a URL (deprecated)',
        description: 'Pre-2026-12 alias of POST /verify/url that also accepts camelCase `intendedPurpose` / `expectedDomain`. Responses carry `Deprecation: true` and a `Link` to the successor.',
        deprecated: true,
        'x-required-scope': 'urls:verify',
        'x-billable': true,
        parameters: [idempotency],
        requestBody: { required: true, content: json(obj({ url: str(), intendedPurpose: str(), expectedDomain: str() }, ['url'])) },
        responses: { ...verifyResponses(undefined), ...errorResponses('400', '409', '503') },
      },
    },
  },
  webhooks: {
    verificationEvent: {
      post: {
        summary: 'Event delivered to your endpoint',
        description:
          'POST with JSON body. Headers: `ChekueIT-Event` (event type), `ChekueIT-Delivery` (event id, use it to de-duplicate), ' +
          '`ChekueIT-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with your endpoint secret>`. ' +
          'For 24 hours after a secret is replaced there can be two `v1` values: accept either. ' +
          'Answer 2xx within 10 s. Failed deliveries are retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h (7 attempts); ' +
          'an endpoint is disabled after 15 consecutive failures. Redirects are not followed.',
        requestBody: { content: json(ref('Event')) },
        responses: { '200': { description: 'Any 2xx acknowledges the event.' } },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer chk_test_… or chk_live_…' },
      apiKeyHeader: { type: 'apiKey', in: 'header', name: 'x-api-key', description: 'Alternative to the Authorization header.' },
    },
    parameters: {
      IdempotencyKey: {
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        description: 'Any unique string (1–255 chars). Retrying with the same key and body within 24 h returns the original response (header Idempotent-Replayed: true) without a new charge.',
        schema: str(undefined, { minLength: 1, maxLength: 255 }),
      },
      VerificationId: { name: 'id', in: 'path', required: true, schema: str(undefined, { pattern: '^ver_[a-f0-9]{24}$' }) },
      WebhookId: { name: 'id', in: 'path', required: true, schema: str(undefined, { pattern: '^whk_[a-f0-9]{24}$' }) },
    },
    responses: Object.fromEntries(
      ['400', '401', '403', '404', '409', '413', '415', '422', '429', '503'].map((c) => [
        `E${c}`,
        {
          description: ERROR_CODES.filter((e) => String(e.status) === c).map((e) => e.code).join(', '),
          content: json(ref('ErrorEnvelope')),
        },
      ]),
    ),
    schemas: {
      Environment: str(undefined, { enum: ['test', 'live'] }),
      Meta: obj({ request_id: str(undefined, { pattern: '^req_[a-f0-9]{24}$' }), timestamp: str(undefined, { format: 'date-time' }), environment: { type: ['string', 'null'], enum: ['test', 'live', null], description: 'null when no valid key was presented' } }),
      ErrorEnvelope: obj({
        success: { const: false },
        error: obj({ code: str(undefined, { enum: ERROR_CODES.map((e) => e.code) }), message: str(), details: { type: 'object' } }, ['code', 'message']),
        meta: ref('Meta'),
      }),
      Finding: obj({
        type: str(),
        severity: str(undefined, { enum: ['info', 'low', 'medium', 'high', 'critical'] }),
        description: str(),
        source: str(),
        impact: { type: 'number' },
      }),
      Result: obj({
        verdict: str('Overall outcome.', { enum: ['verified', 'safe_indicators', 'suspicious', 'high_risk', 'inconclusive', 'analysis_failed'] }),
        risk_score: int('0 (no risk found) to 100.', { minimum: 0, maximum: 100 }),
        classification: str(undefined, { enum: ['low_risk', 'moderate_risk', 'elevated_risk', 'high_risk', 'critical_risk'] }),
        summary: str(),
        findings: { type: 'array', items: ref('Finding') },
        recommendations: { type: 'array', items: str() },
        providers: { type: 'array', items: obj({ name: str(), status: str(), details: str() }) },
        provider_coverage: nullable({ ...obj({ answered: int(), total: int() }), type: 'object' }),
        limitations: { type: 'array', items: str(), description: 'What was not checked. Read these before acting on a clean result.' },
        reference_id: str(),
        report_signature: nullable(str('Server signature over the report.')),
        details: {
          type: 'object',
          description:
            'Type-specific evidence (redirect chain, TLS, extracted fields, issuer match …). URL and QR results include `destination`: `resolution`, `resolved_url` and `domain` (null when the destination could not be determined), ' +
            '`redirect_flags`, `belongs_to`, `official_status` (`suggested`, `none_found`, `not_needed`) and `official` with the verified `website`, the exact `page` when verified, `other_pages`, `page_note` and `evidence`. ' +
            'Never redirect people to `official` automatically: show it and let them choose.',
        },
      }),
      Verification: obj({
        id: str(undefined, { pattern: '^ver_[a-f0-9]{24}$' }),
        object: { const: 'verification' },
        type: str(undefined, { enum: ['url', 'qr', 'document', 'issuer_document'] }),
        status: str(undefined, { enum: ['queued', 'processing', 'completed', 'failed'] }),
        environment: ref('Environment'),
        input: { type: 'object', description: 'Summary of the input. Files are never stored; only name, type, size and SHA-256.' },
        metadata: { type: 'object', additionalProperties: { type: 'string' } },
        result: { oneOf: [ref('Result'), { type: 'null' }] },
        error: { oneOf: [obj({ code: str(), message: str() }), { type: 'null' }] },
        created_at: str(undefined, { format: 'date-time' }),
        completed_at: nullable(str(undefined, { format: 'date-time' })),
      }),
      VerificationList: obj({ object: { const: 'list' }, data: { type: 'array', items: ref('Verification') }, has_more: bool(), next_cursor: nullable(str()) }),
      Account: obj({
        object: { const: 'account' },
        environment: ref('Environment'),
        key: obj({ id: str(), name: str(), scopes: { type: 'array', items: str() } }),
        organization_id: nullable(str()),
        plan: obj({ id: str(), name: str(), monthly_quota: int(), rate_limit_per_minute: int(), max_upload_mb: int() }),
        available_scopes: { type: 'array', items: str() },
      }),
      Usage: obj({
        object: { const: 'usage' },
        environment: ref('Environment'),
        period: obj({ start: str(undefined, { format: 'date-time' }), end: str(undefined, { format: 'date-time' }) }),
        quota: obj({ limit: int(), used: int(), remaining: int() }),
        requests: obj({ total: int(), succeeded: int(), failed: int(), average_duration_ms: int() }),
        by_endpoint: { type: 'array', items: obj({ endpoint: str(), requests: int() }) },
        billing_note: str(),
      }),
      WebhookEndpoint: obj({
        id: str(undefined, { pattern: '^whk_[a-f0-9]{24}$' }),
        object: { const: 'webhook_endpoint' },
        url: str(),
        description: nullable(str()),
        events: { type: 'array', items: str() },
        environment: ref('Environment'),
        status: str(undefined, { enum: ['active', 'disabled'] }),
        disabled_reason: nullable(str()),
        secret_prefix: str(),
        created_at: str(undefined, { format: 'date-time' }),
      }),
      Event: obj({
        id: str('Event id (evt_…); equals the ChekueIT-Delivery header.'),
        object: { const: 'event' },
        type: str(undefined, { enum: [...EVENTS.map((e) => e.id), 'webhook.test'] }),
        created: int('Unix seconds'),
        livemode: bool('true for live-environment events'),
        data: obj({ verification: ref('Verification') }, [], { description: 'For webhook.test: { message }.' }),
      }),
    },
  },
} as const;

/** HTTP methods and paths described by the spec, for the reference and the contract test. */
export function specOperations(): Array<{ method: string; path: string; op: Record<string, unknown> }> {
  const out: Array<{ method: string; path: string; op: Record<string, unknown> }> = [];
  for (const [path, item] of Object.entries(openApiSpec.paths)) {
    for (const [method, op] of Object.entries(item)) out.push({ method: method.toUpperCase(), path, op: op as Record<string, unknown> });
  }
  return out;
}
