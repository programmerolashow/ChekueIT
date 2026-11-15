import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
  UserRole,
  VerificationType,
} from '../types/security';
import { db, handleFirestoreError } from './firebase';

const GUEST_STORAGE_KEY = 'chekueit_guest_verifications_v1';

export interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  role: 'user' | 'business' | 'admin';
  orgId?: string;
  retentionDays: number;
}

export interface OrganizationDoc {
  id: string;
  name: string;
  officialDomain: string;
  sector: string;
  ownerUid: string;
  createdAtIso: string;
}

export interface AuthoritativeRecordDoc {
  id: string;
  orgId: string;
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
  status: 'active' | 'revoked';
  createdByUid: string;
  createdAtIso: string;
}

export interface ApiKeyDoc {
  id: string;
  ownerUid: string;
  orgId?: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  status: 'active' | 'revoked';
  usageCount: number;
  createdAtIso: string;
}

export interface AuditLogDoc {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAtIso: string;
}

function makeSafeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export function loadGuestVerifications(): UnifiedVerificationRecord[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UnifiedVerificationRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveGuestVerification(record: UnifiedVerificationRecord): UnifiedVerificationRecord[] {
  const existing = loadGuestVerifications();
  const updated = [record, ...existing].slice(0, 30);
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return updated;
}

export function deleteGuestVerification(id: string): UnifiedVerificationRecord[] {
  const updated = loadGuestVerifications().filter((r) => r.id !== id);
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export async function syncUserProfile(user: User): Promise<UserProfileDoc> {
  const userRef = doc(db, 'users', user.uid);
  const isBootstrappedAdmin = user.email?.toLowerCase() === 'olanrewajuillias@gmail.com';

  let isAdminDoc = false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    isAdminDoc = adminSnap.exists();
  } catch {
    isAdminDoc = false;
  }

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data() as Partial<UserProfileDoc>;
      const resolvedRole: UserProfileDoc['role'] =
        isBootstrappedAdmin || isAdminDoc ? 'admin' : data.role === 'business' ? 'business' : 'user';
      return {
        uid: user.uid,
        email: data.email || user.email || '',
        displayName: data.displayName || user.displayName || 'ChekueIT User',
        role: resolvedRole,
        orgId: data.orgId || '',
        retentionDays: typeof data.retentionDays === 'number' ? data.retentionDays : 90,
      };
    }

    const initialRole: UserProfileDoc['role'] = isBootstrappedAdmin || isAdminDoc ? 'admin' : 'user';
    const payload = {
      uid: user.uid,
      email: (user.email || 'user@chekueit.local').slice(0, 254),
      displayName: (user.displayName || 'ChekueIT User').slice(0, 120),
      role: initialRole,
      orgId: '',
      retentionDays: 90,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(userRef, payload);

    return {
      uid: user.uid,
      email: payload.email,
      displayName: payload.displayName,
      role: initialRole,
      orgId: '',
      retentionDays: 90,
    };
  } catch (error) {
    handleFirestoreError(error, 'write', `users/${user.uid}`);
  }
}

