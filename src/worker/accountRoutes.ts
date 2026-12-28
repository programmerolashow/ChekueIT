/** The signed-in person's own data: download a copy, or delete the account. Mounted under /api/data. */
import { Hono } from 'hono';
import { accountFiles, deleteAccount, deletionBlocker, exportAccount } from '../server/accountData.ts';
import { audit, optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';
import { evidenceBucket } from './evidenceStore.ts';

export const account = new Hono<DataEnv>();
account.use('/me/*', optionalAuth);

account.get('/me/export', requireUser, async (c) => {
  const me = c.get('caller')!;
  await audit(me, 'DATA_EXPORTED', 'userProfile', me.uid, 'Downloaded a copy of their data.');
  const parts = exportAccount(me.uid);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await parts.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (err) {
        console.error('[account] export failed:', err instanceof Error ? err.message : err);
        controller.error(err); // the page sees an unfinished file and says so
      }
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="chekueit-data.json"',
      'Cache-Control': 'private, no-store',
    },
  });
});

account.post('/me/delete', requireUser, async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (String(body.email ?? '').trim().toLowerCase() !== me.email) return c.json({ error: 'That is not the email address of this account.', field: 'email' }, 400);
  const blocked = await deletionBlocker(me.uid);
  if (blocked) return c.json({ error: blocked.message, code: blocked.code }, 409);
  // Files first: if one cannot be removed, nothing else is, and the person can try again.
  const files = await accountFiles(me.uid);
  if (files.length) {
    const bucket = evidenceBucket();
    if (!bucket) return c.json({ error: 'Your files could not be deleted, so nothing was. Please try again later.' }, 503);
    await Promise.all(files.map((k) => bucket.delete(k)));
  }
  await deleteAccount(me.uid, me.email);
  return c.json({ ok: true });
});
