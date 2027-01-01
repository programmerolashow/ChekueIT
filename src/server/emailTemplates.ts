/**
 * Account emails after onboarding, one per account type. Plain language; API
 * wording only in the developer email. Every user-supplied value is escaped.
 */
import { money } from '../shared/currencies.ts';
import type { AccountType } from '../shared/onboarding.ts';

export interface WelcomeInput {
  accountType: AccountType;
  firstName: string;
  appUrl: string; // origin, no trailing slash
  organizationName?: string | null;
  supportEmail?: string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  /** The texts before rendering, so the mail can be sent in the reader's language. */
  parts: EmailParts;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface EmailParts { subject: string; greeting: string; blocks: Block[]; footer: string }
export type Block = { kind: 'p'; text: string } | { kind: 'list'; items: string[] } | { kind: 'button'; label: string; href: string };

const render = (subject: string, greeting: string, blocks: Block[], footer: string) => renderEmail({ subject, greeting, blocks, footer });

export function renderEmail(parts: EmailParts, language: { code: string; dir: 'ltr' | 'rtl' } = { code: 'en', dir: 'ltr' }, tagline = 'Verify Before You Trust'): RenderedEmail {
  const { subject, greeting, blocks, footer } = parts;
  // The frame stays as it is in every language; only the words run right-to-left.
  const dir = language.dir === 'rtl' ? ' dir="rtl"' : '';
  const html = `<!doctype html><html lang="${language.code}" dir="ltr"><body style="margin:0;padding:24px;background:#f5f7f6;font-family:Arial,Helvetica,sans-serif;color:#0f1f1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e3e8e6;border-radius:16px">
<tr><td style="padding:28px 28px 8px"><div style="font-size:18px;font-weight:bold;color:#0b5d47">ChekueIT</div><div style="font-size:12px;color:#6b7b75">${escapeHtml(tagline)}</div></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:15px;line-height:24px">
<p${dir} style="margin:16px 0">${escapeHtml(greeting)}</p>
${blocks
  .map((b) =>
    b.kind === 'p'
      ? `<p${dir} style="margin:12px 0">${escapeHtml(b.text)}</p>`
      : b.kind === 'list'
        ? `<ul${dir} style="margin:12px 0;padding-inline-start:20px">${b.items.map((i) => `<li style="margin:4px 0">${escapeHtml(i)}</li>`).join('')}</ul>`
        : `<p style="margin:20px 0"><a${dir} href="${escapeHtml(b.href)}" style="display:inline-block;background:#0b5d47;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${escapeHtml(b.label)}</a></p>`
  )
  .join('\n')}
<p${dir} style="margin:24px 0 0;font-size:13px;color:#6b7b75">${escapeHtml(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    greeting,
    '',
    ...blocks.map((b) => (b.kind === 'p' ? b.text : b.kind === 'list' ? b.items.map((i) => `- ${i}`).join('\n') : `${b.label}: ${b.href}`)),
    '',
    footer,
  ].join('\n\n').replace(/\n{3,}/g, '\n\n');

  return { subject, html, text, parts };
}

