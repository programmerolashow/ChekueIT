import { Building2, CheckCircle2, Layers, Loader2, Plus, ShieldCheck } from './ui/icons';
import { Select, Badge, Button } from './ui/primitives';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { computeSha256Hex } from '../lib/clientMedia';
import {
  createAuthoritativeRecord,
  createOrganization,
  fetchAuthoritativeRecords,
  fetchUserOrganizations,
  toggleAuthoritativeRecordStatus,
  type AuthoritativeRecordDoc,
  type OrganizationDoc,
} from '../lib/storageService';
import type { UnifiedVerificationRecord, UrlAnalysisReport, UserRole } from '../types/security';
import { RiskScorePill, VerificationStatusBadge } from './StatusBadge';
import { IssuerNetworkPanel } from './issuer/IssuerNetworkPanel';

export function OrganizationView({
  uid,
  email,
  role,
  authToken,
  onSignIn,
  onSaveUrlReport,
  onStartBulkUrlJob,
  onSelectReport,
}: {
  uid: string | null;
  email: string | null;
  role: UserRole;
  authToken: string | null;
  onSignIn: () => void;
  onSaveUrlReport: (
    type: 'url',
    subjectTitle: string,
    report: UrlAnalysisReport
  ) => Promise<UnifiedVerificationRecord>;
  onStartBulkUrlJob: (
    urls: string[],
    options?: { intendedPurpose?: string; expectedDomain?: string }
  ) => Promise<UnifiedVerificationRecord[]>;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
}) {
  const [orgs, setOrgs] = useState<OrganizationDoc[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [records, setRecords] = useState<AuthoritativeRecordDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create org form
  const [orgName, setOrgName] = useState('');
  const [orgDomain, setOrgDomain] = useState('');
  const [orgSector, setOrgSector] = useState('Education');
  const [orgType, setOrgType] = useState('educational_institution');
  const [orgWebsite, setOrgWebsite] = useState('');
  const [orgContact, setOrgContact] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);

  // Authoritative record form
  const [refNumber, setRefNumber] = useState('');
  const [sha256Hash, setSha256Hash] = useState('');
  const [docCategory, setDocCategory] = useState('University Certificate / Diploma');
  const [recipientName, setRecipientName] = useState('');
  const [issuedDate, setIssuedDate] = useState(new Date().toISOString().slice(0, 10));
  const [addingRecord, setAddingRecord] = useState(false);

  // Bulk URL verification queue
  const [bulkUrls, setBulkUrls] = useState('');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkResults, setBulkResults] = useState<UnifiedVerificationRecord[]>([]);

  useEffect(() => {
    if (!uid) return;
    setLoading(true);
    fetchUserOrganizations(uid, role)
      .then((list) => {
        setOrgs(list);
        if (list.length > 0 && !selectedOrgId) {
          setSelectedOrgId(list[0].id);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load organizations.'))
      .finally(() => setLoading(false));
  }, [uid, role]);

  useEffect(() => {
    if (!uid || !selectedOrgId) {
      setRecords([]);
      return;
    }
    fetchAuthoritativeRecords(selectedOrgId, uid, role)
      .then(setRecords)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load authoritative registry.'));
  }, [selectedOrgId, uid, role]);

  if (!uid || !email) {
    return (
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center max-w-2xl mx-auto">
        <Building2 className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Sign In for Organization & Bulk Verification</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 mb-6">
          Organizations can register authoritative document SHA-256 hashes so uploaded credentials verify cryptographically, and run batch URL checks.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-5 py-2.5 text-sm font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgName.trim() || !orgDomain.trim()) return;
    setError(null);
    setCreatingOrg(true);
    try {
      const created = await createOrganization({
        ownerUid: uid,
        ownerEmail: email,
        name: orgName,
        officialDomain: orgDomain,
        sector: orgSector,
        orgType,
        website: orgWebsite.trim(),
        contactEmail: orgContact.trim(),
      });
      setOrgs((prev) => [created, ...prev]);
      setSelectedOrgId(created.id);
      setOrgName('');
      setOrgDomain('');
      setOrgWebsite('');
      setOrgContact('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create organization.');
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleHashFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const hex = await computeSha256Hex(buf);
    setSha256Hash(hex);
  };

  const handleRegisterRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId || sha256Hash.trim().length !== 64) {
      setError('A valid 64-character SHA-256 hash and organization are required.');
      return;
    }
    setError(null);
    setAddingRecord(true);
    try {
      const rec = await createAuthoritativeRecord({
        orgId: selectedOrgId,
        createdByUid: uid,
        actorEmail: email,
        referenceNumber: refNumber,
        sha256Hash,
        documentCategory: docCategory,
        recipientName,
        issuedDate,
      });
      setRecords((prev) => [rec, ...prev]);
      setRefNumber('');
      setSha256Hash('');
      setRecipientName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register authoritative record.');
    } finally {
      setAddingRecord(false);
    }
  };

  const handleToggleRecord = async (rec: AuthoritativeRecordDoc) => {
    const next = rec.status === 'active' ? 'revoked' : 'active';
    await toggleAuthoritativeRecordStatus(rec.orgId, rec.id, next, {
      uid,
      email,
      referenceNumber: rec.referenceNumber,
    });
    setRecords((prev) => prev.map((r) => (r.id === rec.id ? { ...r, status: next } : r)));
  };

  const handleBulkScan = async () => {
    const lines = bulkUrls
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (!lines.length) return;
    setError(null);
    setBulkRunning(true);
    try {
      const completed = await onStartBulkUrlJob(lines, {
        intendedPurpose: activeOrg ? `Official link for ${activeOrg.name}` : undefined,
        expectedDomain: activeOrg?.officialDomain,
      });
      setBulkResults(completed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk verification interrupted.');
    } finally {
      setBulkRunning(false);
    }
  };

  const activeOrg = orgs.find((o) => o.id === selectedOrgId);
  const canRegister = activeOrg?.verificationStatus === 'verified';

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md text-xs text-red-800 dark:text-red-300">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Organization Selector / Create */}
        <div className="lg:col-span-5 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Organization Profile</h2>
          </div>

          {loading ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">Loading organizations...</div>
          ) : orgs.length > 0 ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Active Organization</label>
              <Select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="w-full"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.officialDomain})
                  </option>
                ))}
              </Select>
              {activeOrg && <OrgStatusNotice org={activeOrg} />}
            </div>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Register your institution or business to publish authoritative document hashes and manage bulk checks.
            </p>
          )}

          <form onSubmit={handleCreateOrg} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Register New Organization</div>
            <input
              type="text"
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Organization Name (e.g., University of Ilorin)"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={orgDomain}
                onChange={(e) => setOrgDomain(e.target.value)}
                placeholder="Official Domain (unilorin.edu.ng)"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
              <Select
                value={orgSector}
                onChange={(e) => setOrgSector(e.target.value)}
                className="w-full text-xs"
              >
                <option value="Education">Education</option>
                <option value="Financial Services">Financial Services</option>
                <option value="Government">Government</option>
                <option value="Enterprise / HR">Enterprise / HR</option>
              </Select>
            </div>
            <Select
              value={orgType}
              onChange={(e) => setOrgType(e.target.value)}
              aria-label="Organization type"
              className="w-full text-xs"
            >
              {Object.entries(ORG_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="url"
                value={orgWebsite}
                onChange={(e) => setOrgWebsite(e.target.value)}
                placeholder="Website (optional)"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
              <input
                type="email"
                value={orgContact}
                onChange={(e) => setOrgContact(e.target.value)}
                placeholder="Official contact email (optional)"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              New organizations are reviewed by ChekueIT before their records can confirm documents.
            </p>
            <button
              type="submit"
              disabled={creatingOrg}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{creatingOrg ? 'Creating...' : 'Create Organization'}</span>
            </button>
          </form>
        </div>

        {/* Authoritative Verification Registry */}
        <div className="lg:col-span-7 bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Authoritative Document Hash Registry</h3>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{records.length} record(s)</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Register the SHA-256 fingerprint of official credentials issued by your organization. Once ChekueIT has verified your organization, anyone uploading the exact file in Document Verification receives an issuer-confirmed VERIFIED result.
          </p>

          <form onSubmit={handleRegisterRecord} className="space-y-3 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={refNumber}
                onChange={(e) => setRefNumber(e.target.value)}
                placeholder="Official Reference No. (e.g., CERT-2026-0041)"
                className="px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
              <input
                type="text"
                required
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Recipient / Holder Full Name"
                className="px-3 py-2 text-xs bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value)}
                placeholder="Category"
                className="px-3 py-2 text-xs bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
              <input
                type="date"
                required
                value={issuedDate}
                onChange={(e) => setIssuedDate(e.target.value)}
                className="px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                required
                value={sha256Hash}
                onChange={(e) => setSha256Hash(e.target.value)}
                placeholder="64-char SHA-256 Hash (or compute from issued file →)"
                className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md"
              />
              <label className="inline-flex items-center justify-center px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0">
                <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={handleHashFileSelect} className="sr-only" />
                <span>Hash File</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={!selectedOrgId || !canRegister || addingRecord}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{addingRecord ? 'Registering...' : 'Register Authoritative Record'}</span>
            </button>
          </form>

          {records.length > 0 && (
            <div className="mt-3 border border-line rounded-2xl overflow-hidden">
              <ul className="md:hidden divide-y divide-line">
                {records.map((rec) => (
                  <li key={rec.id} className="px-4 py-3.5 flex items-start gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[13px] font-semibold text-ink wrap-anywhere">{rec.referenceNumber}</span>
                        <Badge tone={rec.status === 'active' ? 'low' : 'critical'}>{rec.status === 'active' ? 'Active' : 'Revoked'}</Badge>
                      </div>
                      <div className="text-[13px] text-ink">{rec.recipientName}</div>
                      <div className="font-mono text-xs text-ink-faint" title={rec.sha256Hash}>SHA-256 {rec.sha256Hash.slice(0, 16)}…</div>
                    </div>
                    <Button size="sm" variant={rec.status === 'active' ? 'secondary' : 'subtle'} onClick={() => void handleToggleRecord(rec)}>
                      {rec.status === 'active' ? 'Revoke' : 'Restore'}
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block relative overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-sunken text-xs font-medium text-ink-muted">
                      <th scope="col" className="py-3 px-4">Ref no.</th>
                      <th scope="col" className="py-3 px-4">Recipient</th>
                      <th scope="col" className="py-3 px-4">SHA-256</th>
                      <th scope="col" className="py-3 px-4">Status</th>
                      <th scope="col" className="py-3 px-4"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-[13px]">
                    {records.map((rec) => (
                      <tr key={rec.id} className="hover:bg-sunken transition-colors">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-ink whitespace-nowrap">{rec.referenceNumber}</td>
                        <td className="py-3 px-4 text-ink">{rec.recipientName}</td>
                        <td className="py-3 px-4 font-mono text-xs text-ink-muted whitespace-nowrap" title={rec.sha256Hash}>{rec.sha256Hash.slice(0, 12)}…</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <Badge tone={rec.status === 'active' ? 'low' : 'critical'}>{rec.status === 'active' ? 'Active' : 'Revoked'}</Badge>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Button size="sm" variant="ghost" onClick={() => void handleToggleRecord(rec)}>
                            {rec.status === 'active' ? 'Revoke' : 'Restore'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {activeOrg && <IssuerNetworkPanel orgId={activeOrg.id} />}

      {/* Bulk URL Verification Runner */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Bulk URL Verification Queue</h3>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Paste up to 10 URLs (one per line) to inspect redirects, TLS, threat intelligence, and domain alignment against your active organization.
        </p>
        <textarea
          rows={4}
          value={bulkUrls}
          onChange={(e) => setBulkUrls(e.target.value)}
          placeholder={'https://example.org/verify-1\nhttps://portal.example.org/login'}
          className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <button
          type="button"
          disabled={bulkRunning || !bulkUrls.trim()}
          onClick={() => void handleBulkScan()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 disabled:opacity-50"
        >
          {bulkRunning ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Running Batch...</span>
            </>
          ) : (
            <span>Run Bulk Verification</span>
          )}
        </button>

        {bulkResults.length > 0 && (
          <div className="border border-line rounded-2xl overflow-hidden">
            <ul className="md:hidden divide-y divide-line">
              {bulkResults.map((res) => (
                <li key={res.id}>
                  <button type="button" onClick={() => onSelectReport(res)} className="w-full px-4 py-3.5 text-left space-y-2 hover:bg-sunken active:bg-sunken transition-colors">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{res.subjectTitle}</span>
                    <span className="block font-mono text-[11.5px] text-ink-faint">{res.referenceId}</span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <VerificationStatusBadge status={res.verificationStatus} />
                      <RiskScorePill score={res.riskScore} classification={res.riskClassification} compact />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="hidden md:block relative overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-sunken text-xs font-medium text-ink-muted">
                    <th scope="col" className="py-3 px-4">Destination</th>
                    <th scope="col" className="py-3 px-4">Reference</th>
                    <th scope="col" className="py-3 px-4">Status</th>
                    <th scope="col" className="py-3 px-4">Risk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {bulkResults.map((res) => (
                    <tr key={res.id} onClick={() => onSelectReport(res)} className="hover:bg-sunken cursor-pointer transition-colors">
                      <td className="py-3 px-4 font-medium text-ink max-w-[20rem] truncate">{res.subjectTitle}</td>
                      <td className="py-3 px-4 font-mono text-xs text-ink-muted whitespace-nowrap">{res.referenceId}</td>
                      <td className="py-3 px-4 whitespace-nowrap"><VerificationStatusBadge status={res.verificationStatus} /></td>
                      <td className="py-3 px-4 whitespace-nowrap"><RiskScorePill score={res.riskScore} classification={res.riskClassification} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const ORG_TYPE_LABELS: Record<string, string> = {
  educational_institution: 'Educational institution',
  business: 'Business',
  company: 'Company',
  financial_institution: 'Financial institution',
  recruitment_agency: 'Recruitment agency',
  professional_body: 'Professional body',
  government: 'Government',
  other: 'Other',
};

const ORG_STATUS_COPY: Record<NonNullable<OrganizationDoc['verificationStatus']>, { label: string; text: string; tone: string }> = {
  pending: {
    label: 'Pending review',
    text: 'ChekueIT is reviewing this organization. Records can be registered once it is verified.',
    tone: 'bg-risk-moderate-soft text-risk-moderate-ink',
  },
  under_review: {
    label: 'Under review',
    text: 'A ChekueIT reviewer is checking this organization now.',
    tone: 'bg-risk-moderate-soft text-risk-moderate-ink',
  },
  revoked: {
    label: 'Issuer approval revoked',
    text: 'ChekueIT revoked this organization’s issuer approval. Its records, profiles and keys no longer confirm documents.',
    tone: 'bg-risk-critical-soft text-risk-critical-ink',
  },
  info_requested: {
    label: 'More information needed',
    text: 'The reviewer asked for more information before verifying this organization.',
    tone: 'bg-risk-elevated-soft text-risk-elevated-ink',
  },
  verified: {
    label: 'Verified issuer',
    text: 'Records from this organization confirm matching documents as VERIFIED.',
    tone: 'bg-risk-low-soft text-risk-low-ink',
  },
  rejected: {
    label: 'Not verified',
    text: 'This organization was not verified, so its records cannot confirm documents.',
    tone: 'bg-risk-critical-soft text-risk-critical-ink',
  },
  suspended: {
    label: 'Suspended',
    text: 'This organization is suspended. Its records do not confirm documents.',
    tone: 'bg-risk-high-soft text-risk-high-ink',
  },
};

function OrgStatusNotice({ org }: { org: OrganizationDoc }) {
  const copy = ORG_STATUS_COPY[org.verificationStatus ?? 'pending'];
  return (
    <div className={`mt-3 rounded-2xl px-4 py-3 text-xs leading-5 ${copy.tone}`} role="status">
      <p className="font-semibold">{copy.label}</p>
      <p>{copy.text}</p>
      {org.reviewReason && org.verificationStatus !== 'verified' && <p className="mt-1 wrap-anywhere">Reviewer note: {org.reviewReason}</p>}
    </div>
  );
}
