/** What every payment company looks like to the billing service. */

export const PROVIDERS = ['paystack', 'flutterwave'] as const;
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
  /** Present when the payment left a card that can be charged again. */
  authorization: { code: string; reusable: boolean; brand: string | null; last4: string | null; exp: string | null } | null;
}

export interface BillingProvider {
  readonly id: BillingProviderId;
  readonly name: string;
  configured(): boolean;
  mode(): 'test' | 'live' | 'unset';
  initialize(input: { email: string; amountKobo: number; currency: string; reference: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<{ authorizationUrl: string }>;
  /** transactionId: the provider's own id for one attempt, when a redirect or webhook gave it. */
  verify(reference: string, transactionId?: string): Promise<ProviderTransaction | null>;
  chargeAuthorization(input: { email: string; amountKobo: number; currency: string; reference: string; authorizationCode: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<ProviderTransaction>;
  refund(input: { reference: string; amountKobo?: number }): Promise<{ status: string }>;
  verifyWebhook(rawBody: string, signature: string | undefined): boolean;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
  }
}