export function welcomeEmail(input: WelcomeInput): RenderedEmail {
  const name = input.firstName.trim() || 'there';
  const app = input.appUrl.replace(/\/+$/, '');
  const org = input.organizationName?.trim() || 'your organisation';
  const help = input.supportEmail ? `Questions? Reply to this email or write to ${input.supportEmail}.` : 'Questions? Reply to this email.';
  const footer = `You received this because you set up a ChekueIT account. ${help}`;
  const hi = `Hi ${name},`;

  switch (input.accountType) {
    case 'personal':
      return render('Your ChekueIT account is ready', hi, [
        { kind: 'p', text: 'Your account is set up. You can now check things before you trust them:' },
        { kind: 'list', items: ['Check a document such as a certificate, letter or receipt', 'Scan a QR code with your camera or from a photo', 'Check a link from an SMS, email or WhatsApp message'] },
        { kind: 'p', text: 'Your past checks are saved in History so you can find them again.' },
        { kind: 'button', label: 'Open ChekueIT', href: `${app}/#/dashboard` },
      ], footer);

    case 'developer':
      return render('Your ChekueIT developer account is active', hi, [
        { kind: 'p', text: 'Developer tools are turned on for your account.' },
        {
          kind: 'list',
          items: [
            'Create test (sandbox) keys to try the API without using your live quota',
            'Create live keys when you are ready; live requests count toward your plan\'s monthly quota',
            'Track usage, request logs and webhooks from the Developers page',
          ],
        },
        { kind: 'p', text: 'You are on the free developer plan. Its limits are shown on the Developers page.' },
        { kind: 'button', label: 'Open the Developers page', href: `${app}/#/integrations` },
        { kind: 'p', text: `API documentation: ${app}/developers/docs` },
      ], footer);

    case 'business':
      return render(`${org} is set up on ChekueIT`, hi, [
        { kind: 'p', text: `Your business account for ${org} is created and has been sent to ChekueIT for review.` },
        { kind: 'p', text: 'Available now:' },
        { kind: 'list', items: ['All verification tools for documents, QR codes and links', 'Your organisation workspace, including bulk link checks'] },
        {
          kind: 'p',
          text: 'Your organisation shows as verified only after the review. If we need more information, such as registration documents, we will contact you at this address.',
        },
        { kind: 'button', label: 'Open your organisation', href: `${app}/#/organization` },
      ], footer);

    case 'institution':
      return render(`${org} is set up on ChekueIT`, hi, [
        { kind: 'p', text: `Your institution account for ${org} is created and has been sent to ChekueIT for review.` },
        { kind: 'p', text: 'Available now:' },
        { kind: 'list', items: ['All verification tools for documents, QR codes and links', 'Your organisation workspace, where you can prepare your register of issued documents'] },
        {
          kind: 'p',
          text: 'Documents you register count as confirmed by your institution only after ChekueIT verifies it. We may ask for accreditation or registration documents; we will contact you at this address.',
        },
        { kind: 'button', label: 'Open your institution workspace', href: `${app}/#/organization` },
      ], footer);
  }
}

/** Invite to join an organisation. The invited person answers inside the app, after signing in with this address. */
export function organizationInviteEmail(input: { organizationName: string; inviterName: string; role: 'analyst' | 'viewer'; appUrl: string }): RenderedEmail {
  const can = input.role === 'analyst' ? 'view everything, register issued documents and run bulk checks' : 'view the organisation’s documents, checks and activity';
  return render(`Join ${input.organizationName} on ChekueIT`, 'Hello,', [
    { kind: 'p', text: `${input.inviterName} invited you to join ${input.organizationName} on ChekueIT as ${input.role === 'analyst' ? 'an analyst' : 'a viewer'}. You will be able to ${can}.` },
    { kind: 'p', text: 'Sign in with this email address to accept or decline. The invite expires in 14 days.' },
    { kind: 'button', label: 'Open ChekueIT', href: `${input.appUrl.replace(/\/+$/, '')}/#/dashboard` },
  ], 'If you do not know this person or organisation, ignore this email. Nothing happens unless you accept.');
}

/** Quota and webhook warnings, for developers who turned email alerts on. */
export type ApplicationEmailEvent = 'received' | 'under_review' | 'more_info_required' | 'approved' | 'rejected';

