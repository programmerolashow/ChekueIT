/**
 * ChekueIT on Cloudflare Workers.
 *
 * Static files (the Vite build) are served by Workers Static Assets with SPA
 * fallback; only /api/* reaches this code (run_worker_first in wrangler.jsonc).
 * Local dev: `npm run dev` runs this same Worker inside Vite via
 * @cloudflare/vite-plugin on http://localhost:3000.
 */
import crypto from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit as limitBody } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { assertRequiredConfig, config } from '../server/config.ts';
import { analyzeDocument } from '../server/documentAnalyzer.ts';
import { db, isDbConfigured } from '../server/db.ts';
import type { AuthUser } from '../server/neonAuth.ts';
import { account } from './accountRoutes.ts';
import { data, isAdminUser, optionalAuth, requireUser } from './dataRoutes.ts';
import { AiUnavailableError } from '../server/intel/ai.ts';
import { agreementsData, analyzeAndSave, inputFromUrl, parseAgreementRequest, type AgreementRequestBody } from './agreementRoutes.ts';
import { admin } from './adminRoutes.ts';
import { issuerData, orgRole } from './issuerRoutes.ts';
import { ERROR_STATUS, newRequestId } from '../server/apiPlatform.ts';
import { checkSignedCode, isSignedQrPayload, loadProfileForTest, recordDocumentCheck, type ActiveProfile } from '../server/issuer/engine.ts';
import { checkIdentity } from '../server/identity/checker.ts';
import { communityData, communityPublic } from './communityRoutes.ts';
import { assistantData, loadHistory, saveExchange } from './assistantRoutes.ts';
import { sentryTurn } from '../server/assistant/sentry.ts';
import { extensionAuth, extensionData, extensionPublic, requireGuard, requireGuardForQr, type ExtensionEnv } from './extensionRoutes.ts';
import { guardAccess } from '../server/browserGuard.ts';
import { loadVerifiedBrands } from '../server/identity/verifiedBrands.ts';
import { signsFromCodes } from '../server/pageSignals.ts';
import { orgData } from './orgRoutes.ts';
import { recordFeature } from '../server/feedbackEngagement.ts';
import { experienceData } from './experienceRoutes.ts';
import { complaintData } from './complaintRoutes.ts';
import { orgApplicationData } from './orgApplicationRoutes.ts';
import { developerData } from './developerRoutes.ts';
import { developerIdentityData, developerOauth } from './developerIdentityRoutes.ts';
import { issuersPublic } from './issuerPublicRoutes.ts';
import { securityData } from './securityRoutes.ts';
import { savedSecurityFor } from '../server/security/store.ts';
import { statusApp } from './statusRoutes.ts';
import { v1 } from './publicApi.ts';
import { runScheduledMaintenance } from './scheduled.ts';
import { recordAppError } from '../server/opsAlerts.ts';
import { billing, billingWebhooks } from './billingRoutes.ts';
import { veryfiWebhooks } from './veryfiRoutes.ts';
import { resendWebhooks } from './resendRoutes.ts';
import { hideSecrets } from '../server/qrPayload.ts';
import { accountContext } from '../server/language.ts';
import { planLimits, planRow } from '../server/billing/service.ts';
import { probeProviderHealth } from '../server/providerProbe.ts';
import { signReport, verifyReportSignature } from '../server/reportIntegrity.ts';
import { bareUrl } from '../shared/browserGuard.ts';
import { redactForSharing, redactText } from '../shared/destination.ts';
import { getProviderHealthStatus } from '../server/threatIntel.ts';
import { marketFor } from '../server/billing/pricing.ts';
import { getSettings } from '../server/settings.ts';
import { analyzeUrl } from '../server/urlAnalyzer.ts';
import { meterCheck, meterSentry, refundCheck, sentryUsageFor, settleCheck, type CheckKind, type Reservation } from '../server/usage.ts';
import { canReadExactPdf, lookupAuthoritativeHash, sniffDocumentType } from '../server/documentPipeline.ts';
import { decodeQrImage } from '../server/qrDecode.ts';
import type {
  AuthoritativeMatchInfo,
  DocumentAnalysisReport,
  UrlAnalysisReport,
  VerificationType,
} from '../types/security.ts';

export interface Env {
  ASSETS: Fetcher;
  /** 35 requests / 60 s per client IP (analysis, share, developer API). */
  ANALYSIS_LIMITER: RateLimit;
  /** 120 requests / 60 s per client IP (health, config, providers). */
  API_LIMITER: RateLimit;
  /** 1,000 requests / 60 s per client IP (developer API; each key also has its plan's limit). */
  DEVELOPER_API_LIMITER: RateLimit;
  /** 20 requests / 60 s per client IP with a key that does not exist (see publicApi.ts). */
  WRONG_KEY_LIMITER: RateLimit;
}

type AppEnv = { Bindings: Env; Variables: { authUser?: AuthUser } };

