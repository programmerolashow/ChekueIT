/** The result of a check the person asked for. Shorter than the website's report, and says so when nothing could be told. */
import type { ReactNode } from 'react';
import { LegitimateWebsite } from '../../../../src/components/destination/DestinationPanel';
import { RiskMeterLarge, VerificationStatusBadge } from '../../../../src/components/StatusBadge';
import { Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { ArrowUpRight, CheckCircle2, HelpCircle, ShieldAlert, X } from '../../../../src/components/ui/icons';
import type { DocumentAnalysisReport, ScoreFactor, UrlAnalysisReport, VerificationStatus } from '../../../../src/types/security.ts';
import type { IssuerResult, Outcome } from '../checks.ts';
import { page } from '../config.ts';
import { openTab, SOURCE_TEXT } from './common.tsx';
import { age, Row } from './site.tsx';

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-1.5 border-t border-line pt-3">
    <h3 className="text-sm font-semibold text-ink">{title}</h3>
    {children}
  </section>
);
const List = ({ items }: { items: string[] }) => (
  <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink">{items.map((t, i) => <li key={i} className="wrap-anywhere">{t}</li>)}</ul>
);

function Head({ status, score, classification, summary }: { status: VerificationStatus; score: number; classification: UrlAnalysisReport['riskClassification']; summary: string }) {
  const open = status === 'UNVERIFIED' || status === 'ANALYSIS FAILED';
  return (
    <>
      <VerificationStatusBadge status={status} />
      {/* A low number next to "could not tell" would read as good news. */}
      {open && score < 40
        ? <Notice tone="neutral" icon={HelpCircle}>ChekueIT found too little to say whether you can trust this. Treat it with care.</Notice>
        : <RiskMeterLarge score={score} classification={classification} />}
      <p className="text-[13px] leading-5 text-ink wrap-anywhere">{summary}</p>
    </>
  );
}
const factors = (f: ScoreFactor[]) => [...(f ?? [])].filter((x) => x.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 5).map((x) => `${x.factor}: ${x.evidence}`);

function UrlReport({ r, officialShown }: { r: UrlAnalysisReport; officialShown?: boolean }) {
  const link = r.payloadType === 'url';
  const why = factors(r.scoreFactors);
  const hops = r.redirectChain?.length ? r.redirectChain.map((h) => h.host).filter((h, i, a) => h !== a[i - 1]) : [];
  return (
    <>
      <Head status={r.verificationStatus} score={r.riskScore} classification={r.riskClassification} summary={r.summary} />
      {r.payloadDetails && (
        <Part title={r.payloadDetails.label}>
          <dl className="space-y-1 text-[13px] text-ink-muted">{r.payloadDetails.fields.filter((f) => f.label !== 'Password').map((f) => <Row key={f.label} k={f.label} v={f.value} />)}</dl>
          {r.payloadDetails.notes.map((n) => <p key={n} className="text-[13px] leading-5 text-ink-muted">{n}</p>)}
        </Part>
      )}
      {why.length > 0 && <Part title="What was found"><List items={why} /></Part>}
      {r.destination && !(officialShown && !r.destination.official) && <LegitimateWebsite destination={r.destination} />}
      {link && (
        <Part title="About the website">
          <dl className="space-y-1 text-[13px] text-ink-muted">
            <Row k="Leads to" v={r.destination?.domain ?? r.destinationDomain ?? 'Unknown'} />
            {hops.length > 1 && <Row k="On the way" v={hops.join(' → ')} />}
            <Row k="Registered" v={typeof r.forensics?.domainAgeDays === 'number' ? age(r.forensics.domainAgeDays) : 'Unknown'} />
            {r.forensics?.registrar && <Row k="Registrar" v={r.forensics.registrar} />}
            <Row k="Encrypted connection" v={r.tls?.checked ? (r.tls.valid ? 'Yes' : 'No, or not valid') : 'Not checked'} />
          </dl>
        </Part>
      )}
      {!!r.destination?.redirectFlags.length && <Part title="How the link gets there"><List items={r.destination.redirectFlags.map((f) => f.text)} /></Part>}
      {link && r.threatIntel?.length > 0 && (
        <Part title="Threat sources">
          <dl className="space-y-1 text-[13px] text-ink-muted">{r.threatIntel.filter((t) => t.status !== 'unconfigured').map((t) => <Row key={t.provider} k={t.provider} v={SOURCE_TEXT[t.status] ?? t.status} />)}</dl>
        </Part>
      )}
      {r.recommendedActions?.length > 0 && <Part title="What to do"><List items={r.recommendedActions.slice(0, 4)} /></Part>}
    </>
  );
}