export function organizationApplicationEmail(i: { event: ApplicationEmailEvent; name: string; reference: string; organizationName: string; message: string | null; appUrl: string }): RenderedEmail {
  const app = i.appUrl.replace(/\/+$/, '');
  const org = i.organizationName;
  const status: Block = { kind: 'button', label: 'View your application', href: `${app}/#/settings/organization` };
  const text: Record<ApplicationEmailEvent, { subject: string; blocks: Block[] }> = {
    received: {
      subject: 'We received your organisation application',
      blocks: [{ kind: 'p', text: `Your application for ${org} has been submitted. Our team will review it and tell you the result.` }, status],
    },
    under_review: {
      subject: 'Your organisation application is under review',
      blocks: [{ kind: 'p', text: `Our team is now checking the information you gave for ${org}. You don't need to do anything.` }, status],
    },
    more_info_required: {
      subject: 'We need more information for your organisation application',
      blocks: [
        { kind: 'p', text: `Before we can decide on ${org}, we need something more from you:` },
        { kind: 'p', text: i.message ?? '' },
        { kind: 'p', text: 'Update your application and submit it again.' },
        status,
      ],
    },
    approved: {
      subject: 'Your organisation account is approved',
      blocks: [
        { kind: 'p', text: `${org} is approved and you are its owner. You keep the same sign-in, and your personal checks and history are still there.` },
        { kind: 'button', label: 'Open your organisation', href: `${app}/#/organization` },
      ],
    },
    rejected: {
      subject: 'Your organisation application was not approved',
      blocks: [{ kind: 'p', text: `We could not approve the application for ${org}. The reason:` }, { kind: 'p', text: i.message ?? '' }, status],
    },
  };
  const t = text[i.event];
  return render(t.subject, `Hi ${i.name.trim() || 'there'},`, t.blocks, `Application reference: ${i.reference}. We never ask for your password by email.`);
}

export type OrgDecisionEmail = 'verified' | 'rejected' | 'info_requested' | 'suspended' | 'revoked' | 'profile_approved' | 'profile_rejected' | 'profile_suspended';

/** To an organisation's owner. `name` is the organisation, or the issuer profile decided about. */
export function organizationDecisionEmail(i: { event: OrgDecisionEmail; recipient: string; name: string; reason: string; appUrl: string }): RenderedEmail {
  const text: Record<OrgDecisionEmail, { subject: string; body: string; why?: boolean }> = {
    verified: { subject: 'Your organisation is verified', body: `${i.name} is verified on ChekueIT. People who check a document you registered now see that it comes from a verified organisation.` },
    rejected: { subject: 'Your organisation was not verified', body: `We could not verify ${i.name}. The reason:`, why: true },
    info_requested: { subject: 'Your organisation needs more information', body: `Before we can decide on ${i.name}, we need something more from you:`, why: true },
    suspended: { subject: 'Your organisation was suspended', body: `${i.name} is suspended. Its documents are no longer shown as verified, and your team can only view and export. The reason:`, why: true },
    revoked: { subject: 'Your organisation is no longer verified', body: `${i.name} has lost its verified status. Its documents are no longer shown as verified, and your team can only view and export. The reason:`, why: true },
    profile_approved: { subject: 'Your issuer profile is approved', body: `${i.name} is approved and can now be used to verify your documents.` },
    profile_rejected: { subject: 'Your issuer profile was not approved', body: `We could not approve ${i.name}. The reason:`, why: true },
    profile_suspended: { subject: 'Your issuer profile was suspended', body: `${i.name} is suspended and no longer verifies your documents. The reason:`, why: true },
  };
  const t = text[i.event];
  return render(t.subject, `Hi ${i.recipient.trim() || 'there'},`, [
    { kind: 'p', text: t.body },
    ...(t.why ? [{ kind: 'p' as const, text: i.reason }] : []),
    { kind: 'button', label: 'Open your organisation', href: `${i.appUrl.replace(/\/+$/, '')}/#/organization` },
  ], 'You get this because you own this organisation on ChekueIT. We never ask for your password by email.');
}

export type ComplaintEmailEvent = 'received' | 'under_review' | 'message' | 'needs_reply' | 'resolved' | 'closed';