export async function updateUserProfileSettings(
  uid: string,
  updates: { displayName?: string; role?: 'user' | 'business'; retentionDays?: number; orgId?: string },
  actorEmail?: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    if (actorEmail) {
      const changed = Object.keys(updates).join(', ');
      await writeAuditLog({
        actorUid: uid,
        actorEmail,
        action: 'USER_SETTINGS_UPDATED',
        targetType: 'userProfile',
        targetId: uid,
        details: `Updated account preferences (${changed}).`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, 'update', path);
  }
}

export async function writeAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}): Promise<void> {
  const id = makeSafeId('log');
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail.slice(0, 254),
      action: params.action.slice(0, 100),
      targetType: params.targetType.slice(0, 60),
      targetId: params.targetId.slice(0, 128),
      details: params.details.slice(0, 600),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function saveVerificationToFirestore(params: {
  ownerUid: string;
  ownerEmail: string;
  orgId?: string;
  type: VerificationType;
  subjectTitle: string;
  report: UrlAnalysisReport | DocumentAnalysisReport;
}): Promise<UnifiedVerificationRecord> {
  const id = makeSafeId('ver');
  const path = `verifications/${id}`;
  try {
    await setDoc(doc(db, 'verifications', id), {
      id,
      referenceId: params.report.referenceId.slice(0, 64),
      ownerUid: params.ownerUid,
      orgId: params.orgId || '',
      type: params.type,
      subjectTitle: params.subjectTitle.slice(0, 240),
      riskScore: params.report.riskScore,
      riskClassification: params.report.riskClassification,
      verificationStatus: params.report.verificationStatus,
      summary: params.report.summary.slice(0, 2000),
      reportPayload: JSON.parse(JSON.stringify(params.report)),
      createdAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      action: `VERIFY_${params.type.toUpperCase()}`,
      targetType: 'verification',
      targetId: id,
      details: `${params.report.referenceId}: ${params.report.verificationStatus} (${params.report.riskScore}/100) for ${params.subjectTitle.slice(0, 100)}`,
    });

    if (params.report.verificationStatus === 'HIGH RISK' || params.report.riskScore >= 60) {
      await writeAuditLog({
        actorUid: params.ownerUid,
        actorEmail: params.ownerEmail,
        action: 'SECURITY_ALERT_TRIGGERED',
        targetType: 'securityAlert',
        targetId: id,
        details: `[${params.report.riskClassification}] ${params.report.referenceId} (${params.report.riskScore}/100) flagged on ${params.type.toUpperCase()} scan: ${params.subjectTitle.slice(0, 120)}`,
      });
    }

    return {
      id,
      referenceId: params.report.referenceId,
      ownerUid: params.ownerUid,
      orgId: params.orgId,
      type: params.type,
      subjectTitle: params.subjectTitle,
      riskScore: params.report.riskScore,
      riskClassification: params.report.riskClassification,
      verificationStatus: params.report.verificationStatus,
      summary: params.report.summary,
      reportPayload: params.report,
      createdAtIso: params.report.timestamp,
    };
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function fetchVerificationsFromFirestore(
  uid: string,
  role: UserRole
): Promise<UnifiedVerificationRecord[]> {
  const path = 'verifications';
  try {
    const colRef = collection(db, 'verifications');
    const q =
      role === 'admin'
        ? query(colRef, orderBy('createdAt', 'desc'), limit(100))
        : query(colRef, where('ownerUid', '==', uid), orderBy('createdAt', 'desc'), limit(100));

    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        referenceId: String(data.referenceId || d.id),
        ownerUid: String(data.ownerUid || ''),
        orgId: data.orgId ? String(data.orgId) : undefined,
        type: (data.type as VerificationType) || 'url',
        subjectTitle: String(data.subjectTitle || 'Verification Report'),
        riskScore: Number(data.riskScore || 0),
        riskClassification: data.riskClassification,
        verificationStatus: data.verificationStatus,
        summary: String(data.summary || ''),
        reportPayload: data.reportPayload as UrlAnalysisReport | DocumentAnalysisReport,
        createdAtIso: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, 'list', path);
  }
}

export async function deleteVerificationFromFirestore(id: string): Promise<void> {
  const path = `verifications/${id}`;
  try {
    await deleteDoc(doc(db, 'verifications', id));
  } catch (error) {
    handleFirestoreError(error, 'delete', path);
  }
}

export async function createOrganization(params: {
  ownerUid: string;
  ownerEmail: string;
  name: string;
  officialDomain: string;
  sector: string;
}): Promise<OrganizationDoc> {
  const id = makeSafeId('org');
  const path = `organizations/${id}`;
  try {
    await setDoc(doc(db, 'organizations', id), {
      id,
      name: params.name.trim().slice(0, 140),
      officialDomain: params.officialDomain.trim().toLowerCase().slice(0, 253),
      sector: params.sector.trim().slice(0, 80),
      ownerUid: params.ownerUid,
      createdAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'organizations', id, 'members', params.ownerUid), {
      uid: params.ownerUid,
      email: params.ownerEmail,
      memberRole: 'owner',
      addedAt: serverTimestamp(),
    });

    await updateUserProfileSettings(params.ownerUid, { orgId: id, role: 'business' });

    await writeAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      action: 'ORG_CREATED',
      targetType: 'organization',
      targetId: id,
      details: `Created organization "${params.name}" (${params.officialDomain}).`,
    });

    return {
      id,
      name: params.name,
      officialDomain: params.officialDomain,
      sector: params.sector,
      ownerUid: params.ownerUid,
      createdAtIso: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function fetchUserOrganizations(uid: string, role: UserRole): Promise<OrganizationDoc[]> {
  const path = 'organizations';
  try {
    const colRef = collection(db, 'organizations');
    const q = role === 'admin' ? query(colRef, limit(50)) : query(colRef, where('ownerUid', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || ''),
        officialDomain: String(data.officialDomain || ''),
        sector: String(data.sector || ''),
        ownerUid: String(data.ownerUid || ''),
        createdAtIso: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, 'list', path);
  }
}

export async function createAuthoritativeRecord(params: {
  orgId: string;
  createdByUid: string;
  actorEmail: string;
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
}): Promise<AuthoritativeRecordDoc> {
  const id = makeSafeId('rec');
  const path = `organizations/${params.orgId}/authoritativeRecords/${id}`;
  try {
    await setDoc(doc(db, 'organizations', params.orgId, 'authoritativeRecords', id), {
      id,
      orgId: params.orgId,
      referenceNumber: params.referenceNumber.trim().slice(0, 128),
      sha256Hash: params.sha256Hash.trim().toLowerCase(),
      documentCategory: params.documentCategory.trim().slice(0, 100),
      recipientName: params.recipientName.trim().slice(0, 140),
      issuedDate: params.issuedDate.trim().slice(0, 40),
      status: 'active',
      createdByUid: params.createdByUid,
      createdAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorUid: params.createdByUid,
      actorEmail: params.actorEmail,
      action: 'AUTHORITATIVE_RECORD_REGISTERED',
      targetType: 'authoritativeRecord',
      targetId: id,
      details: `Registered authoritative ${params.documentCategory} (${params.referenceNumber}).`,
    });

    return {
      id,
      orgId: params.orgId,
      referenceNumber: params.referenceNumber,
      sha256Hash: params.sha256Hash.toLowerCase(),
      documentCategory: params.documentCategory,
      recipientName: params.recipientName,
      issuedDate: params.issuedDate,
      status: 'active',
      createdByUid: params.createdByUid,
      createdAtIso: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function fetchAuthoritativeRecords(orgId: string, uid: string, role: UserRole): Promise<AuthoritativeRecordDoc[]> {
  const path = `organizations/${orgId}/authoritativeRecords`;
  try {
    const colRef = collection(db, 'organizations', orgId, 'authoritativeRecords');
    const q = role === 'admin' ? query(colRef, limit(100)) : query(colRef, where('createdByUid', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        orgId: String(data.orgId || orgId),
        referenceNumber: String(data.referenceNumber || ''),
        sha256Hash: String(data.sha256Hash || ''),
        documentCategory: String(data.documentCategory || ''),
        recipientName: String(data.recipientName || ''),
        issuedDate: String(data.issuedDate || ''),
        status: data.status === 'revoked' ? 'revoked' : 'active',
        createdByUid: String(data.createdByUid || ''),
        createdAtIso: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, 'list', path);
  }
}

export async function toggleAuthoritativeRecordStatus(
  orgId: string,
  recordId: string,
  nextStatus: 'active' | 'revoked',
  actor?: { uid: string; email: string; referenceNumber?: string }
): Promise<void> {
  const path = `organizations/${orgId}/authoritativeRecords/${recordId}`;
  try {
    await updateDoc(doc(db, 'organizations', orgId, 'authoritativeRecords', recordId), {
      status: nextStatus,
    });
    if (actor) {
      await writeAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: nextStatus === 'revoked' ? 'AUTHORITATIVE_RECORD_REVOKED' : 'AUTHORITATIVE_RECORD_RESTORED',
        targetType: 'authoritativeRecord',
        targetId: recordId,
        details: `${nextStatus === 'revoked' ? 'Revoked' : 'Restored'} authoritative record ${actor.referenceNumber || recordId} in org ${orgId}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, 'update', path);
  }
}

export async function createDeveloperApiKey(params: {
  ownerUid: string;
  ownerEmail: string;
  orgId?: string;
  name: string;
}): Promise<{ record: ApiKeyDoc; rawSecret: string }> {
  const id = makeSafeId('key');
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const rawSecret = `chk_live_${randomHex}`;
  const keyPrefix = rawSecret.slice(0, 15);

  const encoded = new TextEncoder().encode(rawSecret);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', encoded);
  const keyHash = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const path = `apiKeys/${id}`;
  try {
    await setDoc(doc(db, 'apiKeys', id), {
      id,
      ownerUid: params.ownerUid,
      orgId: params.orgId || '',
      name: params.name.trim().slice(0, 100),
      keyPrefix,
      keyHash,
      status: 'active',
      usageCount: 0,
      createdAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      action: 'API_KEY_CREATED',
      targetType: 'apiKey',
      targetId: id,
      details: `Issued API key "${params.name}" (${keyPrefix}...).`,
    });

    return {
      rawSecret,
      record: {
        id,
        ownerUid: params.ownerUid,
        orgId: params.orgId,
        name: params.name,
        keyPrefix,
        keyHash,
        status: 'active',
        usageCount: 0,
        createdAtIso: new Date().toISOString(),
      },
    };
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function fetchDeveloperApiKeys(uid: string, role: UserRole): Promise<ApiKeyDoc[]> {
  const path = 'apiKeys';
  try {
    const colRef = collection(db, 'apiKeys');
    const q = role === 'admin' ? query(colRef, limit(50)) : query(colRef, where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerUid: String(data.ownerUid || ''),
        orgId: data.orgId ? String(data.orgId) : undefined,
        name: String(data.name || ''),
        keyPrefix: String(data.keyPrefix || ''),
        keyHash: String(data.keyHash || ''),
        status: data.status === 'revoked' ? 'revoked' : 'active',
        usageCount: Number(data.usageCount || 0),
        createdAtIso: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, 'list', path);
  }
}

export async function revokeDeveloperApiKey(
  keyId: string,
  actor?: { uid: string; email: string; keyName?: string }
): Promise<void> {
  const path = `apiKeys/${keyId}`;
  try {
    await updateDoc(doc(db, 'apiKeys', keyId), { status: 'revoked' });
    if (actor) {
      await writeAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'API_KEY_REVOKED',
        targetType: 'apiKey',
        targetId: keyId,
        details: `Revoked API key "${actor.keyName || keyId}".`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, 'update', path);
  }
}

export async function fetchAuditLogs(
  uid: string,
  role: UserRole,
  limitCount?: number
): Promise<AuditLogDoc[]> {
  const path = 'auditLogs';
  try {
    const colRef = collection(db, 'auditLogs');
    const resolvedLimit = limitCount ?? (role === 'admin' ? 250 : 60);
    const q =
      role === 'admin'
        ? query(colRef, orderBy('createdAt', 'desc'), limit(resolvedLimit))
        : query(colRef, where('actorUid', '==', uid), orderBy('createdAt', 'desc'), limit(resolvedLimit));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        actorUid: String(data.actorUid || ''),
        actorEmail: String(data.actorEmail || ''),
        action: String(data.action || ''),
        targetType: String(data.targetType || ''),
        targetId: String(data.targetId || ''),
        details: String(data.details || ''),
        createdAtIso: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, 'list', path);
  }
}

const sharedReportIdCache = new Map<string, string>();
const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

export async function publishSharedReport(
  record: UnifiedVerificationRecord,
  _authToken?: string | null
): Promise<string> {
  if (record.ownerUid === 'shared' && SHARE_ID_PATTERN.test(record.id)) {
    return record.id;
  }

  const cacheKey = `${record.id}:${record.referenceId}`;
  const cached = sharedReportIdCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const shareId = `shr_${randomHex}`;
  const path = `sharedReports/${shareId}`;

  const referenceId = (record.referenceId || shareId).trim().slice(0, 64);
  const subjectTitle = (record.subjectTitle || 'Verification Report').trim().slice(0, 240);
  const summary = (record.summary || 'Verification analysis completed.').trim().slice(0, 2000);
  const originalCreatedAtIso =
    typeof record.createdAtIso === 'string' && record.createdAtIso.length >= 8 && record.createdAtIso.length <= 64
      ? record.createdAtIso
      : new Date().toISOString();

  try {
    await setDoc(doc(db, 'sharedReports', shareId), {
      shareId,
      referenceId: referenceId.length >= 4 ? referenceId : shareId.slice(0, 16),
      type: record.type,
      subjectTitle: subjectTitle.length >= 1 ? subjectTitle : 'Verification Report',
      riskScore: Math.min(100, Math.max(0, Math.round(Number(record.riskScore) || 0))),
      riskClassification: record.riskClassification,
      verificationStatus: record.verificationStatus,
      summary: summary.length >= 1 ? summary : 'Verification analysis completed.',
      reportPayload: JSON.parse(JSON.stringify(record.reportPayload)),
      originalCreatedAtIso,
      createdAt: serverTimestamp(),
    });

    sharedReportIdCache.set(cacheKey, shareId);
    return shareId;
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

export async function fetchSharedReport(shareId: string): Promise<UnifiedVerificationRecord | null> {
  const cleanId = shareId.trim();
  if (!SHARE_ID_PATTERN.test(cleanId)) {
    return null;
  }

  const path = `sharedReports/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedReports', cleanId));
    if (!snap.exists()) {
      return null;
    }

    const data = snap.data();
    return {
      id: cleanId,
      referenceId: String(data.referenceId || cleanId),
      ownerUid: 'shared',
      type: (data.type as VerificationType) || 'url',
      subjectTitle: String(data.subjectTitle || 'Shared Verification Report'),
      riskScore: Number(data.riskScore || 0),
      riskClassification: data.riskClassification,
      verificationStatus: data.verificationStatus,
      summary: String(data.summary || ''),
      reportPayload: data.reportPayload as UrlAnalysisReport | DocumentAnalysisReport,
      createdAtIso:
        typeof data.originalCreatedAtIso === 'string' && data.originalCreatedAtIso
          ? data.originalCreatedAtIso
          : tsToIso(data.createdAt),
    };
  } catch (error) {
    handleFirestoreError(error, 'get', path);
  }
}

export type FeedbackCategory = 'feature_request' | 'bug_report';
export type FeedbackPriority = 'low' | 'medium' | 'high';

export async function submitQuickFeedback(params: {
  uid: string | null;
  contactEmail?: string;
  category: FeedbackCategory;
  severityOrPriority: FeedbackPriority;
  subject: string;
  message: string;
  pageContext: string;
}): Promise<{ id: string }> {
  const id = makeSafeId('fbk');
  const path = `feedback/${id}`;
  const cleanSubject = params.subject.trim().slice(0, 140);
  const cleanMessage = params.message.trim().slice(0, 2000);
  const cleanPage = (params.pageContext.trim() || 'dashboard').slice(0, 60);
  const cleanEmail = params.contactEmail?.trim().slice(0, 254) || '';
  const submitterUid = params.uid || 'guest';

  try {
    await setDoc(doc(db, 'feedback', id), {
      id,
      submitterUid,
      ...(cleanEmail ? { contactEmail: cleanEmail } : {}),
      category: params.category,
      severityOrPriority: params.severityOrPriority,
      subject: cleanSubject,
      message: cleanMessage,
      pageContext: cleanPage,
      status: 'new',
      createdAt: serverTimestamp(),
    });

    if (params.uid) {
      try {
        await writeAuditLog({
          actorUid: params.uid,
          actorEmail: cleanEmail || 'user@chekueit.local',
          action: 'FEEDBACK_SUBMITTED',
          targetType: 'feedback',
          targetId: id,
          details: `[${params.category}] (${params.severityOrPriority}) ${cleanSubject}`,
        });
      } catch {
        // Non-blocking audit log write
      }
    }

    return { id };
  } catch (error) {
    handleFirestoreError(error, 'create', path);
  }
}

