/**
 * Terms of service, refund policy and privacy policy. They describe what the product
 * does today. The owner removed the draft notice on 2026-12-30; a lawyer has still
 * to review them (including against the Nigeria Data Protection Act 2023).
 */
import type { ReactNode } from 'react';
import { currentLanguage } from '../i18n';
import { C, H1, H2, P, UL } from './docs';
import { Link } from './Link';

const UPDATED = '30 December 2026';

function Legal({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <H1 lead={lead}>{title}</H1>
      <p className="text-[13px] text-ink-muted">Last updated {UPDATED}</p>
      {currentLanguage() !== 'en' && <P>This page is a translation. If it differs from the English version, the English version applies, unless the law where you live says otherwise.</P>}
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
        <li>Prices are set in Nigerian naira and shown in your currency where we can. The checkout page shows the currency and the full amount you pay, VAT included, before you pay. A plan keeps the currency and price it was bought at when it renews, unless we tell you beforehand. Payments are handled by Paystack, Flutterwave or Paddle, whichever you choose. If you choose Paddle, it sells you the plan on our behalf, adds the sales tax of your country before you pay, and sends you the tax invoice.</li>
        <li>Paid plans renew until you cancel. After you cancel, you keep the plan until the end of the period you paid for.</li>
        <li>Our <Link href="/refund-policy" className="text-brand underline">refund policy</Link> says when you can get your money back.</li>
        <li>If a renewal payment fails, the account moves to the free plan after a short grace period. Your data is not deleted because of this.</li>
      </UL>
      <H2>Suspension and changes</H2>
      <P>
        We may suspend an account that breaks these terms or puts others at risk. We may change the service or these terms, and will update the date above when we do.
      </P>
    </Legal>
  );
}

