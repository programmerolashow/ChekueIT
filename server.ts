import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import helmet from 'helmet';
import { cacheHeaders, rateLimitKey, requireCloudflareOrigin } from './src/server/cloudflare.ts';
import { assertRequiredConfig, config } from './src/server/config.ts';
import { isDatabaseConfigured, pingDatabase } from './src/server/db/client.ts';
import { analyzeDocument } from './src/server/documentAnalyzer.ts';
import { signReport, verifyReportSignature } from './src/server/reportIntegrity.ts';
import { probeProviderHealth } from './src/server/providerProbe.ts';
import { getProviderHealthStatus } from './src/server/threatIntel.ts';
import { analyzeUrl } from './src/server/urlAnalyzer.ts';
import type {
  AuthoritativeMatchInfo,
  DocumentAnalysisReport,
  UrlAnalysisReport,
  VerificationType,
} from './src/types/security.ts';

assertRequiredConfig();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  // Only the project ID is needed to verify Firebase ID tokens (public certs).
  initializeApp({
    projectId: config.firebase.projectId,
  });
}

const adminAuth = getAuth();
// Transitional: removed when storage moves to MySQL (slice 4).
const adminDb = config.firebase.firestoreDatabaseId
  ? getFirestore(getApps()[0], config.firebase.firestoreDatabaseId)
  : getFirestore(getApps()[0]);

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
}

async function optionalFirebaseAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ') && !authHeader.startsWith('Bearer chk_')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        req.authUser = await adminAuth.verifyIdToken(token);
      } catch {
        // Guest fallback allowed for public inspection routes
      }
    }
  }
  next();
}

async function lookupAuthoritativeHash(sha256Hash: string): Promise<AuthoritativeMatchInfo> {
  try {
    const snap = await adminDb
      .collectionGroup('authoritativeRecords')
      .where('sha256Hash', '==', sha256Hash)
      .limit(1)
      .get();

    if (snap.empty) {
      return { matched: false };
    }
    const docSnap = snap.docs[0];
    const data = docSnap.data() as {
      id?: string;
      orgId?: string;
      referenceNumber?: string;
      issuedDate?: string;
      status?: 'active' | 'revoked';
    };

    let organizationName: string | undefined;
    if (data.orgId) {
      const orgDoc = await adminDb.collection('organizations').doc(data.orgId).get();
      if (orgDoc.exists) {
        organizationName = (orgDoc.data() as { name?: string }).name;
      }
    }

    return {
      matched: true,
      recordId: docSnap.id,
      organizationName,
      status: data.status || 'active',
      referenceNumber: data.referenceNumber,
      issuedDate: data.issuedDate,
    };
  } catch {
    return { matched: false };
  }
}

async function checkDuplicateDocumentHash(sha256Hash: string, currentUid?: string): Promise<{
  detected: boolean;
  details: string;
}> {
  if (!currentUid) {
    return {
      detected: false,
      details: 'Sign in to compare against historical document submissions.',
    };
  }
  try {
    const snap = await adminDb
      .collection('verifications')
      .where('ownerUid', '==', currentUid)
      .orderBy('createdAt', 'desc')
      .limit(500)
      .select('type', 'referenceId', 'reportPayload.sha256Hash')
      .get();

    const matches = snap.docs.filter((d) => {
      const data = d.data();
      const payload = data?.reportPayload as { sha256Hash?: string } | undefined;
      return data?.type === 'document' && payload?.sha256Hash === sha256Hash;
    });

    if (matches.length > 0) {
      const refIds = matches.map((m) => (m.data()?.referenceId as string) || m.id).slice(0, 3);
      return {
        detected: true,
        details: `Identical SHA-256 fingerprint previously analyzed under report(s): ${refIds.join(', ')}.`,
      };
    }
    return {
      detected: false,
      details: 'No prior duplicate file fingerprint found in your verification history.',
    };
  } catch {
    return {
      detected: false,
      details: 'Duplicate check skipped due to unavailable history index.',
    };
  }
}

