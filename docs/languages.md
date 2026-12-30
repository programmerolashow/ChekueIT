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
- **Right-to-left (Arabic) never changes the layout.** The page stays left-to-right, so the sidebar is on the left, Sentry
  on the right, and icons and buttons keep their places, on phones too. Only text turns: `src/i18n/direction.ts` marks each
  translated sentence and the `data-text-dir="rtl"` rules in `src/index.css` line it up on the right of its own box. Never
  set `dir="rtl"` on the page or on anything that holds more than text.
- **The API** keeps its English messages and error codes.

## Adding or changing text

Write the English text in the page as usual, then:

```bash
npm run i18n:extract                               # refresh the catalogue
node scripts/i18n.mjs todo <folder> core,email     # list texts for a translator (id<TAB>English)
node scripts/i18n.mjs import yo <folder> done.txt  # check and save (id<TAB>translation)
npm run test:i18n
```

The percentages count only texts the catalogue knows. After adding a page, also look at it in another language: text that
stays in English there was not found by `scripts/i18n-extract.mjs`.

A new language needs one row in `src/shared/languages.ts` and an import.

## Coverage (30 Dec 2026)

All 13 translated languages cover every page: the app, check results, Sentry, emails, server messages, landing and pricing,
the Terms, Privacy and Refund pages, the developer docs and API reference, the Developers dashboard and Administration.
Translated legal pages say that the English version applies if the two differ.

## For native speakers to check first

- **All:** risk levels (above all "Elevated" and "High"), levels of concern in agreements, "potentially unfavorable",
  issuer profile, signed claim, advance-fee request, analyst and viewer roles, "high velocity", phone and computer menu names.
- **Pidgin:** "Pass Medium", "E fit no favour you", "Results wey dey careful", "Dem don send am go higher level".
- **Yorùbá:** abala (clause), àníyàn levels, àpẹẹrẹ olùfúnni ìwé, ààbò ìsọdi-àṣírí (encryption), akérúkúrú líǹkì.
- **Hausa:** damuwa levels, samfuri and samfoti, a buɗe ga haɗari; it addresses the reader as "ka".
- **Igbo:** nkebi (clause), Nchegbu levels, zoro ezo and nzuzo (encryption), ọkpụkpọ òkù (invite).
- **French:** Préoccupation levels, constat, jumeau maléfique, affirmation signée.
- **Arabic:** مستوى مخاوف levels, نموذج (profile), الملاحظات (used for both findings and feedback), البيان الموقع.
- **isiZulu:** prefixes joined to numbers and names, isigatshana (clause), isitatimende esisayiniwe (signed claim), ukubhanqa (pairing).
- **isiXhosa:** prefixes joined to numbers and names, igatya (clause), ibango elityikityiweyo (signed claim), inkxalabo levels.
- **Swahili:** wasiwasi levels, tokeo (finding and result), dai lililosainiwa (signed claim), wasifu (issuer and device profile).
- **Afrikaans:** kommer levels, bose tweeling (evil twin), vooruitbetaling (advance fee), Android and Windows menu names.
- **Amharic:** አሳሳቢነት levels, እውቅና ይሰርዙ (revoke), የተፈረመ መረጃ (signed claim), phone and computer menu names.
- **Twi:** dadwene levels, nkyekyɛmu (clause), nhwɛsoɔ (profile). **Ewe:** dzitsitsi levels, kpukpui (clause), nɔnɔme (profile, status and format). Least certain overall.
- **Hausa:** "kowane" in the renewal sentence should be "kowace" before "shekara" (year).
- **isiXhosa, Ewe:** the words for "steal" (ukuba, fia) can also be read as "if" and "shows".
- **Terms, Privacy and Refund pages, all: first of everything.** They are promises to customers.
- **All, added 30 Dec 2026:** grace period, quota and rate limit, API scope, rotate and revoke a key, escalate, indicator, super admin, exchange rate.
- **Landing and pricing pages, all:** "degraded", "portal", "plans for", and the marketing lines.

## Not translated

- Code samples, code names and the API's own messages in its responses.
- Text written by AI into a saved report (summary of a document or an agreement). It stays in the language it was made in.
- PDF downloads.

All translations were written by AI and need a native speaker's review before they are called finished.
