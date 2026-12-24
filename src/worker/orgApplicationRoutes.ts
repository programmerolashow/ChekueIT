/**
 * My request to become an organisation account.
 *
 *   GET    /api/data/organization-application                 my applications, prefilled details, whether I can apply
 *   PUT    /api/data/organization-application/draft           save unfinished answers
 *   POST   /api/data/organization-application/submit          send for review (or send again after "more information")
 *   POST   /api/data/organization-application/withdraw
 *   POST   /api/data/organization-application/documents       attach a private file
 *   GET    /api/data/organization-application/documents/:id   my own file
 *   DELETE /api/data/organization-application/documents/:id
 *
 * Everything is limited to the caller's own applications. Review lives in adminRoutes.ts.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { MAX_DOCUMENT_MB, MAX_DOCUMENTS } from '../shared/orgApplication.ts';
import { db } from '../server/db.ts';
import {
  addDocument, ApplicationError, DOCUMENT_ID, editableApplication, isDocumentKind, myApplications, saveDraft, submitApplication, tellApplicant, withdrawApplication,
} from '../server/orgApplications.ts';
import { publicOrigin } from '../server/config.ts';
import { audit, optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';
import { evidenceBucket, readPrivateFile, sniffImage } from './evidenceStore.ts';

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export const orgApplicationData = new Hono<DataEnv>();
orgApplicationData.use('*', optionalAuth, requireUser);
orgApplicationData.onError((err, c) => {
  if (err instanceof ApplicationError) return c.json({ error: err.message, field: err.field, code: err.code }, err.status);
  throw err;
});

orgApplicationData.get('/', async (c) => c.json(await myApplications(c.get('caller')!.uid)));

orgApplicationData.put('/draft', async (c) => {
  await saveDraft(c.get('caller')!.uid, await c.req.json().catch(() => null));
  return c.json(await myApplications(c.get('caller')!.uid));
});

orgApplicationData.post('/submit', async (c) => {
  const me = c.get('caller')!;
  const app = await submitApplication(me.uid, await c.req.json().catch(() => null));
  await audit(me, 'ORG_APPLICATION_SUBMITTED', 'organizationApplication', app.id, `Applied for an organisation account (${app.reference}).`);
  const mine = await myApplications(me.uid);
  const version = mine.applications.find((a) => a.id === app.id)?.version ?? 0;
  const tell = tellApplicant({ uid: me.uid, to: me.email, name: mine.prefill.fullName, event: 'received', reference: app.reference, legalName: app.legalName, message: null, version, appUrl: publicOrigin(c.req.url) });
  try {
    c.executionCtx.waitUntil(tell);
  } catch {
    await tell; // no execution context (local tooling)
  }
  return c.json(mine, 201);
});

orgApplicationData.post('/withdraw', async (c) => {
  const me = c.get('caller')!;
  const app = await withdrawApplication(me.uid);
  await audit(me, 'ORG_APPLICATION_WITHDRAWN', 'organizationApplication', app.id, `Withdrew the application ${app.reference}.`);
  return c.json(await myApplications(me.uid));
});

orgApplicationData.post('/documents', async (c) => {
  const me = c.get('caller')!;
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!isDocumentKind(b.kind)) return c.json({ error: 'Choose what this document shows.', field: 'documents' }, 400);
  const bytes = new Uint8Array(Buffer.from(typeof b.base64 === 'string' ? b.base64 : '', 'base64'));
  if (!bytes.length) return c.json({ error: 'The file could not be read.', field: 'documents' }, 400);
  if (bytes.length > MAX_DOCUMENT_MB * 1024 * 1024) return c.json({ error: `Each file must be under ${MAX_DOCUMENT_MB} MB.`, field: 'documents' }, 400);
  // The type comes from the file itself, never from its name.
  const mime = String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-' ? 'application/pdf' : sniffImage(bytes);
  if (!mime) return c.json({ error: 'Attach a PDF, PNG, JPEG or WebP file.', field: 'documents' }, 400);
  const bucket = evidenceBucket();
  if (!bucket) return c.json({ error: 'File uploads are not available right now. Give a registration number, or try again later.', field: 'documents' }, 503);
  const app = await editableApplication(me.uid);
  const id = `oad_${crypto.randomBytes(10).toString('hex')}`;
  const key = `applications/${app.id}/${id}.${EXT[mime]}`;
  const name = (typeof b.name === 'string' ? b.name : '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(-120) || `document.${EXT[mime]}`;
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime }, customMetadata: { applicant: me.uid, sha256 } });
  const saved = await addDocument(app.id, { id, kind: b.kind, name, mime, size: bytes.length, sha256, key }).catch(async (err) => {
    await bucket.delete(key).catch(() => {});
    throw err;
  });
  if (!saved) {
    await bucket.delete(key).catch(() => {});
    return c.json({ error: `You can attach up to ${MAX_DOCUMENTS} files.`, field: 'documents' }, 409);
  }
  return c.json(await myApplications(me.uid), 201);
});

orgApplicationData.get('/documents/:id', async (c) => {
  const id = c.req.param('id');
  if (!DOCUMENT_ID.test(id)) return c.json({ error: 'Not found.' }, 404);
  const [d] = await db()`SELECT d.storage_key, d.name FROM organization_application_documents d JOIN organization_applications a ON a.id = d.application_id
    WHERE d.id = ${id} AND a.user_id = ${c.get('caller')!.uid}`;
  return (d && (await readPrivateFile(String(d.storage_key), String(d.name)))) || c.json({ error: 'Not found.' }, 404);
});

orgApplicationData.delete('/documents/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!DOCUMENT_ID.test(id)) return c.json({ error: 'Not found.' }, 404);
  const [d] = await db()`DELETE FROM organization_application_documents d USING organization_applications a
    WHERE d.id = ${id} AND a.id = d.application_id AND a.user_id = ${me.uid} AND a.status IN ('draft', 'more_info_required') RETURNING d.storage_key`;
  if (!d) return c.json({ error: 'This file can no longer be removed.' }, 404);
  await evidenceBucket()?.delete(String(d.storage_key)).catch((err) => console.error('[applications] file delete failed:', err));
  return c.json(await myApplications(me.uid));
});
