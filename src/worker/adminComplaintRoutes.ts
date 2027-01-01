/**
 * Administration → Complaints, and → Developer queue.
 *
 * Reading and notes need complaints.read / complaints.note and stay inside the
 * role's categories (rbac.ts complaintScope); talking to the customer and
 * deciding need complaints.manage; the technical side needs complaints.develop,
 * which only the Super admin has. Each change is in the complaint's own history
 * and in the admin audit trail.
 */
import { Hono, type Context } from 'hono';
import {
  acceptDevTicket, addNote, assignComplaint, ComplaintError, devNote, devProgress, devTicket, escalate, FILE_ID, fileForStaff, isSupportAction, listComplaints, listDevTickets,
  recallEscalation, requireInScope, responseTimes, returnToSupport, staffComplaint, staffPeople, supportAction, supportMessage, updateComplaint, type Staff,
} from '../server/complaints.ts';
import type { AdminTools } from './adminRoutes.ts';
import { laterOf, storeComplaintFile } from './complaintRoutes.ts';
import type { DataEnv } from './dataRoutes.ts';
import { readPrivateFile } from './evidenceStore.ts';

const who = (c: Context<DataEnv>): Staff => ({ uid: c.get('caller')!.uid, role: c.get('caller')!.adminRole! });
const paging = (c: Context) => ({ limit: Math.min(Math.max(Number(c.req.query('limit')) || 25, 1), 100), offset: Math.max(Number(c.req.query('offset')) || 0, 0) });
const onError = (err: Error, c: Context) => {
  if (err instanceof ComplaintError) return c.json({ error: err.message, field: err.field, code: err.code }, err.status);
  throw err;
};

export function complaintAdminRoutes({ can, readBody, adminAudit }: AdminTools) {
  const app = new Hono<DataEnv>();
  app.onError(onError);
  const shown = async (c: Context<DataEnv>, id: string, status: 200 | 201 = 200) => c.json({ complaint: await staffComplaint(who(c), id) }, status);

  app.get('/', can('complaints.read'), async (c) => {
    const q = c.req.query();
    return c.json(await listComplaints(who(c), { queue: q.queue, category: q.category, priority: q.priority, assignee: q.assignee, q: q.q, ...paging(c) }));
  });
  app.get('/response-times', can('complaints.read'), async (c) => c.json(await responseTimes(who(c), [7, 30, 90].includes(Number(c.req.query('days'))) ? Number(c.req.query('days')) : 30)));
  app.get('/people', can('complaints.manage'), async (c) => c.json({ people: await staffPeople() }));
  app.get('/:id', can('complaints.read'), async (c) => shown(c, c.req.param('id')));

  app.get('/:id/files/:file', can('complaints.read'), async (c) => {
    await requireInScope(who(c), c.req.param('id'));
    const f = FILE_ID.test(c.req.param('file')) ? await fileForStaff(c.req.param('id'), c.req.param('file')) : null;
    const file = f && (await readPrivateFile(String(f.storage_key), String(f.name)));
    if (!file) return c.json({ error: 'Not found.' }, 404);
    await adminAudit(c, 'COMPLAINT_FILE_VIEW', 'complaint', c.req.param('id'), { metadata: { file: c.req.param('file') } });
    return file;
  });
  // visibleToCustomer must be said out loud: a file is internal unless asked otherwise.
  app.post('/:id/files', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    await requireInScope(who(c), id);
    const b = await readBody(c);
    const refused = await storeComplaintFile(c, id, { ...who(c), customerCanSee: b.visibleToCustomer === true }, b);
    if (refused) return refused;
    await adminAudit(c, 'COMPLAINT_FILE_ADD', 'complaint', id, { metadata: { visibleToCustomer: b.visibleToCustomer === true } });
    return shown(c, id, 201);
  });

  app.post('/:id/messages', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    const b = await readBody(c);
    await requireInScope(who(c), id);
    await supportMessage(who(c), id, b.message, b.ask === true, laterOf(c));
    await adminAudit(c, 'COMPLAINT_MESSAGE', 'complaint', id, { metadata: { asked: b.ask === true } });
    return shown(c, id, 201);
  });
  app.post('/:id/action', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    const b = await readBody(c);
    if (!isSupportAction(b.action)) return c.json({ error: 'Choose what to do.' }, 400);
    const done = await supportAction(who(c), id, b.action, b, laterOf(c));
    await adminAudit(c, `COMPLAINT_${b.action.toUpperCase()}`, 'complaint', id, { metadata: { from: done.was, to: done.now } });
    return shown(c, id);
  });
  app.patch('/:id', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    const changed = await updateComplaint(who(c), id, await readBody(c));
    if (Object.keys(changed).length) await adminAudit(c, 'COMPLAINT_UPDATE', 'complaint', id, { metadata: changed });
    return shown(c, id);
  });
  app.post('/:id/assign', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    const { to } = await readBody(c);
    await assignComplaint(who(c), id, to, laterOf(c));
    await adminAudit(c, 'COMPLAINT_ASSIGN', 'complaint', id, { metadata: { to: typeof to === 'string' ? to : null } });
    return shown(c, id);
  });
  app.post('/:id/notes', can('complaints.note'), async (c) => {
    const b = await readBody(c);
    if (b.kind !== 'support' && b.kind !== 'developer') return c.json({ error: 'Choose who the note is for.' }, 400);
    await addNote(who(c), c.req.param('id'), b.kind, b.note, laterOf(c));
    await adminAudit(c, 'COMPLAINT_NOTE', 'complaint', c.req.param('id'), { metadata: { kind: b.kind } });
    return shown(c, c.req.param('id'), 201);
  });
  app.post('/:id/escalate', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    const escalation = await escalate(who(c), id, await readBody(c), laterOf(c));
    await adminAudit(c, 'COMPLAINT_ESCALATE', 'complaint', id, { metadata: { escalation } });
    return shown(c, id, 201);
  });
  app.post('/:id/recall', can('complaints.manage'), async (c) => {
    const id = c.req.param('id');
    await recallEscalation(who(c), id, (await readBody(c)).note, laterOf(c));
    await adminAudit(c, 'COMPLAINT_RECALL', 'complaint', id, {});
    return shown(c, id);
  });
  return app;
}

