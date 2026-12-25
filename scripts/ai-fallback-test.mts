/** AI time limits and backup models (npm run test:ai). No network: Gemini is stubbed. */
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'test';
const { AiUnavailableError, generateJson, INTEL_MODEL } = await import('../src/server/intel/ai.ts');
type Act = 'busy' | 'hang' | 'quota' | 'junk' | number;
let plan: Act[] = [];
let asked: string[] = [];
let stopped = 0;
globalThis.fetch = (async (i: RequestInfo | URL, o?: RequestInit) => {
  const url = i instanceof Request ? i.url : String(i);
  const model = /models\/([^:]+)/.exec(url)![1];
  const act = plan[asked.push(model) - 1];
  const signal = o?.signal ?? (i instanceof Request ? i.signal : undefined);
  signal?.addEventListener('abort', () => stopped++, { once: true });
  if (act === 'busy') return new Response(JSON.stringify({ error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } }), { status: 503 });
  if (act === 'quota') return new Response(JSON.stringify({ error: { code: 429, message: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
  if (act === 'hang') return new Promise<Response>(() => undefined); // ignores the abort, like a stuck connection
  if (typeof act === 'number') await new Promise((r) => setTimeout(r, act));
  return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: act === 'junk' ? '{oops' : JSON.stringify({ model }) }] } }] });
}) as typeof fetch;
const warn = console.warn, error = console.error;
const run = async (p: Act[], o: { hedgeMs?: number; timeoutMs?: number }) => {
  plan = p; asked = []; stopped = 0;
  console.warn = console.error = () => undefined;
  const t = Date.now();
  try {
    return { value: (await generateJson<{ model: string }>('x', { systemInstruction: '', schema: {}, tag: 'test', ...o })).model, ms: Date.now() - t };
  } catch (e) {
    return { failed: e as Error, ms: Date.now() - t };
  } finally {
    console.warn = warn; console.error = error;
  }
};
await run([5], {}); // the first call also starts the client
let r = await run([5], { hedgeMs: 100 });
assert.equal(r.value, INTEL_MODEL);
await new Promise((x) => setTimeout(x, 200));
assert.equal(asked.length, 1, 'a quick answer uses one model only');
r = await run(['busy', 'junk', 5], {});
assert.equal(asked.length, 3);
assert.equal(r.value, asked[2]);
r = await run(['hang', 5], { hedgeMs: 100, timeoutMs: 5000 });
assert.equal(r.value, asked[1]);
assert.ok(r.ms < 1500, `took ${r.ms}`);
assert.ok(stopped >= 1, 'the slow request is stopped');
r = await run([400, 'busy', 'busy', 'busy'], { hedgeMs: 100, timeoutMs: 5000 });
assert.equal(r.value, INTEL_MODEL, 'the first model can still win after the backups fail');
r = await run(['hang', 'hang', 'hang', 'hang'], { hedgeMs: 50, timeoutMs: 400 });
assert.ok(r.failed instanceof AiUnavailableError && r.ms < 2500, `took ${r.ms}`);
r = await run(['hang', 5], { timeoutMs: 200 });
assert.equal(r.value, asked[1], 'without hedging the time limit moves on');
r = await run(['quota', 'quota', 'quota', 'quota'], {});
assert.match(r.failed!.message, /at capacity/);
console.log('AI fallback tests passed');
process.exit(0);