// Never throw at module scope: a missing secret would make `wrangler deploy`
// fail validation. Instead the API answers 503 (health stays up) until fixed.
const configError: string | null = (() => {
  try {
    assertRequiredConfig();
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[config]', msg);
    return msg;
  }
})();

// 10 MB file (base64 ≈ 13.4 MB) + up to 3 rendered page images.
const MAX_JSON_BYTES = 20 * 1024 * 1024;

const app = new Hono<AppEnv>().basePath('/api');

// Paddle's checkout opens bank and PayPal windows and has to see which site it is on.
app.use('/billing/paddle/pay', async (c, next) => {
  await next();
  c.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});
app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: undefined,
    crossOriginEmbedderPolicy: false,
    xFrameOptions: 'SAMEORIGIN',
  })
);
app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex'); // data for pages, never a search result itself
});
app.use('*', async (c, next) => {
  if (configError && c.req.path !== '/api/health') {
    if (c.req.path.startsWith('/api/v1')) return apiRefusal(c, 'SERVICE_MAINTENANCE', 'The service is not available right now. Try again later.');
    return c.json({ error: 'Service is not fully configured yet. Please try again later.' }, 503);
  }
  await next();
});

function clientIp(c: Context<AppEnv>): string {
  // On Workers, CF-Connecting-IP is set by Cloudflare and cannot be spoofed.
  return c.req.header('cf-connecting-ip') ?? 'unknown';
}

/** Refusals before the developer API is reached, in the same shape as its own errors. */
function apiRefusal(c: Context<AppEnv>, code: 'RATE_LIMIT_EXCEEDED' | 'FILE_TOO_LARGE' | 'SERVICE_MAINTENANCE', message: string) {
  const id = newRequestId();
  c.header('X-Request-Id', id);
  return c.json({ success: false, error: { code, message }, meta: { request_id: id, timestamp: new Date().toISOString(), environment: null } }, ERROR_STATUS[code]);
}

function limit(binding: 'ANALYSIS_LIMITER' | 'API_LIMITER' | 'DEVELOPER_API_LIMITER', message?: string, refuse?: typeof apiRefusal): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const limiter = c.env[binding];
    if (limiter) {
      const { success } = await limiter.limit({ key: clientIp(c) });
      if (!success && refuse) {
        c.header('Retry-After', '60');
        return refuse(c, 'RATE_LIMIT_EXCEEDED', 'Too many requests from this address. Wait a minute and try again.');
      }
      if (!success) {
        return c.json(
          { error: message ?? 'Too many requests, please try again later.' },
          429,
          { 'Retry-After': '60' }
        );
      }
    }
    await next();
  };
}

const analysisLimit = limit(
  'ANALYSIS_LIMITER',
  'Rate limit exceeded. Please wait a minute before submitting additional security scans.'
);
const apiLimit = limit('API_LIMITER');

// Also counts bodies sent without a content-length.
const bodyLimit: MiddlewareHandler<AppEnv> = limitBody({
  maxSize: MAX_JSON_BYTES,
  onError: (c) => c.json({ error: 'Request body too large (max 20 MB).' }, 413),
});

async function readJson<T>(c: Context<AppEnv>): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return null;
  }
}

async function checkDuplicateDocumentHash(
  sha256Hash: string,
  currentUid?: string
): Promise<{ detected: boolean; details: string }> {
  if (!currentUid) {
    return { detected: false, details: 'Sign in to compare against historical document submissions.' };
  }
  if (!isDbConfigured()) {
    return { detected: false, details: 'Duplicate check skipped due to unavailable history index.' };
  }
  try {
    const sql = db();
    const matches = await sql`
      SELECT id, reference_id FROM verifications
      WHERE owner_id = ${currentUid} AND type = 'document' AND sha256_hash = ${sha256Hash}
      ORDER BY created_at DESC LIMIT 3`;

    if (matches.length > 0) {
      const refIds = matches.map((m) => (m.reference_id as string) || (m.id as string));
      return {
        detected: true,
        details: `Identical SHA-256 fingerprint previously analyzed under report(s): ${refIds.join(', ')}.`,
      };
    }
    return { detected: false, details: 'No prior duplicate file fingerprint found in your verification history.' };
  } catch (err) {
    console.error('Duplicate hash check failed:', err);
    return { detected: false, details: 'Duplicate check skipped due to unavailable history index.' };
  }
}

/** Maintenance mode (DB setting): analysis is paused for everyone but admins. */
const maintenanceGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const signedIn = c.get('authUser');
  if (signedIn && isDbConfigured()) {
    // A sign-in token outlives a suspension by up to 15 minutes, so the account is asked too.
    const [account] = await db()`SELECT status FROM app_users WHERE id = ${signedIn.uid}`.catch(() => []);
    if (account?.status === 'suspended') return c.json({ error: 'This account is suspended. Contact support if you believe this is a mistake.', code: 'account_suspended' }, 403);
  }
  const settings = await getSettings();
  if (settings.maintenance_mode.enabled) {
    const u = c.get('authUser');
    const admin = !!u && u.emailVerified === true && (await isAdminUser(u.uid).catch(() => false));
    if (!admin) return c.json({ error: settings.maintenance_mode.message, code: 'maintenance' }, 503);
  }
  await next();
};

