/** Start page for businesses and institutions. The work itself happens in the app, under Organisation. */
import type { ComponentType } from 'react';
import { ClipboardList, Diploma, Link2, QrCode, ShieldCheck, Users } from '../components/ui/icons';
import { Card } from '../components/ui/primitives';
import { Link } from './Link';

const TOOLS: Array<{ icon: ComponentType<{ className?: string }>; title: string; text: string }> = [
  { icon: Link2, title: 'Check lists of links', text: 'Up to 50 links at a time. Every link gets its own result, and failed ones stay on the list.' },
  { icon: Diploma, title: 'Register documents', text: 'Certificates, receipts and letters, one by one or from a spreadsheet. Anyone can then confirm them.' },
  { icon: QrCode, title: 'QR codes you can take back', text: 'Link codes for any phone, or codes signed with your own key. Withdraw one and it stops working.' },
  { icon: Users, title: 'A team with roles', text: 'An owner, analysts who do the work and viewers who can look.' },
  { icon: ClipboardList, title: 'One history', text: 'Shared checks, changes and a security overview you can download.' },
  { icon: ShieldCheck, title: 'A public page', text: 'Once our staff have verified you, people can confirm that it is really you.' },
];
const STEPS = ['Create an account and apply as a business or an institution.', 'Our staff check who you are. They may ask you for more.', 'Once approved, invite your team and start.'];

export function BusinessPage() {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-10">
      <div className="max-w-2xl">
        <h1 className="text-3xl sm:text-4xl font-semibold text-ink">ChekueIT for organisations</h1>
        <p className="mt-3 text-ink-muted">Check what reaches your team, and let others confirm what comes from you.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href="/#/organization" className="h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium inline-flex items-center hover:bg-brand-hover">Open your organisation</a>
          <a href="/#/billing" className="h-11 px-5 rounded-full border border-line-strong text-ink text-sm font-medium inline-flex items-center hover:bg-sunken">See plans</a>
        </div>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((x) => (
          <li key={x.title}><Card className="h-full"><x.icon className="size-6 text-brand" /><h2 className="mt-3 text-[15px] font-semibold text-ink">{x.title}</h2><p className="mt-1 text-sm text-ink-muted">{x.text}</p></Card></li>
        ))}
      </ul>
      <section>
        <h2 className="text-xl font-semibold text-ink">How it starts</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3 text-sm text-ink-muted">
          {STEPS.map((s, i) => <li key={s} className="flex gap-3"><span className="size-7 shrink-0 rounded-full bg-sunken text-ink text-[13px] font-medium inline-flex items-center justify-center">{i + 1}</span>{s}</li>)}
        </ol>
        <p className="mt-6 text-sm text-ink-muted">Looking for somebody else? <Link href="/issuers" className="font-medium text-brand hover:underline">Find a verified organisation</Link>. Building your own product? <Link href="/developers" className="font-medium text-brand hover:underline">See the API</Link>.</p>
      </section>
    </main>
  );
}
