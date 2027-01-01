/**
 * Subscription & Billing client. The browser sends a plan id and an interval;
 * prices, VAT, credit and access are decided by the Worker. Payment happens on
 * Paystack's, Flutterwave's or Paddle's page; we never see card details.
 */
import { dateLocale } from '../i18n';
import { money } from '../shared/currencies';
import { getAuthToken } from './auth';

export type Interval = 'monthly' | 'yearly';
export type Audience = 'personal' | 'organization' | 'developer';

export interface BillingPlan {
  id: string;
  audience: Audience;
  name: string;
  description: string | null;
  isFree: boolean;
  priceMonthlyKobo: number;
  priceYearlyKobo: number;
  /** In the smallest unit of market.currency and market.payCurrency. null = no price there. */
  local: { monthly: number; yearly: number } | null;
  pay: { monthly: number; yearly: number } | null;
  appMonthlyChecks: number | null;
  /** Rolling limits on in-app checks; null = no limit. */
  checksPerMinute: number | null;
  checksPerHour: number | null;
  sentryMonthlyMessages: number | null;
  /** Days of saved reports shown; null = all. */
  historyDays: number | null;
  browserGuard: boolean;
  maxMembers?: number | null;
  activityDays?: number | null;
  liveMonthlyQuota?: number;
  testMonthlyQuota?: number;
  ratePerMinute?: number;
  maxKeys?: number;
  maxWebhooks?: number;
}

export interface BillingSubscription {
  id: string;
  planId: string;
  planName: string;
  interval: Interval;
  /** What was agreed when it was bought. */
  currency: string;
  priceMinor: number | null;
  /** Renewals are charged before tax, by a company that adds it. */
  plusTax: boolean;
  status: 'active' | 'past_due' | 'cancelled' | 'expired' | 'suspended';
  inForce: boolean;
  currentPeriodStartIso: string;
  currentPeriodEndIso: string;
  cancelAtPeriodEnd: boolean;
  pendingPlanId: string | null;
  pendingPlanName: string | null;
  pendingInterval: Interval | null;
  graceUntilIso: string | null;
  card: { brand: string | null; last4: string | null; exp: string | null } | null;
  suspendedReason: string | null;
  endedAtIso: string | null;
}

export type PayProviderId = 'paystack' | 'flutterwave' | 'paddle';
export interface PayProvider {
  id: PayProviderId;
  name: string;
  /** It works out the buyer's tax itself, at checkout. */
  addsTax: boolean;
  /** What it charges in. Not always market.payCurrency: Paddle cannot take naira. */
  currency: string;
}

export interface BillingOverview {
  audience: Audience;
  /** Prices are shown in `currency` and paid in `payCurrency`; `chargeCurrency` is what a new subscription would pay. */
  market: { country: string | null; currency: string; payCurrency: string; chargeCurrency: string };
  nextPayment: { currency: string; totalKobo: number } | null;
  currentPlanId: string | null;
  complimentary: boolean;
  plans: BillingPlan[];
  subscription: BillingSubscription | null;
  usage: { checksUsed: number; checksLimit: number | null; periodStartIso: string; resetsAtIso: string; sentry: { used: number; limit: number | null; remaining: number | null; resetsAtIso: string }; team: { orgName: string; planName: string; limit: number | null; used: number } | null; apiLiveUsed?: number; apiLiveLimit?: number; apiTestUsed?: number; apiTestLimit?: number; keysUsed?: number; keysLimit?: number; webhooksUsed?: number; webhooksLimit?: number };
  vatPercent: number;
  graceDays: number;
  checkoutOpen: boolean;
  paymentsReady: boolean;
  testMode: boolean;
  /** Ways to pay, the default first. */
  providers: PayProvider[];
}

export type BillingQuote =
  | { kind: 'new' | 'upgrade'; planId: string; interval: Interval; currency: string; local: { currency: string; totalMinor: number } | null; renewalKobo: number; priceKobo: number; creditKobo: number; subtotalKobo: number; vatRate: number; vatKobo: number; totalKobo: number }
  | { kind: 'downgrade'; planId: string; interval: Interval; currency: string; priceKobo: number; effectiveIso: string }
  | { kind: 'cancel'; effectiveIso: string };