// ─── Routes ─────────────────────────────────────────────────────────────────

app.get('/health', apiLimit, (c) =>
  c.json({
    status: 'ok',
    service: 'ChekueIT Security Platform',
    runtime: 'cloudflare-workers',
    timestamp: new Date().toISOString(),
    // Which variables are missing is logged server-side only (see configError).
    configured: !configError,
    database: { configured: isDbConfigured() },
  })
);

// Public auth config, served at runtime so one build serves every environment.
// The Neon Auth URL is public by design; nothing secret is exposed here.
app.get('/public-config', apiLimit, async (c) => {
  c.header('Cache-Control', 'public, max-age=300');
  const settings = await getSettings();
  return c.json({ neonAuthUrl: config.neonAuth.baseUrl ?? null, supportEmail: settings.support_email || null, googlePhone: settings.google_phone_enabled });
});

// Public price list for the landing page: active plans only, the same rows
// checkout charges from. Read-only, cached, no account data.
app.get('/public-plans', apiLimit, async (c) => {
  if (!isDbConfigured()) return c.json({ plans: [], vatPercent: null, market: null });
  const [rows, settings, market] = await Promise.all([
    // ?country=KE is the person's own choice on the page. Never guessed from their address.
    db()`SELECT * FROM api_plans WHERE active ORDER BY audience, sort_order, price_monthly_kobo`,
    getSettings(),
    marketFor(c.req.query('country')),
  ]);
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({
    vatPercent: settings.vat_percent,
    market: { country: market.country, currency: market.currency, payCurrency: market.chargeCurrency },
    plans: rows.map(planRow).map((p) => ({
      id: p.id,
      audience: p.audience,
      name: p.name,
      description: p.description,
      isFree: p.isDefault,
      priceMonthlyKobo: p.priceMonthlyKobo,
      priceYearlyKobo: p.priceYearlyKobo,
      local: market.priceOf(p),
      ...planLimits(p),
      maxUploadMb: Number(rows.find((r) => r.id === p.id)?.max_upload_mb),
    })),
  });
});

app.use('/data/*', apiLimit, bodyLimit);
// Registered before /data so these handlers answer /data/agreements/*.
app.route('/data/agreements', agreementsData);
app.route('/data/issuer', issuerData);
// Public issuer pages; the check itself has the lower limit, against guessing references.
app.use('/issuers/*', apiLimit, bodyLimit);
app.use('/issuers/:id/check', analysisLimit);
app.route('/issuers', issuersPublic);
app.route('/data/experience', experienceData);
app.route('/data/organization-application', orgApplicationData);
app.route('/data/complaints', complaintData);
app.route('/data/org', orgData);
app.route('/data/developer/identity', developerIdentityData);
app.route('/data/developer', developerData);
// GitHub and GitLab send the browser back here; no session token, see the file.
app.use('/developer/oauth/*', analysisLimit);
app.route('/developer/oauth', developerOauth);
app.route('/data/community', communityData);
app.use('/data/security/wifi', analysisLimit, optionalAuth, maintenanceGate);
app.use('/data/security/device', analysisLimit, optionalAuth, maintenanceGate);
app.route('/data/security', securityData);
app.route('/data/assistant', assistantData);
app.route('/data/extension', extensionData);
app.route('/data', account);
app.route('/data', data);
app.use('/community/*', apiLimit);
app.route('/community', communityPublic);
for (const p of ['link/*', 'me', 'session', 'blocklist', 'scan', 'history', 'sentry/conversations', 'sentry/conversations/*']) app.use(`/extension/${p}`, apiLimit, bodyLimit);
app.route('/extension', extensionPublic);
app.use('/status', apiLimit);
app.route('/status', statusApp);
app.use('/admin/*', apiLimit, bodyLimit);
app.route('/admin', admin);
app.use('/billing/*', apiLimit, bodyLimit);
app.route('/billing', billing);
// Payment webhooks: authenticated by signature or secret hash, not by session.
app.use('/webhooks/flutterwave', apiLimit);
app.route('/webhooks', billingWebhooks);
// Veryfi webhook: authenticated by its own HMAC signature.
app.use('/webhooks/veryfi', apiLimit);
app.route('/webhooks', veryfiWebhooks);
// Resend webhook: authenticated by its Svix signature.
app.use('/webhooks/resend', apiLimit);
app.route('/webhooks', resendWebhooks);

