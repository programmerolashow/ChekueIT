import { dateLocale, inZone } from '../../i18n';
import { useId, useState, type ReactNode } from 'react';
import {
  DESTINATION_TYPE_LABEL, NO_OFFICIAL_TEXT, OFFICIAL_SOURCE_LABEL, safeHref, UNRESOLVED_TEXT, buildDestination,
  type Destination, type OfficialDestination,
} from '../../shared/destination';
import type { UrlAnalysisReport } from '../../types/security';
import { AlertTriangle, ArrowUpRight, Check, CheckCircle2, ChevronDown, Copy, Globe, Link2, QrCode, RefreshCw, ShieldCheck } from '../ui/icons';
import { Badge, Button, cx, Notice } from '../ui/primitives';

const LINK_BUTTON = 'inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-full text-sm font-medium transition-colors';

const when = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString(dateLocale(), inZone({ dateStyle: 'medium', timeStyle: 'short' })) : null;
};
const day = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(dateLocale(), inZone({ dateStyle: 'medium' })) : null;
};

/** Older saved reports have no destination block: the parts that can be derived still show. */
export const destinationOf = (r: UrlAnalysisReport): Destination => r.destination ?? { ...buildDestination(r), officialStatus: 'not_needed' };

function CopyButton({ text, label, variant = 'secondary' }: { text: string; label: string; variant?: 'secondary' | 'ghost' }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <Button
      variant={variant}
      icon={state === 'copied' ? Check : Copy}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('copied');
        } catch {
          setState('failed');
        }
        setTimeout(() => setState('idle'), 2500);
      }}
    >
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy was blocked' : label}</span>
    </Button>
  );
}

function Section({ title, children, defaultOpen }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const id = useId();
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="w-full min-h-12 flex items-center justify-between gap-3 text-start text-sm font-medium text-ink">
        {title}
        <ChevronDown className={cx('size-5 text-ink-faint shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={id} className="pb-4">
          {children}
        </div>
      )}
    </div>
  );
}

