/**
 * Shared AI orchestration for ChekueIT intelligence features (agreements,
 * conversations, recruitment, identity, media).
 *
 * - Strict JSON output against a response schema.
 * - Each attempt has its own timeout, then the next model is tried; failures surface as a plain
 *   message (details are logged without any submitted content).
 * - When a key's quota runs out, the same model is asked again with the next key first.
 * - Content parts (images, audio, video) can be passed alongside the prompt.
 */
import { ThinkingLevel } from '@google/genai';
import { geminiKeys, getGeminiClients, restGeminiKey, type GeminiClient } from '../geminiClient.ts';

export { ThinkingLevel };

export const INTEL_MODEL = 'gemini-4-hydrogen';
/** Tried in order when the primary model fails (overload, timeout). Must exist on API v1. */
const FALLBACK_MODELS = ['gemini-helium', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];

/** The same models, quickest first, for chat: someone is watching the screen. */
export const QUICK_MODELS = [...FALLBACK_MODELS].reverse().concat(INTEL_MODEL);

export type InlinePart = { inlineData: { mimeType: string; data: string } };

export interface GenerateJsonOptions {
  systemInstruction: string;
  schema: object;
  thinking?: ThinkingLevel;
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /**
   * Start the next model as well when the current one has not answered after
   * this long; the first good answer wins. For checks someone is waiting on.
   */
  hedgeMs?: number;
  /** Ask the quickest model first instead of the strongest. */
  quick?: boolean;
  /** Media parts sent before the text prompt. */
  parts?: InlinePart[];
  /** Tag for logs, e.g. "agreements". */
  tag: string;
  /** Message shown to the user when both attempts fail. */
  failureMessage?: string;
}

export class AiUnavailableError extends Error {}

export async function generateJson<T>(prompt: string, o: GenerateJsonOptions): Promise<T> {
  if (!geminiKeys().length) getGeminiClients(INTEL_MODEL); // throws the "not available" message
  // One attempt per model, in order.
  const models = o.quick ? QUICK_MODELS : [INTEL_MODEL, ...FALLBACK_MODELS];

  const attempt = async (model: string, controller: AbortController): Promise<T> => {
    const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 90_000);
    try {
      // Raced with the abort, in case the client does not stop by itself.
      const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timed out')), { once: true }));
      const ask = (client: GeminiClient) => Promise.race([
        aborted,
        client.ai.models.generateContent({
          model,
          contents: o.parts?.length ? { parts: [...o.parts, { text: prompt }] } : prompt,
          config: {
            systemInstruction: o.systemInstruction,
            thinkingConfig: { thinkingLevel: o.thinking ?? ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: o.schema,
            temperature: 0.2,
            abortSignal: controller.signal,
          },
        }),
      ]);
      const clients = getGeminiClients(model);
      for (let i = 0; ; i++) {
        try {
          const response = await ask(clients[i]);
          return JSON.parse((response.text ?? '').trim()) as T;
        } catch (err) {
          const quota = isQuotaError(err);
          if (!quota && !isKeyError(err)) throw err;
          restGeminiKey(clients[i], model, !quota || /PerDay/i.test(String(err)));
          if (i + 1 >= clients.length || controller.signal.aborted) throw err;
          console.warn(`[${o.tag}] ${clients[i].name} ${quota ? 'is out of quota' : 'was refused'} for ${model}, trying ${clients[i + 1].name}`);
        }
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const outcome = await new Promise<{ value: T }>((resolve, reject) => {
    const running = new Set<AbortController>();
    let next = 0;
    let hedge: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const start = () => {
      clearTimeout(hedge);
      if (done || next >= models.length) return;
      const n = ++next;
      const model = models[n - 1];
      const controller = new AbortController();
      const started = Date.now();
      running.add(controller);
      if (o.hedgeMs && next < models.length) hedge = setTimeout(start, o.hedgeMs);
      attempt(model, controller).then(
        (value) => {
          if (done) return;
          done = true;
          clearTimeout(hedge);
          running.delete(controller);
          for (const other of running) other.abort();
          if (n > 1) console.warn(`[${o.tag}] answered by ${model} after ${Date.now() - started} ms`);
          resolve({ value });
        },
        (err) => {
          running.delete(controller);
          if (done) return;
          // Quota is per model, so when every key is out the next model can still answer.
          console.warn(`[${o.tag}] AI attempt ${n} (${model}) failed after ${Date.now() - started} ms:`, err instanceof Error ? err.message.slice(0, 200) : 'unknown');
          if (next < models.length) start();
          else if (!running.size) {
            done = true;
            reject(err);
          }
        }
      );
    };
    start();
  }).then((r) => ({ ok: true as const, value: r.value }), (error: unknown) => ({ ok: false as const, error }));

  if (outcome.ok === true) return outcome.value;
  const { error } = outcome;
  console.error(`[${o.tag}] AI call failed on every model:`, error instanceof Error ? error.message.slice(0, 200) : 'unknown');
  if (isQuotaError(error)) {
    throw new AiUnavailableError('AI analysis is temporarily unavailable because the service is at capacity. Please try again later.');
  }
  throw new AiUnavailableError(o.failureMessage ?? 'The analysis could not be completed right now. Please try again in a moment.', { cause: error });
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|RESOURCE_EXHAUSTED|exceeded your current quota/i.test(msg);
}

/** The key itself is wrong, revoked or not allowed; another key may still work. */
function isKeyError(err: unknown): boolean {
  return /API_KEY_INVALID|API key not valid|API key expired|PERMISSION_DENIED|UNAUTHENTICATED/i.test(err instanceof Error ? err.message : String(err));
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Trims, collapses whitespace and caps a model-provided string. */
export function cleanStr(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}
export function cleanList(v: unknown, maxItems: number, maxLen: number): string[] {
  return Array.isArray(v) ? v.map((x) => cleanStr(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];
}
export function pickEnum<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(String(v)) ? (v as T) : fallback;
}
