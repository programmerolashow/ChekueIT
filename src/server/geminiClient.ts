import { GoogleGenAI } from '@google/genai';

/** Tried in this order. The second and third are backups for when a key's quota runs out. */
const KEY_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3'] as const;

export function geminiKeys(): string[] {
  return [...new Set(KEY_NAMES.map((n) => process.env[n]?.trim()).filter((k): k is string => !!k))];
}

export interface GeminiClient {
  /** Which key this is, for logs. Never the key itself. */
  name: string;
  key: string;
  ai: GoogleGenAI;
}

const clients = new Map<string, GoogleGenAI>();
/** "key model" -> when to try that pair again. Google counts quota per model. */
const resting = new Map<string, number>();

/** The clients to try for a model: keys that recently ran out are left out, unless all of them did. */
export function getGeminiClients(model: string): GeminiClient[] {
  const all = geminiKeys().map((key, i) => {
    let ai = clients.get(key);
    if (!ai) clients.set(key, (ai = new GoogleGenAI({ apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } })));
    return { name: `key ${i + 1}`, key, ai };
  });
  if (!all.length) {
    console.error('[config] No GEMINI_API_KEY is set.');
    throw new Error('AI analysis is not available right now.');
  }
  const ready = all.filter((c) => (resting.get(`${c.key} ${model}`) ?? 0) <= Date.now());
  return ready.length ? ready : all;
}

/** Skips a key for a model: an hour when its daily quota is gone or it is refused, otherwise a minute. */
export function restGeminiKey(client: GeminiClient, model: string, long: boolean): void {
  resting.set(`${client.key} ${model}`, Date.now() + (long ? 3_600_000 : 60_000));
}