export function developerQueueRoutes({ can, readBody, adminAudit }: AdminTools) {
  const app = new Hono<DataEnv>();
  app.onError(onError);
  app.use('*', can('complaints.develop'));
  const shown = async (c: Context<DataEnv>, id: string) => c.json({ ticket: await devTicket(who(c), id) });

  app.get('/', async (c) => c.json(await listDevTickets({ queue: c.req.query('queue'), ...paging(c) })));
  app.get('/:id', async (c) => shown(c, c.req.param('id')));
  app.post('/:id/accept', async (c) => {
    await acceptDevTicket(who(c), c.req.param('id'));
    await adminAudit(c, 'COMPLAINT_DEV_ACCEPT', 'complaintEscalation', c.req.param('id'), {});
    return shown(c, c.req.param('id'));
  });
  app.post('/:id/progress', async (c) => {
    const b = await readBody(c);
    await devProgress(who(c), c.req.param('id'), b, laterOf(c));
    await adminAudit(c, 'COMPLAINT_DEV_PROGRESS', 'complaintEscalation', c.req.param('id'), { metadata: { status: b.status } });
    return shown(c, c.req.param('id'));
  });
  app.post('/:id/notes', async (c) => {
    const b = await readBody(c);
    await devNote(who(c), c.req.param('id'), b.note, b.ask === true, laterOf(c));
    await adminAudit(c, 'COMPLAINT_DEV_NOTE', 'complaintEscalation', c.req.param('id'), { metadata: { asked: b.ask === true } });
    return shown(c, c.req.param('id'));
  });
  app.post('/:id/return', async (c) => {
    await returnToSupport(who(c), c.req.param('id'), (await readBody(c)).note, laterOf(c));
    await adminAudit(c, 'COMPLAINT_DEV_RETURN', 'complaintEscalation', c.req.param('id'), {});
    return shown(c, c.req.param('id'));
  });
  return app;
}
