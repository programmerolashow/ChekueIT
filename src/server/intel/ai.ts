/**
 * Shared AI orchestration for ChekueIT intelligence features (agreements,
 * conversations, recruitment, identity, media).
 *
 * - Strict JSON output against a response schema.
 * - Each attempt has its own timeout; one retry; failures surface as a plain
 *   message (details are logged without any submitted content).
 * - Content parts (images, audio, video) can be passed alongside the prompt.
 */
import { ThinkingLevel } from '@google/genai';
import { getGeminiClient } from '../geminiClient.ts';

export { ThinkingLevel };

export const INTEL_MODEL = 'gemini-4-hydrogen';

export type InlinePart = { inlineData: { mimeType: string; data: string } };

export interface GenerateJsonOptions {
  systemInstruction: string;
  schema: object;
  thinking?: ThinkingLevel;
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Media parts sent before the text prompt. */
  parts?: InlinePart[];
  /** Tag for logs, e.g. "agreements". */
  tag: string;
  /** Message shown to the user when both attempts fail. */
  failureMessage?: string;
}

export class AiUnavailableError extends Error {}

export async function generateJson<T>(prompt: string, o: GenerateJsonOptions): Promise<T> {
  const ai = getGeminiClient();
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 90_000);
    const started = Date.now();
    try {
      const response = await ai.models.generateContent({
        model: INTEL_MODEL,
        contents: o.parts?.length ? { parts: [...o.parts, { text: prompt }] } : prompt,
        config: {
          systemInstruction: o.systemInstruction,
          thinkingConfig: { thinkingLevel: o.thinking ?? ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: o.schema,
          temperature: 0.2,
          abortSignal: controller.signal,
        },
      });
      return JSON.parse((response.text ?? '').trim()) as T;
    } catch (err) {
      lastErr = err;
      // Quota / rate limit: retrying immediately only burns more quota.
      if (isQuotaError(err)) {
        console.error(`[${o.tag}] AI quota or rate limit reached (429).`);
        throw new AiUnavailableError('AI analysis is temporarily unavailable because the service is at capacity. Please try again later.');
      }
      console.warn(`[${o.tag}] AI attempt ${attempt + 1} failed after ${Date.now() - started} ms:`, err instanceof Error ? err.message.slice(0, 200) : 'unknown');
    } finally {
      clearTimeout(timer);
    }
  }
  console.error(`[${o.tag}] AI call failed twice:`, lastErr instanceof Error ? lastErr.message.slice(0, 200) : 'unknown');
  throw new AiUnavailableError(o.failureMessage ?? 'The analysis could not be completed right now. Please try again in a moment.');
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|RESOURCE_EXHAUSTED|exceeded your current quota/i.test(msg);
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
