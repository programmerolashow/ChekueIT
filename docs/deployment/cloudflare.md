# Cloudflare in front of ChekueIT

Cloudflare proxies the public domain (DNS, TLS, WAF, CDN, DDoS). The app itself
runs on **Cloud Run** next to **Cloud SQL**. It cannot run on Cloudflare
Workers/Pages: the URL analyser needs raw TCP/TLS sockets (`node:tls`, `node:net`)
and the MySQL driver needs TCP.

```
Browser ──HTTPS──▶ Cloudflare (proxy, WAF, cache) ──HTTPS + X-Origin-Auth──▶ Cloud Run ──▶ Cloud SQL
```

The server side is already in the code (`src/server/cloudflare.ts`):

- **Origin lock:** when `CLOUDFLARE_ORIGIN_SECRET` is set, the server rejects
  requests without a matching `X-Origin-Auth` header. That blocks anyone who
  bypasses Cloudflare by calling the `*.run.app` URL directly.
- **Real visitor IP:** rate limits use `CF-Connecting-IP`, but only once the
  origin secret has been verified. Otherwise all users behind one Cloudflare
  edge would share a single quota.
- **Cache headers:**
  - `/assets/*` gets `immutable, 1 year`.
  - HTML gets `no-cache`.
  - `/api/*` gets `no-store`.

## One-time setup (staging first)

Work through the steps in order.

**Automated:** steps 1 (DNS record), 2 (SSL/TLS, except HSTS), 3 (Transform
Rule), 4 (cache rules), 5 (rate limiting, Rocket Loader off) are applied by
`npm run cf:setup` (dry run) / `npm run cf:setup -- --apply`, configured from
`.env.cloudflare` (template: `.env.cloudflare.example`). Run it first with
`CF_PROXIED=false`, map the domain in Cloud Run, then set `CF_PROXIED=true` and
re-run once Google shows the certificate as Active. Still manual: the Cloud Run
domain mapping, HSTS, Secret Manager, Bot Fight Mode, and Firebase authorized
domains.

### 1. Map the domain to Cloud Run

- Cloud Run → service → **Manage custom domains** → add `staging.<your-domain>`.
- In Cloudflare DNS, add the record Google shows, usually a `CNAME` to
  `ghs.googlehosted.com`.
- Keep the record **DNS only (grey cloud)** until Google shows the certificate
  as *Active*. Google can't issue it while the record is proxied.
- Then switch the record to **Proxied (orange cloud)**.

### 2. SSL/TLS

- **SSL/TLS → Overview:** set **Full (strict)**.
- **Edge Certificates:**
  - Always Use HTTPS: **On**.
  - Minimum TLS: **1.2**.
  - HSTS: enable only after staging works; max-age 6 months, include subdomains.

### 3. Origin secret (Transform Rule)

1. Generate a secret:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
2. Go to **Rules → Transform Rules → Modify Request Header → Create rule**:
   - When: Hostname equals `staging.<your-domain>`
   - Then: **Set static** header `X-Origin-Auth` to the secret
3. In Cloud Run, store the secret in Secret Manager and expose it as
   `CLOUDFLARE_ORIGIN_SECRET`. Deploy.
4. Check that it works:
   - `curl https://<service>.run.app/api/health` should return `403`.
   - `curl https://staging.<your-domain>/api/health` should return `200`.

### 4. Caching

Go to **Caching → Cache Rules**:

- **Bypass cache** when URI path starts with `/api/`.
- **Eligible for cache, respect origin TTL** when URI path starts with `/assets/`.

Leave everything else on the default (HTML is sent `no-cache`, so deploys show
up immediately).

### 5. Security rules

- **Security → WAF → Rate limiting rules.** This backs up the app's own limits
  (35/min for analysis, 120/min general).
  - URI path starts with `/api/analyze/` or `/api/share`: 60 requests per
    minute per IP, then Block for 1 minute.
  - URI path starts with `/api/v1/`: 120 requests per minute per IP, then Block.
- **Bot Fight Mode:**
  - Leave it **off** if `/api/v1/*` serves server-to-server API customers, since
    it challenges non-browser clients.
  - Alternatively, use a WAF *Skip* rule for `/api/v1/`.
- **Speed → Optimization:** turn **Rocket Loader off**. It rewrites script
  loading and can break the React app.

### 6. Limits to know

- **Request body:** 100 MB on Free/Pro. The app caps JSON at 16 MB and files at
  10 MB, so this is fine.
- **Proxy read timeout:** 100 s. Document analysis takes up to about 60 s, which
  is within it.

### 7. Firebase Auth

Firebase console → Authentication → Settings → **Authorized domains**:

- Add `staging.<your-domain>` (and the production domain later).
- Remove domains you no longer use.

### 8. Environment

In Cloud Run, set:

- `APP_URL=https://staging.<your-domain>`
- `NODE_ENV=production`
- Everything else from `.env.example`. Put secrets in Secret Manager.

Production follows the same steps on the production hostname. The CTO applies
production database migrations.
