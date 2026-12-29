/**
 * Sentry conversation history (signed-in users only; guests are never stored).
 *
 *   GET    /api/data/assistant/conversations       my recent conversations
 *   GET    /api/data/assistant/conversations/:id   one conversation's messages
 *   DELETE /api/data/assistant/conversations/:id   delete one of mine
 *
 * The chat turn itself is POST /api/assistant/message (index.ts), because it
 * meters every check Sentry runs with the same quota as the check pages.
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import type { SentryMessage, SentryToolResult } from '../types/assistant.ts';
import { optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';

const ID_RE = /^cnv_[a-f0-9]{20}$/;
const hex = (n: number) => crypto.randomBytes(n).toString('hex');

export const assistantData = new Hono<DataEnv>();
// Not '*': Browser Guard mounts this next to its own message route, which signs in differently.
assistantData.use('/conversations/*', optionalAuth, requireUser);

assistantData.get('/conversations', async (c) => {
  const me = c.get('caller')!;
  const rows = await db()`
    SELECT id, title, channel, updated_at FROM assistant_conversations
    WHERE user_id = ${me.uid} ORDER BY updated_at DESC LIMIT 30`;
  return c.json({
    conversations: rows.map((r) => ({ id: r.id, title: r.title, channel: r.channel, updatedAtIso: new Date(r.updated_at as string).toISOString() })),
  });
});

assistantData.get('/conversations/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID_RE.test(id)) return c.json({ error: 'Conversation not found.' }, 404);
  const sql = db();
  const [conv] = await sql`SELECT id, title FROM assistant_conversations WHERE id = ${id} AND user_id = ${me.uid}`;
  if (!conv) return c.json({ error: 'Conversation not found.' }, 404);
  const msgs = await sql`SELECT id, role, content, tool_results, created_at FROM assistant_messages
                         WHERE conversation_id = ${id} ORDER BY created_at, id LIMIT 200`;
  return c.json({
    id: conv.id,
    title: conv.title,
    messages: msgs.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      toolResults: m.tool_results as SentryToolResult[],
      createdAtIso: new Date(m.created_at as string).toISOString(),
    })) satisfies SentryMessage[],
  });
});

assistantData.delete('/conversations/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID_RE.test(id)) return c.json({ error: 'Conversation not found.' }, 404);
  const rows = await db()`DELETE FROM assistant_conversations WHERE id = ${id} AND user_id = ${me.uid} RETURNING id`;
  if (!rows.length) return c.json({ error: 'Conversation not found.' }, 404);
  return c.json({ ok: true });
});

/** Loads the last turns of a user's conversation, or null if it isn't theirs. */
export async function loadHistory(userId: string, conversationId: string) {
  if (!ID_RE.test(conversationId)) return null;
  const sql = db();
  const [conv] = await sql`SELECT id FROM assistant_conversations WHERE id = ${conversationId} AND user_id = ${userId}`;
  if (!conv) return null;
  const rows = await sql`SELECT role, content FROM (
      SELECT role, content, created_at, id FROM assistant_messages WHERE conversation_id = ${conversationId}
      ORDER BY created_at DESC, id DESC LIMIT 8) t ORDER BY created_at, id`;
  return rows.map((r) => ({ role: r.role as 'user' | 'assistant', content: String(r.content) }));
}

/** Stores one exchange; creates the conversation when none is given. Returns its id. */
export async function saveExchange(p: {
  userId: string;
  conversationId: string | null;
  userText: string;
  reply: string;
  toolResults: SentryToolResult[];
}): Promise<string> {
  const sql = db();
  let id = p.conversationId;
  if (!id) {
    id = `cnv_${hex(10)}`;
    const title = p.userText.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Conversation';
    await sql`INSERT INTO assistant_conversations (id, user_id, title) VALUES (${id}, ${p.userId}, ${title})`;
  } else {
    await sql`UPDATE assistant_conversations SET updated_at = now() WHERE id = ${id} AND user_id = ${p.userId}`;
  }
  await sql`INSERT INTO assistant_messages (id, conversation_id, role, content) VALUES (${`msg_${hex(10)}`}, ${id}, 'user', ${p.userText.slice(0, 8000)})`;
  await sql`INSERT INTO assistant_messages (id, conversation_id, role, content, tool_results, created_at)
            VALUES (${`msg_${hex(10)}`}, ${id}, 'assistant', ${p.reply.slice(0, 8000)}, ${JSON.stringify(p.toolResults)}::jsonb, now() + interval '1 millisecond')`;
  return id;
}