export type CheckoutResult =
  | { action: 'redirect'; authorizationUrl: string; reference: string; totalKobo: number }
  | { action: 'scheduled'; planId: string; interval: Interval; effectiveIso: string }
  | { action: 'cancelling'; effectiveIso: string };

export interface BillingPayment {
  id: string;
  reference: string;
  provider: PayProviderId;
  purpose: 'new' | 'upgrade' | 'renewal';
  planId: string;
  planName: string;
  interval: Interval;
  /** Amounts are in the smallest unit of this. */
  currency: string;
  priceKobo: number;
  creditKobo: number;
  subtotalKobo: number;
  vatRate: number;
  vatKobo: number;
  totalKobo: number;
  refundedKobo: number;
  status: 'pending' | 'success' | 'failed' | 'abandoned' | 'refunded' | 'partially_refunded';
  channel: string | null;
  failureReason: string | null;
  initiatedBy: 'user' | 'system';
  invoiceId: string | null;
  invoiceNumber: string | null;
  periodStartIso: string | null;
  periodEndIso: string | null;
  paidAtIso: string | null;
  createdAtIso: string;
  email?: string;
  userId?: string;
  /** What the payment company kept. Only for staff; null when it did not say. */
  feeKobo?: number | null;
}

export interface Invoice {
  id: string;
  number: string;
  billToName: string;
  billToEmail: string;
  /** As they were when the invoice was issued. */
  billToAddress: string | null;
  billToTaxId: string | null;
  description: string;
  currency: string;
  priceKobo: number;
  creditKobo: number;
  subtotalKobo: number;
  vatRate: number;
  vatKobo: number;
  totalKobo: number;
  refundedKobo: number;
  paymentStatus: string;
  reference: string;
  /** Name of the company that took the payment. */
  provider: string;
  /** That company was the seller: the tax and the tax invoice are its own. */
  soldByProvider: boolean;
  channel: string | null;
  periodStartIso: string | null;
  periodEndIso: string | null;
  issuedAtIso: string | null;
  paidAtIso: string | null;
}

export interface BillingDetails { name: string; address: string; taxId: string }