app.get('/providers', apiLimit, optionalAuth, async (c) => {
  if (c.req.query('probe') !== '1') return c.json({ providers: getProviderHealthStatus() });
  // Live probes spend paid provider quota (Gemini, VirusTotal): admins only.
  const u = c.get('authUser');
  const isAdmin = !!u && u.emailVerified === true && (await isAdminUser(u.uid).catch(() => false));
  if (!isAdmin) return c.json({ providers: getProviderHealthStatus(), probed: false });
  try {
    return c.json({ providers: await probeProviderHealth(c.req.query('refresh') === '1') });
  } catch (err) {
    console.error('Provider probe failed:', err);
    return c.json({ providers: getProviderHealthStatus() });
  }
});

/**
 * Usage limits for in-app checks (plan monthly limit, guest daily limit).
 * Runs after input validation so a rejected request never uses a check.
 */
async function meter(c: Context<AppEnv>, kind: CheckKind): Promise<{ blocked: Response | null; reservation: Reservation | null; message?: string }> {
  const u = c.get('authUser');
  try {
    const isAdmin = !!u && u.emailVerified === true && (await isAdminUser(u.uid).catch(() => false));
    const r = await meterCheck({
      uid: u?.uid ?? null,
      isAdmin,
      ip: clientIp(c),
      secret: process.env.REPORT_SIGNING_SECRET || 'chekueit-dev-guest-salt',
      kind,
    });
    if (r.ok === true) return { blocked: null, reservation: r.reservation };
    return {
      blocked: c.json({ error: r.message, code: 'quota_exceeded', scope: r.scope, limit: r.limit, used: r.used, resetsAtIso: r.resetsAtIso, retryAfterSeconds: r.retryAfterSeconds }, 429),
      reservation: null,
      message: r.message,
    };
  } catch (err) {
    // Metering must not take analysis down with it: log and let the check run.
    console.error('[usage] metering failed, allowing check:', err);
    void recordAppError(); // administrators hear about it when it keeps happening
    return { blocked: null, reservation: null };
  }
}

const analyzeUrlRoute = async (c: Context<AppEnv>) => {
  let reservation: Reservation | null = null;
  try {
    const body = await readJson<{ url?: string; intendedPurpose?: string; expectedDomain?: string; source?: string }>(c);
    if (!body?.url || typeof body.url !== 'string' || !body.url.trim()) {
      return c.json({ error: 'A valid URL or QR payload string is required.' }, 400);
    }
    if (body.url.length > 4096) {
      return c.json({ error: 'Payload exceeds maximum allowed length (4096 characters).' }, 400);
    }

    const metered = await meter(c, body.source === 'qr' ? 'qr' : 'url');
    if (metered.blocked) return metered.blocked;
    reservation = metered.reservation;

    const settings = await getSettings();
    const report = await analyzeUrl({
      rawInput: body.url,
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
      intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.slice(0, 300) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
    });
    const signed = signReport(report);
    await settleCheck(reservation).catch((e) => console.error('[usage] settle failed:', e));
    return c.json({ report: signed });
  } catch (err) {
    await refundCheck(reservation).catch((e) => console.error('[usage] refund failed:', e));
    console.error('URL analysis failed:', err);
    return c.json({ error: 'Failed to analyze URL destination. Please try again.' }, 500);
  }
};
app.post('/analyze/url', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, analyzeUrlRoute);

// Digital identity & impersonation check. Metered as a link check: it runs the
// same threat feeds and registry lookups. Deterministic evidence only; no AI.
app.post('/analyze/identity', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, async (c) => {
  let reservation: Reservation | null = null;
  try {
    const body = await readJson<{ website?: unknown; email?: unknown; displayName?: unknown; claimedOrganization?: unknown; message?: unknown }>(c);
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
    const input = {
      website: str(body?.website, 300),
      email: str(body?.email, 300),
      displayName: str(body?.displayName, 120),
      claimedOrganization: str(body?.claimedOrganization, 120),
      message: str(body?.message, 4000),
    };
    if (!input.website && !input.email && !input.message) {
      return c.json({ error: 'Enter a website, an email address or a message to check.' }, 400);
    }
    const metered = await meter(c, 'url');
    if (metered.blocked) return metered.blocked;
    reservation = metered.reservation;
    const settings = await getSettings();
    const report = await checkIdentity({ ...input, disabledProviders: settings.providers_disabled });
    await settleCheck(reservation).catch((e) => console.error('[usage] settle failed:', e));
    const u = c.get('authUser');
    if (u?.emailVerified) await recordFeature(u.uid, 'identity_check').catch((e) => console.error('[feedback] could not note usage:', e));
    return c.json({ report });
  } catch (err) {
    await refundCheck(reservation).catch((e) => console.error('[usage] refund failed:', e));
    console.error('Identity check failed:', err);
    return c.json({ error: 'The identity check failed. Please try again.' }, 500);
  }
});

