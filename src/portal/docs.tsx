/**
 * Developer documentation pages. Every behaviour described here is implemented
 * in src/worker/publicApi.ts; anything not built yet is labelled "Planned".
 */
import type { ReactNode } from 'react';
import { useState } from 'react';
import { copyText } from '../lib/clipboard';
import { Badge, cx } from '../components/ui/primitives';
import { Check, Copy } from '../components/ui/icons';
import { API_VERSION_DATE, ERROR_CODES, EVENTS, SCOPES } from '../shared/openapi';
import { linkOrigin } from '../shared/site';
import { Link } from './Link';

/* --------------------------------------------------------------- Blocks */

export function H1({ children, lead }: { children: ReactNode; lead?: ReactNode }) {
  return (
    <div className="mb-8">
      <h1 className="text-[26px] sm:text-[28px] font-semibold text-ink leading-tight [overflow-wrap:anywhere]">{children}</h1>
      {lead && <p className="text-[15px] text-ink-muted mt-2 leading-7 max-w-3xl">{lead}</p>}
    </div>
  );
}
export function H2({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-lg font-semibold text-ink mt-10 mb-3 scroll-mt-32 sm:scroll-mt-20">
      {children}
    </h2>
  );
}
export function P({ children }: { children: ReactNode }) {
  return <p className="text-[14.5px] text-ink-muted leading-7 my-3 max-w-3xl">{children}</p>;
}
export function C({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[12.5px] sm:text-[13px] bg-sunken text-ink px-1.5 py-0.5 rounded-md [overflow-wrap:anywhere] [box-decoration-break:clone]">{children}</code>;
}
C.showsCode = true; // header and code names are never translated (src/i18n/jsx.ts)
export function Callout({ tone = 'neutral', children }: { tone?: 'neutral' | 'warn'; children: ReactNode }) {
  return (
    <div className={cx('my-5 px-4 py-3 rounded-2xl text-[14px] leading-6 max-w-3xl', tone === 'warn' ? 'bg-risk-elevated-soft text-risk-elevated-ink' : 'bg-sunken text-ink-muted')}>
      {children}
    </div>
  );
}
export function UL({ children }: { children: ReactNode }) {
  return <ul className="list-disc ps-5 space-y-1.5 text-[14.5px] text-ink-muted leading-7 my-3 max-w-3xl">{children}</ul>;
}

export function CodeTabs({ samples }: { samples: Record<string, string> }) {
  const langs = Object.keys(samples);
  const [lang, setLang] = useState(langs[0]);
  const [copied, setCopied] = useState(false);
  const code = samples[lang];
  return (
    <div className="my-5 max-w-3xl rounded-2xl border border-line overflow-hidden">
      <div className="flex items-center gap-1 px-2 py-1.5 bg-sunken border-b border-line overflow-x-auto scrollbar-none">
        {langs.map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={cx('h-8 sm:h-7 px-3 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0', l === lang ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink')}
          >
            {l}
          </button>
        ))}
        <button
          type="button"
          aria-label="Copy code"
          onClick={async () => {
            if (await copyText(code)) {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }
          }}
          className="ms-auto shrink-0 size-8 sm:size-7 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink"
        >
          {copied ? <Check weight="bold" className="size-4" /> : <Copy className="size-4" />}
        </button>
      </div>
      <pre className="p-3.5 sm:p-4 text-[11.5px] sm:text-[12.5px] leading-5 font-mono text-ink overflow-x-auto bg-surface max-h-[480px]">{code}</pre>
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <>
      {/* Phones: one card per row, label above value. */}
      <div className="sm:hidden my-5 border border-line rounded-2xl divide-y divide-line">
        {rows.map((r, i) => (
          <dl key={i} className="px-3.5 py-3 space-y-1.5 text-[13px]">
            {r.map((cell, j) => (
              <div key={j} className={j === 0 ? 'text-ink font-medium [overflow-wrap:anywhere]' : 'text-ink-muted [overflow-wrap:anywhere]'}>
                {j > 0 && <dt className="text-[11px] uppercase tracking-[0.06em] text-ink-faint">{head[j]}</dt>}
                <dd>{cell}</dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
      <div className="hidden sm:block my-5 max-w-3xl overflow-x-auto border border-line rounded-2xl">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="bg-sunken text-start">
              {head.map((h) => (
                <th key={h} className="px-3.5 py-2 font-medium text-ink">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line align-top">
                {r.map((cell, j) => (
                  <td key={j} className="px-3.5 py-2 text-ink-muted">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const BASE = `${typeof window !== 'undefined' ? linkOrigin(window.location.origin) : ''}/api/v1`;

/* ---------------------------------------------------------------- Home */

const PRODUCTS: Array<{ name: string; endpoint: string | null; description: string }> = [
  { name: 'URL verification', endpoint: 'POST /v1/verify/url', description: 'Redirects, TLS, domain age, lexical signals and threat-intelligence providers, with context matching.' },
  { name: 'QR verification', endpoint: 'POST /v1/verify/qr', description: 'Send the decoded text or the image. A link is analysed like a URL; a signed ChekueIT code is checked against the issuer’s key.' },
  { name: 'Document verification', endpoint: 'POST /v1/verify/document', description: 'AI forensics of the exact PDF or image plus issuer-record matching.' },
  { name: 'Issuer record check', endpoint: 'POST /v1/issuers/verify-document', description: 'Exact match of a file or SHA-256 against records from verified organisations.' },
  { name: 'Email verification', endpoint: null, description: 'Sender, link and attachment analysis for suspicious emails.' },
  { name: 'Message verification', endpoint: null, description: 'SMS and chat message scam analysis.' },
  { name: 'Certificate verification', endpoint: null, description: 'Verification of certificates issued through ChekueIT.' },
];

export function DevelopersHome() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6">
      <section className="py-14 sm:py-20 max-w-3xl">
        <Badge tone="brand">API {API_VERSION_DATE}</Badge>
        <h1 className="text-3xl sm:text-4xl font-semibold text-ink leading-tight mt-4">Verification you can build into your product</h1>
        <p className="text-[16px] text-ink-muted mt-4 leading-7">
          Check links, QR codes and documents from your own systems with one REST API. Results explain what was checked, what was found and what could not be
          checked.
        </p>
        <div className="flex flex-wrap gap-3 mt-7">
          <Link href="/developers/docs/quickstart" className="h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium inline-flex items-center hover:bg-brand-hover">
            Quickstart
          </Link>
          <Link href="/developers/docs/api-reference" className="h-11 px-5 rounded-full border border-line-strong bg-surface text-ink text-sm font-medium inline-flex items-center hover:bg-sunken">
            API reference
          </Link>
          <a href="/#/integrations" className="h-11 px-5 rounded-full text-ink-muted text-sm font-medium inline-flex items-center hover:text-ink">
            Get an API key
          </a>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-ink mb-4">Products</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.map((p) => (
            <div key={p.name} className="border border-line rounded-2xl p-5 bg-surface">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-ink">{p.name}</h3>
                {p.endpoint ? <Badge tone="low">Available</Badge> : <Badge>Planned</Badge>}
              </div>
              <p className="text-[13px] text-ink-muted mt-2 leading-6">{p.description}</p>
              {p.endpoint && <code className="block mt-3 text-[12px] font-mono text-ink-faint">{p.endpoint}</code>}
            </div>
          ))}
        </div>
      </section>

      <section className="mt-14">
        <h2 className="text-lg font-semibold text-ink mb-2">Your first request</h2>
        <CodeTabs
          samples={{
            cURL: `curl -X POST "${BASE}/verify/url" \\\n  -H "Authorization: Bearer $CHEKUEIT_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"url": "https://example.com"}'`,
            'Node.js': `const res = await fetch("${BASE}/verify/url", {\n  method: "POST",\n  headers: {\n    Authorization: \`Bearer \${process.env.CHEKUEIT_API_KEY}\`,\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({ url: "https://example.com" }),\n});\nconst { success, data, error } = await res.json();\nconsole.log(data.result.verdict, data.result.risk_score);`,
            Python: `import os, requests\n\nres = requests.post(\n    "${BASE}/verify/url",\n    headers={"Authorization": f"Bearer {os.environ['CHEKUEIT_API_KEY']}"},\n    json={"url": "https://example.com"},\n    timeout=60,\n)\nbody = res.json()\nprint(body["data"]["result"]["verdict"])`,
          }}
        />
      </section>

      <section className="mt-14 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          ['Webhooks', 'Signed events when verifications finish.', '/developers/docs/webhooks'],
          ['Errors', 'Stable error codes and what to do about each.', '/developers/docs/errors'],
          ['Status', 'Live component health and incidents.', '/status'],
        ].map(([t, d, h]) => (
          <Link key={h} href={h} className="border border-line rounded-2xl p-5 hover:bg-sunken block">
            <div className="text-[15px] font-semibold text-ink">{t}</div>
            <div className="text-[13px] text-ink-muted mt-1">{d}</div>
          </Link>
        ))}
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- Pages */

const verifySignatureNode = `import crypto from "node:crypto";

// rawBody: the exact request body string (do not re-serialise parsed JSON)
export function verifyChekueitSignature(rawBody, header, secret, toleranceSec = 300) {
  const parts = (header ?? "").split(",").map((p) => p.split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex");
  const a = Buffer.from(expected);
  // Two v1 values for a day after you replace the secret: either may match.
  return parts.some(([k, v]) => {
    const b = Buffer.from(k === "v1" ? v ?? "" : "");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}`;

const verifySignaturePython = `import hashlib, hmac, time

def verify_chekueit_signature(raw_body: bytes, header: str, secret: str, tolerance: int = 300) -> bool:
    parts = [p.split("=", 1) for p in (header or "").split(",") if "=" in p]
    try:
        t = int(next((v for k, v in parts if k == "t"), "0"))
    except ValueError:
        return False
    if not t or abs(time.time() - t) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    # Two v1 values for a day after you replace the secret: either may match.
    return any(hmac.compare_digest(expected.encode(), v.encode()) for k, v in parts if k == "v1")`;

export const DOC_PAGES: Record<string, { title: string; render: () => ReactNode }> = {
  // Rendered by ApiReference; listed here for the sidebar and page title.
  'api-reference': { title: 'API reference', render: () => null },

  quickstart: {
    title: 'Quickstart',
    render: () => (
      <>
        <H1 lead="Make your first verification in about five minutes.">Quickstart</H1>
        <H2>1. Create a test key</H2>
        <P>
          First connect a GitHub or GitLab account under <a className="text-brand underline" href="/#/integrations/identity">Developers → Identity</a>. We read your public profile only.
        </P>
        <P>
          Sign in, open <a className="text-brand underline" href="/#/integrations/keys">Developers → API keys</a> and create a <strong>test</strong> key. It starts with{' '}
          <C>chk_test_</C> and is shown once. Keep it in your server’s secret settings (the examples read it as <C>CHEKUEIT_API_KEY</C>); never put it in browser or mobile code.
        </P>
        <H2>2. Verify a URL</H2>
        <CodeTabs
          samples={{
            cURL: `curl -X POST "${BASE}/verify/url" \\\n  -H "Authorization: Bearer $CHEKUEIT_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"url": "https://example.com", "intended_purpose": "Company homepage"}'`,
            'Node.js': `const res = await fetch("${BASE}/verify/url", {\n  method: "POST",\n  headers: { Authorization: \`Bearer \${process.env.CHEKUEIT_API_KEY}\`, "Content-Type": "application/json" },\n  body: JSON.stringify({ url: "https://example.com", intended_purpose: "Company homepage" }),\n});\nconst body = await res.json();\nif (!body.success) throw new Error(\`\${body.error.code}: \${body.error.message}\`);\nconsole.log(body.data.result);`,
            Python: `import os, requests\n\nbody = requests.post(\n    "${BASE}/verify/url",\n    headers={"Authorization": f"Bearer {os.environ['CHEKUEIT_API_KEY']}"},\n    json={"url": "https://example.com", "intended_purpose": "Company homepage"},\n    timeout=60,\n).json()\nif not body["success"]:\n    raise RuntimeError(body["error"]["code"])\nprint(body["data"]["result"])`,
          }}
        />
        <H2>3. Read the result</H2>
        <P>
          A completed verification has <C>status: "completed"</C> and a <C>result</C> with a <C>verdict</C>, a <C>risk_score</C> (0–100), plain-language{' '}
          <C>findings</C> and <C>recommendations</C>, and a list of <C>limitations</C>: what could not be checked. Read the limitations before treating a clean
          result as safe.
        </P>
        <Table
          head={['verdict', 'Meaning']}
          rows={[
            [<C>verified</C>, 'Confirmed by an authoritative record (documents: exact match with a verified issuer).'],
            [<C>safe_indicators</C>, 'Enough checks passed and nothing was found. Not a guarantee.'],
            [<C>suspicious</C>, 'Some risk signals. Ask for confirmation through another channel.'],
            [<C>high_risk</C>, 'Strong risk signals. Do not proceed.'],
            [<C>inconclusive</C>, 'Not enough evidence either way (for example too few providers answered).'],
            [<C>analysis_failed</C>, 'The analysis could not run. No conclusion should be drawn.'],
          ]}
        />
        <H2>4. Go further</H2>
        <UL>
          <li>
            Long-running checks: send <C>async: true</C> and listen for <Link className="text-brand underline" href="/developers/docs/webhooks">webhooks</Link>.
          </li>
          <li>
            Safe retries: add an <Link className="text-brand underline" href="/developers/docs/async-and-idempotency">Idempotency-Key</Link>.
          </li>
          <li>
            Try requests in the <a className="text-brand underline" href="/#/integrations/playground">dashboard playground</a> with your test key.
          </li>
        </UL>
      </>
    ),
  },

  authentication: {
    title: 'Authentication',
    render: () => (
      <>
        <H1 lead="Every request except the index and the OpenAPI spec needs an API key.">Authentication</H1>
        <CodeTabs samples={{ Header: 'Authorization: Bearer chk_test_…\n\n# or\nx-api-key: chk_test_…' }} />
        <H2>Key format</H2>
        <P>
          Keys are <C>chk_test_</C> or <C>chk_live_</C> followed by 48 hexadecimal characters. ChekueIT stores only a SHA-256 hash, so a lost key cannot be shown
          again: rotate it instead.
        </P>
        <H2>Scopes</H2>
        <P>Grant each key only what it needs. A request without the required scope fails with INSUFFICIENT_PERMISSIONS (403).</P>
        <Table head={['Scope', 'Allows']} rows={SCOPES.map((s) => [<C>{s.id}</C>, s.description])} />
        <H2>Rotation, expiry and revocation</H2>
        <UL>
          <li>Rotate: issues a new key with the same name, scopes and expiry; the old key stops working immediately.</li>
          <li>Expiry: optional, 1–730 days. Expired keys fail with API_KEY_EXPIRED.</li>
          <li>Revoke: immediate and permanent (API_KEY_REVOKED).</li>
          <li>Organisation keys: issued for an organisation; its owners can see and revoke them.</li>
        </UL>
      </>
    ),
  },

  environments: {
    title: 'Test and live environments',
    render: () => (
      <>
        <H1 lead="The key decides the environment. Data never crosses between them.">Test and live environments</H1>
        <Table
          head={['', 'Test (chk_test_)', 'Live (chk_live_)']}
          rows={[
            ['Purpose', 'Development, CI, the playground', 'Production traffic'],
            ['Checks', 'Real checks (not mocked)', 'Real checks'],
            ['Quota', 'Separate monthly test quota', 'Monthly live quota'],
            ['Visibility', 'Verifications and webhooks of the test environment only', 'Live only'],
            ['Webhook events', <><C>livemode: false</C></>, <><C>livemode: true</C></>],
          ]}
        />
        <Callout>
          The test environment runs the same analysis engine as live, so results are genuine; it is separated for quota, data and key-safety reasons. There are no
          canned or simulated test responses.
        </Callout>
      </>
    ),
  },

  'async-and-idempotency': {
    title: 'Async jobs and idempotency',
    render: () => (
      <>
        <H1 lead="Make long checks non-blocking and retries safe.">Async jobs and idempotency</H1>
        <H2 id="async">Async mode</H2>
        <P>
          By default a verification request waits for the result (URL and QR checks usually take 3–15 s; documents 60–150 s). Send <C>async: true</C> (JSON) or{' '}
          <C>async=true</C> (multipart) to get <C>202 Accepted</C> immediately with the verification id.
        </P>
        <UL>
          <li>URL, QR and issuer checks start at once (<C>status: "processing"</C>).</li>
          <li>Documents are queued (<C>status: "queued"</C>) and start within about a minute. The uploaded file is deleted when the job starts.</li>
          <li>
            Poll <C>GET /v1/verifications/{'{id}'}</C> or subscribe to <C>verification.completed</C> / <C>verification.failed</C>.
          </li>
          <li>Jobs not finished after 5 minutes are marked failed with VERIFICATION_TIMEOUT. Documents get 15 minutes once they start, and can wait up to 60 minutes for their turn when many arrive at once.</li>
        </UL>
        <H2 id="idempotency">Idempotency-Key</H2>
        <P>
          Add an <C>Idempotency-Key</C> header (1–255 characters, for example a UUID) to any verification request. Within 24 hours, repeating the same request
          with the same key returns the original response with <C>Idempotent-Replayed: true</C>, without running or charging again.
        </P>
        <UL>
          <li>Same key, different body: 409 IDEMPOTENCY_CONFLICT.</li>
          <li>Same key while the first request is still running: 409 IDEMPOTENCY_CONFLICT; retry shortly.</li>
          <li>Keys are scoped to the API key that used them.</li>
        </UL>
      </>
    ),
  },

  webhooks: {
    title: 'Webhooks',
    render: () => (
      <>
        <H1 lead="Receive signed events when verifications finish, instead of polling.">Webhooks</H1>
        <H2>Add an endpoint</H2>
        <P>
          In the dashboard (Developers → Webhooks) or with <C>POST /v1/webhooks</C>. Endpoints must be public HTTPS URLs; private and internal addresses are
          refused, and are re-checked before every delivery. The signing secret (<C>whsec_…</C>) is shown once.
        </P>
        <H2>Events</H2>
        <Table head={['Event', 'Sent when']} rows={EVENTS.map((e) => [<C>{e.id}</C>, e.description])} />
        <P>
          <C>webhook.test</C> is sent by the “Send test” action. One verification can produce several events (for example <C>verification.completed</C> and{' '}
          <C>url.high_risk</C>).
        </P>
        <H2>Payload</H2>
        <CodeTabs
          samples={{
            JSON: `{
  "id": "evt_9b1e…",
  "object": "event",
  "type": "verification.completed",
  "created": 1796465702,
  "livemode": false,
  "data": {
    "verification": { "id": "ver_…", "type": "url", "status": "completed", "result": { … } }
  }
}`,
          }}
        />
        <H2>Verify the signature</H2>
        <P>
          Each delivery has <C>ChekueIT-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</C>, where <C>v1</C> is HMAC-SHA256 of <C>"&lt;t&gt;.&lt;raw body&gt;"</C>{' '}
          keyed with your endpoint secret. Compute it over the raw body, compare in constant time, and reject old timestamps.
        </P>
        <CodeTabs samples={{ 'Node.js': verifySignatureNode, Python: verifySignaturePython }} />
        <H2>Replace the secret</H2>
        <P>
          Open the endpoint in the dashboard and choose “Replace secret”. You can stop the old secret at once, or let both work for 24 hours. During those hours the header has
          two <C>v1</C> values, one for each secret, and your code should accept either. Checks copied from this page or our SDK source before January 2027 read only
          one value: update them first.
        </P>
        <H2>Delivery and retries</H2>
        <UL>
          <li>Respond with any 2xx within 10 seconds. Redirects are not followed.</li>
          <li>Failed attempts are retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h (7 attempts in total).</li>
          <li>After 15 consecutive failures the endpoint is disabled; re-enable it in the dashboard.</li>
          <li>Failed deliveries can be retried manually from the dashboard delivery history, which shows every attempt with its answer and time.</li>
          <li>
            Deliveries can repeat: de-duplicate with the <C>ChekueIT-Delivery</C> header (equal to the event <C>id</C>).
          </li>
        </UL>
      </>
    ),
  },

  errors: {
    title: 'Errors',
    render: () => (
      <>
        <H1 lead="Every error uses the same envelope and a stable code.">Errors</H1>
        <CodeTabs
          samples={{
            JSON: `{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_PERMISSIONS",
    "message": "This API key lacks the \\"documents:verify\\" scope.",
    "details": { "required_scope": "documents:verify" }
  },
  "meta": { "request_id": "req_…", "timestamp": "…", "environment": "test" }
}`,
          }}
        />
        <P>Branch on <C>error.code</C>, not on the message. Quote <C>meta.request_id</C> (also the X-Request-Id header) when contacting support.</P>
        <H2>HTTP errors</H2>
        <Table head={['Code', 'HTTP', 'Meaning', 'Retry?']} rows={ERROR_CODES.map((e) => [<C>{e.code}</C>, e.status, e.description, e.retry])} />
        <H2>Verification failures</H2>
        <P>
          A request can succeed while the verification itself fails. Then <C>status</C> is <C>failed</C> and <C>error</C> holds one of:
        </P>
        <Table
          head={['error.code', 'Meaning']}
          rows={[
            [<C>VERIFICATION_FAILED</C>, 'The analysis could not be completed. No result was produced; retry.'],
            [<C>VERIFICATION_TIMEOUT</C>, 'The job did not finish within its time limit; retry.'],
            [<C>UNSUPPORTED_FILE_TYPE</C>, 'A queued file could not be read.'],
          ]}
        />
      </>
    ),
  },

  troubleshooting: {
    title: 'Troubleshooting',
    render: () => (
      <>
        <H1 lead="The problems people meet most, and what to do about them.">Troubleshooting</H1>
        <Table
          head={['What you see', 'Likely cause', 'What to do']}
          rows={[
            [<C>401</C>, 'The key is missing from the header, incomplete, expired or revoked.', <>Send <C>Authorization: Bearer</C> followed by the whole key. Check its state in the dashboard.</>],
            [<C>INSUFFICIENT_PERMISSIONS</C>, 'The key may not use this endpoint.', <>Read <C>details.required_scope</C> and use a key with that scope.</>],
            [<C>VERIFICATION_NOT_FOUND</C>, 'The check was made with a key of another account, or in the other environment.', 'Use a key from the same account and environment. Test and live data are kept apart.'],
            [<C>RATE_LIMIT_EXCEEDED</C>, 'Too many requests in one minute.', <>Wait for the seconds in <C>Retry-After</C>, then continue more slowly.</>],
            [<C>QUOTA_EXCEEDED</C>, 'The quota for this month is used up.', <>Wait for the date in <C>details.resets_at</C> or move to a larger plan. Trying again sooner does not help.</>],
            [<C>queued</C>, 'The check runs in the background.', 'Wait for the webhook, or ask for the verification again after a few seconds.'],
            [<C>inconclusive</C>, 'This is an answer, not an error: there was not enough evidence.', <>Treat it as unknown, never as safe. <C>limitations</C> says what was missing.</>],
            ['The webhook signature never matches', 'The body was parsed and written again, the secret is from another endpoint, or the server clock is wrong.', 'Use the raw body exactly as it arrived, the secret of this endpoint and a correct clock.'],
            ['No webhook arrives', 'The address is not public HTTPS, the event is not selected, or the endpoint was turned off after repeated failures.', 'Use “Send test” in the dashboard, then open the delivery to see every attempt and its answer.'],
          ]}
        />
        <H2>Still stuck?</H2>
        <P>
          Look at <Link href="/status" className="text-brand underline">the status page</Link> first. Then <Link href="/developers/support" className="text-brand underline">write to us</Link> with the <C>request_id</C> and the time. Never send us your key.
        </P>
      </>
    ),
  },

  'rate-limits': {
    title: 'Rate limits and quotas',
    render: () => (
      <>
        <H1 lead="Two independent limits: requests per minute per key, and requests per month per environment.">Rate limits and quotas</H1>
        <H2>Rate limit</H2>
        <P>
          Each key may make a set number of requests per rolling minute (Free plan: 10). Every authenticated response carries <C>X-RateLimit-Limit</C>,{' '}
          <C>X-RateLimit-Remaining</C> and <C>X-RateLimit-Reset</C> (unix seconds). Over the limit you get 429 RATE_LIMIT_EXCEEDED with <C>Retry-After</C>.
        </P>
        <H2>Monthly quota</H2>
        <P>
          Every accepted request counts toward the quota of the key’s environment, reads included (Developer Free: 250 live, 1,000 sandbox). Rejected requests,
          errors and checks that end as failed are free. Verification responses carry <C>X-Quota-Limit</C> and <C>X-Quota-Remaining</C>; at zero, new verifications get 429 QUOTA_EXCEEDED until
          the date in <C>resets_at</C>, while reads keep working. Paid plans reset on the day the subscription started, free plans on the 1st of the month in Lagos.
        </P>
        <H2>Other limits</H2>
        <Table
          head={['Limit', 'Free plan']}
          rows={[
            ['Upload size', '10 MB (or the platform maximum, if lower)'],
            ['Active keys', '1'],
            ['Webhook endpoints', '0 (from the Plus plan up)'],
            ['QR image size', '4 megapixels'],
            ['Request body', '20 MB'],
            ['Requests from one internet address', '1,000 a minute, all keys together'],
            ['Requests with a wrong key', '20 a minute from one internet address'],
          ]}
        />
        <P>Your current numbers are in the dashboard and at <C>GET /v1/usage</C> and <C>GET /v1/account</C>.</P>
      </>
    ),
  },

  security: {
    title: 'Security',
    render: () => (
      <>
        <H1 lead="How ChekueIT protects your data, and what we expect from integrations.">Security</H1>
        <H2>What we do</H2>
        <UL>
          <li>API keys are stored as SHA-256 hashes; webhook secrets are encrypted at rest (AES-256-GCM).</li>
          <li>Uploaded files are analysed and not stored. Verifications keep only the file name, type, size and SHA-256.</li>
          <li>Queued async files are deleted when the job starts.</li>
          <li>URL analysis never fetches private, loopback or reserved network addresses; webhook targets are checked the same way.</li>
          <li>Tenant isolation: a key sees only its owner’s (or organisation’s) data, in its own environment.</li>
          <li>Request logs never contain request bodies, files or keys. They are kept for 13 months, then deleted. If you delete your account, they go at once, unless a law or a dispute requires us to keep them.</li>
        </UL>
        <H2>What you should do</H2>
        <UL>
          <li>Keep keys on your server. Never ship them in web pages or mobile apps.</li>
          <li>Use test keys outside production and grant the minimum scopes.</li>
          <li>Rotate keys regularly and when people leave; set an expiry.</li>
          <li>Verify every webhook signature and reject stale timestamps.</li>
          <li>Treat results as risk assessments, not guarantees: act on <C>limitations</C>.</li>
        </UL>
      </>
    ),
  },

  versioning: {
    title: 'Versions and deprecation',
    render: () => (
      <>
        <H1 lead="What can change in the API, and how long you have to adapt.">Versions and deprecation</H1>
        <H2>Changes that do not break your code</H2>
        <P>These can arrive at any time in v1, so ignore fields and values you do not know:</P>
        <UL>
          <li>new endpoints, optional request fields, response fields and headers;</li>
          <li>new webhook event types, which you receive only after you subscribe to them;</li>
          <li>new error codes, always with a fitting HTTP status.</li>
        </UL>
        <H2>Changes that break your code</H2>
        <P>
          Removing or renaming a field or endpoint, changing what a value means, or making an optional field required needs a new version, such as <C>/v2</C>. The old
          version keeps working for at least 12 months after we announce its end.
        </P>
        <H2>How we tell you</H2>
        <UL>
          <li>The <Link className="text-brand underline" href="/developers/docs/changelog">changelog</Link> lists every change to the public API.</li>
          <li>A deprecated endpoint answers with a <C>Deprecation</C> header. Log it, so that you notice in time.</li>
          <li>
            We can only give less than 12 months for an urgent security threat, a legal requirement, abuse, or an event outside our control. We then tell you as early as we can and explain why in the changelog.
          </li>
        </UL>
      </>
    ),
  },

  sdks: {
    title: 'SDKs',
    render: () => (
      <>
        <H1 lead="The API is plain HTTPS + JSON and works from any language.">SDKs</H1>
        <Callout tone="warn">
          Official SDK packages are <strong>not yet published</strong> to npm or PyPI. Lightweight clients for JavaScript/TypeScript and Python, including webhook
          signature helpers, live in the ChekueIT repository under <C>sdks/</C> and can be vendored until packages are released.
        </Callout>
        <Table
          head={['Language', 'Status', 'Includes']}
          rows={[
            ['JavaScript / TypeScript', <Badge>Source available, unpublished</Badge>, 'Typed client, async polling, webhook verification'],
            ['Python', <Badge>Source available, unpublished</Badge>, 'Client, async polling, webhook verification'],
            ['Other languages', <Badge>Planned</Badge>, 'Generate a client from the OpenAPI spec meanwhile'],
          ]}
        />
        <H2>Generate a client</H2>
        <P>
          The OpenAPI 3.1 spec at <a className="text-brand underline" href="/api/v1/openapi.json">/api/v1/openapi.json</a> works with standard generators.
        </P>
      </>
    ),
  },

  guides: {
    title: 'Guides',
    render: () => (
      <>
        <H1 lead="Common integration patterns.">Guides</H1>
        <H2 id="links-in-messages">Check links before users open them</H2>
        <P>
          Call <C>POST /v1/verify/url</C> with <C>intended_purpose</C> (what the link claims to be) and, if known, <C>expected_domain</C>. Warn on{' '}
          <C>suspicious</C>, block on <C>high_risk</C>, and treat <C>inconclusive</C> as “unknown”, not “safe”.
        </P>
        <H2 id="payment-qr">Payment QR codes</H2>
        <P>
          Decode on the device and send the text as <C>payload</C> (fast), or send the photo (<C>file</C> / <C>image_base64</C>) and let ChekueIT decode it. Show
          the destination domain from <C>result.details.destination_domain</C> before the user pays.
        </P>
        <H2 id="documents">Document intake</H2>
        <UL>
          <li>Upload with <C>async=true</C> and an Idempotency-Key, then wait for <C>verification.completed</C>.</li>
          <li>
            Only <C>verified</C> means an issuer confirmed the exact file. If issuers send you their files’ SHA-256, use{' '}
            <C>POST /v1/issuers/verify-document</C> for an instant check.
          </li>
          <li>Pass <C>claimed_category</C> and <C>expected_issuer</C> to sharpen the analysis.</li>
        </UL>
        <H2 id="metadata">Correlating with your records</H2>
        <P>
          Attach up to 20 <C>metadata</C> strings (for example your customer or transaction id); they are returned on the verification and in webhooks.
        </P>
      </>
    ),
  },

  changelog: {
    title: 'Changelog',
    render: () => (
      <>
        <H1 lead="Changes to the public API. The current version is sent in the ChekueIT-Version header.">Changelog</H1>
        <H2>January 2027</H2>
        <UL>
          <li>
            Webhooks: after you replace a secret, the old one can keep working for 24 hours. <C>ChekueIT-Signature</C> then has two <C>v1</C> values.
          </li>
          <li>Dashboard: usage with response times and filters, a note on each key, and every webhook attempt.</li>
          <li>Creating and using keys needs a verified GitHub or GitLab account. Without one, requests answer <C>DEVELOPER_NOT_VERIFIED</C>. Approved organisations do not need this.</li>
          <li>You accept the API terms once, before you create a new key. Existing keys keep working.</li>
        </UL>
        <H2>{API_VERSION_DATE}</H2>
        <UL>
          <li>Versioned API v1: URL, QR (payload or image), document and issuer-record verification.</li>
          <li>One response envelope, stable error codes and request ids.</li>
          <li>Test and live keys with scopes, expiry, rotation and organisation keys.</li>
          <li>Per-key rate limits and monthly quotas with response headers.</li>
          <li>Async jobs, Idempotency-Key, verification listing with cursor pagination.</li>
          <li>Signed webhooks with retries, delivery history and manual retry.</li>
          <li>OpenAPI 3.1 spec at /api/v1/openapi.json; public status page.</li>
          <li>
            Deprecated: <C>POST /v1/verify</C> (use <C>POST /v1/verify/url</C>). It keeps working and returns a <C>Deprecation</C> header.
          </li>
        </UL>
      </>
    ),
  },
};

export function DocPage({ slug }: { slug: string }) {
  const page = DOC_PAGES[slug];
  if (!page)
    return (
      <>
        <H1 lead="This page does not exist.">Not found</H1>
        <Link href="/developers/docs/quickstart" className="text-brand underline">
          Go to the quickstart
        </Link>
      </>
    );
  return <article>{page.render()}</article>;
}
