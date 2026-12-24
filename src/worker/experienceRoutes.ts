/**
 * Rate ChekueIT and send feedback.
 *
 *   GET  /api/data/experience          my account type, whether to ask, my past ratings
 *   POST /api/data/experience          send feedback (once a day)
 *   POST /api/data/experience/result   was this result helpful? (own checks only)
 *   POST /api/data/experience/result/asked   closed that question without answering
 *   POST /api/data/experience/prompt   the rating question was shown, or answered with "Not Now"
 *
 * Reading everyone's feedback is in adminRoutes.ts (user_feedback.read).
 */
import { Hono } from 'hono';
import { looksSecret, parseFeedback } from '../shared/experienceFeedback.ts';
import { claimPrompt, dismissPrompt } from '../server/feedbackEngagement.ts';
import { accountTypeOf, markResultAsked, myFeedback, saveFeedback, saveResultFeedback } from '../server/experienceFeedback.ts';
import { optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';

export const experienceData = new Hono<DataEnv>();
experienceData.use('*', optionalAuth, requireUser);

experienceData.get('/', async (c) => c.json(await myFeedback(c.get('caller')!.uid)));

experienceData.post('/', async (c) => {
  const uid = c.get('caller')!.uid;
  const type = await accountTypeOf(uid);
  const f = parseFeedback(await c.req.json().catch(() => null), type);
  if (f.ok === false) return c.json({ error: f.error, field: f.field }, 400);
  const id = await saveFeedback(uid, type, f.value);
  if (!id) return c.json({ error: 'You already sent feedback today. You can send more tomorrow.', code: 'already_sent' }, 409);
  return c.json({ id }, 201);
});

experienceData.post('/result', async (c) => {
  const uid = c.get('caller')!.uid;
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const comment = typeof b.comment === 'string' && b.comment.trim() ? b.comment.trim() : null;
  if (typeof b.helpful !== 'boolean' || typeof b.verificationId !== 'string') return c.json({ error: 'Choose Yes or No.' }, 400);
  if (comment && comment.length > 500) return c.json({ error: 'Keep your answer under 500 characters.' }, 400);
  if (comment && looksSecret(comment)) return c.json({ error: 'Remove passwords, codes and card numbers from your answer. We never need them.' }, 400);
  if (!(await saveResultFeedback(uid, b.verificationId.slice(0, 128), b.helpful, comment))) return c.json({ error: 'Check not found.' }, 404);
  await markResultAsked(uid);
  return c.json({ ok: true });
});

experienceData.post('/result/asked', async (c) => {
  await markResultAsked(c.get('caller')!.uid);
  return c.json({ ok: true });
});

experienceData.post('/prompt', async (c) => {
  const uid = c.get('caller')!.uid;
  const action = ((await c.req.json().catch(() => null)) as { action?: unknown } | null)?.action;
  if (action === 'shown') return c.json({ show: await claimPrompt(uid) });
  if (action !== 'dismissed') return c.json({ error: 'Invalid request.' }, 400);
  await dismissPrompt(uid);
  return c.json({ show: false });
});