// Sentry, the ChekueIT Assistant. One chat turn: Sentry decides which existing
// check to run (link/QR, identity, message), runs it through the same services
// and quota as the check pages (each check is metered), and explains the result.
// Signed-in users' conversations are stored; guests send their recent history.
const sentryRoute = async (c: Context<AppEnv>) => {
  const body = await readJson<{ message?: unknown; qrPayload?: unknown; conversationId?: unknown; history?: unknown; page?: { url?: unknown; title?: unknown; signs?: unknown; brand?: unknown } }>(c);
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  const qrPayload = typeof body?.qrPayload === 'string' && body.qrPayload.trim() ? hideSecrets(body.qrPayload.trim().slice(0, 4096)) : undefined;
  if (!message && !qrPayload) return c.json({ error: 'Type a message, or attach a QR code image.' }, 400);
  if (message.length > 4000) return c.json({ error: 'That message is too long. Keep it under 4,000 characters.' }, 400);

  // Browser Guard: the open page, only when the person chose to share it. Query values never get this far.
  const pageUrl = typeof body?.page?.url === 'string' ? bareUrl(body.page.url) : null;
  const page: { url: string; title: string; signs?: string[] } | undefined = pageUrl ? { url: pageUrl, title: typeof body?.page?.title === 'string' ? body.page.title.replace(/\s+/g, ' ').trim().slice(0, 200) : '' } : undefined;

  const u = c.get('authUser');
  // What the extension found on the page is part of full protection. It comes as codes, never as text from the page.
  if (page && u && body?.page?.signs && (c as unknown as Context<ExtensionEnv>).get('extDevice') && (await guardAccess(u.uid)).allowed) page.signs = signsFromCodes(body.page.signs, body.page.brand, await loadVerifiedBrands().catch(() => []));
  // Each message uses AI, so it needs an account to count against.
  if (!u) return c.json({ error: 'Sign in to chat with Sentry. It is free.', code: 'sign_in_required' }, 401);
  const persist = u.emailVerified === true;
  let conversationId = typeof body?.conversationId === 'string' ? body.conversationId : null;
  let history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  if (persist && conversationId) {
    const h = await loadHistory(u!.uid, conversationId).catch(() => null);
    if (!h) return c.json({ error: 'Conversation not found.' }, 404);
    history = h;
  } else if (Array.isArray(body?.history)) {
    conversationId = null;
    history = (body!.history as unknown[])
      .filter((m): m is { role: 'user' | 'assistant'; content: string } =>
        !!m && typeof m === 'object' && ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'assistant') && typeof (m as { content?: unknown }).content === 'string')
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));
  }

  const settings = await getSettings();
  const isAdmin = u.emailVerified === true && (await isAdminUser(u.uid).catch(() => false));
  // From the account, not the request, so a message or page cannot change it.
  const { language, country } = await accountContext(u.uid).catch(() => ({ language: 'en', country: null }));
  const seat = await meterSentry(u.uid, isAdmin);
  if (seat.ok === false) return c.json({ error: seat.message, code: 'quota_exceeded', scope: seat.scope, limit: seat.limit, used: seat.used, resetsAtIso: seat.resetsAtIso }, 429);
  let quota: Response | null = null;
  let quotaMessage = '';
  // Each check Sentry runs is metered exactly like the check pages.
  const metered = async <T,>(kind: 'url' | 'qr', run: () => Promise<T>): Promise<T> => {
    const m = await meter(c, kind);
    if (m.blocked) {
      quota = m.blocked;
      quotaMessage = m.message ?? 'You have reached your check limit.';
      throw new Error(quotaMessage);
    }
    try {
      const out = await run();
      await settleCheck(m.reservation).catch((e) => console.error('[usage] settle failed:', e));
      return out;
    } catch (e) {
      await refundCheck(m.reservation).catch((er) => console.error('[usage] refund failed:', er));
      throw e;
    }
  };

  try {
    const turn = await sentryTurn({
      language,
      country,
      message: message || 'Check this QR code.',
      qrPayload,
      page,
      history,
      tools: {
        checkLink: (target) =>
          metered(qrPayload && target === qrPayload ? 'qr' : 'url', async () =>
            signReport(await analyzeUrl({ rawInput: target.slice(0, 4096), quick: true, minProvidersForSafe: settings.intel_min_providers_for_safe, disabledProviders: settings.providers_disabled }))),
        // Reads saved results only, so it is not metered.
        ...(persist ? { mySecurity: () => savedSecurityFor(u!.uid) } : {}),
        checkIdentity: (input) =>
          metered('url', () => checkIdentity({ ...input, message: input.message?.slice(0, 4000), disabledProviders: settings.providers_disabled })),
      },
    });
    if (quota && !turn.toolResults.some((r) => r.ok)) {
      // Keep Sentry's explanation, but tell the client the limit was hit.
      turn.reply = `I could not run the check. ${quotaMessage}`;
    }
    if (persist) {
      conversationId = await saveExchange({
        userId: u!.uid,
        conversationId,
        userText: `${message || `QR code: ${qrPayload!.slice(0, 200)}`}${page ? `\n\n(About the open page: ${page.url})` : ''}`,
        reply: turn.reply,
        toolResults: turn.toolResults,
      }).catch((e) => {
        console.error('[sentry] could not save conversation:', e);
        return conversationId;
      });
    }
    // When the AI is down the person gets a standard reply, so the message is given back.
    await (turn.usedAi ? settleCheck(seat.reservation) : refundCheck(seat.reservation)).catch((e) => console.error('[usage] settle failed:', e));
    const messages = await sentryUsageFor(u.uid, isAdmin).catch(() => null);
    return c.json({ ...turn, conversationId: persist ? conversationId : null, quotaReached: !!quota, messages });
  } catch (err) {
    await refundCheck(seat.reservation).catch((e) => console.error('[usage] refund failed:', e));
    console.error('[sentry] turn failed:', err);
    return c.json({ error: 'Sentry could not answer just now. Please try again.' }, 500);
  }
};
app.post('/assistant/message', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, sentryRoute);

