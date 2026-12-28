/** The saved language of an account, and emails in that language. */
import { createTranslator, type Catalogue, type Translator } from '../i18n/core.ts';
import { DEFAULT_LANGUAGE, languageOf } from '../shared/languages.ts';
import { db } from './db.ts';
import { renderEmail, type EmailParts, type RenderedEmail } from './emailTemplates.ts';
import emailText from './emailText.json' with { type: 'json' };

export async function preferredLanguage(uid: string): Promise<string> {
  const [r] = await db()`SELECT preferred_language FROM app_users WHERE id = ${uid}`;
  return languageOf(r?.preferred_language).code;
}

/** The account's language and home country, for Sentry. */
export async function accountContext(uid: string): Promise<{ language: string; country: string | null }> {
  const [r] = await db()`SELECT preferred_language, country FROM app_users WHERE id = ${uid}`;
  return { language: languageOf(r?.preferred_language).code, country: (r?.country as string | null) ?? null };
}

/** For mail sent to an address: the language of the account that uses it, else English. */
export async function languageForEmail(userId: string | null, email: string): Promise<string> {
  if (userId) return preferredLanguage(userId);
  const [r] = await db()`SELECT preferred_language FROM app_users WHERE lower(email) = ${email.toLowerCase()} LIMIT 1`;
  return languageOf(r?.preferred_language).code;
}

const made = new Map<string, Translator>();
/** The same email in another language. Text without a translation stays in English; links never change. */
export function localizeEmail(parts: EmailParts, code: string): RenderedEmail {
  const catalogue = (emailText as Record<string, Catalogue>)[code];
  if (code === DEFAULT_LANGUAGE || !catalogue) return renderEmail(parts);
  if (!made.has(code)) made.set(code, createTranslator(catalogue));
  const { t } = made.get(code)!;
  return renderEmail(
    {
      subject: t(parts.subject),
      greeting: t(parts.greeting),
      blocks: parts.blocks.map((b) => (b.kind === 'p' ? { ...b, text: t(b.text) } : b.kind === 'list' ? { ...b, items: b.items.map(t) } : { ...b, label: t(b.label) })),
      footer: t(parts.footer),
    },
    languageOf(code),
    t('Verify Before You Trust')
  );
}
