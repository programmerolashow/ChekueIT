/**
 * Live health of the services ChekueIT runs on besides the threat lookups in
 * src/server/providerProbe.ts: payments, email, document reading, sign-in,
 * database, files, domain lookups. For Administration → Integrations only.
 * Every probe is one free, read-only request that returns no customer data.
 */
import { flutterwave, flutterwaveStatus } from '../server/billing/flutterwave.ts';
import { paddle, paddleStatus } from '../server/billing/paddle.ts';
import { paystack } from '../server/billing/paystack.ts';
import type { BillingProvider } from '../server/billing/types.ts';
import { config } from '../server/config.ts';
import { db } from '../server/db.ts';
import { veryfiHeaders, veryfiBase } from '../server/docintel/veryfi.ts';
import { emailConfigured } from '../server/email.ts';
import { cachedProbes, fromStatus, timed, PROBE_TIMEOUT_MS, type ProbeOutcome } from '../server/providerProbe.ts';
import { getSettings } from '../server/settings.ts';
import { fetchWithTimeout } from '../server/threatIntel.ts';
import type { ProviderHealthInfo } from '../types/security.ts';
import { evidenceBucket } from './evidenceStore.ts';

const OK = 'Connected and responding.';
const get = (url: string, headers: Record<string, string> = {}) => fetchWithTimeout(url, { headers: { accept: 'application/json', ...headers } }, PROBE_TIMEOUT_MS);

interface Service {
  id: string;
  name: string;
  category: ProviderHealthInfo['category'];
  description: string;
  configured: () => boolean | Promise<boolean>;
  probe: () => Promise<ProbeOutcome>;
}

const payment = (p: BillingProvider, id: string, status: () => Promise<number>, description: string, enabled: () => Promise<boolean>): Service => ({
  id,
  name: p.name,
  category: 'payments',
  description,
  configured: () => p.configured(),
  probe: async () => {
    const [code, on] = await Promise.all([status(), enabled()]);
    const out = fromStatus(code, OK, `${p.name} did not accept our access credentials.`);
    const mode = p.mode() === 'live' ? 'Live payments.' : 'Test mode: no real money moves.';
    return { ...out, detail: [out.detail, mode, on ? '' : 'Switched off in Settings.'].filter(Boolean).join(' ') };
  },
});

const paystackStatus = async () => {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim() || process.env.PAYSTACK_TEST_SECRET_KEY?.trim();
  return (await get('https://api.paystack.co/integration/payment_session_timeout', { authorization: `Bearer ${key}` })).status;
};

const services = (): Service[] => [
  payment(paystack, 'paystack', paystackStatus, 'Card and bank payments for plans, and renewals.', async () => true),
  payment(flutterwave, 'flutterwave', flutterwaveStatus, 'Second way to pay for plans, and renewals.', async () => (await getSettings()).flutterwave_enabled),
  payment(paddle, 'paddle', paddleStatus, 'Payments and renewals for customers outside Nigeria, sales tax included.', async () => (await getSettings()).paddle_enabled),
  {
    id: 'resend',
    name: 'Resend (email)',
    category: 'email',
    description: 'Sends receipts, alerts and invitations.',
    configured: () => Boolean(process.env.RESEND_API_KEY?.trim()),
    probe: async () => {
      const [res, ready] = await Promise.all([get('https://api.resend.com/domains', { authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}` }), emailConfigured()]);
      // A key that may only send is refused here by name: that still proves it is valid.
      const sendOnly = res.status === 401 && ((await res.json().catch(() => null)) as { name?: string } | null)?.name === 'restricted_api_key';
      if ((res.ok || sendOnly) && !ready.ok) return { health: 'degraded', detail: ready.reason, httpStatus: res.status };
      return sendOnly ? { health: 'operational', detail: OK, httpStatus: res.status } : fromStatus(res.status, OK, 'Resend did not accept our access credentials.');
    },
  },
  {
    id: 'veryfi',
    name: 'Veryfi (receipts and invoices)',
    category: 'ai_engine',
    description: 'Second reading of receipts, invoices and bills.',
    configured: () => Boolean(process.env.VERYFI_CLIENT_ID?.trim() && process.env.VERYFI_API_KEY?.trim()),
    probe: async () => {
      // This document does not exist: "not found" means the key was accepted, and nothing is read.
      const [res, settings] = await Promise.all([get(`${veryfiBase()}/999999999999`, veryfiHeaders()), getSettings()]);
      if (res.status === 404) return { health: 'operational', detail: settings.document_intelligence_enabled ? OK : `${OK} Switched off in Settings.`, httpStatus: 404 };
      return fromStatus(res.status, OK, 'Veryfi did not accept our access credentials.');
    },
  },
  {
    id: 'neon_postgres',
    name: 'Neon Postgres (database)',
    category: 'platform',
    description: 'Accounts, checks, reports and billing records.',
    configured: () => true,
    probe: async () => {
      await db()`SELECT 1`;
      return { health: 'operational', detail: OK };
    },
  },
  {
    id: 'neon_auth',
    name: 'Neon Auth (Google sign-in)',
    category: 'platform',
    description: 'Signs people in and checks their sessions.',
    configured: () => Boolean(config.neonAuth.baseUrl),
    probe: async () => fromStatus((await get(`${config.neonAuth.baseUrl}/.well-known/jwks.json`)).status, OK, 'Neon Auth refused the request.'),
  },
  {
    id: 'cloudflare_r2',
    name: 'Cloudflare R2 (private files)',
    category: 'platform',
    description: 'Report screenshots and application documents.',
    configured: () => evidenceBucket() !== null,
    probe: async () => {
      await evidenceBucket()!.head('health-check');
      return { health: 'operational', detail: OK };
    },
  },
  {
    id: 'cloudflare_dns',
    name: 'Cloudflare DNS',
    category: 'domain_intel',
    description: 'Looks up domains and their mail servers.',
    configured: () => true,
    probe: async () => fromStatus((await get('https://cloudflare-dns.com/dns-query?name=example.com&type=A', { accept: 'application/dns-json' })).status, OK, 'Cloudflare DNS refused the lookup.'),
  },
  {
    id: 'crt_sh',
    name: 'crt.sh (certificate records)',
    category: 'domain_intel',
    description: 'Finds the first certificate issued for a domain.',
    configured: () => true,
    probe: async () => fromStatus((await get('https://crt.sh/?q=example.com&output=json&deduplicate=Y')).status, OK, 'crt.sh refused the lookup.'),
  },
];

async function describe(s: Service): Promise<ProviderHealthInfo> {
  const configured = await s.configured();
  return { id: s.id, name: s.name, category: s.category, description: s.description, configured, mode: configured ? 'Active' : 'Not set up', cacheEntries: 0 };
}

/** Names and whether each is set up, without calling anyone. */
export const platformProviderStatus = () => Promise.all(services().map(describe));

export const probePlatformProviders = cachedProbes(async () => {
  const checkedAt = new Date().toISOString();
  return Promise.all(
    services().map(async (s) => {
      const info = await describe(s);
      if (!info.configured) return { ...info, health: 'not_configured' as const, detail: 'Not set up yet.', checkedAt };
      return { ...info, ...(await timed(s.probe)), checkedAt };
    })
  );
});