function DocumentReport({ r }: { r: DocumentAnalysisReport }) {
  const why = [...(r.inconsistencies ?? []).map((i) => `${i.title}: ${i.description}`), ...factors(r.scoreFactors)].slice(0, 6);
  return (
    <>
      <Head status={r.verificationStatus} score={r.riskScore} classification={r.riskClassification} summary={r.summary} />
      {r.authoritativeMatch?.matched && r.authoritativeMatch.issuerVerified && (
        <Notice tone={r.authoritativeMatch.status === 'revoked' ? 'critical' : 'low'} icon={r.authoritativeMatch.status === 'revoked' ? ShieldAlert : CheckCircle2}>
          {r.authoritativeMatch.status === 'revoked' ? `${r.authoritativeMatch.organizationName} has withdrawn this document.` : `This file matches a record held by ${r.authoritativeMatch.organizationName}.`}
        </Notice>
      )}
      {why.length > 0 && <Part title="What was found"><List items={why} /></Part>}
      {r.extractedFields?.length > 0 && <Part title="Read from the document"><dl className="space-y-1 text-[13px] text-ink-muted">{r.extractedFields.slice(0, 8).map((f, i) => <Row key={i} k={f.label} v={f.value} />)}</dl></Part>}
      {r.recommendedActions?.length > 0 && <Part title="What to do"><List items={r.recommendedActions.slice(0, 4)} /></Part>}
    </>
  );
}

const ISSUER: Record<IssuerResult['status'], { tone: 'low' | 'critical' | 'elevated'; text: (o: string) => string }> = {
  valid: { tone: 'low', text: (o) => `This code was signed by ${o}, an issuer ChekueIT has verified. Compare the details below with the document: if any differ, the document was changed.` },
  invalid: { tone: 'critical', text: (o) => `The code claims to come from ${o}, but its signature does not match. It was altered or forged.` },
  revoked_key: { tone: 'critical', text: (o) => `${o} has withdrawn the key that signed this code. Do not rely on it.` },
  unknown_key: { tone: 'elevated', text: () => 'This looks like a ChekueIT code, but no verified issuer registered the key that signed it. Treat it as unproven.' },
};

/** officialShown: the page already names the official website, so "none found" would contradict it. */
export function Report({ outcome: o, onClose, officialShown }: { outcome: Outcome; onClose?: () => void; officialShown?: boolean }) {
  return (
    <Card padded={false} className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-all text-[15px] font-semibold text-ink">{o.kind === 'issuer' ? 'Issuer verification code' : o.subject}</h2>
        {onClose && <button type="button" aria-label="Close result" onClick={onClose} className="shrink-0 rounded-full p-1 text-ink-muted hover:bg-sunken"><X className="size-5" /></button>}
      </div>
      {o.kind === 'issuer' ? (
        <>
          <Notice tone={ISSUER[o.result.status].tone}>{ISSUER[o.result.status].text(o.result.organizationName ?? 'A registered issuer')}</Notice>
          {o.result.claims && <dl className="space-y-1 text-[13px] text-ink-muted">{Object.entries(o.result.claims).filter(([, v]) => typeof v === 'string' || typeof v === 'number').slice(0, 10).map(([k, v]) => <Row key={k} k={k} v={String(v)} />)}</dl>}
        </>
      ) : (
        <>
          {o.kind === 'document' ? <DocumentReport r={o.report} /> : <UrlReport r={o.report} officialShown={officialShown} />}
          <div className="flex items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-faint">
            <span>{`${o.report.referenceId} · ${o.saved ? 'Saved to your history' : 'Could not be saved to your history'}`}</span>
            <Button size="sm" variant="ghost" iconRight={ArrowUpRight} onClick={() => openTab(page('history'))}>History</Button>
          </div>
        </>
      )}
    </Card>
  );
}
