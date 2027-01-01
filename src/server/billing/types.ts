/** What every payment company looks like to the billing service. */

export const PROVIDERS = ['paystack', 'flutterwave', 'paddle'] as const;
export type BillingProviderId = (typeof PROVIDERS)[number];

export interface ProviderTransaction {
  reference: string;
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'reversed';
  /** In the smallest unit of `currency` (kobo for naira). */
  amountKobo: number;
  currency: string;
  channel: string | null;
  gatewayResponse: string | null;
  paidAtIso: string | null;
  customerCode: string | null;
  /** What the company keeps of it, in the same currency and unit. Missing or null while it does not say. */
  feeKobo?: number | null;
  /** Present when the payment left a card that can be charged again. */
  authorization: { code: string; reusable: boolean; brand: string | null; last4: string | null; exp: string | null } | null;
  /** The next four only from a company that sells for us (see Recurring). */
  /** The tax it added, part of amountKobo. */
  taxKobo?: number;
  /** Its subscription this payment started or renewed. */
  subscriptionId?: string | null;
  /** It charged this by itself, for the next period. */
  renewal?: boolean;
  period?: { startIso: string; endIso: string } | null;
}

/** What a subscription at the company should look like. */
export interface RecurringTerms { name: string; interval: 'monthly' | 'yearly'; currency: string; priceMinor: number; cancel: boolean }

/**
 * Only for a company that is the seller: it adds the tax of the buyer's country
 * and charges renewals itself. We record those, and never charge them.
 */
export interface Recurring {
  /** From the next renewal on; nothing is charged now. */
  apply(id: string, terms: RecurringTerms): Promise<void>;
  /** Stops it for good, at once. Nothing happens if it had ended already. */
  end(id: string): Promise<void>;
  state(id: string): Promise<{ status: 'active' | 'past_due' | 'ended'; cancelling: boolean }>;
  /** Its latest renewal charges, the newest first. */
  renewals(id: string): Promise<ProviderTransaction[]>;
}

export interface BillingProvider {
  readonly id: BillingProviderId;
  readonly name: string;
  readonly recurring?: Recurring;
  configured(): boolean;
  mode(): 'test' | 'live' | 'unset';
  initialize(input: {
    email: string; amountKobo: number; currency: string; reference: string; callbackUrl: string; metadata: Record<string, unknown>;
    /** What is bought: the full price of a period, less a credit on the first one. */
    item: { name: string; interval: 'monthly' | 'yearly'; priceKobo: number; creditKobo: number };
  }): Promise<{ authorizationUrl: string; providerRef?: string }>;
  /** transactionId: the provider's own id for one attempt, when a redirect or webhook gave it. */
  verify(reference: string, transactionId?: string): Promise<ProviderTransaction | null>;
  chargeAuthorization(input: { email: string; amountKobo: number; currency: string; reference: string; authorizationCode: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<ProviderTransaction>;
  refund(input: { reference: string; providerRef?: string | null; amountKobo?: number }): Promise<{ status: string }>;
  /** Given back so far on one payment, from the company's own record. Refunds that failed do not count. */
  refunded?(p: { reference: string; providerRef: string | null; sinceIso: string }): Promise<number>;
  /** Our references of payments refunded lately, for a company that sends no event about it. */
  recentlyRefunded?(sinceIso: string): Promise<string[]>;
  verifyWebhook(rawBody: string, signature: string | undefined): boolean;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
  }
}
