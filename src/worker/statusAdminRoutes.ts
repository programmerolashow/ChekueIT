/**
 * Administration → Status page: what staff tell the public about an outage or
 * planned work. Everything here is public within a minute, so each change is
 * in the admin audit trail with the words before and after.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import type { AdminTools } from './adminRoutes.ts';
import type { DataEnv } from './dataRoutes.ts';

const KINDS = ['incident', 'maintenance', 'announcement'];
const IMPACTS = ['none', 'minor', 'major', 'critical'];
const ID = /^inc_[a-f0-9]{16}$/;
const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);

const out = (r: Record<string, unknown>) => ({
  id: r.id, kind: r.kind, title: r.title, message: r.message, impact: r.impact, status: r.status,
  startsAtIso: iso(r.starts_at), resolvedAtIso: iso(r.resolved_at), createdBy: (r.email as string | null) ?? null,
});

type Fields = { kind: string; title: string; message: string; impact: string };
function read(b: Record<string, unknown>): Fields | { error: string; field: string } {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const f = { kind: text(b.kind), title: text(b.title), message: text(b.message), impact: text(b.impact) };
  if (!KINDS.includes(f.kind)) return { error: 'Choose what this is about.', field: 'kind' };
  // Only an incident says how bad it is.
  if (f.kind !== 'incident') f.impact = 'none';
  else if (!IMPACTS.includes(f.impact) || f.impact === 'none') return { error: 'Choose how serious it is.', field: 'impact' };
  if (f.title.length < 3 || f.title.length > 140) return { error: 'The title must be 3 to 140 characters.', field: 'title' };
  if (f.message.length < 10 || f.message.length > 2000) return { error: 'The message must be 10 to 2,000 characters.', field: 'message' };
  return f;
}

export function statusAdminRoutes({ can, readBody, adminAudit }: AdminTools) {
  const app = new Hono<DataEnv>();
  app.use('*', can('status.manage'));

  app.get('/', async (c) => {
    const rows = await db()`SELECT i.*, u.email FROM status_incidents i LEFT JOIN app_users u ON u.id = i.created_by
      ORDER BY (i.status = 'open') DESC, i.starts_at DESC LIMIT 50`;
    return c.json({ incidents: rows.map(out) });
  });

  app.post('/', async (c) => {
    const b = await readBody(c);
    const f = read(b);
    if ('error' in f) return c.json(f, 400);
    // Planned work can be announced ahead; everything else starts now.
    let startsAt = new Date();
    if (f.kind === 'maintenance' && b.startsAtIso) {
      startsAt = new Date(String(b.startsAtIso));
      const ahead = startsAt.getTime() - Date.now();
      if (!(ahead > -3600_000 && ahead < 90 * 86400_000)) return c.json({ error: 'Choose a start within the next 90 days.', field: 'startsAtIso' }, 400);
    }
    const id = `inc_${crypto.randomBytes(8).toString('hex')}`;
    const [row] = await db()`INSERT INTO status_incidents (id, kind, title, message, impact, starts_at, created_by)
      VALUES (${id}, ${f.kind}, ${f.title}, ${f.message}, ${f.impact}, ${startsAt.toISOString()}, ${c.get('caller')!.uid}) RETURNING *`;
    await adminAudit(c, 'STATUS_POST', 'status_incident', id, { metadata: { ...f, startsAt: startsAt.toISOString() } });
    return c.json({ incident: out(row!) }, 201);
  });

  /** Changes the words; `close: true` also ends it. A closed one stays as it was published. */
  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const sql = db();
    const [before] = ID.test(id) ? await sql`SELECT * FROM status_incidents WHERE id = ${id}` : [];
    if (!before) return c.json({ error: 'Not found.' }, 404);
    const b = await readBody(c);
    const f = read({ kind: before.kind, title: b.title ?? before.title, message: b.message ?? before.message, impact: b.impact ?? before.impact });
    if ('error' in f) return c.json(f, 400);
    const close = b.close === true;
    // Only what this person had on screen is replaced, and planned work called off early never ends before it starts.
    const [row] = await sql`UPDATE status_incidents SET title = ${f.title}, message = ${f.message}, impact = ${f.impact},
        status = CASE WHEN ${close} THEN 'resolved' ELSE status END, resolved_at = CASE WHEN ${close} THEN now() END,
        starts_at = CASE WHEN ${close} THEN LEAST(starts_at, now()) ELSE starts_at END
      WHERE id = ${id} AND status = 'open' AND message = ${typeof b.seenMessage === 'string' ? b.seenMessage : before.message} RETURNING *`;
    if (!row) return c.json({ error: before.status === 'open' ? 'Someone else changed this. Reload and try again.' : 'This is already closed.', code: 'changed' }, 409);
    await adminAudit(c, close ? 'STATUS_CLOSE' : 'STATUS_UPDATE', 'status_incident', id, {
      metadata: { before: { title: before.title, message: before.message, impact: before.impact }, after: { title: f.title, message: f.message, impact: f.impact } },
    });
    return c.json({ incident: out(row) });
  });
  return app;
}
