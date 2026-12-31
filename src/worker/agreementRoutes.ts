/**
 * Agreement Intelligence routes.
 *
 *   POST   /api/analyze/agreement      (in index.ts: rate limit, maintenance, metering)
 *   GET    /api/data/agreements        your saved analyses (metadata only)
 *   GET    /api/data/agreements/:id    one report, owner only
 *   DELETE /api/data/agreements/:id    owner only
 *
 * Reports are strictly owner-only: unlike verifications, platform admins get
 * no access to their content through these routes.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { analyzeAgreement, type AgreementInput } from '../server/agreements/analyzer.ts';
import { fetchAgreementUrl } from '../server/agreements/fetchPolicy.ts';
import { MIN_AGREEMENT_CHARS, sanitizeAgreementText } from '../server/agreements/text.ts';
import {
  AGREEMENT_TYPES,
  type AgreementReport,
  type AgreementSummaryRow,
  type AgreementType,
  type SavedAgreementAnalysis,
} from '../types/agreements.ts';
import { historyDaysFor } from '../server/usage.ts';
import { PAGE, readCursor, splitPage } from './paging.ts';
import { optionalAuth, requireFeature, requireUser, type DataEnv } from './dataRoutes.ts';

/** Raw input accepted from the client: text (pasted, or extracted from a file in the browser) or a URL. */
export const MAX_SUBMITTED_CHARS = 600_000;

export interface AgreementRequestBody {
  sourceKind?: string;
  text?: string;
  url?: string;
  fileName?: string;
  documentType?: string;
  pageCount?: number;
  extraction?: { notes?: unknown; incomplete?: unknown };
}

export type ParsedAgreementRequest =
  | { ok: true; kind: 'text' | 'file'; input: AgreementInput }
  | { ok: true; kind: 'url'; url: string; documentType: AgreementType | null }
  | { ok: false; status: 400 | 413; error: string };

/** Validates a request before any check is used. */
export function parseAgreementRequest(b: AgreementRequestBody | null): ParsedAgreementRequest {
  if (!b || typeof b !== 'object') return { ok: false, status: 400, error: 'Nothing was submitted.' };
  const documentType =
    typeof b.documentType === 'string' && (AGREEMENT_TYPES as readonly string[]).includes(b.documentType)
      ? (b.documentType as AgreementType)
      : null;

  if (b.sourceKind === 'url') {
    const url = typeof b.url === 'string' ? b.url.trim() : '';
    if (!url) return { ok: false, status: 400, error: 'Enter the link to the agreement.' };
    if (url.length > 2048) return { ok: false, status: 400, error: 'That link is too long.' };
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    } catch {
      return { ok: false, status: 400, error: 'Enter a full web address, starting with https://' };
    }
    return { ok: true, kind: 'url', url, documentType };
  }

  if (b.sourceKind !== 'text' && b.sourceKind !== 'file') return { ok: false, status: 400, error: 'Choose how to submit the agreement.' };
  if (typeof b.text !== 'string') return { ok: false, status: 400, error: 'The agreement text is missing.' };
  if (b.text.length > MAX_SUBMITTED_CHARS) {
    return { ok: false, status: 413, error: 'This agreement is too long to analyse (over 600,000 characters). Submit the part you want explained.' };
  }
  const text = sanitizeAgreementText(b.text);
  if (text.length < MIN_AGREEMENT_CHARS) {
    return {
      ok: false,
      status: 400,
      error:
        b.sourceKind === 'file'
          ? 'Too little readable text was found in this file. If it is a scanned document, copy the text and paste it instead.'
          : 'Paste the full agreement. The text is too short to analyse.',
    };
  }
  const fileName = b.sourceKind === 'file' && typeof b.fileName === 'string' ? b.fileName.replace(/[\\/]/g, '_').trim().slice(0, 200) || null : null;
  const notes = Array.isArray(b.extraction?.notes)
    ? (b.extraction!.notes as unknown[]).filter((n): n is string => typeof n === 'string').map((n) => n.slice(0, 200)).slice(0, 5)
    : [];
  return {
    ok: true,
    kind: b.sourceKind,
    input: {
      text,
      sourceKind: b.sourceKind,
      sourceName: fileName,
      documentType,
      titleHint: fileName?.replace(/\.(pdf|docx|txt)$/i, '') ?? null,
      pageCount: b.sourceKind === 'file' && Number.isInteger(b.pageCount) && Number(b.pageCount) > 0 ? Math.min(Number(b.pageCount), 5000) : undefined,
      extractionNotes: notes,
      extractionIncomplete: b.extraction?.incomplete === true,
    },
  };
}

