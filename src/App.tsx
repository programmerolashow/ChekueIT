import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuditLogsView } from './components/AuditLogsView';
import { AdminView } from './components/AdminView';
import { AgreementsView } from './components/agreements/AgreementsView';
import { BillingView } from './components/BillingView';
import { SupportView } from './components/SupportView';
import { FeedbackDialog } from './components/feedback/FeedbackDialog';
import { FeedbackPrompt } from './components/feedback/FeedbackPrompt';
import { DashboardView, type NavPage } from './components/DashboardView';
import { DocumentVerificationView } from './components/DocumentVerificationView';
import { HistoryView } from './components/HistoryView';
import { IntegrationsView } from './components/IntegrationsView';
import { InviteBanner } from './components/organization/InviteBanner';
import { OrganizationView } from './components/organization/OrganizationView';
import { QrScannerView } from './components/QrScannerView';
import { QuickFeedbackModal } from './components/QuickFeedbackModal';
import { ReportDetailView } from './components/ReportDetailView';
import { isHighOrCriticalRisk, RiskAlertToast, type RiskAlertItem } from './components/RiskAlertToast';
import { SettingsView, type ThemeMode } from './components/SettingsView';
import { UrlCheckerView } from './components/UrlCheckerView';
import { IdentityCheckerView } from './components/IdentityCheckerView';
import { CommunityView } from './components/community/CommunityView';
import { ExtensionView } from './components/extension/ExtensionView';
import { SecurityView } from './components/security/SecurityView';
import { SentryLauncher, SentryPanel } from './components/sentry/SentryPanel';
import { hasSharedLink, takeSharedText } from './lib/pwa';
import { CommandPalette } from './components/shell/CommandPalette';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { setRegion, showLanguage } from './i18n';
import { LanguagePrompt } from './components/settings/LanguagePicker';
import { OnboardingOverlay } from './components/onboarding/OnboardingOverlay';
import { PhoneOverlay } from './components/onboarding/PhoneOverlay';
import { RegionOverlay } from './components/onboarding/RegionOverlay';
import { DeveloperIdentityOverlay } from './components/onboarding/DeveloperIdentityOverlay';
import { identityReturn } from './lib/identityReturn';
import { NAV, canSee } from './components/shell/nav';
import { NotificationBell } from './components/shell/NotificationBell';
import { SharedReportPage } from './components/SharedReportPage';
import { Button, Notice } from './components/ui/primitives';
import { CheckCircle2 } from './components/ui/icons';
import { providerNames } from './components/developer/IdentityTab';
import { BottomTabBar, LogoMark, MoreSheet, ScanSheet, Sidebar, TopBar } from './components/shell/Shell';
import { sectionHref, useHashRoute } from './lib/router';
import { requestDocumentAnalysis, requestUrlAnalysis, waitingOutMinuteLimit } from './lib/analysisApi';
import { processDocumentFile } from './lib/clientMedia';
import { getCurrentSession, signInWithGoogle, signOutUser, type AppUser } from './lib/auth';
import {
  deleteVerificationFromFirestore,
  fetchSharedReport,
  fetchVerificationsFromFirestore,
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
  const [sentryOpen, setSentryOpen] = useState(() => {
    try {
      return localStorage.getItem('chekueit.sentry.open') === '1';
    } catch {
      return false;
    }
  });
  const toggleSentry = useCallback((next?: boolean) => {
    setSentryOpen((cur) => {
      const v = typeof next === 'boolean' ? next : !cur;
      try {
        localStorage.setItem('chekueit.sentry.open', v ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
      return v;
    });
  }, []);
  // Content shared from another app (PWA share target): a link opens "Check a link",
  // plain text opens Sentry with the text ready to send.
  const [sentryDraft, setSentryDraft] = useState<string | null>(null);
  useEffect(() => {
    if (hasSharedLink()) {
      setActivePage('url');
      return;
    }
    const text = takeSharedText();
    if (text) {
      setSentryDraft(text);
      toggleSentry(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [scanSheetOpen, setScanSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

  const [authUser, setAuthUser] = useState<AppUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  // Set while drawing, so every date below already uses it.
  setRegion(profile?.country, profile?.timezone);
  const [authError, setAuthError] = useState<string | null>(null);
  /** True once the stored session has been checked, so nobody is sent away mid-restore. */
  const [authResolved, setAuthResolved] = useState(false);
  /** Settings → "Change account type" opens the onboarding wizard in its cancellable mode. */
  const [accountTypeChangeOpen, setAccountTypeChangeOpen] = useState(false);

  const [records, setRecords] = useState<UnifiedVerificationRecord[]>([]);
  /** Opens the next page of older checks; null when all are loaded. */
  const [olderRecords, setOlderRecords] = useState<string | null>(null);
  const loadRecords = async () => {
    const first = await fetchVerificationsFromFirestore();
    setRecords(first.records);
    setOlderRecords(first.next);
  };
  const [selectedReport, setSelectedReport] = useState<UnifiedVerificationRecord | null>(null);
  const [riskAlerts, setRiskAlerts] = useState<RiskAlertItem[]>([]);
  const [sharedReportLoading, setSharedReportLoading] = useState(false);
  const [bulkJobs, setBulkJobs] = useState<BulkVerificationJob[]>([]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** The rating questionnaire, with the stars already picked in the prompt. */
  const [rating, setRating] = useState<{ open: boolean; stars: number | null }>({ open: false, stars: null });
  const giveFeedback = (stars: number | null = null) => setRating({ open: true, stars });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('chekueit_theme_v1') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const role: UserRole = profile?.role ?? 'user';
  /** Server-computed account features. */
  const features = useMemo<readonly string[]>(() => profile?.features ?? [], [profile]);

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
    // Neon Auth: the session is restored from its cookie on load (and after the
    // Google OAuth redirect lands back here).
    let cancelled = false;
    (async () => {
      let session: Awaited<ReturnType<typeof getCurrentSession>> = null;
      try {
        session = await getCurrentSession();
      } catch {
        session = null;
      }
      if (cancelled) return;
      const user = session?.user ?? null;
      setAuthUser(user);
      setAuthResolved(true);
      if (!session || !user) {
        setAuthToken(null);
        setProfile(null);
        setRecords([]);
        setOlderRecords(null);
        return;
      }

      try {
        setAuthToken(session.token);
        const syncedProfile = await syncUserProfile(user);
        // The account's choice wins. Until one is made, keep what was picked on this device.
        if (syncedProfile.languageChosen && syncedProfile.preferredLanguage) await showLanguage(syncedProfile.preferredLanguage).catch((e) => console.warn('[language]', e));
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

        // Until setup is done (and a phone number given) the data API refuses; records load after that.
        if (!syncedProfile.onboarding?.required && !syncedProfile.onboarding?.phoneRequired) {
          await loadRecords();
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to sync account profile.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      // Redirects to Google and back; the effect above restores the session.
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled or blocked.');
    }
  };

  // Signed-out visitors get the public landing page, not the app. Only a shared
  // report link (?share=) stays viewable without an account; leaving it, or
  // signing out, returns to the landing page.
  const [isShareView] = useState(() => new URLSearchParams(window.location.search).has('share'));
  useEffect(() => {
    if (!authResolved || authUser) return;
    if (isShareView && activePage === 'reports') return;
    window.location.replace('/');
  }, [authResolved, authUser, activePage, isShareView]);

  const handleSignOut = async () => {
    if (authUser && profile) {
      try {
        sessionStorage.removeItem(`chekueit_login_logged_${authUser.uid}`);
        await writeAuditLog({
          actorUid: authUser.uid,
          actorEmail: profile.email,
          action: 'USER_LOGOUT',
          targetType: 'userSession',
          targetId: authUser.uid,
          details: 'User signed out of authenticated ChekueIT session.',
        });
      } catch {
        // Non-blocking audit log write
      }
    }
    await signOutUser();
    setAuthUser(null);
    setAuthToken(null);
    setProfile(null);
    setRecords([]);
    setOlderRecords(null);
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
      if (!authUser || !profile) throw new Error('Sign in to run and save checks.');
      const saved = await saveVerificationToFirestore({
        ownerUid: authUser.uid,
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
    },
    [authUser, profile, triggerRiskAlertIfNeeded]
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
            const report = await waitingOutMinuteLimit(() => requestDocumentAnalysis(processed, options ?? {}, authToken));
            const saved = await handleSaveReport('document', processed.fileName, report, {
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

  /** One link of an organisation batch: checked, metered and saved like any other. */
  const handleCheckLink = useCallback(
    async (url: string): Promise<UnifiedVerificationRecord> => {
      const report = await waitingOutMinuteLimit(() => requestUrlAnalysis(url, {}, authToken));
      return handleSaveReport('url', report.destinationDomain || url, report, { selectAfterSave: false });
    },
    [authToken, handleSaveReport]
  );

  const currentUid = useRef<string | undefined>(undefined);
  currentUid.current = authUser?.uid;
  const handleLoadOlder = async () => {
    const uid = authUser?.uid;
    if (!olderRecords) return;
    const page = await fetchVerificationsFromFirestore(olderRecords);
    // Signed out, or someone else signed in, while the page was loading.
    if (currentUid.current !== uid) return;
    // The first page already holds the older risky checks.
    setRecords((prev) => {
      const have = new Set(prev.map((r) => r.id));
      return [...prev, ...page.records.filter((r) => !have.has(r.id))].sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    });
    setOlderRecords(page.next);
  };

  const handleDeleteRecord = async (id: string) => {
    await deleteVerificationFromFirestore(id);
    setRecords((prev) => prev.filter((r) => r.id !== id));
    if (selectedReport?.id === id) {
      setSelectedReport(null);
    }
  };

  const handleSelectReport = (record: UnifiedVerificationRecord) => {
    setSelectedReport(record);
    setActivePage('reports');
  };

  const onboardingRequired = profile?.onboarding?.required === true;

  const handleOnboardingDone = async (next: UserProfileDoc, accountType: string) => {
    setProfile(next);
    setAccountTypeChangeOpen(false);
    // Chosen at sign-up, but an administrator approves it: the application comes next.
    if ((accountType === 'business' || accountType === 'institution') && next.accountType !== accountType) window.location.hash = sectionHref('settings', 'organization');
    else setActivePage(accountType === 'developer' ? 'integrations' : accountType === 'business' || accountType === 'institution' ? 'organization' : 'dashboard', { replace: true });
    if (authUser) {
      try {
        await loadRecords();
      } catch {
        // History loads on the next visit; setup itself succeeded.
      }
    }
  };

  /** Country and time zone, asked once. Before the phone number, which is read in the country's format. */
  const regionRequired = !onboardingRequired && profile?.regionConfirmed === false;
  const phoneRequired = !onboardingRequired && profile?.onboarding?.phoneRequired === true;

  /** A Developer account without GitHub or GitLab goes no further. Staff can still reach Administration. */
  const isStaff = features.includes('admin');
  const identityRequired =
    !onboardingRequired && !regionRequired && !phoneRequired && !accountTypeChangeOpen && profile?.accountType === 'developer' && profile.developerVerified === false && !(isStaff && activePage === 'admin');
  const [identityNotice, setIdentityNotice] = useState(false);
  // Back from GitHub or GitLab: continue where the person was.
  const returned = useRef(false);
  useEffect(() => {
    if (!profile || !identityReturn || returned.current) return;
    returned.current = true;
    if (onboardingRequired) return; // the setup picks it up itself
    if (identityReturn.setup && profile.accountType !== 'developer') setAccountTypeChangeOpen(true);
    // Started from the Identity section: that section says it itself.
    else if (identityReturn.result === 'connected' && profile.developerVerified && identityReturn.to !== sectionHref('integrations', 'identity')) {
      setIdentityNotice(true);
      window.location.replace(identityReturn.to);
    }
  }, [profile, onboardingRequired]);

  const handlePhoneDone = async (next: UserProfileDoc) => {
    setProfile(next);
    try {
      await loadRecords();
    } catch {
      // History loads on the next visit; the number itself was saved.
    }
  };

  const activeNav = NAV[activePage];
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  const shellUser = {
    displayName: profile?.displayName || authUser?.displayName || authUser?.email || '',
    email: profile?.email || authUser?.email || null,
    role,
    signedIn: Boolean(authUser),
  };

  // Direct links to a page the account can't use (#/integrations for a personal
  // account, #/admin for a non-admin) fall back to the overview. The Worker
  // refuses the matching API calls regardless.
  useEffect(() => {
    const signedInButLoading = authUser !== null && profile === null && !authError;
    if (!authResolved || signedInButLoading) return;
    if (!canSee(activeNav, features)) setActivePage('dashboard', { replace: true });
  }, [activeNav, features, authResolved, authUser, profile, authError, setActivePage]);

  // Without an account there is no app: only a shared report, or a moment's
  // wait before the landing page (see the redirect above).
  if (authResolved && !authUser && isShareView) {
    return <SharedReportPage record={selectedReport} loading={sharedReportLoading} error={authError} onSignIn={handleSignIn} />;
  }
  if (!authUser || !profile) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-4 p-6 bg-canvas text-ink text-center">
        <LogoMark className="size-10" />
        {authUser && authError ? (
          <>
            <p role="alert" className="text-sm text-ink-muted max-w-md">{authError}</p>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => window.location.reload()}>Try again</Button>
              <Button onClick={handleSignOut}>Sign out</Button>
            </div>
          </>
        ) : (
          <p role="status" className="text-sm text-ink-muted">Loading your account…</p>
        )}
      </main>
    );
  }

  return (
    <>
    {/* While setup is required the app behind the overlay is inert: no clicks, focus or screen-reader access. */}
    <div className="min-h-dvh flex bg-canvas text-ink" inert={onboardingRequired || regionRequired || phoneRequired || accountTypeChangeOpen || identityRequired}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-[80] focus:px-4 focus:py-2 focus:rounded-full focus:bg-brand focus:text-brand-ink"
      >
        Skip to content
      </a>

      <Sidebar
        active={activePage}
        role={role}
        features={features}
        user={shellUser}
        onNavigate={setActivePage}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onGiveFeedback={() => giveFeedback()}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className={`flex-1 flex flex-col min-w-0 lg:ps-64 print:ps-0 ${sentryOpen ? 'lg:pe-[26rem] print:pe-0' : ''}`}>
        <TopBar
          active={activePage}
          user={shellUser}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onNavigate={setActivePage}
          onOpenPalette={() => setPaletteOpen(true)}
          notifications={
            profile && !onboardingRequired && !phoneRequired ? (
              <NotificationBell uid={profile.uid} holdPopup={accountTypeChangeOpen} onOpenPage={setActivePage} />
            ) : undefined
          }
        />

        {authError && (
          <div
            role="alert"
            className="mx-4 lg:mx-8 mt-4 px-4 py-3 bg-risk-elevated-soft text-risk-elevated-ink rounded-2xl text-[13px] flex items-start justify-between gap-3 print:hidden"
          >
            <span className="min-w-0 wrap-break-word">{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="font-medium underline shrink-0">
              Dismiss
            </button>
          </div>
        )}

        {profile && !onboardingRequired && !phoneRequired && (
          <InviteBanner
            uid={profile.uid}
            onJoined={async () => {
              if (authUser) setProfile(await syncUserProfile(authUser));
              setActivePage('organization');
            }}
          />
        )}

        <main
          id="main"
          tabIndex={-1}
          className="flex-1 w-full max-w-7xl mx-auto px-4 pt-4 pb-28 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-12 focus:outline-none print:p-0 print:max-w-none"
        >
          <ErrorBoundary resetKey={activePage}>
            {identityNotice && (
              <Notice tone="low" icon={CheckCircle2} className="mb-4" action={<Button size="sm" variant="ghost" onClick={() => setIdentityNotice(false)}>Close</Button>}>
                <strong className="block font-semibold">Developer identity verified!</strong>
                {`Your ${providerNames(profile?.developerIdentity?.providers)} account has been successfully connected.`}
              </Notice>
            )}
            {activePage === 'dashboard' && profile && profile.languageChosen === false && !onboardingRequired && (
              <div className="mb-4">
                <LanguagePrompt onDone={(code) => setProfile((p) => p && { ...p, preferredLanguage: code, languageChosen: true })} />
              </div>
            )}
            {activePage === 'dashboard' && (
              <DashboardView
                records={records}
                role={role}
                personal={profile.accountType === 'personal' && role === 'user'}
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
                onSelectReport={handleSelectReport}
              />
            )}

            {activePage === 'qr' && (
              <QrScannerView
                authToken={authToken}
                onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
                onSelectReport={handleSelectReport}
              />
            )}

            {activePage === 'url' && (
              <UrlCheckerView
                authToken={authToken}
                onSaveReport={(type, title, rep) => handleSaveReport(type, title, rep)}
                onSelectReport={handleSelectReport}
              />
            )}

            {activePage === 'identity' && <IdentityCheckerView />}

            {activePage === 'community' && <CommunityView signedIn={Boolean(authUser)} onSignIn={handleSignIn} />}
            {activePage === 'extension' && <ExtensionView signedIn={Boolean(authUser)} onSignIn={handleSignIn} onPlans={() => setActivePage('billing')} />}

            {activePage === 'security' && <SecurityView onNavigate={setActivePage} />}

            {activePage === 'agreements' && <AgreementsView signedIn={Boolean(authUser)} onSignIn={handleSignIn} />}

            {activePage === 'history' && (
              <HistoryView
                records={records}
                onLoadOlder={olderRecords ? handleLoadOlder : null}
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
              <OrganizationView uid={authUser?.uid ?? ''} canAdd={role !== 'user'} onCheckLink={handleCheckLink} onSelectReport={handleSelectReport} />
            )}

            {activePage === 'integrations' && (
              <IntegrationsView
                uid={authUser?.uid || null}
                email={profile?.email || authUser?.email || null}
                role={role}
                onSignIn={handleSignIn}
                onVerifiedChange={(developerVerified) => setProfile((p) => p && { ...p, developerVerified })}
              />
            )}

            {activePage === 'audit' && (
              <AuditLogsView
                uid={authUser?.uid || null}
                role={role}
                onSignIn={handleSignIn}
              />
            )}

            {activePage === 'admin' && (
              <AdminView adminRole={profile?.adminRole ?? null} permissions={profile?.permissions ?? []} currentUid={authUser?.uid ?? null} />
            )}

            {activePage === 'billing' && <BillingView uid={authUser?.uid ?? null} />}

            {activePage === 'support' && profile && <SupportView />}

            {activePage === 'settings' && profile && (
              <SettingsView
                profile={profile}
                role={role}
                theme={theme}
                onThemeChange={setTheme}
                onProfileUpdated={setProfile}
                onSignOut={handleSignOut}
                onGiveFeedback={() => giveFeedback()}
                onChangeAccountType={() => setAccountTypeChangeOpen(true)}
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
      <SentryLauncher open={sentryOpen} onToggle={() => toggleSentry()} />
      <SentryPanel
        open={sentryOpen}
        draft={sentryDraft}
        onDraftUsed={() => setSentryDraft(null)}
        signedIn={Boolean(authUser)}
        onClose={() => toggleSentry(false)}
        onNavigate={(p) => {
          setActivePage(p);
          if (window.matchMedia('(max-width: 1023px)').matches) toggleSentry(false);
        }}
      />
      <ScanSheet open={scanSheetOpen} active={activePage} features={features} onClose={() => setScanSheetOpen(false)} onNavigate={setActivePage} />
      <MoreSheet
        open={moreSheetOpen}
        active={activePage}
        features={features}
        onClose={() => setMoreSheetOpen(false)}
        onNavigate={setActivePage}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onGiveFeedback={() => giveFeedback()}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        features={features}
        records={records}
        theme={theme}
        signedIn={Boolean(authUser)}
        onNavigate={setActivePage}
        onOpenRecord={handleSelectReport}
        onToggleTheme={toggleTheme}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onGiveFeedback={() => giveFeedback()}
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

      {!onboardingRequired && !regionRequired && !phoneRequired && (
        <>
          <FeedbackPrompt
            page={activePage}
            activity={records.length}
            busy={identityRequired || rating.open || feedbackOpen || accountTypeChangeOpen || riskAlerts.length > 0 || bulkJobs.some((j) => j.status === 'running')}
            chatOpen={sentryOpen}
            onGiveFeedback={giveFeedback}
          />
          <FeedbackDialog open={rating.open} startRating={rating.stars} onClose={() => setRating({ open: false, stars: null })} />
        </>
      )}
      <QuickFeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        uid={authUser?.uid || null}
        defaultEmail={profile?.email || authUser?.email || null}
        pageContext={activeNav.label}
      />
    </div>
    {profile && regionRequired && (
      <RegionOverlay
        country={profile.country}
        timezone={profile.timezone}
        onDone={(next) => setProfile((p) => p && { ...p, ...next, regionConfirmed: true })}
        onSignOut={handleSignOut}
      />
    )}
    {identityRequired && <DeveloperIdentityOverlay result={identityReturn?.result} onAdministration={isStaff ? () => setActivePage('admin') : undefined} onSignOut={handleSignOut} />}
    {profile && phoneRequired && !regionRequired && <PhoneOverlay email={profile.email} country={profile.country} onDone={handlePhoneDone} onSignOut={handleSignOut} />}
    {profile && !phoneRequired && !regionRequired && (onboardingRequired || accountTypeChangeOpen) && (
      <OnboardingOverlay
        profile={profile}
        mode={onboardingRequired ? 'required' : 'change'}
        identityResult={onboardingRequired || identityReturn?.setup ? identityReturn?.result : undefined}
        onDone={handleOnboardingDone}
        onCancel={() => setAccountTypeChangeOpen(false)}
        onApply={() => {
          setAccountTypeChangeOpen(false);
          window.location.hash = sectionHref('settings', 'organization');
        }}
        onSignOut={handleSignOut}
      />
    )}
    </>
  );
}