// Issuer-signed QR codes (CHKV1:<JWS>). Pure signature check against keys of
// ChekueIT-verified issuers: no AI, no network fetch, so it answers instantly
// and is not metered. The QR panel uses it before any URL analysis.
const issuerCodeRoute = async (c: Context<AppEnv>) => {
  const body = await readJson<{ payload?: string }>(c);
  const payload = typeof body?.payload === 'string' ? body.payload.trim().slice(0, 4096) : '';
  if (!isSignedQrPayload(payload)) return c.json({ error: 'This is not a ChekueIT issuer verification code.' }, 400);
  const t0 = Date.now();
  const { token, profileName } = await checkSignedCode(payload, 'qr');
  return c.json({
    result: {
      status: token.status,
      kid: token.kid ?? null,
      organizationName: ['valid', 'invalid', 'revoked_key', 'revoked_document'].includes(token.status) ? token.organizationName ?? null : null,
      claims: token.status === 'valid' || token.status === 'revoked_document' ? token.claims ?? {} : null,
      profileName,
      checkedMs: Date.now() - t0,
    },
  });
};
app.post('/analyze/issuer-code', analysisLimit, optionalAuth, maintenanceGate, issuerCodeRoute);

const analyzeDocumentRoute = async (c: Context<AppEnv>) => {
  let reservation: Reservation | null = null;
  try {
    const body = await readJson<{
      fileName?: string;
      mimeType?: string;
      fileSizeBytes?: number;
      rawBase64?: string;
      pageImagesBase64?: Array<{ mimeType: string; data: string }>;
      extractedPdfText?: string;
      pageCount?: number;
      embeddedQrPayloads?: string[];
      claimedCategory?: string;
      expectedIssuer?: string;
      expectedDomain?: string;
      /** An organisation testing its own draft issuer profile against a sample. */
      issuerTestProfileId?: string;
      issuerTestOrgId?: string;
    }>(c);

    let issuerTestProfile: ActiveProfile | null = null;
    if (body?.issuerTestProfileId) {
      const authUser = c.get('authUser');
      if (!authUser) return c.json({ error: 'Sign in to test issuer profiles.' }, 401);
      const orgId = String(body.issuerTestOrgId ?? '');
      const access = await orgRole(orgId, { uid: authUser.uid, isAdmin: false } as Parameters<typeof orgRole>[1]);
      if (access.role !== 'owner' && access.role !== 'analyst') return c.json({ error: 'Only the owner or an analyst can test this profile.' }, 403);
      issuerTestProfile = await loadProfileForTest(String(body.issuerTestProfileId).slice(0, 64), orgId);
      if (!issuerTestProfile) return c.json({ error: 'Profile not found.' }, 404);
    }

    if (!body?.fileName || !body.mimeType || typeof body.rawBase64 !== 'string' || !Array.isArray(body.pageImagesBase64)) {
      return c.json({ error: 'Missing required document payload fields (the original file is required).' }, 400);
    }

    // Validate the ACTUAL bytes, never the client's declared size or type.
    const settings = await getSettings();
    const fileBytes = Buffer.from(body.rawBase64, 'base64');
    const maxBytes = settings.upload_max_mb * 1024 * 1024;
    if (fileBytes.length === 0) return c.json({ error: 'The uploaded file is empty.' }, 400);
    if (fileBytes.length > maxBytes) {
      return c.json({ error: `This file is too large to analyse. The limit is ${settings.upload_max_mb} MB.` }, 413);
    }
    const sniffed = sniffDocumentType(fileBytes);
    if (!sniffed || sniffed !== body.mimeType) {
      return c.json({ error: 'The file contents do not match a supported PDF, PNG or JPEG document.' }, 400);
    }
    const sha256Hash = crypto.createHash('sha256').update(fileBytes).digest('hex');

    // Analyse the hashed file itself, so the verdict is bound to the fingerprint.
    // Only a PDF the AI cannot open is read from the pages the browser drew, and
    // the report says so.
    const isImage = sniffed !== 'application/pdf';
    const exact = isImage || canReadExactPdf(fileBytes);
    const drawnPages = isImage
      ? []
      : body.pageImagesBase64
          .slice(0, 3)
          .filter((p) => p && typeof p.data === 'string')
          .map((p) => ({ mimeType: p.mimeType === 'image/png' ? 'image/png' : 'image/jpeg', data: p.data }));
    const pageImages = exact ? [{ mimeType: sniffed, data: body.rawBase64 }] : drawnPages;
    if (!pageImages.length) return c.json({ error: 'No document pages were provided for analysis.' }, 400);

    // Read again here, so leaving a harmful QR code out of the request does not hide it.
    const qrInFile: string[] = [];
    if (sniffed !== 'application/pdf') {
      try {
        const payload = decodeQrImage(fileBytes, sniffed);
        if (payload) qrInFile.push(payload.slice(0, 4096));
      } catch {
        // Too large to decode here: the codes the browser found are still checked.
      }
    }

    const metered = await meter(c, 'document');
    if (metered.blocked) return metered.blocked;
    reservation = metered.reservation;

    const [authoritativeMatch, duplicateMatch] = await Promise.all([
      lookupAuthoritativeHash(sha256Hash),
      checkDuplicateDocumentHash(sha256Hash, c.get('authUser')?.uid),
    ]);

    const report = await analyzeDocument({
      fileName: String(body.fileName).slice(0, 200),
      mimeType: sniffed,
      fileSizeBytes: fileBytes.length,
      rawBase64: body.rawBase64,
      pageImagesBase64: pageImages,
      fallbackPageImages: exact ? drawnPages : undefined,
      inputBinding: exact ? 'exact_file' : 'client_rendered_pdf',
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
      extractedPdfText: typeof body.extractedPdfText === 'string' ? body.extractedPdfText : undefined,
      pageCount: Math.max(1, Number(body.pageCount) || 1),
      embeddedQrPayloads: [...qrInFile, ...(Array.isArray(body.embeddedQrPayloads) ? body.embeddedQrPayloads.filter((p): p is string => typeof p === 'string').map((p) => p.slice(0, 4096)) : [])],
      claimedCategory: typeof body.claimedCategory === 'string' ? body.claimedCategory.slice(0, 100) : undefined,
      expectedIssuer: typeof body.expectedIssuer === 'string' ? body.expectedIssuer.slice(0, 140) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
      authoritativeMatch,
      duplicateMatch,
      issuerTestProfile,
      documentIntelligence: settings.document_intelligence_enabled,
    });
    await recordDocumentCheck(report.issuerVerification, authoritativeMatch, issuerTestProfile ? 'test' : 'app');
    const signed = signReport(report);
    await settleCheck(reservation).catch((e) => console.error('[usage] settle failed:', e));
    return c.json({ report: signed });
  } catch (err) {
    await refundCheck(reservation).catch((e) => console.error('[usage] refund failed:', e));
    if (err instanceof AiUnavailableError) return c.json({ error: err.message, code: 'ai_unavailable' }, 503);
    console.error('Document analysis failed:', err);
    return c.json({ error: 'Failed to analyze uploaded document. Please try again.' }, 500);
  }
};
app.post('/analyze/document', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, analyzeDocumentRoute);