/** Fetches the URL (SSRF-guarded) and turns it into analysis input. */
export async function inputFromUrl(url: string, documentType: AgreementType | null): Promise<{ ok: true; input: AgreementInput } | { ok: false; error: string }> {
  const r = await fetchAgreementUrl(url);
  if (r.ok === false) return { ok: false, error: r.message };
  const text = sanitizeAgreementText(r.text);
  if (text.length < MIN_AGREEMENT_CHARS) return { ok: false, error: 'No agreement text was found on this page. Copy the text and paste it instead.' };
  return {
    ok: true,
    input: { text, sourceKind: 'url', sourceName: r.finalUrl.slice(0, 2048), documentType, titleHint: r.title, extractionNotes: r.notes },
  };
}

export async function analyzeAndSave(ownerId: string, input: AgreementInput): Promise<SavedAgreementAnalysis> {
  const report = await analyzeAgreement(input);
  const id = `agr_${crypto.randomBytes(12).toString('hex')}`;
  const high = report.findings.filter((f) => f.concern === 'high').length;
  const sql = db();
  const [row] = await sql`
    INSERT INTO agreement_analyses (id, owner_id, reference_id, title, organization_name, document_type, source_kind,
      source_name, risk_score, risk_band, findings_count, high_concern_count, report)
    VALUES (${id}, ${ownerId}, ${report.referenceId}, ${report.title.slice(0, 240)}, ${report.organizationName},
      ${report.documentType}, ${report.source.kind}, ${report.source.name}, ${report.riskScore}, ${report.riskBand},
      ${report.findings.length}, ${high}, ${JSON.stringify(report)}::jsonb)
    RETURNING *`;
  return { ...summaryOut(row), report };
}

function summaryOut(r: Record<string, unknown>): AgreementSummaryRow {
  return {
    id: String(r.id),
    referenceId: String(r.reference_id),
    title: String(r.title),
    organizationName: (r.organization_name as string | null) ?? null,
    documentType: r.document_type as AgreementType,
    sourceKind: r.source_kind as AgreementSummaryRow['sourceKind'],
    sourceName: (r.source_name as string | null) ?? null,
    riskScore: Number(r.risk_score),
    riskBand: r.risk_band as AgreementSummaryRow['riskBand'],
    findingsCount: Number(r.findings_count),
    highConcernCount: Number(r.high_concern_count),
    createdAtIso: new Date(r.created_at as string).toISOString(),
  };
}

const ID = /^agr_[a-f0-9]{24}$/;

export const agreementsData = new Hono<DataEnv>();
agreementsData.use('*', optionalAuth, requireUser, requireFeature('history'));

agreementsData.get('/', async (c) => {
  const me = c.get('caller')!;
  const from = readCursor(c.req.query('before'));
  if (!from) return c.json({ error: 'Invalid page. Reload your history.' }, 400);
  const days = me.adminRole !== null ? null : await historyDaysFor(me.uid);
  const { page, next } = splitPage(await db()`
    SELECT id, reference_id, title, organization_name, document_type, source_kind, source_name, risk_score,
      risk_band, findings_count, high_concern_count, created_at, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM agreement_analyses WHERE owner_id = ${me.uid} AND (${days}::int IS NULL OR created_at > now() - make_interval(days => ${days}::int))
      AND (created_at, id) < (${from.at}::timestamptz, ${from.id})
    ORDER BY created_at DESC, id DESC LIMIT ${PAGE + 1}`);
  return c.json({ analyses: page.map(summaryOut), next });
});

agreementsData.get('/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Report not found.' }, 404);
  const [row] = await db()`SELECT * FROM agreement_analyses WHERE id = ${id} AND owner_id = ${me.uid}`;
  // Someone else's report answers exactly like a missing one.
  if (!row) return c.json({ error: 'Report not found.' }, 404);
  return c.json({ analysis: { ...summaryOut(row), report: row.report as AgreementReport } satisfies SavedAgreementAnalysis });
});

agreementsData.delete('/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Report not found.' }, 404);
  const rows = await db()`DELETE FROM agreement_analyses WHERE id = ${id} AND owner_id = ${me.uid} RETURNING id`;
  if (!rows.length) return c.json({ error: 'Report not found.' }, 404);
  return c.json({ ok: true });
});
