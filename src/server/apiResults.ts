/**
 * Public API result contract. Internal reports are mapped to a stable,
 * snake_case shape documented in the OpenAPI spec. Unavailable or
 * unconfigured providers are reported as such, never as clean.
 */
import type { Destination } from '../shared/destination.ts';
import type { SignedToken } from './issuer/engine.ts';
import { classifyRiskScore } from './urlAnalyzer.ts';
import type { DocumentAnalysisReport, RiskClassification, UrlAnalysisReport, VerificationStatus } from '../types/security.ts';

export type PublicVerdict = 'verified' | 'safe_indicators' | 'suspicious' | 'high_risk' | 'inconclusive' | 'analysis_failed';
export type PublicClassification = 'low_risk' | 'moderate_risk' | 'elevated_risk' | 'high_risk' | 'critical_risk';

const VERDICT: Record<VerificationStatus, PublicVerdict> = {
  VERIFIED: 'verified',
  'SAFE INDICATORS': 'safe_indicators',
  SUSPICIOUS: 'suspicious',
  'HIGH RISK': 'high_risk',
  UNVERIFIED: 'inconclusive',
  'ANALYSIS FAILED': 'analysis_failed',
};
const CLASSIFICATION: Record<RiskClassification, PublicClassification> = {
  'Low Risk': 'low_risk',
  'Moderate Risk': 'moderate_risk',
  'Elevated Risk': 'elevated_risk',
  'High Risk': 'high_risk',
  'Critical Risk': 'critical_risk',
};

export interface PublicFinding {
  type: string;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  description: string;
  source: string;
  impact: number;
}

export interface PublicResult {
  verdict: PublicVerdict;
  risk_score: number;
  classification: PublicClassification;
  summary: string;
  findings: PublicFinding[];
  recommendations: string[];
  providers: Array<{ name: string; status: string; details: string }>;
  provider_coverage: { answered: number; total: number } | null;
  limitations: string[];
  reference_id: string;
  report_signature: string | null;
  details: Record<string, unknown>;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'finding';
}

function publicDestination(d: Destination) {
  return {
    type: d.type,
    resolution: d.resolution,
    normalised_url: d.normalisedUrl,
    resolved_url: d.resolvedUrl,
    domain: d.domain,
    redirect_count: d.redirectCount,
    redirect_flags: d.redirectFlags.map((f) => ({ code: f.code, severity: f.severity, description: f.text })),
    belongs_to: d.belongsTo ? { organisation: d.belongsTo.organisation, source: d.belongsTo.source } : null,
    official_status: d.officialStatus,
    official: d.official
      ? {
          organisation: d.official.organisation, website: d.official.url, page: d.official.page ? { url: d.official.page.url, type: d.official.page.label, link_text: d.official.page.linkText } : null,
          other_pages: d.official.otherPages.map((p) => ({ url: p.url, link_text: p.linkText })), page_note: d.official.pageNote, other_websites: d.official.otherWebsites,
          source: d.official.source, evidence: d.official.evidence, reason: d.official.reason, verified_at: d.official.verifiedAt,
        }
      : null,
    limitations: d.limitations,
    checked_at: d.checkedAt,
  };
}

export function urlResult(r: UrlAnalysisReport): PublicResult {
  const limitations: string[] = [];
  const unavailable = r.threatIntel.filter((t) => t.status === 'unavailable' || t.status === 'unconfigured').map((t) => t.provider);
  if (unavailable.length) limitations.push(`Not checked by: ${unavailable.join(', ')}.`);
  if (r.verificationStatus === 'UNVERIFIED' && r.intelCoverage && r.intelCoverage.answered < 2) limitations.push('Too few threat-intelligence providers answered to call this destination safe.');
  for (const l of r.destination?.limitations ?? []) limitations.push(l);
  if (r.ssrfBlocked && r.verificationStatus !== 'ANALYSIS FAILED') limitations.push('The destination resolves to a private or reserved network and was not fetched.');
  return {
    verdict: VERDICT[r.verificationStatus],
    risk_score: r.riskScore,
    classification: CLASSIFICATION[r.riskClassification],
    summary: r.summary,
    findings: r.scoreFactors.map((f) => ({ type: slug(f.factor), severity: f.severity, description: f.evidence || f.factor, source: f.category, impact: f.impact })),
    recommendations: r.recommendedActions,
    providers: r.threatIntel.map((t) => ({ name: t.provider, status: t.status, details: t.details })),
    provider_coverage: r.intelCoverage ?? null,
    limitations,
    reference_id: r.referenceId,
    report_signature: r.serverSignature ?? null,
    details: {
      input: r.inputUrl,
      payload_type: r.payloadType,
      final_url: r.finalUrl,
      destination_domain: r.destinationDomain,
      redirect_chain: r.redirectChain.map((h) => ({ step: h.step, url: h.url, status_code: h.statusCode, host: h.host })),
      tls: { checked: r.tls.checked, valid: r.tls.valid, issuer: r.tls.issuer ?? null, valid_to: r.tls.validTo ?? null, days_remaining: r.tls.daysRemaining ?? null },
      domain_age_days: r.forensics.domainAgeDays ?? null,
      signals: {
        shortener: r.forensics.isShortener,
        punycode: r.forensics.hasPunycode,
        homoglyph: r.forensics.hasUnicodeHomoglyph,
        ip_literal: r.forensics.hasIpLiteral,
        https: r.forensics.usesHttps,
        password_field: r.forensics.hasPasswordField ?? null,
        page_title: r.forensics.pageTitle ?? null,
      },
      context_match: r.contextMismatch
        ? { assessment: r.contextMismatch.matchAssessment, explanation: r.contextMismatch.explanation, credential_harvesting_risk: r.contextMismatch.credentialHarvestingRisk }
        : null,
      blocked_private_network: r.ssrfBlocked,
      destination: r.destination ? publicDestination(r.destination) : null,
    },
  };
}