async function startServer() {
  const app = express();
  const PORT = config.port;

  // Exactly one trusted hop (Cloud Run's Google Front End). Never `true`: that
  // would trust a client-supplied X-Forwarded-For and let anyone dodge rate limits.
  // Behind Cloudflare, the visitor IP comes from CF-Connecting-IP once the origin
  // secret is verified (see src/server/cloudflare.ts).
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      // Clickjacking protection: no longer embedded in the AI Studio preview iframe.
      frameguard: { action: 'sameorigin' },
    })
  );

  app.use(requireCloudflareOrigin);
  app.use(cacheHeaders);

  app.use(express.json({ limit: '16mb' }));

  const analysisLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 35,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    message: { error: 'Rate limit exceeded. Please wait a minute before submitting additional security scans.' },
  });

  const apiGeneralLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
  });

  app.get('/api/health', apiGeneralLimiter, async (_req, res) => {
    const database = isDatabaseConfigured() ? await pingDatabase() : { ok: false, error: 'not_configured' };
    res.json({
      status: 'ok',
      service: 'ChekueIT Security Platform',
      timestamp: new Date().toISOString(),
      database: { ok: database.ok, ...('latencyMs' in database ? { latencyMs: database.latencyMs } : {}) },
    });
  });

  // Public Firebase web config, served at runtime so no keys or project IDs are
  // compiled into the frontend bundle and one build serves staging and production.
  app.get('/api/public-config', apiGeneralLimiter, (_req, res) => {
    const { web, firestoreDatabaseId } = config.firebase;
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      firebase: Object.fromEntries(Object.entries(web).filter(([, v]) => v)),
      ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
    });
  });

  app.get('/api/providers', apiGeneralLimiter, async (req, res) => {
    if (req.query.probe !== '1') {
      res.json({ providers: getProviderHealthStatus() });
      return;
    }
    try {
      res.json({ providers: await probeProviderHealth(req.query.refresh === '1') });
    } catch (err) {
      console.error('Provider probe failed:', err);
      res.json({ providers: getProviderHealthStatus() });
    }
  });

  app.post('/api/analyze/url', analysisLimiter, optionalFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
        url?: string;
        intendedPurpose?: string;
        expectedDomain?: string;
      };
      if (!body.url || typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json({ error: 'A valid URL or QR payload string is required.' });
        return;
      }
      if (body.url.length > 4096) {
        res.status(400).json({ error: 'Payload exceeds maximum allowed length (4096 characters).' });
        return;
      }

      const report = await analyzeUrl({
        rawInput: body.url,
        intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.slice(0, 300) : undefined,
        expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.slice(0, 200) : undefined,
      });

      res.json({ report: signReport(report) });
    } catch (err) {
      console.error('URL analysis failed:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze URL destination.',
      });
    }
  });

  app.post('/api/analyze/document', analysisLimiter, optionalFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as {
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
      };

      if (!body.fileName || !body.mimeType || !body.fileSizeBytes || !Array.isArray(body.pageImagesBase64)) {
        res.status(400).json({ error: 'Missing required document payload fields.' });
        return;
      }

      // Compute hash early to check authoritative records and duplicate submissions
      const hashSource = body.rawBase64
        ? Buffer.from(body.rawBase64, 'base64')
        : body.pageImagesBase64[0]?.data
        ? Buffer.from(body.pageImagesBase64[0].data, 'base64')
        : Buffer.alloc(0);

      const sha256Hash = crypto.createHash('sha256').update(hashSource).digest('hex');

      const [authoritativeMatch, duplicateMatch] = await Promise.all([
        lookupAuthoritativeHash(sha256Hash),
        checkDuplicateDocumentHash(sha256Hash, req.authUser?.uid),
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

      res.json({ report: signReport(report) });
    } catch (err) {
      console.error('Document analysis failed:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze uploaded document.',
      });
    }
  });

  // Public share links: only server-signed reports may be published, and every
  // displayed field is derived from the verified payload, never from the client.
  app.post('/api/share', analysisLimiter, async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        type?: string;
        subjectTitle?: string;
        createdAtIso?: string;
        report?: (UrlAnalysisReport | DocumentAnalysisReport) & { serverSignature?: string };
      };
      const type = body.type as VerificationType;
      if (!['document', 'qr', 'url'].includes(type) || !body.report || typeof body.report !== 'object') {
        res.status(400).json({ error: 'A verification type and report payload are required.' });
        return;
      }
      if (!verifyReportSignature(body.report)) {
        res.status(422).json({
          error:
            'This report cannot be shared because its integrity signature is missing or invalid. Re-run the verification to generate a shareable report.',
        });
        return;
      }

      const report = body.report;
      const isDocument = 'sha256Hash' in report;
      if ((type === 'document') !== isDocument) {
        res.status(400).json({ error: 'Report payload does not match the declared verification type.' });
        return;
      }

      const shareId = `shr_${crypto.randomBytes(16).toString('hex')}`;
      const fallbackTitle = isDocument
        ? (report as DocumentAnalysisReport).fileName
        : (report as UrlAnalysisReport).destinationDomain || 'Verification Report';
      const subjectTitle = (typeof body.subjectTitle === 'string' && body.subjectTitle.trim()
        ? body.subjectTitle.trim()
        : fallbackTitle
      ).slice(0, 240);

      await adminDb
        .collection('sharedReports')
        .doc(shareId)
        .set({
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
          createdAt: FieldValue.serverTimestamp(),
        });

      res.json({ shareId });
    } catch (err) {
      console.error('Share link creation failed:', err);
      res.status(500).json({ error: 'Unable to create share link.' });
    }
  });

  // External Developer API endpoint authenticated via API Key hash in Firestore
  app.post('/api/v1/verify', analysisLimiter, async (req: Request, res: Response) => {
    try {
      const apiKeyHeader =
        (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : '') ||
        (req.headers.authorization?.startsWith('Bearer chk_') ? req.headers.authorization.slice(7).trim() : '');

      if (!apiKeyHeader || !apiKeyHeader.startsWith('chk_')) {
        res.status(401).json({ error: 'Valid ChekueIT API key required (x-api-key or Bearer chk_...).' });
        return;
      }

      const keyHash = crypto.createHash('sha256').update(apiKeyHeader).digest('hex');
      const keySnap = await adminDb
        .collection('apiKeys')
        .where('keyHash', '==', keyHash)
        .where('status', '==', 'active')
        .limit(1)
        .get();

      if (keySnap.empty) {
        res.status(401).json({ error: 'API key is invalid or revoked.' });
        return;
      }

      const keyDoc = keySnap.docs[0];
      await keyDoc.ref
        .update({ usageCount: FieldValue.increment(1), lastUsedAt: FieldValue.serverTimestamp() })
        .catch(() => {});

      const body = req.body as {
        url?: string;
        intendedPurpose?: string;
        expectedDomain?: string;
      };

      if (!body.url || typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json({ error: 'Request body must include "url" string.' });
        return;
      }
      if (body.url.length > 4096) {
        res.status(400).json({ error: 'Payload exceeds maximum allowed length (4096 characters).' });
        return;
      }

      const report = signReport(
        await analyzeUrl({
          rawInput: body.url,
          intendedPurpose: typeof body.intendedPurpose === 'string' ? body.intendedPurpose.trim().slice(0, 300) : undefined,
          expectedDomain: typeof body.expectedDomain === 'string' ? body.expectedDomain.trim().slice(0, 200) : undefined,
        })
      );

      res.json({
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
      res.status(500).json({ error: 'Verification service encountered an error.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    // cacheControl:false so the policy from cacheHeaders() is what Cloudflare sees.
    app.use(express.static(distPath, { cacheControl: false, index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'), { cacheControl: false });
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChekueIT server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
