/** The owner's side of the logo: send one, look at it, remove it. Staff decide in adminRoutes.ts. */
import crypto from 'node:crypto';
import type { Hono } from 'hono';
import { db } from '../server/db.ts';
import type { DataEnv } from './dataRoutes.ts';
import { dropLogos, logoProblem, logoResponse, saveLogo } from './logoStore.ts';
import type { Tools } from './orgCodeRoutes.ts';

export function addLogoRoutes(app: Hono<DataEnv>, { access, orgAudit }: Tools) {
  app.get('/:orgId/logo/:which', async (c) => {
    const a = await access(c, 'read');
    if (a instanceof Response) return a;
    const [o] = await db()`SELECT logo_id, logo_waiting_id FROM organizations WHERE id = ${a.orgId}`;
    return (await logoResponse(a.orgId, c.req.param('which') === 'waiting' ? o?.logo_waiting_id : o?.logo_id)) ?? c.json({ error: 'Not found.' }, 404);
  });

  /** The public keeps seeing the present logo until ChekueIT approves the new one. */
  app.put('/:orgId/logo', async (c) => {
    const a = await access(c, 'edit_settings');
    if (a instanceof Response) return a;
    if (a.status !== 'verified') return c.json({ error: 'You can add a logo once ChekueIT has verified your organisation.', code: 'org_not_verified' }, 409);
    const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const bytes = new Uint8Array(Buffer.from(typeof b.base64 === 'string' ? b.base64 : '', 'base64'));
    const problem = logoProblem(bytes);
    if (problem) return c.json({ error: problem }, 400);
    const id = `lgo_${crypto.randomBytes(10).toString('hex')}`;
    if (!(await saveLogo(a.orgId, id, bytes))) return c.json({ error: 'File uploads are not available right now. Please try again later.' }, 503);
    // The lock makes two uploads at once follow each other, so each removes the file it replaced.
    const [r] = await db()`
      WITH old AS (SELECT id, logo_waiting_id FROM organizations WHERE id = ${a.orgId} AND verification_status = 'verified' FOR UPDATE)
      UPDATE organizations o SET logo_waiting_id = ${id}, logo_waiting_since = now(), logo_refused_reason = NULL FROM old WHERE o.id = old.id RETURNING old.logo_waiting_id AS replaced`.catch(async (err) => {
      await dropLogos(a.orgId, id);
      throw err;
    });
    if (!r) {
      await dropLogos(a.orgId, id);
      return c.json({ error: 'The review status just changed. Reload and try again.' }, 409);
    }
    await dropLogos(a.orgId, r.replaced);
    await orgAudit(a.me, a.orgId, 'ORG_LOGO_SENT', 'organization', a.orgId, 'Sent a logo to ChekueIT for approval.');
    return c.json({ ok: true }, 201);
  });

  app.delete('/:orgId/logo', async (c) => {
    const a = await access(c, 'edit_settings');
    if (a instanceof Response) return a;
    const [r] = await db()`
      WITH old AS (SELECT id, logo_id, logo_waiting_id FROM organizations WHERE id = ${a.orgId} AND (logo_id IS NOT NULL OR logo_waiting_id IS NOT NULL) FOR UPDATE)
      UPDATE organizations o SET logo_id = NULL, logo_waiting_id = NULL, logo_waiting_since = NULL, logo_refused_reason = NULL FROM old WHERE o.id = old.id RETURNING old.logo_id, old.logo_waiting_id`;
    if (!r) return c.json({ error: 'There is no logo to remove.' }, 404);
    await dropLogos(a.orgId, r.logo_id, r.logo_waiting_id);
    await orgAudit(a.me, a.orgId, 'ORG_LOGO_REMOVED', 'organization', a.orgId, 'Removed the logo.');
    return c.json({ ok: true });
  });
}
