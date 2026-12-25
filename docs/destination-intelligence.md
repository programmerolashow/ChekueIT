# Destination Intelligence

Answers three questions for every link and QR code: where does it lead, why does that matter, and what is the safe way there? One service feeds link checks, QR checks, Sentry, Browser Guard and the public API.

## Flow

```
link or QR content
  → src/server/urlAnalyzer.ts      follow redirects safely, threat sources, domain record, score
  → src/server/destination/        pageHead.ts       what the page says about itself (text only)
                                   official.ts       which organisation, and its official website
                                   officialPages.ts  the exact page (sign-in, payment ...)
  → src/shared/destination.ts      one `destination` block on the signed report
  → web app · Sentry · Browser Guard · API (`result.details.destination`)
```

No new tables, environment variables or packages. The block is stored inside the existing report. Older reports without it still open.

## How an official website is chosen

1. **Which organisation?** Decided in this order: a look-alike address, an organisation's address inside another site's link, the website the user expected, an organisation named in the user's purpose, one named in the page title. If more than one organisation fits, none is suggested.
2. **Which website?** Only from organisations a ChekueIT administrator verified, then the reviewed list in `src/server/identity/lookalike.ts`. Never from AI output or search results.
3. **Is it live?** The domain must resolve publicly and must not redirect to a domain the organisation does not own. If the site blocks automated visits, the homepage is still offered and the evidence says it could not be opened.
4. **Which page?** The purpose is read from the user's words, then the link, then the page. ChekueIT reads the links on the official homepage and offers those whose visible words match, on the organisation's own HTTPS domain, that answer. Staff and admin pages are skipped. Several matches are all shown.
5. **No exact page?** The homepage is offered with a note saying the exact page could not be verified.

Successful lookups are reused for 30 minutes. A lookup stops after 8 seconds.

## Opening a link

| Result | Open button |
|---|---|
| No threats found, enough sources answered, destination resolved | Shown |
| Unverified, suspicious or unresolved | After ticking "I understand the risk" |
| High risk, confirmed malicious, private address, invalid | None |

Links use `noopener noreferrer`. Shared public reports never offer to open the checked link.

## Security

- Every redirect hop is checked before it is requested: protocol, private and reserved addresses, cloud metadata, and all DNS answers (`src/server/ssrf.ts`). Limits: 5 redirects, 4 seconds and 64 KB per page; 512 KB for official homepages.
- Pages are read as text. Nothing is rendered or run, and no images or icons are loaded, because loading them would contact the suspicious site.
- DNS can change between the check and the request. Workers cannot pin an address; the remaining protection is that Cloudflare Workers cannot reach private networks.
- Shared reports hide query values, fragments, sign-in details, long tokens and Wi-Fi passwords. The redacted copy is signed again. Reports shared earlier are redacted when they are read.

## Limits

- Redirects made by page scripts are not followed. A page refresh to another website is reported, not followed.
- Some official sites build their menu with scripts or block automated visits. For those, only the homepage can be offered.
- Built-in organisations are a reviewed list, not a registry. Domains are checked live, but ownership is only administrator-verified for organisations on ChekueIT.
- Domain expiry, registrar and name servers depend on the registry. Missing data is shown as unavailable and is not evidence of fraud.

## Third-party services

Cloudflare DNS over HTTPS, RDAP, and the threat sources ChekueIT already used. Nothing new was added.

Tests: `npm run test:destination`.