function Rows({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="space-y-2 text-[13px] leading-5">
      {rows.map(([k, v], i) => (
        <div key={`${k}-${i}`} className="grid grid-cols-[6.5rem_1fr] sm:grid-cols-[8.5rem_1fr] gap-3">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="text-ink wrap-anywhere">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Find the legitimate website": the verified official destination, or a plain statement that there is none. */
export function LegitimateWebsite({ destination: d }: { destination: Destination }) {
  if (d.officialStatus === 'not_needed') return null;
  if (!d.official) {
    return (
      <section className="rounded-2xl border border-line p-4 space-y-1.5" aria-label="Find the legitimate website">
        <h3 className="text-[15px] font-semibold text-ink">Find the legitimate website</h3>
        <p className="text-sm text-ink">{NO_OFFICIAL_TEXT}</p>
        <p className="text-[13px] text-ink-muted leading-5">
          Use the organisation's official app, or the web address printed on your card, statement or letter. Do not use a link or number from the message you received.
        </p>
      </section>
    );
  }
  return <OfficialCard official={d.official} checkedAt={d.checkedAt} />;
}

function OfficialCard({ official: o, checkedAt }: { official: OfficialDestination; checkedAt: string }) {
  const target = safeHref(o.page?.url) ?? safeHref(o.url);
  if (!target) return null;
  return (
    <section className="rounded-2xl border border-risk-low/40 bg-risk-low-soft p-4 space-y-3" aria-label="Find the legitimate website">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">Find the legitimate website</h3>
        <Badge tone="low" icon={ShieldCheck}>
          {o.source === 'verified_organisation' ? 'Verified by ChekueIT' : 'Known official website'}
        </Badge>
      </div>
      <div>
        <p className="text-sm font-medium text-ink">
          {o.organisation}
          {o.page ? `: ${o.page.label}` : ''}
        </p>
        <a href={target} target="_blank" rel="noopener noreferrer" className="font-mono text-[13px] text-ink underline underline-offset-2 break-all">
          {target}
        </a>
      </div>
      {o.pageNote && <p className="text-[13px] text-ink leading-5">{o.pageNote}</p>}
      <p className="text-[13px] text-ink-muted leading-5">{o.reason}</p>
      {o.otherPages.length > 0 && (
        <div className="text-[13px] leading-5">
          <p className="text-ink">{o.organisation} has more than one page like this. Choose the one that fits:</p>
          <ul className="mt-1 space-y-1">
            {[o.page!, ...o.otherPages].map((p) => {
              const href = safeHref(p.url);
              return href ? (
                <li key={p.url}>
                  <a href={href} target="_blank" rel="noopener noreferrer" className="inline-block py-1 text-ink underline underline-offset-2 break-all">
                    {p.linkText} ({new URL(href).hostname})
                  </a>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        <a href={target} target="_blank" rel="noopener noreferrer" className={cx(LINK_BUTTON, 'bg-brand text-brand-ink')}>
          <ArrowUpRight className="size-4.5" /> Visit official website
        </a>
        <CopyButton text={target} label="Copy official link" />
      </div>
      <div className="text-[13px] text-ink-muted leading-5 space-y-1">
        <p className="font-medium text-ink">Why ChekueIT trusts this address</p>
        <ul className="list-disc ps-4 space-y-0.5">
          {o.evidence.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
        <p>
          {OFFICIAL_SOURCE_LABEL[o.source]}
          {day(o.verifiedAt) ? `, last reviewed ${day(o.verifiedAt)}` : ''}. Address checked {when(checkedAt) ?? 'with this result'}.
        </p>
        {(o.page || o.otherWebsites.length > 0) && (
          <p>
            Other official addresses:{' '}
            {[...(o.page ? [o.url] : []), ...o.otherWebsites].map((u, i) => {
              const href = safeHref(u);
              return href ? (
                <span key={u}>
                  {i > 0 && ', '}
                  <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 text-ink">
                    {new URL(href).hostname}
                  </a>
                </span>
              ) : null;
            })}
            .
          </p>
        )}
      </div>
    </section>
  );
}

function OpenLink({ url, policy }: { url: string; policy: Destination['openPolicy'] }) {
  const [asking, setAsking] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const href = safeHref(url);
  if (!href) return null;
  const anchor = (label: string, className: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className={cx(LINK_BUTTON, className)}>
      <ArrowUpRight className="size-4.5" /> {label}
    </a>
  );
  if (policy === 'open') return anchor('Open link', 'border border-line-strong text-ink hover:bg-sunken');
  if (!asking) {
    return (
      <Button variant="ghost" icon={ArrowUpRight} onClick={() => setAsking(true)}>
        Open link…
      </Button>
    );
  }
  return (
    <div className="basis-full rounded-2xl bg-risk-elevated-soft text-risk-elevated-ink p-4 space-y-3">
      <p className="text-[13px] leading-5">ChekueIT did not clear this link. If you open it, do not enter passwords, PINs, OTPs, BVN or card details, and do not download anything.</p>
      <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
        <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="size-5 mt-0.5 shrink-0" />
        I understand the risk and want to open it anyway
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => { setAsking(false); setAccepted(false); }}>
          Do not open
        </Button>
        {accepted && anchor('Open anyway', 'border border-current')}
      </div>
    </div>
  );
}

function Journey({ report, d }: { report: UrlAnalysisReport; d: Destination }) {
  const chain = report.redirectChain ?? [];
  const unopened = d.resolution === 'too_many_redirects' || (d.resolution !== 'resolved' && chain.length > 0 && chain[chain.length - 1].url !== report.finalUrl);
  return (
    <div className="space-y-3">
      {chain.length === 0 && <p className="text-[13px] text-ink-muted">{d.resolutionText}</p>}
      <ol className="space-y-2">
        {chain.map((h, i) => {
          const last = i === chain.length - 1;
          const secure = h.url.startsWith('https:');
          return (
            <li key={h.step} className="rounded-xl bg-sunken">
              <details>
                <summary className="cursor-pointer px-3.5 py-2.5 text-[13px]">
                  <span className="text-ink-muted">{i === 0 ? 'Submitted link' : last && d.resolution === 'resolved' ? 'Final destination' : `Redirect ${i}`}</span>
                  <span className="block font-mono text-ink break-all">{h.host}</span>
                </summary>
                <div className="px-3.5 pb-3">
                  <Rows
                    rows={[
                      ['Address', <span className="font-mono">{h.url}</span>],
                      ['Connection', secure ? 'Encrypted (HTTPS)' : 'Not encrypted (HTTP)'],
                      ['Response', h.statusCode ? `HTTP ${h.statusCode}` : 'No response'],
                      ...(h.resolvedIp ? ([['IP address', h.resolvedIp]] as Array<[string, ReactNode]>) : []),
                    ]}
                  />
                </div>
              </details>
            </li>
          );
        })}
        {unopened && <li className="rounded-xl border border-dashed border-line-strong px-3.5 py-2.5 text-[13px] text-ink-muted">{d.resolutionText}</li>}
      </ol>
      {d.redirectFlags.length > 0 && (
        <ul className="space-y-1.5 text-[13px] leading-5 text-ink">
          {d.redirectFlags.map((f) => (
            <li key={f.code} className="flex gap-2">
              <AlertTriangle className={cx('size-4 mt-0.5 shrink-0', f.severity === 'warning' ? 'text-risk-elevated' : 'text-ink-faint')} />
              {f.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Where a checked link or QR code leads, and what can safely be done about it.
 * Never opens anything by itself. `shared` hides opening and re-checking: public
 * copies have their query values removed, so the link would not work anyway.
 */
export function DestinationPanel({ report, isQr, shared, onRecheck, rechecking }: { report: UrlAnalysisReport; isQr?: boolean; shared?: boolean; onRecheck?: () => void; rechecking?: boolean }) {
  const d = destinationOf(report);
  const isLink = d.type === 'website';
  const details = report.payloadDetails;
  const p = d.preview;
  const rec = d.domainRecord;
  const tls = report.tls;
  const opens = d.resolvedUrl ?? d.normalisedUrl;
  // A decoded Wi-Fi password stays hidden on screen; copying is a deliberate act.
  const shown = d.type === 'wifi' ? report.inputUrl.replace(/(\bP:)((?:\\.|[^;\\])*)/i, '$1••••••') : report.inputUrl;

  return (
    <section className="rounded-2xl border border-line p-4 space-y-4" aria-label="Destination">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">{isLink ? 'Where the link leads' : 'What the code contains'}</h3>
        <Badge tone="neutral" icon={isQr ? QrCode : isLink ? Globe : Link2}>
          {isQr ? `QR code: ${details && !isLink ? details.label : DESTINATION_TYPE_LABEL[d.type]}` : DESTINATION_TYPE_LABEL[d.type]}
        </Badge>
      </div>

      {isLink ? (
        <div className="space-y-3">
          {d.domain ? (
            <div>
              <p className="text-lg font-semibold text-ink break-all leading-snug">{d.domain}</p>
              {d.belongsTo && (
                <p className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-muted">
                  <CheckCircle2 className="size-4 text-risk-low shrink-0" /> This domain belongs to {d.belongsTo.organisation}.
                </p>
              )}
            </div>
          ) : (
            <Notice tone="elevated" icon={AlertTriangle}>
              {d.resolutionText.startsWith(UNRESOLVED_TEXT) ? (
                <>
                  <strong>{UNRESOLVED_TEXT}</strong>
                  {d.resolutionText.slice(UNRESOLVED_TEXT.length)}
                </>
              ) : (
                d.resolutionText
              )}
            </Notice>
          )}
          <Rows
            rows={[
              [isQr ? 'Decoded link' : 'Submitted link', <span className="font-mono">{report.inputUrl}</span>],
              ...(d.resolvedUrl && d.resolvedUrl !== report.inputUrl ? ([['Final address', <span className="font-mono">{d.resolvedUrl}</span>]] as Array<[string, ReactNode]>) : []),
              ['Redirects', d.redirectCount === 0 ? 'None' : `${d.redirectCount}${d.crossDomain ? ', to a different website' : ''}`],
            ]}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {details && details.fields.length > 0 && <Rows rows={details.fields.map((f) => [f.label, f.value])} />}
          <p className="font-mono text-xs text-ink-muted break-all rounded-xl bg-sunken px-3 py-2">{shown}</p>
          {details && details.notes.length > 0 && (
            <ul className="space-y-1 text-[13px] text-ink leading-5 list-disc ps-4">
              {details.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {d.type === 'payment' && <p className="text-[13px] text-ink-muted">For inspection only. ChekueIT never starts a payment.</p>}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <CopyButton text={report.inputUrl} label={isLink ? 'Copy link' : 'Copy content'} />
        {onRecheck && (
          <Button variant="secondary" icon={RefreshCw} onClick={onRecheck} loading={rechecking}>
            Check again
          </Button>
        )}
        {isLink && !shared && opens && (d.openPolicy === 'open' || d.openPolicy === 'acknowledge') && <OpenLink url={opens} policy={d.openPolicy} />}
      </div>
      {isLink && d.openPolicy === 'blocked' && <p className="text-[13px] text-ink-muted leading-5">Opening is turned off because this link is dangerous or could not be checked safely.</p>}

      {isLink && (
        <div>
          {p && (
            <Section title="Preview the website safely">
              {p.inspected ? (
                <Rows
                  rows={[
                    ['Calls itself', p.siteName ?? p.title ?? 'No name given'],
                    ...(p.title && p.siteName ? ([['Page title', p.title]] as Array<[string, ReactNode]>) : []),
                    ['Description', p.description ?? 'None given'],
                    ['Response', `HTTP ${p.httpStatus}`],
                    ['Asks for a password', report.forensics.hasPasswordField ? 'Yes' : 'Not seen'],
                    ['Last checked', when(d.checkedAt) ?? 'Unknown'],
                  ]}
                />
              ) : (
                <p className="text-[13px] text-ink-muted">{p.reason}</p>
              )}
              <p className="mt-3 text-xs text-ink-faint leading-5">Read by ChekueIT's server as plain text. A website can write anything about itself, so its name here is a claim, not proof.</p>
            </Section>
          )}
          <Section title="Redirect journey">
            <Journey report={report} d={d} />
          </Section>
          <Section title="Domain details">
            <Rows
              rows={[
                ...(rec
                  ? ([
                      ['Domain', <span className="font-mono">{rec.domain}</span>],
                      ['Registered', rec.registeredAt ? `${day(rec.registeredAt)} (${rec.ageDays} days ago)` : 'Unavailable'],
                      ['Expires', day(rec.expiresAt) ?? 'Unavailable'],
                      ['Registrar', rec.registrar ?? 'Unavailable'],
                      ['Name servers', rec.nameservers.length ? rec.nameservers.join(', ') : 'Unavailable'],
                      ['IP address', rec.ipAddresses.length ? rec.ipAddresses.join(', ') : 'Unavailable'],
                    ] as Array<[string, ReactNode]>)
                  : []),
                ['Certificate', tls?.checked ? (tls.valid ? 'Valid and trusted' : 'Not trusted') : 'Not checked'],
              ]}
            />
          </Section>
          {d.limitations.length > 0 && (
            <Section title="What this check cannot tell you">
              <ul className="space-y-1.5 text-[13px] text-ink-muted leading-5 list-disc ps-4">
                {d.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </section>
  );
}
