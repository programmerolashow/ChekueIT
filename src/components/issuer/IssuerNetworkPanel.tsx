/**
 * Organisation portal for the Issuer Verification Network: verification
 * profiles (fields, layout variants, rules), public signing keys, draft test
 * runs and real activity. Every action is enforced again on the server.
 */
import { dateLocale, inZone } from '../../i18n';
import { useCallback, useEffect, useState } from 'react';
import { issuerApi, generateIssuerKeyPair, IssuerApiError, type IssuerPortalData } from '../../lib/issuerApi';
import { processDocumentFile } from '../../lib/clientMedia';
import {
  ISSUER_RESULT_LABEL,
  type IssuerDefinition,
  type IssuerField,
  type IssuerProfileRow,
  type IssuerRule,
  type IssuerRuleKind,
  type RuleSeverity,
} from '../../types/issuer';
import type { DocumentAnalysisReport } from '../../types/security';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, SegmentedControl, Select, Textarea, cx, type Tone } from '../ui/primitives';
import { Chart, Checklist, Download, FileSearch, KeyRound, Layers, Plus, Send, ShieldCheck, Trash2, Upload } from '../ui/icons';
import { IssuerEvidencePanel } from './IssuerEvidencePanel';

const PANEL_TABS = ['overview', 'profiles', 'keys', 'activity'] as const;
type Tab = (typeof PANEL_TABS)[number];

const PROFILE_STATUS: Record<IssuerProfileRow['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  submitted: { label: 'Awaiting ChekueIT review', tone: 'moderate' },
  approved: { label: 'Approved · live', tone: 'low' },
  rejected: { label: 'Changes requested', tone: 'high' },
  suspended: { label: 'Suspended', tone: 'critical' },
};

const RULE_KINDS: Array<{ value: IssuerRuleKind; label: string; help: string }> = [
  { value: 'field_pattern', label: 'Field format', help: 'The field must match a pattern, e.g. KBK-[0-9]{4}-[0-9]{6}' },
  { value: 'value_in_list', label: 'Accepted values', help: 'The field must be one of a list of values' },
  { value: 'text_present', label: 'Required wording', help: 'Text that always appears on the document' },
  { value: 'signed_qr_required', label: 'Signed QR code required', help: 'Every document carries a code signed with your registered key' },
];

const SEVERITY_LABEL: Record<RuleSeverity, string> = { info: 'Note only', warning: 'Suspicious if it fails', critical: 'Fails verification' };

const blankDefinition = (orgName: string): IssuerDefinition => ({
  aliases: [orgName],
  domains: [],
  fields: [{ key: 'reference', label: 'Reference', aliases: [], required: true }],
  variants: [],
  rules: [],
});

const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function errorText(e: unknown) {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}

/* ------------------------------------------------------------ the editor */

