import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Building2,
  ClipboardList,
  FileCheck2,
  FileText,
  Globe,
  LayoutDashboard,
  LogIn,
  Menu,
  MessageSquarePlus,
  Plug,
  QrCode,
  ScrollText,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuditLogsView } from './components/AuditLogsView';
import { DashboardView, type NavPage } from './components/DashboardView';
import { DocumentVerificationView } from './components/DocumentVerificationView';
import { HistoryView } from './components/HistoryView';
import { IntegrationsView } from './components/IntegrationsView';
import { OrganizationView } from './components/OrganizationView';
import { QrScannerView } from './components/QrScannerView';
import { QuickFeedbackModal } from './components/QuickFeedbackModal';
import { ReportDetailView } from './components/ReportDetailView';
import { isHighOrCriticalRisk, RiskAlertToast, type RiskAlertItem } from './components/RiskAlertToast';
import { SettingsView, type ThemeMode } from './components/SettingsView';
import { UrlCheckerView } from './components/UrlCheckerView';
import { processDocumentFile } from './lib/clientMedia';
import { auth, googleProvider } from './lib/firebase';
import {
  deleteGuestVerification,
  deleteVerificationFromFirestore,
  fetchSharedReport,
  fetchVerificationsFromFirestore,
  loadGuestVerifications,
  saveGuestVerification,
  saveVerificationToFirestore,
  syncUserProfile,
  writeAuditLog,
  type UserProfileDoc,
} from './lib/storageService';
import type {
  BulkVerificationItem,
  BulkVerificationJob,
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
  UserRole,
  VerificationType,
} from './types/security';

