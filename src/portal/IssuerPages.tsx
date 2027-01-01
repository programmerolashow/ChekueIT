/**
 * Public pages: find a verified organisation, confirm it is genuine and check a
 * certificate by reference. A QR code carries the reference after "#", which
 * browsers do not send to servers or other sites.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Building2, Search, ShieldCheck } from '../components/ui/icons';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Skeleton } from '../components/ui/primitives';
import { hideFromSearch, setPageMeta } from '../lib/pageMeta';
import { LOGO_BOX } from '../shared/logo';
import { Link } from './Link';

interface Issuer { id: string; name: string; legalName: string; officialDomain: string | null; category: 'business' | 'institution'; region: string | null; certificateCheck: boolean; description: string | null; websiteProved: boolean; logo: string | null }
type CheckResult =
  | { result: 'not_found' }
  | { result: 'code_withdrawn'; withdrawnOn: string }
  | { result: 'active' | 'revoked'; documentType: string; issuedDate: string; revokedOn: string | null; nameMatch: boolean | null };

async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/issuers${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Network error. Check your connection and try again.');
  }
  const d = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const shell = 'max-w-2xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-5';

export function IssuerSearchPage() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Issuer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setFound((await api<{ issuers: Issuer[] }>(`?q=${encodeURIComponent(q.trim())}`)).issuers);
    } catch (err) {
      setFound(null);
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className={shell}>
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold text-ink">Check a certificate</h1>
        <p className="text-sm text-ink-muted mt-2">Find the school, company or body that issued it. Only organisations ChekueIT has verified are listed.</p>
      </div>
      <form onSubmit={submit} className="flex gap-2">
        <div className="flex-1"><Input leadingIcon={Search} type="search" aria-label="Name or website of the issuer" placeholder="Name or website" required minLength={3} maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Button type="submit" variant="primary" loading={busy}>Search</Button>
      </form>
      {error && <Notice tone="critical">{error}</Notice>}
      {found && (found.length === 0 ? (
        <EmptyState icon={Building2} title="No verified organisation found" description="This does not mean the certificate is fake. The issuer may not use ChekueIT. Contact them using details from their official website." />
      ) : (
        <Card>
          <ul className="divide-y divide-line -my-2">
            {found.map((o) => (
              <li key={o.id}>
                <Link href={`/issuers/${o.id}`} className="py-3 flex items-center gap-3 hover:text-brand">
                  {o.logo && <img src={o.logo} alt="" loading="lazy" className="size-10 shrink-0 rounded-xl border border-line bg-white object-contain p-1" />}
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium wrap-anywhere">{o.name}</span><span className="block text-xs text-ink-muted wrap-anywhere">{[o.officialDomain, o.region].filter(Boolean).join(' · ')}</span></span>
                  <ArrowRight className="size-4 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </main>
  );
}

const referenceFromHash = () => (new URLSearchParams(window.location.hash.slice(1)).get('ref') ?? '').slice(0, 128);

export function IssuerPage({ id }: { id: string }) {
  const [data, setData] = useState<{ issuer: Issuer; documentTypes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<{ issuer: Issuer; documentTypes: string[] }>(`/${encodeURIComponent(id)}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        setPageMeta({ title: d.issuer.name, suffix: true, description: 'Check whether a certificate, receipt or letter was really issued by an organisation verified on ChekueIT.', path: `/issuers/${encodeURIComponent(id)}` });
      })
      .catch((e: unknown) => {
        if (!live) return;
        hideFromSearch();
        setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [id]);
  if (error)
    return (
      <main className={shell}>
        <Notice tone="elevated">{error} If a certificate sent you here, do not rely on it. Ask the issuer using contact details from their official website.</Notice>
        <Link href="/issuers" className="text-sm font-medium text-brand hover:underline">Search verified organisations</Link>
      </main>
    );
  if (!data) return <main className={shell} aria-busy="true"><Skeleton className="h-32 rounded-2xl" /><Skeleton className="h-56 rounded-2xl" /></main>;
  const o = data.issuer;
  return (
    <main className={shell}>
      <Card>
        <Badge tone="low" icon={ShieldCheck}>Verified by ChekueIT</Badge>
        <div className="mt-3 flex items-center gap-4">
          {o.logo && <img src={o.logo} alt={`Logo of ${o.name}`} className={LOGO_BOX} />}
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold text-ink wrap-anywhere">{o.name}</h1>
            {o.legalName !== o.name && <p className="text-sm text-ink-muted mt-1 wrap-anywhere">{o.legalName}</p>}
          </div>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
          {o.officialDomain && <div><dt className="text-xs text-ink-faint">Official website</dt><dd className="text-ink wrap-anywhere">{o.officialDomain}</dd>{o.websiteProved && <dd className="text-xs text-ink-muted">The organisation proved that it controls this website.</dd>}</div>}
          {o.region && <div><dt className="text-xs text-ink-faint">Location</dt><dd className="text-ink">{o.region}</dd></div>}
          {data.documentTypes.length > 0 && <div className="sm:col-span-2"><dt className="text-xs text-ink-faint">Documents ChekueIT recognises</dt><dd className="text-ink wrap-anywhere">{data.documentTypes.join(', ')}</dd></div>}
        </dl>
        {o.description && <div className="mt-4 text-sm"><p className="text-xs text-ink-faint">In the organisation’s own words, not checked by ChekueIT</p><p className="text-ink mt-0.5 whitespace-pre-line wrap-anywhere">{o.description}</p></div>}
        <p className="text-xs text-ink-faint mt-4">This confirms who the organisation is. It does not confirm any single document.</p>
      </Card>
      {o.certificateCheck ? (
        <CheckForm issuer={o} />
      ) : (
        <Card>
          <CardHeader title="Check a document" description={`${o.name} does not offer checks by reference number. You can check the file itself.`} />
          <a href="/#/documents" className="mt-4 inline-flex h-10 items-center px-4 rounded-full bg-brand text-brand-ink text-sm font-medium hover:bg-brand-hover">Check a file</a>
        </Card>
      )}
    </main>
  );
}

function CheckForm({ issuer }: { issuer: Issuer }) {
  const [reference, setReference] = useState(referenceFromHash);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ reference: string; result: CheckResult } | null>(null);

  const check = async (ref: string, recipientName: string) => {
    setBusy(true);
    setError(null);
    try {
      setAnswer({ reference: ref, result: await api<CheckResult>(`/${encodeURIComponent(issuer.id)}/check`, { reference: ref, recipientName }) });
    } catch (e) {
      setAnswer(null);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  // Opened from a QR code: answer straight away.
  useEffect(() => {
    const fromCode = () => {
      const ref = referenceFromHash();
      if (!ref) return;
      setReference(ref);
      void check(ref, '');
    };
    fromCode();
    window.addEventListener('hashchange', fromCode);
    return () => window.removeEventListener('hashchange', fromCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issuer.id]);

  return (
    <Card>
      <CardHeader title="Check a certificate" description="Enter what is printed on it." />
      <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); void check(reference.trim(), name.trim()); }}>
        <Field label="Reference number" htmlFor="ck-ref"><Input id="ck-ref" required minLength={2} maxLength={128} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label="Name on the certificate" optional htmlFor="ck-name" hint="We tell you whether it matches. We never show the registered name."><Input id="ck-name" maxLength={140} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button type="submit" variant="primary" block loading={busy}>Check</Button>
      </form>
      <div role="status" className="mt-4 empty:hidden">
        {error && <Notice tone="critical">{error}</Notice>}
        {answer && !error && <Answer issuer={issuer} reference={answer.reference} r={answer.result} />}
      </div>
    </Card>
  );
}

function Answer({ issuer, reference, r }: { issuer: Issuer; reference: string; r: CheckResult }) {
  if (r.result === 'not_found')
    return <Notice tone="elevated"><strong>Not found.</strong> {issuer.name} has no document registered with reference {reference}. Check for typing mistakes, then ask the issuer.</Notice>;
  if (r.result === 'code_withdrawn')
    return <Notice tone="critical"><strong>Withdrawn.</strong> {issuer.name} took back the code for reference {reference} on {r.withdrawnOn}. Do not rely on it. Ask the issuer.</Notice>;
  if (r.result === 'revoked')
    return <Notice tone="critical"><strong>No longer valid.</strong> {issuer.name} issued this {r.documentType} and later revoked it{r.revokedOn ? ` on ${r.revokedOn}` : ''}.</Notice>;
  const facts = `${r.documentType}, issued ${r.issuedDate}, reference ${reference}.`;
  if (r.nameMatch === false)
    return <Notice tone="critical"><strong>The name does not match.</strong> {issuer.name} did issue this reference ({facts.slice(0, -1)}), but to a different name. Check the spelling. If it is right, do not rely on this certificate.</Notice>;
  return (
    <Notice tone={r.nameMatch ? 'low' : 'neutral'}>
      <strong>{r.nameMatch ? 'Genuine record, and the name matches.' : 'This reference is genuine.'}</strong> {facts}{' '}
      {r.nameMatch ? 'Make sure the other details on the certificate match too.' : 'Someone could copy a real reference onto a fake certificate, so enter the name as well.'}
    </Notice>
  );
}
