/**
 * Terms of service and privacy policy. DRAFTS: they describe what the product
 * does today and must be reviewed by a lawyer (including against the Nigeria
 * Data Protection Act 2023) before the draft notice is removed.
 */
import type { ReactNode } from 'react';
import { C, Callout, H1, H2, P, UL } from './docs';
import { Link } from './Link';

const UPDATED = '28 December 2026';

function Legal({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <H1 lead={lead}>{title}</H1>
      <Callout tone="warn">Draft, last updated {UPDATED}. This text is awaiting legal review and may change.</Callout>
      {children}
      <H2>Contact</H2>
      <P>
        Questions about this page? Use the <Link href="/developers/support" className="text-brand underline">support form</Link>.
      </P>
    </main>
  );
}

export function TermsPage() {
  return (
    <Legal title="Terms of service" lead="The rules for using ChekueIT, its website, browser extension and API.">
      <H2>What ChekueIT does</H2>
      <P>
        ChekueIT checks links, QR codes, documents, identities and agreements, and reports the risk signals it finds. A result is an informed opinion based on the
        information available at that time. It is not legal, financial or forensic advice, and it is not a guarantee.
      </P>
      <UL>
        <li>“Verified” means a registered issuer’s record or signature matched. No other result confirms that something is genuine.</li>
        <li>A low-risk result does not mean that something is safe, and an inconclusive result does not mean that it is unsafe.</li>
        <li>You are responsible for the decisions you make using a result.</li>
      </UL>
      <H2>Your account</H2>
      <UL>
        <li>Give accurate details and keep your sign-in, API keys and webhook secrets private.</li>
        <li>You are responsible for activity on your account and for the people you invite to your organisation.</li>
      </UL>
      <H2>Acceptable use</H2>
      <P>Do not:</P>
      <UL>
        <li>submit content that you have no right to share;</li>
        <li>use ChekueIT to harass, defraud or profile people;</li>
        <li>file false community reports or register false document records;</li>
        <li>attack the service, get around its limits, or resell results as your own verification service without our agreement.</li>
      </UL>
      <H2>Issuers</H2>
      <P>
        Organisations that register documents confirm that they issued those documents and may share the details they register. We review organisations before
        their records can confirm a document, and may suspend or revoke that approval.
      </P>
      <H2>Plans and payment</H2>
      <UL>
        <li>Prices are set in Nigerian naira and shown in your currency where we can. The checkout page shows the currency and the full amount you pay, VAT included, before you pay. A plan keeps the currency and price it was bought at when it renews, unless we tell you beforehand. Payments are handled by Paystack or Flutterwave, whichever you choose. Outside Nigeria a payment may be handled by Paddle, which then sells you the plan on our behalf, adds the sales tax of your country before you pay, and sends you the tax invoice.</li>
        <li>Paid plans renew until you cancel. After you cancel, you keep the plan until the end of the period you paid for.</li>
        <li>If a renewal payment fails, the account moves to the free plan after a short grace period. Your data is not deleted because of this.</li>
      </UL>
      <H2>Suspension and changes</H2>
      <P>
        We may suspend an account that breaks these terms or puts others at risk. We may change the service or these terms, and will update the date above when we do.
      </P>
    </Legal>
  );
}