// ChekueIT Browser Guard: the same checks, metered as the connected account. The plan is
// looked up on every request. Automatic website checks are POST /api/extension/scan.
type Guards = [MiddlewareHandler<AppEnv>, MiddlewareHandler<AppEnv>];
const guard = [extensionAuth, requireGuard] as unknown as Guards;
const guardForQr = [extensionAuth, requireGuardForQr] as unknown as Guards;
app.post('/extension/check', analysisLimit, bodyLimit, ...guardForQr, maintenanceGate, analyzeUrlRoute);
app.post('/extension/document', analysisLimit, bodyLimit, ...guard, maintenanceGate, analyzeDocumentRoute);
app.post('/extension/issuer-code', analysisLimit, bodyLimit, ...guard, maintenanceGate, issuerCodeRoute);
app.post('/extension/sentry/message', analysisLimit, bodyLimit, guard[0], maintenanceGate, sentryRoute);

// Agreement Intelligence: signed-in accounts only (reports are saved to the
// owner's history). Validation runs before metering; a failed fetch or
// analysis gives the check back.
app.post('/analyze/agreement', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, requireUser, async (c) => {
  let reservation: Reservation | null = null;
  try {
    const parsed = parseAgreementRequest(await readJson<AgreementRequestBody>(c));
    if (parsed.ok === false) return c.json({ error: parsed.error }, parsed.status);

    const metered = await meter(c, 'agreement');
    if (metered.blocked) return metered.blocked;
    reservation = metered.reservation;

    let input;
    if (parsed.kind === 'url') {
      const fetched = await inputFromUrl(parsed.url, parsed.documentType);
      if (fetched.ok === false) {
        await refundCheck(reservation).catch((e) => console.error('[usage] refund failed:', e));
        reservation = null;
        return c.json({ error: fetched.error, code: 'url_unavailable' }, 422);
      }
      input = fetched.input;
    } else {
      input = parsed.input;
    }

    const uid = c.get('authUser')!.uid;
    const analysis = await analyzeAndSave(uid, input);
    await settleCheck(reservation).catch((e) => console.error('[usage] settle failed:', e));
    return c.json({ analysis });
  } catch (err) {
    await refundCheck(reservation).catch((e) => console.error('[usage] refund failed:', e));
    // Never log document content: only the error message.
    console.error('Agreement analysis failed:', err instanceof Error ? err.message : 'unknown error');
    if (err instanceof AiUnavailableError) return c.json({ error: err.message, code: 'ai_unavailable' }, 503);
    return c.json({ error: 'The agreement could not be analysed right now. Please try again in a moment.' }, 500);
  }
});

