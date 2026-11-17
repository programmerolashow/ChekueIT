import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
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
import { CommandPalette } from './components/shell/CommandPalette';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { NAV } from './components/shell/nav';
import { BottomTabBar, MoreSheet, ScanSheet, Sidebar, TopBar } from './components/shell/Shell';
import { useHashRoute } from './lib/router';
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

export default function App() {
  const [activePage, setActivePage] = useHashRoute('dashboard');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scanSheetOpen, setScanSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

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
    setActivePage('reports', { replace: true });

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global shortcut: Ctrl/⌘ K opens the command palette from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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

  const activeNav = NAV[activePage];
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  const shellUser = {
    displayName: profile?.displayName || firebaseUser?.displayName || firebaseUser?.email || 'Guest',
    email: profile?.email || firebaseUser?.email || null,
    role,
    signedIn: Boolean(firebaseUser),
  };

  // Non-admins landing on #/audit (e.g. via an old link) fall back to the overview.
  useEffect(() => {
    if (activeNav.adminOnly && role !== 'admin' && profile !== null) {
      setActivePage('dashboard', { replace: true });
    }
  }, [activeNav.adminOnly, role, profile, setActivePage]);

  return (
    <div className="min-h-dvh flex bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[80] focus:px-4 focus:py-2 focus:rounded-full focus:bg-brand focus:text-brand-ink"
      >
        Skip to content
      </a>

      <Sidebar
        active={activePage}
        role={role}
        user={shellUser}
        onNavigate={setActivePage}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          active={activePage}
          user={shellUser}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onNavigate={setActivePage}
          onOpenPalette={() => setPaletteOpen(true)}
        />

        {authError && (
          <div
            role="alert"
            className="mx-4 lg:mx-8 mt-4 px-4 py-3 bg-risk-elevated-soft text-risk-elevated rounded-2xl text-[13px] flex items-start justify-between gap-3 print:hidden"
          >
            <span className="min-w-0 wrap-break-word">{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="font-medium underline shrink-0">
              Dismiss
            </button>
          </div>
        )}

        <main
          id="main"
          tabIndex={-1}
          className="flex-1 w-full max-w-7xl mx-auto px-4 pt-4 pb-28 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-12 focus:outline-none print:p-0 print:max-w-none"
        >
          <ErrorBoundary resetKey={activePage}>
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
                <div className="bg-surface border border-line rounded-2xl p-12 text-center text-sm text-ink-muted">
                  Loading shared verification report…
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
          </ErrorBoundary>
        </main>
      </div>

      <BottomTabBar
        active={activePage}
        onNavigate={setActivePage}
        onOpenScan={() => setScanSheetOpen(true)}
        onOpenMore={() => setMoreSheetOpen(true)}
      />
      <ScanSheet open={scanSheetOpen} active={activePage} onClose={() => setScanSheetOpen(false)} onNavigate={setActivePage} />
      <MoreSheet
        open={moreSheetOpen}
        active={activePage}
        role={role}
        onClose={() => setMoreSheetOpen(false)}
        onNavigate={setActivePage}
        onOpenFeedback={() => setFeedbackOpen(true)}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        role={role}
        records={records}
        theme={theme}
        signedIn={Boolean(firebaseUser)}
        onNavigate={setActivePage}
        onOpenRecord={handleSelectReport}
        onToggleTheme={toggleTheme}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />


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
        pageContext={activeNav.label}
      />
    </div>
  );
}
