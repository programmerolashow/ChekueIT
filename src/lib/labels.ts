/**
 * Turns internal codes (API_KEY_CREATED, ORG_MEMBER_ADDED, QUOTA_EXCEEDED,
 * not_configured …) into plain words for display. Codes stay unchanged in the
 * data, exports and the developer API; only what people read changes.
 */

const KNOWN: Record<string, string> = {
  API_KEY_CREATED: 'API key created',
  API_KEY_ROTATED: 'API key replaced',
  API_KEY_REVOKED: 'API key revoked',
  API_KEY_EXPIRED: 'API key expired',
  INVALID_API_KEY: 'Invalid API key',
  WEBHOOK_CREATED: 'Notification endpoint added',
  WEBHOOK_UPDATED: 'Notification endpoint changed',
  WEBHOOK_SECRET_REPLACED: 'Notification endpoint secret replaced',
  WEBHOOK_DELETED: 'Notification endpoint removed',
  INSUFFICIENT_PERMISSIONS: 'Key lacks permission',
  RATE_LIMIT_EXCEEDED: 'Too many requests',
  QUOTA_EXCEEDED: 'Monthly limit reached',
  INVALID_REQUEST: 'Invalid request',
  UNSUPPORTED_FILE_TYPE: 'File type not supported',
  FILE_TOO_LARGE: 'File too large',
  QR_NOT_FOUND: 'No QR code found',
  VERIFICATION_NOT_FOUND: 'Verification not found',
  WEBHOOK_NOT_FOUND: 'Notification endpoint not found',
  NOT_FOUND: 'Not found',
  IDEMPOTENCY_CONFLICT: 'Duplicate request',
  LIMIT_REACHED: 'Plan limit reached',
  SERVICE_MAINTENANCE: 'Maintenance',
  PROVIDER_UNAVAILABLE: 'Service unavailable',
  INTERNAL_SERVER_ERROR: 'Server error',
  ACCOUNT_SUSPENDED: 'Account suspended',
  API_ACCESS_SUSPENDED: 'Developer access suspended',
  DEVELOPER_NOT_VERIFIED: 'Developer identity not verified',
  VERIFICATION_FAILED: 'Verification failed',
  VERIFICATION_TIMEOUT: 'Verification timed out',
};

/** Words kept upper-case when they appear in a code. */
const ACRONYMS = new Set(['API', 'URL', 'QR', 'IP', 'PDF', 'HTTP', 'SMS', 'ID', 'AI', 'TLS']);
const WORDS: Record<string, string> = { ORG: 'organisation', ORGS: 'organisations', AUTH: 'sign-in', MFA: 'two-step verification' };

export function humanizeCode(code: string | null | undefined): string {
  if (!code) return '';
  const upper = code.toUpperCase();
  if (KNOWN[upper]) return KNOWN[upper];
  if (/^[a-z]+[A-Z]/.test(code)) return humanizeCode(code.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase());
  const m = /^HTTP_(\d{3})$/.exec(upper);
  if (m) return `Error ${m[1]}`;
  const words = code
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .split(/[_\s.:-]+/)
    .filter(Boolean)
    .map((w) => {
      const W = w.toUpperCase();
      if (ACRONYMS.has(W)) return W;
      if (WORDS[W]) return WORDS[W];
      return w.toLowerCase();
    });
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Display-time cleanup for text stored before the plain-language change
 * (older saved reports). Never alters stored data.
 */
export function cleanStoredText(text: string | null | undefined): string {
  if (!text) return '';
  if (/not configured on server/i.test(text)) return 'Not set up yet, so this check was skipped.';
  if (/GEMINI_API_KEY is not configured/i.test(text)) return 'The AI review is not set up, so this was assessed with our standard rules only.';
  if (/^AI evaluation skipped \(/.test(text)) return 'The AI review could not run this time. Check the destination yourself before continuing.';
  if (/^(Lookup|Feed) unavailable:|request failed:|API (returned|responded with) HTTP|Community feed returned HTTP/i.test(text)) {
    return 'This service could not be reached this time, so it was not checked.';
  }
  return text.replace(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g, 'a required setting').replace(/\s*\(HTTP \d{3}\)/g, '');
}