export function PrivacyPage() {
  return (
    <Legal title="Privacy policy" lead="What ChekueIT collects, why, who it is shared with and the choices you have.">
      <H2>What we collect</H2>
      <UL>
        <li><strong>Account details:</strong> name, email address, phone number, country and state, and your organisation’s details if you add them.</li>
        <li><strong>What you check:</strong> the links, QR contents, files and text you submit, and the reports we produce from them.</li>
        <li><strong>Security checks:</strong> your answers about a Wi-Fi network or device become a report, which can include the network’s name. We never ask for the Wi-Fi password.</li>
        <li><strong>Document records:</strong> issuers register a reference number, recipient name, issue date, document type and file fingerprint. If an issuer allows public checks, anyone with a reference number can see its document type, issue date and whether it was revoked, and can ask if a name matches. We do not show the name.</li>
        <li><strong>Community reports:</strong> the details and screenshots you choose to submit.</li>
        <li><strong>Usage and security records:</strong> API requests, IP addresses, sign-ins and changes made to accounts.</li>
        <li><strong>Billing records:</strong> plans, payments and invoices. Card details go to Paystack, Flutterwave or Paddle, whichever you pay with; we do not receive the full card number.</li>
      </UL>
      <H2>Browser Guard, our Chrome extension</H2>
      <UL>
        <li><strong>On your device:</strong> it compares the address of each page you open with a list of confirmed scams and with well-known names. Nothing is sent for this.</li>
        <li><strong>Only if you turn on automatic checks:</strong> it sends us the name of each website you visit, such as example.com, but not the full address, the page or what you type. We compare the name with threat lists, including those of the providers below. We keep the result for the website and a daily count for your account, not a list of the websites you visited. It never does this in incognito windows.</li>
        <li><strong>Only when you ask:</strong> it sends the link, text, file or QR code you choose to check. If you share a page with Sentry, it sends the page’s title and its address without the part after the question mark.</li>
        <li><strong>Never:</strong> it does not read your passwords, card details or messages, and we do not sell this information or use it for advertising.</li>
        <li><strong>Kept in your browser:</strong> your settings, recent warnings and a key that connects the browser to your account. Disconnecting removes the key and ends its access.</li>
      </UL>
      <H2>Why we use it</H2>
      <P>To run the checks you ask for, protect the service and its users, provide support, take payment, and meet legal duties. We do not sell personal data.</P>
      <H2>Who processes it for us</H2>
      <UL>
        <li><strong>Cloudflare</strong> hosts the service and stores report screenshots.</li>
        <li><strong>Neon</strong> hosts our database, in Frankfurt, Germany, and handles sign-in.</li>
        <li><strong>Google</strong> provides sign-in, AI analysis (files and text you submit for analysis are sent to its Gemini API, and so are the results of your security checks, without network names, when you ask Sentry about them) and Safe Browsing.</li>
        <li><strong>Veryfi</strong>, when we turn it on, reads the receipts, invoices and bills you submit for a second check. We ask it to delete its copy as soon as it has answered.</li>
        <li><strong>VirusTotal and URLhaus</strong> receive links so that they can be compared with known threats.</li>
        <li><strong>Paystack</strong>, <strong>Flutterwave</strong> and <strong>Paddle</strong> take payments, and <strong>Resend</strong> delivers email.</li>
      </UL>
      <P>These providers may process data outside the country you live in, including in the European Union and the United States.</P>
      <H2>How long we keep it</H2>
      <UL>
        <li>Saved reports, agreement analyses and security checks are kept for the period you choose in Settings (90 days unless you change it), then deleted. We tell you in the app a week before. You can delete them sooner.</li>
        <li>Account, billing and security records are kept while your account is open and for as long as the law requires.</li>
      </UL>
      <H2>When you delete your account</H2>
      <P>
        We delete your profile, saved reports, shared links, chats, uploaded files, API keys and sign-in at once. We keep payments and invoices for as long as tax law requires, checks you made
        for an organisation, and a record of administrator actions. Scam reports keep the reported address or number, without your name, words or screenshots. Backups are overwritten in time.
      </P>
      <H2>Sharing you control</H2>
      <P>
        A report becomes viewable by others only when you create a share link. Anyone with that link can open the report, even after your own copy is deleted. Deleting your account removes the links you shared.
      </P>
      <H2>Your rights</H2>
      <P>
        You can download a copy of your data, or delete your account, in Settings. To correct something, object to how we use your data or ask anything else, use the support
        form from the email address on your account. You may also complain to the data protection authority where you live. In Nigeria, that is the Nigeria Data Protection Commission.
      </P>
      <H2>On your device</H2>
      <P>
        We use sign-in cookies and browser storage for your session and theme. Keys such as <C>chekueit_theme_v1</C> hold
        preferences only.
      </P>
    </Legal>
  );
}