const NAV_ITEMS: Array<{ id: NavPage; label: string; Icon: typeof LayoutDashboard; adminOnly?: boolean }> = [
  { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { id: 'documents', label: 'Document Verification', Icon: FileCheck2 },
  { id: 'qr', label: 'QR Scanner', Icon: QrCode },
  { id: 'url', label: 'URL Security Checker', Icon: Globe },
  { id: 'history', label: 'Verification History', Icon: ClipboardList },
  { id: 'reports', label: 'Detailed Reports', Icon: FileText },
  { id: 'organization', label: 'Organization Management', Icon: Building2 },
  { id: 'integrations', label: 'API Integrations', Icon: Plug },
  { id: 'audit', label: 'Audit Logs', Icon: ScrollText, adminOnly: true },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [records, setRecords] = useState<UnifiedVerificationRecord[]>(() => loadGuestVerifications());
  const [selectedReport, setSelectedReport] = useState<UnifiedVerificationRecord | null>(null);
  const [riskAlerts, setRiskAlerts] = useState<RiskAlertItem[]>([]);
  const [sharedReportLoading, setSharedReportLoading] = useState(false);
  const [bulkJobs, setBulkJobs] = useState<BulkVerificationJob[]>([]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('chekueit_theme_v1') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const role: UserRole = profile ? profile.role : 'guest';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('chekueit_theme_v1', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');
    if (!shareId) return;

    let cancelled = false;
    setSharedReportLoading(true);
    setActivePage('reports');

    fetchSharedReport(shareId)
      .then((sharedRecord) => {
        if (cancelled) return;
        if (sharedRecord) {
          setSelectedReport(sharedRecord);
        } else {
          setAuthError('Shared verification report could not be found or the link is invalid.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setAuthError(err instanceof Error ? err.message : 'Unable to load shared report.');
      })
      .finally(() => {
        if (!cancelled) {
          setSharedReportLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setAuthToken(null);
        setProfile(null);
        setRecords(loadGuestVerifications());
        return;
      }

      try {
        const token = await user.getIdToken();
        setAuthToken(token);
        const syncedProfile = await syncUserProfile(user);
        setProfile(syncedProfile);

        try {
          const sessionKey = `chekueit_login_logged_${user.uid}`;
          if (!sessionStorage.getItem(sessionKey)) {
            sessionStorage.setItem(sessionKey, '1');
            await writeAuditLog({
              actorUid: user.uid,
              actorEmail: syncedProfile.email,
              action: 'USER_LOGIN',
              targetType: 'userSession',
              targetId: user.uid,
              details: `Authenticated session established via Google Sign-In (role: ${syncedProfile.role}).`,
            });
          }
        } catch {
          // Non-blocking audit log write
        }

        const remoteRecords = await fetchVerificationsFromFirestore(user.uid, syncedProfile.role);
        setRecords(remoteRecords);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to sync account profile.');
      }
    });
    return () => unsub();
  }, []);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled or blocked.');
    }
  };

  const handleSignOut = async () => {
    if (firebaseUser && profile) {
      try {
        sessionStorage.removeItem(`chekueit_login_logged_${firebaseUser.uid}`);
        await writeAuditLog({
          actorUid: firebaseUser.uid,
          actorEmail: profile.email,
          action: 'USER_LOGOUT',
          targetType: 'userSession',
          targetId: firebaseUser.uid,
          details: 'User signed out of authenticated ChekueIT session.',
        });
      } catch {
        // Non-blocking audit log write
      }
    }
    await signOut(auth);
    setSelectedReport(null);
    if (activePage === 'audit') {
      setActivePage('dashboard');
    }
  };

  const triggerRiskAlertIfNeeded = useCallback((savedRecord: UnifiedVerificationRecord) => {
    if (!isHighOrCriticalRisk(savedRecord)) return;
    const alertId = `alert_${crypto.randomUUID().slice(0, 12)}`;
    setRiskAlerts((prev) => [{ alertId, record: savedRecord }, ...prev].slice(0, 3));
  }, []);

  const handleDismissRiskAlert = useCallback((alertId: string) => {
    setRiskAlerts((prev) => prev.filter((a) => a.alertId !== alertId));
  }, []);

  const handleSaveReport = useCallback(
    async (
      type: VerificationType,
      subjectTitle: string,
      report: UrlAnalysisReport | DocumentAnalysisReport,
      options?: { selectAfterSave?: boolean }
    ): Promise<UnifiedVerificationRecord> => {
      const shouldSelect = options?.selectAfterSave !== false;
      if (firebaseUser && profile) {
        const saved = await saveVerificationToFirestore({
          ownerUid: firebaseUser.uid,
          ownerEmail: profile.email,
          orgId: profile.orgId,
          type,
          subjectTitle,
          report,
        });
        setRecords((prev) => [saved, ...prev]);
        if (shouldSelect) setSelectedReport(saved);
        triggerRiskAlertIfNeeded(saved);
        return saved;
      }

      const guestRecord: UnifiedVerificationRecord = {
        id: `guest_${crypto.randomUUID().slice(0, 12)}`,
        referenceId: report.referenceId,
        ownerUid: 'guest',
        type,
        subjectTitle,
        riskScore: report.riskScore,
        riskClassification: report.riskClassification,
        verificationStatus: report.verificationStatus,
        summary: report.summary,
        reportPayload: report,
        createdAtIso: report.timestamp,
      };
      const updated = saveGuestVerification(guestRecord);
      setRecords(updated);
      if (shouldSelect) setSelectedReport(guestRecord);
      triggerRiskAlertIfNeeded(guestRecord);
      return guestRecord;
    },
    [firebaseUser, profile, triggerRiskAlertIfNeeded]
  );

  const updateBulkJobItem = useCallback(
    (jobId: string, itemId: string, patch: Partial<BulkVerificationItem>) => {
      setBulkJobs((prev) =>
        prev.map((job) => {
          if (job.id !== jobId) return job;
          return {
            ...job,
            items: job.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
          };
        })
      );
    },
    []
  );

  const finalizeBulkJob = useCallback((jobId: string) => {
    setBulkJobs((prev) =>
      prev.map((job) => {
        if (job.id !== jobId) return job;
        const hasFailures = job.items.some((item) => item.status === 'failed');
        return {
          ...job,
          status: hasFailures ? 'completed_with_errors' : 'completed',
        };
      })
    );
  }, []);

  const handleDismissBulkJob = useCallback((jobId: string) => {
    setBulkJobs((prev) => prev.filter((job) => job.id !== jobId));
  }, []);

  const handleStartBulkDocumentUpload = useCallback(
    (
      files: File[],
      options?: {
        claimedCategory?: string;
        expectedIssuer?: string;
        expectedDomain?: string;
      }
    ) => {
      const batch = files.slice(0, 10);
      if (batch.length === 0) return;

      const jobId = `job_doc_${crypto.randomUUID().slice(0, 8)}`;
      const items: BulkVerificationItem[] = batch.map((file, idx) => ({
        id: `${jobId}_item_${idx}`,
        title: file.name,
        kind: 'document',
        status: 'pending',
      }));

      const newJob: BulkVerificationJob = {
        id: jobId,
        label: `Document Batch (${batch.length} files)`,
        kind: 'document',
        startedAtIso: new Date().toISOString(),
        status: 'running',
        items,
      };

      setBulkJobs((prev) => [newJob, ...prev].slice(0, 5));

      void (async () => {
        for (let i = 0; i < batch.length; i++) {
          const file = batch[i];
          const itemId = items[i].id;
          updateBulkJobItem(jobId, itemId, { status: 'processing' });
          try {
            const processed = await processDocumentFile(file);
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (authToken) headers.Authorization = `Bearer ${authToken}`;

            const res = await fetch('/api/analyze/document', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                fileName: processed.fileName,
                mimeType: processed.mimeType,
                fileSizeBytes: processed.fileSizeBytes,
                rawBase64: processed.rawBase64,
                pageImagesBase64: processed.pageImagesBase64,
                extractedPdfText: processed.extractedPdfText,
                pageCount: processed.pageCount,
                embeddedQrPayloads: processed.embeddedQrPayloads,
                claimedCategory: options?.claimedCategory,
                expectedIssuer: options?.expectedIssuer,
                expectedDomain: options?.expectedDomain,
              }),
            });

            const data = (await res.json()) as { report?: DocumentAnalysisReport; error?: string };
            if (!res.ok || !data.report) {
              throw new Error(data.error || 'Document forensic analysis failed.');
            }

            const saved = await handleSaveReport('document', processed.fileName, data.report, {
              selectAfterSave: false,
            });
            updateBulkJobItem(jobId, itemId, { status: 'completed', record: saved });
          } catch (err) {
            updateBulkJobItem(jobId, itemId, {
              status: 'failed',
              error: err instanceof Error ? err.message : 'Document verification failed.',
            });
          }
        }
        finalizeBulkJob(jobId);
      })();
    },
    [authToken, finalizeBulkJob, handleSaveReport, updateBulkJobItem]
  );

  const handleStartBulkUrlJob = useCallback(
    async (
      urls: string[],
      options?: { intendedPurpose?: string; expectedDomain?: string }
    ): Promise<UnifiedVerificationRecord[]> => {
      const batch = urls.slice(0, 10);
      if (batch.length === 0) return [];

      const jobId = `job_url_${crypto.randomUUID().slice(0, 8)}`;
      const items: BulkVerificationItem[] = batch.map((url, idx) => ({
        id: `${jobId}_item_${idx}`,
        title: url,
        kind: 'url',
        status: 'pending',
      }));

      const newJob: BulkVerificationJob = {
        id: jobId,
        label: `URL Batch (${batch.length} links)`,
        kind: 'url',
        startedAtIso: new Date().toISOString(),
        status: 'running',
        items,
      };

      setBulkJobs((prev) => [newJob, ...prev].slice(0, 5));

      const completedRecords: UnifiedVerificationRecord[] = [];
      for (let i = 0; i < batch.length; i++) {
        const line = batch[i];
        const itemId = items[i].id;
        updateBulkJobItem(jobId, itemId, { status: 'processing' });
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (authToken) headers.Authorization = `Bearer ${authToken}`;

          const res = await fetch('/api/analyze/url', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              url: line,
              intendedPurpose: options?.intendedPurpose,
              expectedDomain: options?.expectedDomain,
            }),
          });
          const data = (await res.json()) as { report?: UrlAnalysisReport; error?: string };
          if (!res.ok || !data.report) {
            throw new Error(data.error || 'URL verification failed.');
          }
          const saved = await handleSaveReport('url', data.report.destinationDomain || line, data.report, {
            selectAfterSave: false,
          });
          completedRecords.push(saved);
          updateBulkJobItem(jobId, itemId, { status: 'completed', record: saved });
        } catch (err) {
          updateBulkJobItem(jobId, itemId, {
            status: 'failed',
            error: err instanceof Error ? err.message : 'URL verification failed.',
          });
        }
      }

      finalizeBulkJob(jobId);
      return completedRecords;
    },
    [authToken, finalizeBulkJob, handleSaveReport, updateBulkJobItem]
  );

  const handleDeleteRecord = async (id: string) => {
    if (firebaseUser) {
      await deleteVerificationFromFirestore(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
    } else {
      setRecords(deleteGuestVerification(id));
    }
    if (selectedReport?.id === id) {
      setSelectedReport(null);
    }
  };

  const handleSelectReport = (record: UnifiedVerificationRecord) => {
    setSelectedReport(record);
    setActivePage('reports');
  };

  const handleClearGuestCache = () => {
    localStorage.removeItem('chekueit_guest_verifications_v1');
    if (!firebaseUser) {
      setRecords([]);
      setSelectedReport(null);
    }
  };

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.adminOnly || role === 'admin');
  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activePage)?.label || 'Dashboard';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#060B16] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#0B1220] text-slate-200 border-r border-slate-800 shrink-0 print:hidden">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-800/80">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">ChekueIT</span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleNavItems.map(({ id, label, Icon }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActivePage(id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors text-left whitespace-nowrap ${
                  active
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900/80 hover:bg-slate-800 hover:text-white border border-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <MessageSquarePlus className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Quick Feedback</span>
          </button>
        </div>

        <div className="p-4 border-t border-slate-800/80 text-xs">
          <div className="text-slate-400">Access Level</div>
          <div className="font-mono uppercase font-semibold text-white mt-0.5">
            {role === 'business' ? 'Business / Institution' : role}
          </div>
          {profile && <div className="text-slate-400 truncate mt-1">{profile.email}</div>}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-xs bg-[#0B1220] text-slate-200 flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <span className="text-base font-bold text-white">ChekueIT</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {visibleNavItems.map(({ id, label, Icon }) => {
                const active = activePage === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActivePage(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md text-left ${
                      active ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setFeedbackOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-md transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4 text-blue-400 shrink-0" />
                <span>Quick Feedback</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 bg-white dark:bg-[#0B1220] border-b border-slate-200 dark:border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">ChekueIT</span>
              <span className="text-slate-400 dark:text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => setActivePage('settings')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                {profile?.displayName || firebaseUser.email}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </header>

        {authError && (
          <div className="mx-4 lg:mx-8 mt-4 p-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-md text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
            <span>{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="font-medium underline">
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">
          {activePage === 'dashboard' && (
            <DashboardView
              records={records}
              role={role}
              isSignedIn={Boolean(firebaseUser)}
              authToken={authToken}
              isDark={theme === 'dark'}
              bulkJobs={bulkJobs}
              onDismissBulkJob={handleDismissBulkJob}
              onNavigate={setActivePage}
              onSelectReport={handleSelectReport}
              onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
              onStartBulkDocumentUpload={handleStartBulkDocumentUpload}
            />
          )}

          {activePage === 'documents' && (
            <DocumentVerificationView
              authToken={authToken}
              onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
              onStartBulkDocumentUpload={handleStartBulkDocumentUpload}
            />
          )}

          {activePage === 'qr' && (
            <QrScannerView
              authToken={authToken}
              onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
            />
          )}

          {activePage === 'url' && (
            <UrlCheckerView
              authToken={authToken}
              onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
            />
          )}

          {activePage === 'history' && (
            <HistoryView
              records={records}
              onSelectReport={handleSelectReport}
              onDeleteRecord={handleDeleteRecord}
            />
          )}

          {activePage === 'reports' && (
            sharedReportLoading ? (
              <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center text-sm text-slate-600 dark:text-slate-400">
                Loading shared verification report...
              </div>
            ) : (
              <ReportDetailView
                record={selectedReport}
                authToken={authToken}
                onBack={() => setActivePage('history')}
              />
            )
          )}

          {activePage === 'organization' && (
            <OrganizationView
              uid={firebaseUser?.uid || null}
              email={profile?.email || firebaseUser?.email || null}
              role={role}
              authToken={authToken}
              onSignIn={handleSignIn}
              onSaveUrlReport={(type, title, rep) => handleSaveReport(type, title, rep)}
              onStartBulkUrlJob={handleStartBulkUrlJob}
              onSelectReport={handleSelectReport}
            />
          )}

          {activePage === 'integrations' && (
            <IntegrationsView
              uid={firebaseUser?.uid || null}
              email={profile?.email || firebaseUser?.email || null}
              role={role}
              onSignIn={handleSignIn}
            />
          )}

          {activePage === 'audit' && (
            <AuditLogsView
              uid={firebaseUser?.uid || null}
              role={role}
              onSignIn={handleSignIn}
            />
          )}

          {activePage === 'settings' && (
            <SettingsView
              profile={profile}
              role={role}
              theme={theme}
              onThemeChange={setTheme}
              onProfileUpdated={setProfile}
              onClearGuestHistory={handleClearGuestCache}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>

      <RiskAlertToast
        alerts={riskAlerts}
        onViewReport={(record, alertId) => {
          handleSelectReport(record);
          handleDismissRiskAlert(alertId);
        }}
        onDismiss={handleDismissRiskAlert}
      />

      <QuickFeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        uid={firebaseUser?.uid || null}
        defaultEmail={profile?.email || firebaseUser?.email || null}
        pageContext={activeNavLabel}
      />
    </div>
  );
}