export function RefundPage() {
  return (
    <Legal title="Refund policy" lead="When you can get your money back for a ChekueIT plan, and how to ask.">
      <H2>Cancelling your subscription</H2>
      <UL>
        <li>You can cancel at any time: sign in, open Subscription & billing and choose “Cancel plan”. There is no cancellation fee.</li>
        <li>You keep your plan until the end of the period you paid for. Then your account moves to the free plan and you are not charged again.</li>
        <li>Until that date you can change your mind and choose “Keep my plan”.</li>
        <li>Cancelling stops future payments. It does not refund a payment you already made: for that, see below and send us a request.</li>
        <li>If you plan to delete your account, ask for the refund first. Deleting an account ends its plan without a refund.</li>
      </UL>
      <H2>When you can get a refund</H2>
      <UL>
        <li><strong>First payment:</strong> if a paid plan is not right for you, ask within 14 days of your first payment and we will refund it in full. You do not have to give a reason. This applies once per account, to monthly and yearly plans.</li>
        <li><strong>Renewals:</strong> renewal payments are not refunded, including when you have not used the plan. To avoid the next payment, cancel before the renewal date.</li>
        <li><strong>Our mistakes and payment problems:</strong> the 14 days and the rule about renewals do not apply to the cases below. We put those right whenever they happened.</li>
        <li><strong>Your legal rights:</strong> if the law where you live gives you a refund, you get it. Nothing on this page limits those rights.</li>
      </UL>
      <H2>Duplicate payments</H2>
      <P>If you were charged more than once for the same plan and period, we refund every extra payment in full. Your plan carries on.</P>
      <H2>Charged, but the payment failed</H2>
      <P>
        Sometimes a bank takes the money although the payment shows as failed, or the plan does not start. Your bank often returns this money by itself. If your plan has
        not started after 24 hours and the money has not come back, contact us. We check the payment with the company that handled it. If it received the money, you choose: we start your
        plan or refund you in full. If it never received the money, only your bank can return it, and we give you the payment details to show them.
      </P>
      <H2>Incorrect billing</H2>
      <P>
        If you were charged the wrong amount, for the wrong plan, or after your plan had ended, we refund what you should not have paid. If the whole payment was a mistake,
        we refund all of it.
      </P>
      <H2>Service interruptions</H2>
      <UL>
        <li>If a fault on our side stops you from using the paid features of your plan for more than 24 hours in a row, you can ask for a refund for the days you lost. It is worked out from the price of your plan.</li>
        <li>If we cannot restore those features within 7 days, you can end your plan and get back the unused part of the period you paid for.</li>
        <li>Ask within 30 days of the interruption. This does not cover maintenance we announced in advance, or problems with your own device, internet connection or bank.</li>
      </UL>
      <H2>How long a refund takes</H2>
      <UL>
        <li><strong>Our answer:</strong> we reply within 3 working days. If we need more details from you, we ask for them then.</li>
        <li><strong>Sending the refund:</strong> once we approve it, we send it to the payment company within 5 working days.</li>
        <li><strong>Reaching you:</strong> the money goes back the way you paid, where possible. Banks and card companies usually need up to 10 more working days to show it.</li>
        <li><strong>Your plan:</strong> when we refund the whole payment for your current period, the paid plan ends and your account moves to the free plan. Your data is not deleted because of this.</li>
      </UL>
      <H2>If you paid through Paddle</H2>
      <P>
        When you choose Paddle at checkout, Paddle is the seller. Your receipt shows if this is the case. You can ask us, or ask Paddle at{' '}
        <a href="https://paddle.net" className="text-brand underline">paddle.net</a>. When this policy gives you a refund, we ask Paddle to make it. Paddle reviews each
        request and decides under its own <a href="https://www.paddle.com/legal/refund-policy" className="text-brand underline">refund policy</a>, so it can take longer.
      </P>
      <H2>How to contact support</H2>
      <P>
        Send us a message with the <Link href="/developers/support" className="text-brand underline">support form</Link>. You do not need to sign in. Please include:
      </P>
      <UL>
        <li>the email address of your account;</li>
        <li>the date and amount of the payment, and its reference if you have it;</li>
        <li>what happened, and whether you want a refund or your plan started.</li>
      </UL>
      <P>Never send your card number, PIN or password. We do not need them for a refund.</P>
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
        <li><strong>Developer identity:</strong> if you connect GitHub or GitLab, your public profile there: account number, username, name, picture, profile link and public email address. We do not see your code and do not keep access to your account. You can disconnect it at any time.</li>
        <li><strong>Community reports:</strong> the details and screenshots you choose to submit.</li>
        <li><strong>Usage and security records:</strong> API requests, IP addresses, sign-ins and changes made to accounts.</li>
        <li><strong>Billing records:</strong> plans, payments and invoices. Card details go to Paystack, Flutterwave or Paddle, whichever you pay with; we do not receive the full card number.</li>
      </UL>
      <H2>Browser Guard, our Chrome extension</H2>
      <UL>
        <li><strong>On your device:</strong> it compares the address of each page you open with a list of confirmed scams and with well-known names. Nothing is sent for this.</li>
        <li><strong>Read on your device:</strong> on paid plans, if you allow it, Browser Guard looks at the pages you open for fake forms, misleading links and QR codes. The page and what you type are not sent. It skips mail, chat and incognito windows.</li>
        <li><strong>Links and downloads:</strong> on paid plans, if you allow it, it warns you beside risky links before you open them, and holds downloads that look risky. Links, files and their names are not sent for this. If you share a page with Sentry, the kinds of warning signs found on it are sent too.</li>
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
        <li><strong>GitHub and GitLab</strong> confirm a developer’s account when that person chooses to connect it.</li>
        <li><strong>Paystack</strong>, <strong>Flutterwave</strong> and <strong>Paddle</strong> take payments, and <strong>Resend</strong> delivers email.</li>
      </UL>
      <P>These providers may process data outside the country you live in, including in the European Union and the United States.</P>
      <H2>How long we keep it</H2>
      <UL>
        <li>Saved reports, agreement analyses and security checks are kept for as long as your plan shows them, and for at least 90 days. You can choose a period yourself in Settings. When a paid plan ends, everything stays for 90 more days. We tell you in the app a week before anything is deleted. You can delete them sooner.</li>
        <li>The log of API requests is kept for 13 months, then deleted. We keep it longer only when a law or a dispute requires it.</li>
        <li>Account, billing and security records are kept while your account is open and for as long as the law requires.</li>
      </UL>
      <H2>When you delete your account</H2>
      <P>
        We delete your profile, saved reports, shared links, chats, uploaded files, API keys and sign-in at once. We keep payments and invoices for as long as tax law requires, checks you made
        for an organisation, and a record of administrator actions. Your API request log goes too, unless a law or a dispute requires us to keep it. Scam reports keep the reported address or number, without your name, words or screenshots. Backups are overwritten in time.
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
