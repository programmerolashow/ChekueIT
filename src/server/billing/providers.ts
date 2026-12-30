/**
 * The payment companies we can use. Each payment and each saved card remembers
 * its own (payments.provider, subscriptions.provider) and stays with it.
 */
import { flutterwave } from './flutterwave.ts';
import { paddle } from './paddle.ts';
import { paystack } from './paystack.ts';
import { PROVIDERS, type BillingProvider, type BillingProviderId } from './types.ts';

const real: Record<BillingProviderId, BillingProvider> = { paystack, flutterwave, paddle };
let override: Partial<Record<BillingProviderId, BillingProvider>> = {};

/** An unknown or missing id means Paystack, the default. */
export function billingProvider(id?: unknown): BillingProvider {
  const key = PROVIDERS.find((p) => p === id) ?? 'paystack';
  return override[key] ?? real[key];
}

export const allProviders = (): BillingProvider[] => PROVIDERS.map((id) => billingProvider(id));

/**
 * What a person can choose at checkout, the default first. Once any company has
 * live keys, one still on test keys is left out: a test card would otherwise
 * buy a real plan.
 */
export function offeredProviders(settings: { flutterwave_enabled: boolean; paddle_enabled: boolean }): BillingProvider[] {
  const ready = allProviders().filter((p) => p.configured());
  const live = ready.some((p) => p.mode() === 'live');
  const on = { paystack: true, flutterwave: settings.flutterwave_enabled, paddle: settings.paddle_enabled };
  return ready.filter((p) => on[p.id] && (!live || p.mode() === 'live'));
}

/** Tests only (scripts/billing-test.mts): swap in fake providers. */
export function setBillingProvidersForTests(p: Partial<Record<BillingProviderId, BillingProvider>>): void {
  override = p;
}
