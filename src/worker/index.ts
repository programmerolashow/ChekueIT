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
import { verifyFirebaseIdToken, type FirebaseUser } from '../server/firebaseAuth.ts';
import { getDocument, isFirestoreConfigured, runQuery, setDocument, transformDocument } from '../server/firestore.ts';
import { probeProviderHealth } from '../server/providerProbe.ts';
import { signReport, verifyReportSignature } from '../server/reportIntegrity.ts';
import { getProviderHealthStatus } from '../server/threatIntel.ts';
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

type AppEnv = { Bindings: Env; Variables: { authUser?: FirebaseUser } };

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

const MAX_JSON_BYTES = 16 * 1024 * 1024;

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

async function readJson<T>(c: Context<AppEnv>): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return null;
  }
}

const optionalFirebaseAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('authorization');
  if (authHeader?.startsWith('Bearer ') && !authHeader.startsWith('Bearer chk_')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        c.set('authUser', await verifyFirebaseIdToken(token));
      } catch {
        // Guest fallback allowed for public inspection routes
      }
    }
  }
  await next();
};

async function lookupAuthoritativeHash(sha256Hash: string): Promise<AuthoritativeMatchInfo> {
  if (!isFirestoreConfigured()) return { matched: false };
  try {
    const [record] = await runQuery({
      collection: 'authoritativeRecords',
      allDescendants: true,
      where: [['sha256Hash', 'EQUAL', sha256Hash]],
      limit: 1,
    });
    if (!record) return { matched: false };
    const data = record.data as {
      orgId?: string;
      referenceNumber?: string;
      issuedDate?: string;
      status?: 'active' | 'revoked';
    };

    let organizationName: string | undefined;
    if (data.orgId) {
      const org = await getDocument(`organizations/${encodeURIComponent(data.orgId)}`);
      organizationName = (org?.data as { name?: string } | undefined)?.name;
    }

    return {
      matched: true,
      recordId: record.id,
      organizationName,
      status: data.status || 'active',
      referenceNumber: data.referenceNumber,
      issuedDate: data.issuedDate,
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
  if (!isFirestoreConfigured()) {
    return { detected: false, details: 'Duplicate check skipped due to unavailable history index.' };
  }
  try {
    const docs = await runQuery({
      collection: 'verifications',
      where: [['ownerUid', 'EQUAL', currentUid]],
      orderBy: [['createdAt', 'DESCENDING']],
      select: ['type', 'referenceId', 'reportPayload.sha256Hash'],
      limit: 500,
    });

    const matches = docs.filter((d) => {
      const payload = d.data.reportPayload as { sha256Hash?: string } | undefined;
      return d.data.type === 'document' && payload?.sha256Hash === sha256Hash;
    });

    if (matches.length > 0) {
      const refIds = matches.map((m) => (m.data.referenceId as string) || m.id).slice(0, 3);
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
    configured: !configError,
    ...(configError ? { configError } : {}),
    firestore: { configured: isFirestoreConfigured() },
  })
);

// Public Firebase web config, served at runtime so no keys or project IDs are
// compiled into the frontend bundle and one build serves every environment.
app.get('/public-config', apiLimit, (c) => {
  const { web, firestoreDatabaseId } = config.firebase;
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({
    firebase: Object.fromEntries(Object.entries(web).filter(([, v]) => v)),
    ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
  });
});

app.get('/providers', apiLimit, async (c) => {
  if (c.req.query('probe') !== '1') return c.json({ providers: getProviderHealthStatus() });
  try {
    return c.json({ providers: await probeProviderHealth(c.req.query('refresh') === '1') });
  } catch (err) {
    console.error('Provider probe failed:', err);
    return c.json({ providers: getProviderHealthStatus() });
  }
});

app.post('/analyze/url', analysisLimit, bodyLimit, optionalFirebaseAuth, async (c) => {
  try {
    const body = await readJson<{ url?: string; intendedPurpose?: string; expectedDomain?: string }>(c);
    if (!body?.url || typeof body.url !== 'string' || !body.url.trim()) {
      return c.json({ error: 'A valid URL or QR payload string is required.' }, 400);
    }
    if (body.url.length > 4096) {
      return c.json({ error: 'Payload exceeds maximum allowed length (4096 characters).' }, 400);
    }

    const report = await analyzeUrl({
      rawInput: body.url,
      intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.slice(0, 300) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
    });
    return c.json({ report: signReport(report) });
  } catch (err) {
    console.error('URL analysis failed:', err);
    return c.json({ error: err instanceof Error ? err.message : 'Failed to analyze URL destination.' }, 500);
  }
});

app.post('/analyze/document', analysisLimit, bodyLimit, optionalFirebaseAuth, async (c) => {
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

    if (!body?.fileName || !body.mimeType || !body.fileSizeBytes || !Array.isArray(body.pageImagesBase64)) {
      return c.json({ error: 'Missing required document payload fields.' }, 400);
    }

    const hashSource = body.rawBase64
      ? Buffer.from(body.rawBase64, 'base64')
      : body.pageImagesBase64[0]?.data
      ? Buffer.from(body.pageImagesBase64[0].data, 'base64')
      : Buffer.alloc(0);
    const sha256Hash = crypto.createHash('sha256').update(hashSource).digest('hex');

    const [authoritativeMatch, duplicateMatch] = await Promise.all([
      lookupAuthoritativeHash(sha256Hash),
      checkDuplicateDocumentHash(sha256Hash, c.get('authUser')?.uid),
    ]);

    const report = await analyzeDocument({
      fileName: String(body.fileName).slice(0, 200),
      mimeType: String(body.mimeType),
      fileSizeBytes: Number(body.fileSizeBytes),
      rawBase64: typeof body.rawBase64 === 'string' ? body.rawBase64 : undefined,
      pageImagesBase64: body.pageImagesBase64.slice(0, 3),
      extractedPdfText: typeof body.extractedPdfText === 'string' ? body.extractedPdfText : undefined,
      pageCount: Math.max(1, Number(body.pageCount) || 1),
      embeddedQrPayloads: Array.isArray(body.embeddedQrPayloads) ? body.embeddedQrPayloads : [],
      claimedCategory: typeof body.claimedCategory === 'string' ? body.claimedCategory.slice(0, 100) : undefined,
      expectedIssuer: typeof body.expectedIssuer === 'string' ? body.expectedIssuer.slice(0, 140) : undefined,
      expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
      authoritativeMatch,
      duplicateMatch,
    });
    return c.json({ report: signReport(report) });
  } catch (err) {
    console.error('Document analysis failed:', err);
    return c.json({ error: err instanceof Error ? err.message : 'Failed to analyze uploaded document.' }, 500);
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
    if (!isFirestoreConfigured()) {
      return c.json({ error: 'Sharing is not configured on this deployment.' }, 503);
    }

    const shareId = `shr_${crypto.randomBytes(16).toString('hex')}`;
    const fallbackTitle = isDocument
      ? (report as DocumentAnalysisReport).fileName
      : (report as UrlAnalysisReport).destinationDomain || 'Verification Report';
    const subjectTitle = (
      typeof body.subjectTitle === 'string' && body.subjectTitle.trim() ? body.subjectTitle.trim() : fallbackTitle
    ).slice(0, 240);

    await setDocument(
      `sharedReports/${shareId}`,
      {
        shareId,
        referenceId: report.referenceId.slice(0, 64),
        type,
        subjectTitle,
        riskScore: report.riskScore,
        riskClassification: report.riskClassification,
        verificationStatus: report.verificationStatus,
        summary: report.summary.slice(0, 2000),
        reportPayload: JSON.parse(JSON.stringify(report)),
        originalCreatedAtIso: report.timestamp,
        integrity: 'server_signed',
      },
      ['createdAt']
    );

    return c.json({ shareId });
  } catch (err) {
    console.error('Share link creation failed:', err);
    return c.json({ error: 'Unable to create share link.' }, 500);
  }
});

// External Developer API endpoint authenticated via API key hash in Firestore
app.post('/v1/verify', analysisLimit, bodyLimit, async (c) => {
  try {
    const authz = c.req.header('authorization') ?? '';
    const apiKey = c.req.header('x-api-key') || (authz.startsWith('Bearer chk_') ? authz.slice(7).trim() : '');
    if (!apiKey || !apiKey.startsWith('chk_')) {
      return c.json({ error: 'Valid ChekueIT API key required (x-api-key or Bearer chk_...).' }, 401);
    }
    if (!isFirestoreConfigured()) {
      return c.json({ error: 'Developer API is not configured on this deployment.' }, 503);
    }

    const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
    const [keyDoc] = await runQuery({
      collection: 'apiKeys',
      where: [
        ['keyHash', 'EQUAL', keyHash],
        ['status', 'EQUAL', 'active'],
      ],
      limit: 1,
    });
    if (!keyDoc) return c.json({ error: 'API key is invalid or revoked.' }, 401);

    c.executionCtx.waitUntil(
      transformDocument(keyDoc.name, { usageCount: 1 }, ['lastUsedAt']).catch((err) =>
        console.error('API key usage update failed:', err)
      )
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