export interface InvoiceResponse {
  invoice: Invoice;
  seller: { name: string; supportEmail: string | null };
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/billing${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  return data;
}

export const billingApi = {
  overview: () => call<BillingOverview>('/overview'),
  quote: (planId: string, interval: Interval, provider: PayProviderId) => call<BillingQuote>(`/quote?planId=${encodeURIComponent(planId)}&interval=${interval}&provider=${provider}`),
  checkout: (planId: string, interval: Interval, provider: PayProviderId, shown: { totalKobo: number; currency: string } | null) =>
    call<CheckoutResult>('/checkout', { method: 'POST', body: { planId, interval, provider, ...(shown && { totalKobo: shown.totalKobo, currency: shown.currency }) } }),
  payOverdue: (provider?: PayProviderId) => call<CheckoutResult>('/pay-overdue', { method: 'POST', body: { provider } }),
  cancel: () => call<{ ok: true; endsAtIso: string }>('/cancel', { method: 'POST', body: {} }),
  resume: () => call<{ ok: true }>('/resume', { method: 'POST', body: {} }),
  undoChange: () => call<{ ok: true }>('/undo-change', { method: 'POST', body: {} }),
  payments: () => call<{ payments: BillingPayment[] }>('/payments'),
  details: () => call<{ details: BillingDetails }>('/details'),
  saveDetails: (d: BillingDetails) => call<{ details: BillingDetails }>('/details', { method: 'PUT', body: d }),
  invoice: (id: string) => call<InvoiceResponse>(`/invoices/${encodeURIComponent(id)}`),
};

export function longDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(dateLocale('en-NG'), { day: 'numeric', month: 'long', year: 'numeric' });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Opens a print-ready invoice in a new tab (Print → Save as PDF works everywhere). */
export function printInvoice({ invoice: i, seller }: InvoiceResponse): void {
  const amount = (k: number) => esc(money(k, i.currency, true));
  const rows = [
    `<tr><td>${esc(i.description)}<div class="muted">${esc(longDate(i.periodStartIso))} – ${esc(longDate(i.periodEndIso))}</div></td><td class="r">${amount(i.priceKobo)}</td></tr>`,
    i.creditKobo > 0 ? `<tr><td>Credit for unused time on your previous plan</td><td class="r">-${amount(i.creditKobo)}</td></tr>` : '',
  ].join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(i.number)}</title>
<style>
body{font-family:Arial,Helvetica,sans-serif;color:#0f1f1a;margin:40px;max-width:720px}
h1{font-size:22px;margin:0}.muted{color:#6b7b75;font-size:12px;margin-top:2px}
table{width:100%;border-collapse:collapse;margin-top:24px}td,th{padding:10px 0;border-bottom:1px solid #e3e8e6;text-align:left;font-size:14px}
.r{text-align:right}.tot td{font-weight:bold;border-bottom:0}.grid{display:flex;justify-content:space-between;margin-top:24px;font-size:14px;line-height:22px}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;background:#e6f4ef;color:#0b5d47;font-size:12px;font-weight:bold}
@media print{button{display:none}body{margin:16px}}
</style></head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start">
<div><h1>${esc(seller.name)}</h1><div class="muted">Verify Before You Trust</div>${seller.supportEmail ? `<div class="muted">${esc(seller.supportEmail)}</div>` : ''}</div>
<div style="text-align:right"><div style="font-size:18px;font-weight:bold">Invoice</div><div>${esc(i.number)}</div>
<div class="badge" style="margin-top:6px">${i.refundedKobo >= i.totalKobo ? 'REFUNDED' : 'PAID'}</div></div></div>
<div class="grid"><div><div class="muted">Billed to</div>${esc(i.billToName)}<br>${i.billToAddress ? `${esc(i.billToAddress).replaceAll('\n', '<br>')}<br>` : ''}${esc(i.billToEmail)}${i.billToTaxId ? `<br>Tax number: ${esc(i.billToTaxId)}` : ''}</div>
<div style="text-align:right"><div class="muted">Issued</div>${esc(longDate(i.issuedAtIso))}<div class="muted" style="margin-top:6px">Paid</div>${esc(longDate(i.paidAtIso))}${i.channel ? ` by ${esc(i.channel)}` : ''}</div></div>
<table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${rows}
<tr><td class="r">Subtotal</td><td class="r">${amount(i.subtotalKobo)}</td></tr>
<tr><td class="r">${i.soldByProvider ? 'Tax' : `VAT (${i.vatRate}%)`}</td><td class="r">${amount(i.vatKobo)}</td></tr>
<tr class="tot"><td class="r">Total paid (${esc(i.currency)})</td><td class="r">${amount(i.totalKobo)}</td></tr>
${i.refundedKobo > 0 ? `<tr><td class="r">Refunded</td><td class="r">-${amount(i.refundedKobo)}</td></tr>` : ''}
</tbody></table>
<p class="muted" style="margin-top:24px">Payment reference: ${esc(i.reference)}. ${i.soldByProvider ? `${esc(i.provider)} sold this plan for us. It collected the tax and emailed you the tax invoice.` : `This payment was processed by ${esc(i.provider)}.`}</p>
<button onclick="window.print()" style="margin-top:16px;padding:10px 20px;border-radius:999px;border:0;background:#0b5d47;color:#fff;font-weight:bold;cursor:pointer">Print or save as PDF</button>
</body></html>`;
  const w = window.open('', '_blank');
  if (!w) throw new Error('Allow pop-ups for this site to open the invoice.');
  w.document.open();
  w.document.write(html);
  w.document.close();
}