/** To the person who complained. Never carries the message itself: complaints can be private, and email is not. */
export function complaintEmail(i: { event: ComplaintEmailEvent; name: string; reference: string; subject: string; complaintId: string; appUrl: string }): RenderedEmail {
  const text: Record<ComplaintEmailEvent, { subject: string; body: string }> = {
    received: { subject: 'We received your complaint', body: 'Our support team will read it and reply in ChekueIT.' },
    under_review: { subject: 'We are looking into your complaint', body: 'Our support team has started reviewing it.' },
    message: { subject: 'Support replied to your complaint', body: 'You have a new message from ChekueIT support.' },
    needs_reply: { subject: 'Support needs more information from you', body: 'We asked you something and need your reply to continue.' },
    resolved: { subject: 'Your complaint was marked as resolved', body: 'Please check that everything works. If the problem is still there, you can reopen the complaint.' },
    closed: { subject: 'Your complaint was closed', body: 'You can still read the whole conversation in ChekueIT.' },
  };
  const t = text[i.event];
  return render(t.subject, `Hi ${i.name.trim() || 'there'},`, [
    { kind: 'p', text: t.body },
    { kind: 'p', text: `Your complaint: ${i.subject}` },
    { kind: 'button', label: 'Open your complaint', href: `${i.appUrl.replace(/\/+$/, '')}/#/support/${i.complaintId}` },
  ], `Complaint reference: ${i.reference}. We never ask for your password, PIN or OTP.`);
}

/** To support staff and developers. Names the ticket, never the customer. */
export function complaintStaffEmail(i: { title: string; body: string; page: string; appUrl: string }): RenderedEmail {
  return render(i.title, 'Hello,', [
    { kind: 'p', text: i.body },
    { kind: 'button', label: 'Open Administration', href: `${i.appUrl.replace(/\/+$/, '')}/#/${i.page}` },
  ], 'You get this because you handle complaints for ChekueIT.');
}

/** Staff changed something about an account or its plan (accountNews.ts). */
export function accountNewsEmail(i: { name: string; title: string; body: string; appUrl: string }): RenderedEmail {
  return render(i.title, `Hi ${i.name.trim() || 'there'},`, [
    { kind: 'p', text: i.body },
    { kind: 'button', label: 'Open ChekueIT', href: `${i.appUrl.replace(/\/+$/, '')}/` },
  ], 'If you think this is a mistake, reply to this email. We never ask for your password by email.');
}

export function developerAlertEmail(input: { title: string; body: string; appUrl: string }): RenderedEmail {
  return render(input.title, 'Hello,', [
    { kind: 'p', text: input.body },
    { kind: 'button', label: 'Open the developer dashboard', href: `${input.appUrl.replace(/\/+$/, '')}/#/integrations` },
  ], 'You get this because email alerts are on. Change this under Developers, Alerts.');
}

/** For administrators, about ChekueIT itself. */
export function opsAlertEmail(input: { title: string; body: string; appUrl: string }): RenderedEmail {
  return render(input.title, 'Hello,', [
    { kind: 'p', text: input.body },
    { kind: 'button', label: 'Open Administration', href: `${input.appUrl.replace(/\/+$/, '')}/#/admin` },
  ], 'You get this because you are a ChekueIT administrator.');
}

/* ───────────────────────────── Billing emails ───────────────────────────── */

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
}

export interface ReceiptInput {
  name: string;
  appUrl: string;
  invoiceNumber: string;
  planLabel: string; // e.g. "Personal Plus (monthly)"
  currency: string;
  subtotalKobo: number;
  creditKobo: number;
  vatRate: number;
  vatKobo: number;
  totalKobo: number;
  periodEndIso: string;
  renews: boolean;
  taxName: 'VAT' | 'Tax';
}

