/**
 * Configures the Cloudflare zone in front of ChekueIT, as described in
 * docs/deployment/cloudflare.md. Idempotent: safe to re-run.
 *
 *   npm run cf:setup              -> DRY RUN: shows what would change
 *   npm run cf:setup -- --apply   -> applies the changes
 *
 * Reads .env.cloudflare (gitignored; template: .env.cloudflare.example):
 *   CF_API_TOKEN       API token scoped to the zone (permissions listed in the template)
 *   CF_ZONE_ID         Zone ID (Cloudflare dashboard > domain > Overview, right column)
 *   CF_HOSTNAME        e.g. staging.example.com (the host these rules apply to)
 *   CF_ORIGIN_SECRET   same value as CLOUDFLARE_ORIGIN_SECRET on Cloud Run
 *   CF_DNS_TARGET      optional, default ghs.googlehosted.com (Cloud Run domain mapping)
 *   CF_PROXIED         "false" until Google shows the Cloud Run certificate as Active, then "true"
 *
 * Only rules whose description starts with "chekueit:<hostname>" are replaced;
 * any other rules already on the zone are preserved.
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.cloudflare' });

const APPLY = process.argv.includes('--apply');
const API = 'https://api.cloudflare.com/client/v4';

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`Missing ${name} in .env.cloudflare (see .env.cloudflare.example).`);
    process.exit(1);
  }
  return v;
}

const token = required('CF_API_TOKEN');
const zoneId = required('CF_ZONE_ID');
const hostname = required('CF_HOSTNAME').toLowerCase();
const originSecret = required('CF_ORIGIN_SECRET');
const dnsTarget = process.env.CF_DNS_TARGET?.trim() || 'ghs.googlehosted.com';
const proxied = (process.env.CF_PROXIED ?? 'false').trim().toLowerCase() === 'true';

if (originSecret.length < 32) {
  console.error('CF_ORIGIN_SECRET must be at least 32 characters.');
  process.exit(1);
}
if (!/^[a-z0-9.-]+$/.test(hostname)) {
  console.error(`CF_HOSTNAME "${hostname}" is not a valid hostname.`);
  process.exit(1);
}

const TAG = `chekueit:${hostname}`;
const hostExpr = `(http.host eq "${hostname}")`;

interface CfResponse<T> {
  success: boolean;
  errors: { code: number; message: string }[];
  result: T;
}

async function cf<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<CfResponse<T>>;
  if (!res.ok || !json.success) {
    const msg = json.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`${method} ${path} failed (${msg})`);
  }
  return json.result as T;
}

function log(action: string, detail: string) {
  console.log(`${APPLY ? '✔' : '•'} ${action.padEnd(14)} ${detail}`);
}

// ─── Zone settings ───────────────────────────────────────────────────────────
async function zoneSettings() {
  const wanted: Record<string, string> = {
    ssl: 'strict', // Full (strict)
    always_use_https: 'on',
    min_tls_version: '1.2',
    rocket_loader: 'off', // rewrites script loading; breaks the React app
  };
  for (const [id, value] of Object.entries(wanted)) {
    const current = await cf<{ value: string }>('GET', `/zones/${zoneId}/settings/${id}`);
    if (current.value === value) {
      log('setting ok', `${id} = ${value}`);
      continue;
    }
    if (APPLY) await cf('PATCH', `/zones/${zoneId}/settings/${id}`, { value });
    log('setting', `${id}: ${current.value} -> ${value}`);
  }
}

// ─── DNS ─────────────────────────────────────────────────────────────────────
async function dns() {
  type Rec = { id: string; type: string; content: string; proxied: boolean };
  const existing = await cf<Rec[]>('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`);
  const conflicting = existing.filter((r) => r.type !== 'CNAME');
  if (conflicting.length) {
    throw new Error(
      `${hostname} already has ${conflicting.map((r) => r.type).join(', ')} record(s). Remove them manually first; this script will not delete DNS records.`
    );
  }
  const record = { type: 'CNAME', name: hostname, content: dnsTarget, proxied, ttl: 1, comment: TAG };
  const cname = existing[0];
  if (!cname) {
    if (APPLY) await cf('POST', `/zones/${zoneId}/dns_records`, record);
    log('dns create', `CNAME ${hostname} -> ${dnsTarget} (proxied=${proxied})`);
  } else if (cname.content !== dnsTarget || cname.proxied !== proxied) {
    if (APPLY) await cf('PATCH', `/zones/${zoneId}/dns_records/${cname.id}`, record);
    log('dns update', `CNAME ${hostname}: ${cname.content}/proxied=${cname.proxied} -> ${dnsTarget}/proxied=${proxied}`);
  } else {
    log('dns ok', `CNAME ${hostname} -> ${dnsTarget} (proxied=${proxied})`);
  }
}

// ─── Rulesets (merge ours into each phase entrypoint) ────────────────────────
interface Rule {
  description: string;
  expression: string;
  action: string;
  action_parameters?: unknown;
  ratelimit?: unknown;
  enabled?: boolean;
}

async function upsertPhaseRules(phase: string, ours: Rule[]) {
  let existing: Rule[] = [];
  try {
    const rs = await cf<{ rules?: (Rule & { id?: string })[] }>('GET', `/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`);
    existing = rs.rules ?? [];
  } catch (err) {
    // 404 / "could not find entrypoint ruleset" = no rules in this phase yet.
    if (!/not find|10003|404/i.test(String(err))) throw err;
  }
  const others = existing
    .filter((r) => !r.description?.startsWith(TAG))
    .map(({ description, expression, action, action_parameters, ratelimit, enabled }) => ({
      description,
      expression,
      action,
      ...(action_parameters ? { action_parameters } : {}),
      ...(ratelimit ? { ratelimit } : {}),
      enabled,
    }));
  if (APPLY) await cf('PUT', `/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`, { rules: [...others, ...ours] });
  for (const r of ours) log(phase.replace('http_request_', '').replace('http_', ''), r.description);
  if (others.length) console.log(`  (kept ${others.length} existing rule(s) in ${phase})`);
}

async function transformRule() {
  await upsertPhaseRules('http_request_late_transform', [
    {
      description: `${TAG} origin auth header`,
      expression: hostExpr,
      action: 'rewrite',
      action_parameters: { headers: { 'X-Origin-Auth': { operation: 'set', value: originSecret } } },
      enabled: true,
    },
  ]);
}

async function cacheRules() {
  await upsertPhaseRules('http_request_cache_settings', [
    {
      description: `${TAG} bypass /api`,
      expression: `${hostExpr} and starts_with(http.request.uri.path, "/api/")`,
      action: 'set_cache_settings',
      action_parameters: { cache: false },
      enabled: true,
    },
    {
      description: `${TAG} cache /assets`,
      expression: `${hostExpr} and starts_with(http.request.uri.path, "/assets/")`,
      action: 'set_cache_settings',
      action_parameters: { cache: true, edge_ttl: { mode: 'respect_origin' }, browser_ttl: { mode: 'respect_origin' } },
      enabled: true,
    },
  ]);
}

async function rateLimitRules() {
  const zone = await cf<{ plan: { legacy_id: string } }>('GET', `/zones/${zoneId}`);
  const plan = zone.plan.legacy_id;
  const analysis = `(starts_with(http.request.uri.path, "/api/analyze/") or starts_with(http.request.uri.path, "/api/share"))`;
  const v1 = `starts_with(http.request.uri.path, "/api/v1/")`;
  const characteristics = ['ip.src', 'cf.colo.id'];

  // Free: 1 rule, 10 s period/timeout only. Equivalent of ~60 analysis req/min.
  const rules: Rule[] =
    plan === 'free'
      ? [
          {
            description: `${TAG} rate limit analysis`,
            expression: `${hostExpr} and ${analysis}`,
            action: 'block',
            ratelimit: { characteristics, period: 10, requests_per_period: 10, mitigation_timeout: 10 },
            enabled: true,
          },
        ]
      : [
          {
            description: `${TAG} rate limit analysis`,
            expression: `${hostExpr} and ${analysis}`,
            action: 'block',
            ratelimit: { characteristics, period: 60, requests_per_period: 60, mitigation_timeout: 60 },
            enabled: true,
          },
          {
            description: `${TAG} rate limit api v1`,
            expression: `${hostExpr} and ${v1}`,
            action: 'block',
            ratelimit: { characteristics, period: 60, requests_per_period: 120, mitigation_timeout: 60 },
            enabled: true,
          },
        ];
  if (plan === 'free') console.log('  (Free plan: one 10-second rate-limit rule; /api/v1 relies on the app limiter)');
  await upsertPhaseRules('http_ratelimit', rules);
}

async function main() {
  console.log(`Cloudflare setup for ${hostname} ${APPLY ? '(APPLYING)' : '(dry run; pass --apply to make changes)'}\n`);
  const steps: [string, () => Promise<void>][] = [
    ['Zone settings', zoneSettings],
    ['DNS', dns],
    ['Transform rule', transformRule],
    ['Cache rules', cacheRules],
    ['Rate limiting', rateLimitRules],
  ];
  let failed = 0;
  for (const [name, fn] of steps) {
    console.log(`\n${name}`);
    try {
      await fn();
    } catch (err) {
      failed++;
      console.error(`✘ ${name}: ${err instanceof Error ? err.message : err}`);
    }
  }
  console.log(
    failed
      ? `\n${failed} step(s) failed. Check the token permissions in .env.cloudflare.example.`
      : APPLY
      ? '\nDone. Verify: curl https://<service>.run.app/api/health -> 403, curl https://' + hostname + '/api/health -> 200'
      : '\nDry run complete. Re-run with --apply.'
  );
  process.exit(failed ? 1 : 0);
}

main();