export function documentResult(r: DocumentAnalysisReport): PublicResult {
  const limitations: string[] = [];
  if (!r.authoritativeMatch.matched) limitations.push('No verified issuer record matches this exact file. Visual analysis alone cannot prove authenticity.');
  if ((r.authoritativeMatch.unverifiedIssuerClaims ?? 0) > 0) limitations.push('Records from unverified organisations exist for this file and were not trusted.');
  const di = r.documentIntelligence;
  if (di) limitations.push(...di.limitations);
  if (r.limitations) limitations.push(...r.limitations);
  const findings: PublicFinding[] = [
    ...r.scoreFactors.map((f) => ({ type: slug(f.factor), severity: f.severity, description: f.evidence || f.factor, source: f.category, impact: f.impact })),
  ];
  return {
    verdict: VERDICT[r.verificationStatus],
    risk_score: r.riskScore,
    classification: CLASSIFICATION[r.riskClassification],
    summary: r.summary,
    findings,
    recommendations: r.recommendedActions,
    providers: [],
    provider_coverage: null,
    limitations,
    reference_id: r.referenceId,
    report_signature: r.serverSignature ?? null,
    details: {
      file_name: r.fileName,
      mime_type: r.mimeType,
      file_size_bytes: r.fileSizeBytes,
      sha256: r.sha256Hash,
      page_count: r.pageCount,
      analysed_input: r.inputBinding ?? 'exact_file',
      detected_category: r.detectedCategory,
      issuer_match: {
        matched: r.authoritativeMatch.matched,
        issuer_verified: r.authoritativeMatch.issuerVerified ?? false,
        organization_name: r.authoritativeMatch.organizationName ?? null,
        record_status: r.authoritativeMatch.status ?? null,
        reference_number: r.authoritativeMatch.referenceNumber ?? null,
        issued_date: r.authoritativeMatch.issuedDate ?? null,
        unverified_issuer_claims: r.authoritativeMatch.unverifiedIssuerClaims ?? 0,
      },
      inconsistencies: r.inconsistencies,
      editing_indicators: r.editingIndicators,
      extracted_fields: r.extractedFields,
      document_intelligence: di
        ? { provider: di.provider, status: di.status, fields: di.fields, fraud_analysis: di.fraudAnalysis, signals: di.signals, comparison: di.comparison, checked_at: di.checkedAt }
        : null,
      embedded_urls: r.embeddedUrls,
      qr_codes: r.qrAnalyses.map((q) => ({ payload: q.inputUrl, verdict: VERDICT[q.verificationStatus], risk_score: q.riskScore, destination_domain: q.destinationDomain })),
    },
  };
}

/**
 * A signed ChekueIT code (CHKV1:…). It never answers `verified`: a genuine code
 * can be copied onto another document, and this check does not see the document.
 */
export function issuerCodeResult(
  token: SignedToken,
  o: { profileName: string | null; payload: string; source: 'payload' | 'image'; referenceId: string; unused: boolean },
): PublicResult {
  const org = token.organizationName ?? 'The issuer';
  const contact = `Contact ${org} through its official channels.`;
  const bad = 'Do not accept the document that carries this code.';
  const unproven = 'Ask the issuer to confirm the document through its official channels.';
  const by: Record<SignedToken['status'], [verdict: PublicVerdict, risk: number, severity: PublicFinding['severity'], summary: string, recommendations: string[]]> = {
    valid: ['safe_indicators', 0, 'info', `This code was signed by ${org}, an issuer ChekueIT has verified.`, ['Compare the signed details in details.issuer_code.claims with the document. If any differ, the document was changed.']],
    revoked_document: ['high_risk', 95, 'critical', `The code is genuine, but ${org} has revoked this document.`, [bad, contact]],
    revoked_key: ['high_risk', 90, 'critical', `${org} has revoked the key that signed this code.`, [bad, contact]],
    invalid: ['high_risk', 90, 'critical', `The code claims to come from ${org}, but its signature does not match. It was altered or forged.`, [bad, contact]],
    unknown_key: ['suspicious', 50, 'medium', 'The key that signed this code is not registered to any issuer ChekueIT has verified.', [unproven]],
    malformed: ['suspicious', 50, 'medium', 'This is not a valid signed code. It may be damaged or imitated.', ['Scan the code again with a sharper image.', unproven]],
    absent: ['suspicious', 50, 'medium', 'This is not a valid signed code. It may be damaged or imitated.', [unproven]],
  };
  const [verdict, risk, severity, summary, recommendations] = by[token.status];
  return {
    verdict,
    risk_score: risk,
    classification: CLASSIFICATION[classifyRiskScore(risk)],
    summary,
    findings: [{ type: `issuer_code_${token.status}`, severity, description: summary, source: 'issuer_signature', impact: risk }],
    recommendations,
    providers: [],
    provider_coverage: null,
    limitations: [
      ...(token.status === 'valid' ? ['Only the code was checked, not the document it is printed on. A genuine code can be copied onto another document.'] : []),
      ...(o.unused ? ['intended_purpose and expected_domain were not used, because this code holds no web address.'] : []),
    ],
    reference_id: o.referenceId,
    report_signature: null,
    details: {
      payload_type: 'issuer_code',
      qr_payload: o.payload,
      decoded_from: o.source,
      destination: null,
      issuer_code: {
        status: token.status,
        organization_name: token.organizationName ?? null,
        key_id: token.kid ?? null,
        profile_name: o.profileName,
        claims: token.status === 'valid' || token.status === 'revoked_document' ? token.claims ?? {} : null,
      },
    },
  };
}
