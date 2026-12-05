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
import { secureHeaders } from 'hono/secure-headers';
import { assertRequiredConfig, config } from '../server/config.ts';
import { analyzeDocument } from '../server/documentAnalyzer.ts';
import { db, isDbConfigured } from '../server/db.ts';
import type { AuthUser } from '../server/neonAuth.ts';
import { data, isAdminUser, optionalAuth } from './dataRoutes.ts';
import { admin } from './adminRoutes.ts';
import { probeProviderHealth } from '../server/providerProbe.ts';
import { signReport, verifyReportSignature } from '../server/reportIntegrity.ts';
import { getProviderHealthStatus } from '../server/threatIntel.ts';
import { getSettings } from '../server/settings.ts';
import { analyzeUrl } from '../server/urlAnalyzer.ts';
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
});
app.use('*', async (c, next) => {
  if (configError && c.req.path !== '/api/health') {
    return c.json({ error: 'Service is not fully configured yet. Please try again later.' }, 503);
  }
  await next();
});

function clientIp(c: Context<AppEnv>): string {
  // On Workers, CF-Connecting-IP is set by Cloudflare and cannot be spoofed.
  return c.req.header('cf-connecting-ip') ?? 'unknown';
}

function limit(binding: 'ANALYSIS_LIMITER' | 'API_LIMITER', message?: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const limiter = c.env[binding];
    if (limiter) {
      const { success } = await limiter.limit({ key: clientIp(c) });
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

const bodyLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const len = Number(c.req.header('content-length') ?? 0);
  if (len > MAX_JSON_BYTES) return c.json({ error: 'Request body too large (max 16 MB).' }, 413);
  await next();
};

/** Identify PDF / PNG / JPEG by magic bytes. */
function sniffDocumentType(b: Buffer): 'application/pdf' | 'image/png' | 'image/jpeg' | null {
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

async function readJson<T>(c: Context<AppEnv>): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Issuer-backed confirmation. Only records from organisations ChekueIT has
 * verified count; a revocation by a verified issuer always wins over an active
 * record. Matches from unverified organisations are reported, never trusted.
 */
async function lookupAuthoritativeHash(sha256Hash: string): Promise<AuthoritativeMatchInfo> {
  if (!isDbConfigured()) return { matched: false };
  try {
    const sql = db();
    const rows = await sql`
      SELECT a.id, a.reference_number, a.issued_date, a.status, o.name AS org_name, o.verification_status
      FROM authoritative_records a JOIN organizations o ON o.id = a.org_id
      WHERE a.sha256_hash = ${sha256Hash}
      ORDER BY (o.verification_status = 'verified') DESC, (a.status = 'revoked') DESC, a.created_at ASC
      LIMIT 20`;
    const verified = rows.filter((r) => r.verification_status === 'verified');
    const unverifiedClaims = rows.length - verified.length;
    const r = verified[0];
    if (!r) return { matched: false, ...(unverifiedClaims ? { unverifiedIssuerClaims: unverifiedClaims } : {}) };
    return {
      matched: true,
      recordId: r.id,
      organizationName: r.org_name ?? undefined,
      issuerVerified: true,
      status: r.status === 'revoked' ? 'revoked' : 'active',
      referenceNumber: r.reference_number,
      issuedDate: r.issued_date,
      ...(unverifiedClaims ? { unverifiedIssuerClaims: unverifiedClaims } : {}),
    };
  } catch (err) {
    console.error('Authoritative hash lookup failed:', err);
    return { matched: false };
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
  return c.json({ neonAuthUrl: config.neonAuth.baseUrl ?? null, supportEmail: settings.support_email || null });
});

app.use('/data/*', apiLimit, bodyLimit);
app.route('/data', data);
app.use('/admin/*', apiLimit, bodyLimit);
app.route('/admin', admin);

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

/** Maintenance mode (DB setting): analysis is paused for everyone but admins. */
const maintenanceGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const settings = await getSettings();
  if (settings.maintenance_mode.enabled) {
    const u = c.get('authUser');
    const admin = !!u && u.emailVerified === true && (await isAdminUser(u.uid).catch(() => false));
    if (!admin) return c.json({ error: settings.maintenance_mode.message, code: 'maintenance' }, 503);
  }
  await next();
};

app.post('/analyze/url', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, async (c) => {
  try {
    const body = await readJson<{ url?: string; intendedPurpose?: string; expectedDomain?: string }>(c);
    if (!body?.url || typeof body.url !== 'string' || !body.url.trim()) {
      return c.json({ error: 'A valid URL or QR payload string is required.' }, 400);
    }
    if (body.url.length > 4096) {
      return c.json({ error: 'Payload exceeds maximum allowed length (4096 characters).' }, 400);
    }

    const settings = await getSettings();
    const report = await analyzeUrl({
      rawInput: body.url,
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
      intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.slice(0, 300) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
    });
    return c.json({ report: signReport(report) });
  } catch (err) {
    console.error('URL analysis failed:', err);
    return c.json({ error: 'Failed to analyze URL destination. Please try again.' }, 500);
  }
});

app.post('/analyze/document', analysisLimit, bodyLimit, optionalAuth, maintenanceGate, async (c) => {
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
    }>(c);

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

    // Images: analyse the hashed file itself, so the verdict is bound to the
    // fingerprint. PDFs cannot be rendered on Workers; their page images are
    // client-rendered and the report says so.
    const isImage = sniffed !== 'application/pdf';
    const pageImages = isImage
      ? [{ mimeType: sniffed, data: body.rawBase64 }]
      : body.pageImagesBase64
          .slice(0, 3)
          .filter((p) => p && typeof p.data === 'string')
          .map((p) => ({ mimeType: p.mimeType === 'image/png' ? 'image/png' : 'image/jpeg', data: p.data }));
    if (!pageImages.length) return c.json({ error: 'No document pages were provided for analysis.' }, 400);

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
      inputBinding: isImage ? 'exact_file' : 'client_rendered_pdf',
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
      extractedPdfText: typeof body.extractedPdfText === 'string' ? body.extractedPdfText : undefined,
      pageCount: Math.max(1, Number(body.pageCount) || 1),
      embeddedQrPayloads: Array.isArray(body.embeddedQrPayloads)
        ? body.embeddedQrPayloads.filter((p): p is string => typeof p === 'string').map((p) => p.slice(0, 4096))
        : [],
      claimedCategory: typeof body.claimedCategory === 'string' ? body.claimedCategory.slice(0, 100) : undefined,
      expectedIssuer: typeof body.expectedIssuer === 'string' ? body.expectedIssuer.slice(0, 140) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
      authoritativeMatch,
      duplicateMatch,
    });
    return c.json({ report: signReport(report) });
  } catch (err) {
    console.error('Document analysis failed:', err);
    return c.json({ error: 'Failed to analyze uploaded document. Please try again.' }, 500);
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

    const report = body.report;
    const isDocument = 'sha256Hash' in report;
    if ((type === 'document') !== isDocument) {
      return c.json({ error: 'Report payload does not match the declared verification type.' }, 400);
    }
    if (!isDbConfigured()) {
      return c.json({ error: 'Sharing is not configured on this deployment.' }, 503);
    }

    const shareId = `shr_${crypto.randomBytes(16).toString('hex')}`;
    const fallbackTitle = isDocument
      ? (report as DocumentAnalysisReport).fileName
      : (report as UrlAnalysisReport).destinationDomain || 'Verification Report';
    const subjectTitle = (
      typeof body.subjectTitle === 'string' && body.subjectTitle.trim() ? body.subjectTitle.trim() : fallbackTitle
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

// External Developer API endpoint authenticated via API key hash in Postgres
app.post('/v1/verify', analysisLimit, bodyLimit, async (c) => {
  try {
    const authz = c.req.header('authorization') ?? '';
    const apiKey = c.req.header('x-api-key') || (authz.startsWith('Bearer chk_') ? authz.slice(7).trim() : '');
    if (!apiKey || !apiKey.startsWith('chk_')) {
      return c.json({ error: 'Valid ChekueIT API key required (x-api-key or Bearer chk_...).' }, 401);
    }
    if (!isDbConfigured()) {
      return c.json({ error: 'Developer API is not configured on this deployment.' }, 503);
    }

    const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
    const sql = db();
    const [keyRow] = await sql`SELECT id FROM api_keys WHERE key_hash = ${keyHash} AND status = 'active' LIMIT 1`;
    if (!keyRow) return c.json({ error: 'API key is invalid or revoked.' }, 401);

    c.executionCtx.waitUntil(
      sql`UPDATE api_keys SET usage_count = usage_count + 1, last_used_at = now() WHERE id = ${keyRow.id}`
        .then(() => undefined)
        .catch((err: unknown) => console.error('API key usage update failed:', err))
    );

    const body = await readJson<{ url?: string; intendedPurpose?: string; expectedDomain?: string }>(c);
    if (!body?.url || typeof body.url !== 'string' || !body.url.trim()) {
      return c.json({ error: 'Request body must include "url" string.' }, 400);
    }
    if (body.url.length > 4096) {
      return c.json({ error: 'Payload exceeds maximum allowed length (4096 characters).' }, 400);
    }

    const report = signReport(
      await analyzeUrl({
        rawInput: body.url,
        intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.trim().slice(0, 300) : undefined,
        expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.trim().slice(0, 200) : undefined,
      })
    );

    return c.json({
      referenceId: report.referenceId,
      riskScore: report.riskScore,
      riskClassification: report.riskClassification,
      verificationStatus: report.verificationStatus,
      summary: report.summary,
      destinationDomain: report.destinationDomain,
      report,
    });
  } catch (err) {
    console.error('Developer API verification failed:', err);
    return c.json({ error: 'Verification service encountered an error.' }, 500);
  }
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return app.fetch(request, env, ctx);
    // Anything else that reaches the Worker falls back to static assets / SPA index.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
