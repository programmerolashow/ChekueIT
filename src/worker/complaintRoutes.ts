/**
 * My complaints (support tickets).
 *
 *   GET  /api/data/complaints                       my complaints
 *   POST /api/data/complaints                       send one
 *   GET  /api/data/complaints/:id                   one, with the conversation
 *   POST /api/data/complaints/:id/messages          reply to support
 *   POST /api/data/complaints/:id/files             attach a private file
 *   GET  /api/data/complaints/:id/files/:file       a file of mine, or one support shared with me
 *   POST /api/data/complaints/:id/confirm           it works: close it
 *   POST /api/data/complaints/:id/reopen            the problem is still there
 *
 * Everything is limited to the caller's own complaints. Staff routes live in adminComplaintRoutes.ts.
 */
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { MAX_FILE_MB, MAX_FILES } from '../shared/complaints.ts';
import {
  addFile, ComplaintError, confirmResolved, customerReopen, customerReply, FILE_ID, fileForCustomer, myComplaint, myComplaints, requireOwn, submitComplaint, type Later,
} from '../server/complaints.ts';
import type { AdminRole } from '../server/rbac.ts';
import { audit, optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';
import { evidenceBucket, readPrivateFile, sniffImage } from './evidenceStore.ts';

/** Emails finish after the answer is sent. */
export const laterOf = (c: Context): Later => (work) => {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work; // no execution context (local tooling)
  }
};

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

/** The type comes from the file itself, never from its name. */
function sniffFile(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    return brand === 'qt  ' ? 'video/quicktime' : /^(iso[m2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(brand) ? 'video/mp4' : null;
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return ascii(0, 64).includes('webm') ? 'video/webm' : null;
  return sniffImage(bytes);
}

/** Checks and stores one file. The caller must already have been allowed to touch this complaint. */
export async function storeComplaintFile(c: Context, complaint: string, by: { uid: string; role: AdminRole | 'CUSTOMER'; customerCanSee: boolean }, b: Record<string, unknown>): Promise<Response | null> {
  const bytes = new Uint8Array(Buffer.from(typeof b.base64 === 'string' ? b.base64 : '', 'base64'));
  if (!bytes.length) return c.json({ error: 'The file could not be read.', field: 'files' }, 400);
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) return c.json({ error: `Each file must be under ${MAX_FILE_MB} MB.`, field: 'files' }, 400);
  const mime = sniffFile(bytes);
  if (!mime) return c.json({ error: 'Attach an image, a PDF or a short video (MP4, MOV or WebM).', field: 'files' }, 400);
  const bucket = evidenceBucket();
  if (!bucket) return c.json({ error: 'File uploads are not available right now. Please try again later.', field: 'files' }, 503);
  const id = `cma_${crypto.randomBytes(10).toString('hex')}`;
  const key = `complaints/${complaint}/${id}.${EXT[mime]}`;
  const name = (typeof b.name === 'string' ? b.name : '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(-120) || `file.${EXT[mime]}`;
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime }, customMetadata: { sha256 } });
  const saved = await addFile(complaint, { id, key, name, mime, size: bytes.length, sha256 }, by).catch(async (err) => {
    await bucket.delete(key).catch(() => {});
    throw err;
  });
  if (saved) return null;
  await bucket.delete(key).catch(() => {});
  return c.json({ error: `The complaint is closed or already has ${MAX_FILES} files.`, field: 'files' }, 409);
}

const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

export const complaintData = new Hono<DataEnv>();
complaintData.use('*', optionalAuth, requireUser);
complaintData.onError((err, c) => {
  if (err instanceof ComplaintError) return c.json({ error: err.message, field: err.field, code: err.code }, err.status);
  throw err;
});
const uid = (c: Context<DataEnv>) => c.get('caller')!.uid;

complaintData.get('/', async (c) => c.json({ complaints: await myComplaints(uid(c)) }));

complaintData.post('/', async (c) => {
  const me = c.get('caller')!;
  const id = await submitComplaint(me.uid, await body(c), c.req.header('user-agent') ?? null, laterOf(c));
  const complaint = await myComplaint(me.uid, id);
  await audit(me, 'COMPLAINT_SUBMITTED', 'complaint', id, `Sent the complaint ${complaint.reference}.`);
  return c.json({ complaint }, 201);
});

complaintData.get('/:id', async (c) => {
  await requireOwn(uid(c), c.req.param('id'));
  return c.json({ complaint: await myComplaint(uid(c), c.req.param('id')) });
});

complaintData.post('/:id/messages', async (c) => {
  const id = c.req.param('id');
  await customerReply(uid(c), id, (await body(c)).message, laterOf(c));
  return c.json({ complaint: await myComplaint(uid(c), id) }, 201);
});

complaintData.post('/:id/files', async (c) => {
  const id = c.req.param('id');
  await requireOwn(uid(c), id);
  return (await storeComplaintFile(c, id, { uid: uid(c), role: 'CUSTOMER', customerCanSee: true }, await body(c))) ?? c.json({ complaint: await myComplaint(uid(c), id) }, 201);
});

complaintData.get('/:id/files/:file', async (c) => {
  await requireOwn(uid(c), c.req.param('id'));
  const f = FILE_ID.test(c.req.param('file')) ? await fileForCustomer(uid(c), c.req.param('id'), c.req.param('file')) : null;
  return (f && (await readPrivateFile(String(f.storage_key), String(f.name)))) || c.json({ error: 'Not found.' }, 404);
});

complaintData.post('/:id/confirm', async (c) => {
  await confirmResolved(uid(c), c.req.param('id'), laterOf(c));
  return c.json({ complaint: await myComplaint(uid(c), c.req.param('id')) });
});

complaintData.post('/:id/reopen', async (c) => {
  const id = c.req.param('id');
  await requireOwn(uid(c), id);
  await customerReopen(uid(c), id, (await body(c)).message, laterOf(c));
  return c.json({ complaint: await myComplaint(uid(c), id) });
});