export function receiptEmail(i: ReceiptInput): RenderedEmail {
  const app = i.appUrl.replace(/\/+$/, '');
  const lines = [
    `Plan: ${i.planLabel}`,
    ...(i.creditKobo > 0 ? [`Credit for unused time: -${money(i.creditKobo, i.currency, true)}`] : []),
    `Subtotal: ${money(i.subtotalKobo, i.currency, true)}`,
    i.taxName === 'Tax' ? `Tax: ${money(i.vatKobo, i.currency, true)}` : `VAT (${i.vatRate}%): ${money(i.vatKobo, i.currency, true)}`,
    `Total paid: ${money(i.totalKobo, i.currency, true)}`,
  ];
  return render(
    `Receipt ${i.invoiceNumber}: ${i.planLabel}`,
    `Hi ${i.name.trim() || 'there'},`,
    [
      { kind: 'p', text: `Thank you. We received your payment and your plan is active.` },
      { kind: 'list', items: lines },
      {
        kind: 'p',
        text: i.renews
          ? `Your plan renews on ${day(i.periodEndIso)}. You can cancel or change it any time from Subscription & Billing.`
          : `Your plan runs until ${day(i.periodEndIso)}.`,
      },
      { kind: 'button', label: 'View invoice', href: `${app}/#/billing` },
    ],
    'Keep this email as your receipt. The full invoice is in Subscription & Billing.'
  );
}

export function renewalDueEmail(i: { name: string; appUrl: string; planLabel: string; totalKobo: number; currency: string; dueIso: string; hasCard: boolean; plusTax: boolean }): RenderedEmail {
  const app = i.appUrl.replace(/\/+$/, '');
  return render(
    `Your ${i.planLabel} plan renews on ${day(i.dueIso)}`,
    `Hi ${i.name.trim() || 'there'},`,
    [
      {
        kind: 'p',
        text: i.plusTax
          ? `Your ${i.planLabel} plan renews on ${day(i.dueIso)}. Paddle will charge ${money(i.totalKobo, i.currency, true)}, plus any tax where you live, to your saved card.`
          : i.hasCard
          ? `Your ${i.planLabel} plan renews on ${day(i.dueIso)}. We will charge ${money(i.totalKobo, i.currency, true)}, VAT included, to your saved card.`
          : `Your ${i.planLabel} plan is due on ${day(i.dueIso)}. The price is ${money(i.totalKobo, i.currency, true)}, VAT included. You have no saved card, so you will need to pay by hand.`,
      },
      { kind: 'p', text: 'You can change or cancel your plan at any time before then.' },
      { kind: 'button', label: 'Open billing', href: `${app}/#/billing` },
    ],
    'You are getting this email because you have a paid ChekueIT plan.'
  );
}

export function renewalFailedEmail(i: { name: string; appUrl: string; planLabel: string; amountKobo: number; currency: string; graceUntilIso: string; reason: string | null }): RenderedEmail {
  const app = i.appUrl.replace(/\/+$/, '');
  return render(
    `We couldn't renew your ${i.planLabel} plan`,
    `Hi ${i.name.trim() || 'there'},`,
    [
      { kind: 'p', text: `We tried to charge ${money(i.amountKobo, i.currency, true)} to renew your ${i.planLabel} plan, but the payment did not go through${i.reason ? ` (${i.reason})` : ''}.` },
      { kind: 'p', text: `You keep your plan until ${day(i.graceUntilIso)}. After that your account moves to the free plan. Your history and data stay as they are.` },
      { kind: 'button', label: 'Pay now', href: `${app}/#/billing` },
    ],
    'If you have already paid, you can ignore this email.'
  );
}

export function subscriptionEndedEmail(i: { name: string; appUrl: string; planLabel: string; why: 'cancelled' | 'expired' }): RenderedEmail {
  const app = i.appUrl.replace(/\/+$/, '');
  return render(
    `Your ${i.planLabel} plan has ended`,
    `Hi ${i.name.trim() || 'there'},`,
    [
      {
        kind: 'p',
        text:
          i.why === 'cancelled'
            ? `Your ${i.planLabel} plan has ended as you asked. Your account is now on the free plan.`
            : `We could not collect the renewal payment for your ${i.planLabel} plan, so your account is now on the free plan.`,
      },
      { kind: 'p', text: 'Your verification history and data are kept. You can subscribe again any time.' },
      { kind: 'button', label: 'See plans', href: `${app}/#/billing` },
    ],
    'Questions? Reply to this email.'
  );
}