function ProfileEditor({
  orgId,
  orgName,
  profile,
  canEdit,
  onSaved,
  onCancel,
}: {
  orgId: string;
  orgName: string;
  profile: IssuerProfileRow | null;
  canEdit: boolean;
  onSaved: (p: IssuerProfileRow) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(profile?.name ?? 'Transaction receipt');
  const [category, setCategory] = useState(profile?.documentCategory ?? 'Transaction Receipt');
  const [def, setDef] = useState<IssuerDefinition>(profile?.definition ?? blankDefinition(orgName));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = (i: number, patch: Partial<IssuerField>) =>
    setDef((d) => ({ ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  const setRule = (i: number, patch: Partial<IssuerRule>) =>
    setDef((d) => ({ ...d, rules: d.rules.map((r, j) => (j === i ? ({ ...r, ...patch } as IssuerRule) : r)) }));

  const addRule = (kind: IssuerRuleKind) => {
    const id = `r${Date.now().toString(36)}`;
    const firstField = def.fields[0]?.key ?? '';
    const rule: IssuerRule =
      kind === 'field_pattern'
        ? { id, kind, field: firstField, pattern: '', severity: 'warning', description: '' }
        : kind === 'value_in_list'
          ? { id, kind, field: firstField, values: [], severity: 'warning', description: '' }
          : kind === 'text_present'
            ? { id, kind, text: orgName, severity: 'warning', description: '' }
            : { id, kind, severity: 'critical', description: '' };
    setDef((d) => ({ ...d, rules: [...d.rules, rule] }));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = { name, documentCategory: category, definition: def };
      const { profile: saved } = profile
        ? await issuerApi.updateProfile(orgId, profile.id, body)
        : await issuerApi.createProfile(orgId, body);
      onSaved(saved);
    } catch (e) {
      setError(errorText(e) + (e instanceof IssuerApiError && e.field ? ` (${e.field})` : ''));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-5">
      <CardHeader
        title={profile ? `Edit “${profile.name}”` : 'New verification profile'}
        description="Teach ChekueIT how your genuine documents look. Changes stay in draft until ChekueIT approves them; the approved version keeps working meanwhile."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Profile name" htmlFor="ipf-name">
          <Input id="ipf-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} />
        </Field>
        <Field label="Document type" htmlFor="ipf-cat">
          <Input id="ipf-cat" value={category} onChange={(e) => setCategory(e.target.value)} disabled={!canEdit} />
        </Field>
        <Field label="Names on your documents" hint="Comma-separated. How your organisation's name appears in print." htmlFor="ipf-aliases">
          <Input id="ipf-aliases" value={def.aliases.join(', ')} onChange={(e) => setDef({ ...def, aliases: splitList(e.target.value) })} disabled={!canEdit} />
        </Field>
        <Field label="Official domains" optional hint="Comma-separated, e.g. example.com" htmlFor="ipf-domains">
          <Input id="ipf-domains" value={def.domains.join(', ')} onChange={(e) => setDef({ ...def, domains: splitList(e.target.value) })} disabled={!canEdit} />
        </Field>
      </div>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-ink">Fields</h4>
            <p className="text-xs text-ink-muted">What your documents print. Link a field to a signed claim if your signed QR code includes it.</p>
          </div>
          {canEdit && (
            <Button size="sm" icon={Plus} onClick={() => setDef({ ...def, fields: [...def.fields, { key: `field_${def.fields.length + 1}`, label: '', aliases: [], required: false }] })}>
              Add field
            </Button>
          )}
        </div>
        {def.fields.map((f, i) => (
          <div key={i} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto] sm:items-end">
            <Field label="Label on document">
              <Input value={f.label} onChange={(e) => setField(i, { label: e.target.value })} disabled={!canEdit} placeholder="Amount" />
            </Field>
            <Field label="Key">
              <Input value={f.key} onChange={(e) => setField(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} disabled={!canEdit} className="font-mono" />
            </Field>
            <Field label="Other labels" optional>
              <Input value={f.aliases.join(', ')} onChange={(e) => setField(i, { aliases: splitList(e.target.value) })} disabled={!canEdit} />
            </Field>
            <Field label="Signed claim" optional>
              <Input value={f.signedClaim ?? ''} onChange={(e) => setField(i, { signedClaim: e.target.value.trim() || undefined })} disabled={!canEdit} className="font-mono" placeholder="amt" />
            </Field>
            <div className="flex items-center gap-3 sm:pb-2">
              <label className="flex items-center gap-1.5 text-[13px] text-ink-muted">
                <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} disabled={!canEdit} />
                Required
              </label>
              {canEdit && (
                <button type="button" aria-label={`Remove ${f.label || 'field'}`} className="text-ink-faint hover:text-risk-high-ink" onClick={() => setDef({ ...def, fields: def.fields.filter((_, j) => j !== i) })}>
                  <Trash2 className="size-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-ink">Layout versions</h4>
            <p className="text-xs text-ink-muted">Different templates of this document, each recognised by text only it prints.</p>
          </div>
          {canEdit && (
            <Button size="sm" icon={Plus} onClick={() => setDef({ ...def, variants: [...def.variants, { name: '', marker: '' }] })}>
              Add version
            </Button>
          )}
        </div>
        {def.variants.length === 0 && <p className="text-[13px] text-ink-faint">No layout versions listed.</p>}
        {def.variants.map((v, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Version name">
              <Input value={v.name} onChange={(e) => setDef({ ...def, variants: def.variants.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} disabled={!canEdit} />
            </Field>
            <Field label="Text only this version prints">
              <Input value={v.marker} onChange={(e) => setDef({ ...def, variants: def.variants.map((x, j) => (j === i ? { ...x, marker: e.target.value } : x)) })} disabled={!canEdit} />
            </Field>
            {canEdit && (
              <button type="button" aria-label="Remove version" className="text-ink-faint hover:text-risk-high-ink sm:pb-3" onClick={() => setDef({ ...def, variants: def.variants.filter((_, j) => j !== i) })}>
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
        ))}
      </section>

      <section className="space-y-2.5">
        <div>
          <h4 className="text-sm font-semibold text-ink">Verification rules</h4>
          <p className="text-xs text-ink-muted">Rules are checks, not code: ChekueIT never runs scripts you provide.</p>
        </div>
        {def.rules.map((r, i) => (
          <div key={r.id} className="rounded-xl border border-line p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge tone="brand">{RULE_KINDS.find((k) => k.value === r.kind)?.label}</Badge>
              <div className="flex items-center gap-2">
                <Select value={r.severity} onChange={(e) => setRule(i, { severity: e.target.value as RuleSeverity })} disabled={!canEdit} aria-label="If this rule fails">
                  {(Object.keys(SEVERITY_LABEL) as RuleSeverity[]).map((s) => <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>)}
                </Select>
                {canEdit && (
                  <button type="button" aria-label="Remove rule" className="text-ink-faint hover:text-risk-high-ink" onClick={() => setDef({ ...def, rules: def.rules.filter((_, j) => j !== i) })}>
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(r.kind === 'field_pattern' || r.kind === 'value_in_list') && (
                <Field label="Field">
                  <Select value={r.field} onChange={(e) => setRule(i, { field: e.target.value } as Partial<IssuerRule>)} disabled={!canEdit}>
                    {def.fields.map((f) => <option key={f.key} value={f.key}>{f.label || f.key}</option>)}
                  </Select>
                </Field>
              )}
              {r.kind === 'field_pattern' && (
                <Field label="Pattern" hint="Whole value must match.">
                  <Input value={r.pattern} onChange={(e) => setRule(i, { pattern: e.target.value } as Partial<IssuerRule>)} disabled={!canEdit} className="font-mono" />
                </Field>
              )}
              {r.kind === 'value_in_list' && (
                <Field label="Accepted values" hint="Comma-separated.">
                  <Input value={r.values.join(', ')} onChange={(e) => setRule(i, { values: splitList(e.target.value) } as Partial<IssuerRule>)} disabled={!canEdit} />
                </Field>
              )}
              {r.kind === 'text_present' && (
                <Field label="Wording">
                  <Input value={r.text} onChange={(e) => setRule(i, { text: e.target.value } as Partial<IssuerRule>)} disabled={!canEdit} />
                </Field>
              )}
              <Field label="Description" optional>
                <Input value={r.description} onChange={(e) => setRule(i, { description: e.target.value })} disabled={!canEdit} />
              </Field>
            </div>
          </div>
        ))}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {RULE_KINDS.map((k) => (
              <Button key={k.value} size="sm" variant="subtle" icon={Plus} title={k.help} onClick={() => addRule(k.value)}>
                {k.label}
              </Button>
            ))}
          </div>
        )}
      </section>

      {error && <Notice tone="critical">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        {canEdit && <Button variant="primary" loading={saving} onClick={save}>Save draft</Button>}
      </div>
    </Card>
  );
}

/* ----------------------------------------------------------- test runner */

function ProfileTester({ orgId, profile }: { orgId: string; profile: IssuerProfileRow }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DocumentAnalysisReport | null>(null);
  const run = async (file: File) => {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const doc = await processDocumentFile(file);
      const { report: r } = await issuerApi.testProfile(orgId, profile.id, doc);
      setReport(r);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className={cx('inline-flex items-center gap-2 h-9 px-3.5 rounded-full text-[13px] font-medium cursor-pointer bg-sunken text-ink hover:bg-line', busy && 'opacity-50 pointer-events-none')}>
          <Upload className="size-4" />
          {busy ? 'Testing…' : 'Test draft rules on a sample'}
          <input type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" onChange={(e) => e.target.files?.[0] && run(e.target.files[0])} />
        </label>
        <span className="text-xs text-ink-faint">Uses your draft rules. Not saved to anyone's history.</span>
      </div>
      {error && <Notice tone="critical">{error}</Notice>}
      {report?.issuerVerification && <IssuerEvidencePanel evaluation={report.issuerVerification} />}
      {report && !report.issuerVerification && <Notice tone="neutral">The sample did not produce issuer evidence.</Notice>}
    </div>
  );
}

/* --------------------------------------------------------------- signing */

function SigningKeys({ data, orgId, onChange }: { data: IssuerPortalData; orgId: string; onChange: () => void }) {
  const isOwner = data.organization.role === 'owner';
  const verified = data.organization.verificationStatus === 'verified';
  const [jwk, setJwk] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [revoking, setRevoking] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const setStatus = async (id: string, status: 'active' | 'retired' | 'revoked', why?: string) => {
    setBusy(true);
    setKeyError(null);
    try {
      await issuerApi.setKeyStatus(orgId, id, status, why);
      setRevoking(null);
      onChange();
    } catch (e) {
      setKeyError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const register = async (publicJwk: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const { key } = await issuerApi.registerKey(orgId, { publicJwk, label: label || undefined });
      setNotice(`Key ${key.kid} registered. Sign verification codes with header {"alg":"${key.alg}","kid":"${key.kid}"}.`);
      setJwk('');
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const generate = async () => {
    try {
      const { publicJwk, privateJwk } = await generateIssuerKeyPair();
      const blob = new Blob([JSON.stringify(privateJwk, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'chekueit-issuer-PRIVATE-signing-key.jwk.json';
      a.click();
      URL.revokeObjectURL(a.href);
      setJwk(JSON.stringify(publicJwk));
      setNotice('A key pair was created in your browser. The PRIVATE key downloaded to this device only; keep it in your signing system. Register the public key below.');
    } catch {
      setError('This browser cannot create Ed25519 keys. Paste a public key instead.');
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <CardHeader
          title="Public signing keys"
          description="Your systems sign each document's QR code. ChekueIT checks the signature with the public key you register here. Never share a private key."
        />
        {data.keys.length === 0 ? (
          <p className="text-[13px] text-ink-faint">No keys registered.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink font-mono">{k.kid}</div>
                  <div className="text-xs text-ink-faint">{k.alg} · {k.label ?? 'No label'} · fingerprint {k.fingerprint.slice(0, 16)}…</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={k.status === 'active' ? 'low' : 'neutral'}>{k.status === 'active' ? 'Active' : k.status === 'retired' ? 'Retired' : 'Revoked'}</Badge>
                  {isOwner && k.status !== 'revoked' && revoking !== k.id && (
                    <>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setStatus(k.id, k.status === 'active' ? 'retired' : 'active')}>
                        {k.status === 'active' ? 'Retire' : 'Use again'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => { setRevoking(k.id); setReason(''); setKeyError(null); }}>Revoke</Button>
                    </>
                  )}
                </div>
                {k.status === 'revoked' && k.revokeReason && <p className="w-full text-xs text-ink-muted wrap-anywhere">{k.revokeReason}</p>}
                {revoking === k.id && (
                  <div className="w-full space-y-3">
                    <Notice tone="critical">
                      Every code signed with this key stops being trusted, including codes already printed. This cannot be undone. If you are only replacing the key, retire it instead.
                    </Notice>
                    <Field label="Why are you revoking this key?" htmlFor="isk-reason">
                      <Input id="isk-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={() => void setStatus(k.id, 'revoked', reason)}>Revoke key</Button>
                      <Button size="sm" variant="ghost" onClick={() => setRevoking(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {data.keys.length > 0 && (
          <p className="text-[13px] text-ink-muted">
            Retire a key when you replace it: codes already printed keep working. Revoke it only if someone else may have the private key.
          </p>
        )}
        {keyError && <Notice tone="critical">{keyError}</Notice>}
      </Card>
      {isOwner && (
        <Card className="space-y-3">
          <CardHeader title="Register a public key" description="Ed25519 (recommended) or P-256, as a JWK." />
          {!verified && <Notice tone="elevated">Keys can be registered once ChekueIT has approved your organisation.</Notice>}
          <Field label="Public key (JWK)" htmlFor="isk-jwk">
            <Textarea id="isk-jwk" rows={3} value={jwk} onChange={(e) => setJwk(e.target.value)} className="font-mono text-xs" placeholder='{"kty":"OKP","crv":"Ed25519","x":"…"}' />
          </Field>
          <Field label="Label" optional htmlFor="isk-label">
            <Input id="isk-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Receipt signing key" />
          </Field>
          {error && <Notice tone="critical">{error}</Notice>}
          {notice && <Notice tone="low">{notice}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button variant="subtle" icon={Download} onClick={generate} disabled={!verified}>Create key pair in my browser</Button>
            <Button
              variant="primary"
              icon={KeyRound}
              loading={busy}
              disabled={!verified || !jwk.trim()}
              onClick={() => {
                try {
                  register(JSON.parse(jwk));
                } catch {
                  setError('That is not valid JSON.');
                }
              }}
            >
              Register public key
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ main */

export function IssuerNetworkPanel({ orgId, section, onSection }: { orgId: string; section?: string; onSection: (s: string) => void }) {
  const [data, setData] = useState<IssuerPortalData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tab: Tab = PANEL_TABS.find((t) => t === section) ?? 'overview';
  const [editing, setEditing] = useState<IssuerProfileRow | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(() => {
    issuerApi.load(orgId).then(setData).catch((e) => setError(errorText(e)));
  }, [orgId]);
  useEffect(() => {
    setData(null);
    setEditing(null);
    load();
  }, [load]);

  if (error && !data) return <Notice tone="critical">{error}</Notice>;
  if (!data) return <Card><p className="text-sm text-ink-muted">Loading the Issuer Verification Network…</p></Card>;

  const role = data.organization.role;
  const canEdit = role === 'owner' || role === 'analyst';
  const verified = data.organization.verificationStatus === 'verified';
  const live = data.profiles.filter((p) => p.isLive).length;
  const total30 = Object.values(data.activity.last30Days).reduce((a, b) => a + (b ?? 0), 0);

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-ink-faint">Issuer Verification Network</div>
          <h2 className="text-lg font-semibold text-ink">Teach ChekueIT to recognise your documents</h2>
        </div>
        <SegmentedControl<Tab>
          label="Issuer network sections"
          value={tab}
          onChange={(v) => { onSection(v); setEditing(null); }}
          options={[
            { value: 'overview', label: 'Overview', icon: ShieldCheck },
            { value: 'profiles', label: 'Profiles & rules', icon: Checklist },
            { value: 'keys', label: 'Signing keys', icon: KeyRound },
            { value: 'activity', label: 'Activity', icon: Chart },
          ]}
        />
      </div>
      {!verified && (
        <Notice tone="elevated">
          ChekueIT has not approved this organisation yet ({data.organization.verificationStatus.replace('_', ' ')}). You can draft profiles now; they can be
          submitted, and keys registered, once the organisation is approved.
        </Notice>
      )}
      {error && <Notice tone="critical">{error}</Notice>}

      {tab === 'overview' && (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Live profiles', value: live, note: `${data.profiles.length} in total` },
            { label: 'Active signing keys', value: data.keys.filter((k) => k.status === 'active').length, note: 'Public keys only' },
            { label: 'Checks in 30 days', value: total30, note: 'Documents that claimed to be yours' },
          ].map((s) => (
            <Card key={s.label}>
              <div className="text-xs text-ink-faint">{s.label}</div>
              <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{s.value}</div>
              <div className="text-xs text-ink-muted mt-0.5">{s.note}</div>
            </Card>
          ))}
          <Card className="sm:col-span-3 space-y-2">
            <CardHeader title="How it works" />
            <ol className="text-[13px] text-ink-muted space-y-1.5 list-decimal ps-5">
              <li>Describe each document type you issue: its fields, layout versions and rules.</li>
              <li>Optionally sign a QR code on each document with your own key, and register the public key here.</li>
              <li>Test your draft on sample documents, then submit it. ChekueIT reviews it before it goes live.</li>
              <li>When someone checks a document that claims to be yours, ChekueIT applies your approved profile and shows exactly what was verified.</li>
            </ol>
          </Card>
        </div>
      )}

      {tab === 'profiles' && (
        <div className="space-y-3">
          {editing ? (
            <ProfileEditor
              orgId={orgId}
              orgName={data.organization.name}
              profile={editing === 'new' ? null : editing}
              canEdit={canEdit}
              onCancel={() => setEditing(null)}
              onSaved={() => { setEditing(null); load(); }}
            />
          ) : (
            <>
              {canEdit && (
                <div className="flex justify-end">
                  <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>New profile</Button>
                </div>
              )}
              {data.profiles.length === 0 && (
                <EmptyState icon={Layers} title="No verification profiles yet" description="Start with the document people most often ask you to confirm, such as a transaction receipt." />
              )}
              {data.profiles.map((p) => (
                <Card key={p.id} className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-ink">{p.name}</h3>
                      <p className="text-xs text-ink-muted">
                        {p.documentCategory} · {p.definition.fields.length} fields · {p.definition.rules.length} rules · {p.definition.variants.length} layout versions
                        {p.approvedVersion > 0 && ` · live version ${p.approvedVersion}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={PROFILE_STATUS[p.status].tone}>{PROFILE_STATUS[p.status].label}</Badge>
                      {p.hasUnapprovedChanges && <Badge tone="elevated">Unapproved changes</Badge>}
                    </div>
                  </div>
                  {p.isLive && p.status !== 'approved' && (
                    <p className="text-[13px] text-ink-muted">Version {p.approvedVersion} stays in use until ChekueIT approves your changes.</p>
                  )}
                  {p.reviewReason && (p.status === 'rejected' || p.status === 'suspended') && (
                    <Notice tone="elevated">ChekueIT: {p.reviewReason}</Notice>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" icon={FileSearch} onClick={() => setEditing(p)}>{canEdit ? 'Edit' : 'View'}</Button>
                    {role === 'owner' && verified && ['draft', 'rejected'].includes(p.status) || (role === 'owner' && p.status === 'approved' && p.hasUnapprovedChanges) ? (
                      <Button size="sm" variant="primary" icon={Send} loading={busyId === p.id} onClick={() => act(p.id, () => issuerApi.submitProfile(orgId, p.id))}>
                        Submit for review
                      </Button>
                    ) : null}
                    {role === 'owner' && (
                      <Button
                        size="sm"
                        variant={confirmDelete === p.id ? 'danger' : 'ghost'}
                        icon={Trash2}
                        onClick={() => (confirmDelete === p.id ? (setConfirmDelete(null), act(p.id, () => issuerApi.deleteProfile(orgId, p.id))) : setConfirmDelete(p.id))}
                      >
                        {confirmDelete === p.id ? 'Click again to delete' : 'Delete'}
                      </Button>
                    )}
                  </div>
                  {canEdit && <ProfileTester orgId={orgId} profile={p} />}
                </Card>
              ))}
            </>
          )}
        </div>
      )}

      {tab === 'keys' && <SigningKeys data={data} orgId={orgId} onChange={load} />}

      {tab === 'activity' && (
        <div className="space-y-3">
          <Card className="space-y-3">
            <CardHeader title="Last 30 days" description="Outcomes when someone checked a document claiming to be yours. Test runs are not counted. No document content is stored here." />
            {total30 === 0 ? (
              <p className="text-[13px] text-ink-faint">No checks yet.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {Object.entries(data.activity.last30Days).map(([k, n]) => (
                  <li key={k} className="flex items-center justify-between rounded-xl bg-sunken px-3 py-2 text-[13px]">
                    <span className="text-ink">{ISSUER_RESULT_LABEL[k as keyof typeof ISSUER_RESULT_LABEL]}</span>
                    <span className="font-semibold tabular-nums text-ink">{n}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="space-y-2">
            <CardHeader title="Recent checks" />
            {data.activity.recent.length === 0 ? (
              <p className="text-[13px] text-ink-faint">Nothing yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.activity.recent.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
                    <span className="text-ink">{ISSUER_RESULT_LABEL[e.result]}{e.channel === 'test' && <span className="text-ink-faint"> · test run</span>}</span>
                    <span className="text-ink-faint">{e.profileName ?? (e.channel === 'qr' ? 'QR code' : e.channel === 'public' ? 'Public page' : 'No profile')} · {new Date(e.createdAtIso).toLocaleString(dateLocale(), inZone())}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