// Public share links: only server-signed reports may be published, and every
// displayed field is derived from the verified payload, never from the client.
app.post('/share', analysisLimit, bodyLimit, async (c) => {
  try {
    const body = await readJson<{
      type?: string;
      subjectTitle?: string;
      report?: (UrlAnalysisReport | DocumentAnalysisReport) & { serverSignature?: string };
    }>(c);
    const type = body?.type as VerificationType;
    if (!body || !['document', 'qr', 'url'].includes(type) || !body.report || typeof body.report !== 'object') {
      return c.json({ error: 'A verification type and report payload are required.' }, 400);
    }
    if (!verifyReportSignature(body.report)) {
      return c.json(
        {
          error:
            'This report cannot be shared because its integrity signature is missing or invalid. Re-run the verification to generate a shareable report.',
        },
        422
      );
    }

    // Shared pages are public: hide query values, tokens and passwords inside links, then sign that copy.
    const report = signReport(redactForSharing(body.report));
    const isDocument = 'sha256Hash' in report;
    if ((type === 'document') !== isDocument) {
      return c.json({ error: 'Report payload does not match the declared verification type.' }, 400);
    }
    if (!isDbConfigured()) {
      return c.json({ error: 'Sharing is not configured on this deployment.' }, 503);
    }

    const shareId = `shr_${crypto.randomBytes(16).toString('hex')}`;
    // From the signed report, so nobody can put their own words on a ChekueIT page.
    const subjectTitle = redactText(
      (isDocument ? (report as DocumentAnalysisReport).fileName : (report as UrlAnalysisReport).destinationDomain) || 'Verification Report'
    ).slice(0, 240);

    const sql = db();
    await sql`
      INSERT INTO shared_reports (id, reference_id, type, subject_title, risk_score, risk_classification,
        verification_status, summary, report_payload, original_created_at, integrity)
      VALUES (${shareId}, ${report.referenceId.slice(0, 64)}, ${type}, ${subjectTitle}, ${report.riskScore},
        ${report.riskClassification}, ${report.verificationStatus}, ${report.summary.slice(0, 2000)},
        ${JSON.stringify(report)}::jsonb, ${report.timestamp}, 'server_signed')`;

    return c.json({ shareId });
  } catch (err) {
    console.error('Share link creation failed:', err);
    return c.json({ error: 'Unable to create share link.' }, 500);
  }
});

// Public developer API v1 (API-key auth, usage logging, quotas). Per-IP
// ceiling is above every plan; wrong keys have their own strict one, and
// per-key limits come from the plan.
app.use('/v1/*', limit('DEVELOPER_API_LIMITER', undefined, apiRefusal), limitBody({ maxSize: MAX_JSON_BYTES, onError: (c) => apiRefusal(c as Context<AppEnv>, 'FILE_TOO_LARGE', 'The request body is larger than 20 MB.') }));
app.route('/v1', v1);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

/** Proves to Google Search Console that this site is ours. Keep it: removing it ends the access. Also in wrangler.jsonc. */
const GOOGLE_FILE = '/google615ea8b499d49892.html';

/** Runs the API and counts server errors, so administrators hear when they rise (503 means switched off or busy, on purpose). */
async function answer(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const res = await app.fetch(request, env, ctx);
  if (res.status >= 500 && res.status !== 503) ctx.waitUntil(recordAppError());
  return res;
}

export default {
  scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runScheduledMaintenance());
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === GOOGLE_FILE) return new Response(`google-site-verification: ${GOOGLE_FILE.slice(1)}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    // /api/v1/ and /api/v1 are the same API index.
    if (pathname === '/api/v1/') {
      url.pathname = '/api/v1';
      return answer(new Request(url, request), env, ctx);
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) return answer(request, env, ctx);
    // Anything else that reaches the Worker falls back to static assets / SPA index.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
