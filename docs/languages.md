# Languages

The app, check results, Sentry, notifications and emails can be shown in 14 languages: English, Nigerian Pidgin,
Yorùbá, Hausa, Igbo, French, Arabic, Swahili, isiZulu, isiXhosa, Afrikaans, Twi, Ewe and Amharic.

`npm run i18n:check` prints how much of each area is translated. Text without a translation is shown in English.

## How it works

| Part | Where |
| --- | --- |
| List of languages | `src/shared/languages.ts` |
| Saved choice | `app_users.preferred_language`, `GET`/`PATCH /api/data/me/preferences` (own account only, checked against the list) |
| Texts found in the code | `src/i18n/catalog.json`, made by `npm run i18n:extract` |
| Translations | `src/i18n/locales/<code>.json`, English text to translation, downloaded only when chosen |
| Matching rules | `src/i18n/core.ts` |
| Drawing | `src/i18n/jsx.ts`: every React element passes through it, so pages need no extra code |
| Emails | `src/server/language.ts`, with the texts in `src/server/emailText.json` |
| Sentry | `languageInstruction()` in `src/shared/languages.ts`, added on the server from the saved choice |

- **Results are never changed.** A saved check stays as it was made. Its text is translated while it is drawn, so two
  members of one organisation can read the same record in different languages.
- **Left alone:** what people typed, web addresses, codes, reference numbers, amounts, monospace text, and anything
  marked `translate="no"`.
- **Right-to-left:** use logical classes (`ms-`, `pe-`, `start-`, `text-start`). Direction arrows mirror themselves.
- **The API** keeps its English messages and error codes.

## Adding or changing text

Write the English text in the page as usual, then:

```bash
npm run i18n:extract                               # refresh the catalogue
node scripts/i18n.mjs todo <folder> core,email     # list texts for a translator (id<TAB>English)
node scripts/i18n.mjs import yo <folder> done.txt  # check and save (id<TAB>translation)
npm run test:i18n
```

A new language needs one row in `src/shared/languages.ts` and an import.

## Not translated

- Administration pages, API reference and developer pages, legal pages.
- Text written by AI into a saved report (summary of a document or an agreement). It stays in the language it was made in.
- PDF downloads.

All translations were written by AI and need a native speaker's review before they are called finished.
