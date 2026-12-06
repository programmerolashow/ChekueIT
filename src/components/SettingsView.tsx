import { History, LogOut, Moon, ScrollText, Shield, Sun, Trash2, UserCheck } from './ui/icons';
import { humanizeCode } from '../lib/labels';
import { Card, EmptyState } from './ui/primitives';
import { useEffect, useState } from 'react';
import {
  fetchAuditLogs,
  updateUserProfileSettings,
  type AuditLogDoc,
  type UserProfileDoc,
} from '../lib/storageService';
import type { UserRole } from '../types/security';
import { ExperienceCard } from './settings/ExperienceCard';
import { ROLE_LABEL } from './shell/nav';

export type ThemeMode = 'light' | 'dark';

export function SettingsView({
  profile,
  role,
  theme,
  onThemeChange,
  onProfileUpdated,
  onClearGuestHistory,
  onSignIn,
  onSignOut,
  onChangeAccountType,
}: {
  profile: UserProfileDoc | null;
  role: UserRole;
  theme: ThemeMode;
  onThemeChange: (nextTheme: ThemeMode) => void;
  onProfileUpdated: (next: UserProfileDoc) => void;
  onClearGuestHistory: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onChangeAccountType: () => void;
}) {
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [retentionDays, setRetentionDays] = useState(profile?.retentionDays || 90);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName);
      setRetentionDays(profile.retentionDays);
      fetchAuditLogs(profile.uid, role)
        .then(setAuditLogs)
        .catch(() => {});
    } else {
      setAuditLogs([]);
    }
  }, [profile, role]);

  const handleSaveSettings = async () => {
    if (!profile) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      await updateUserProfileSettings(
        profile.uid,
        {
          displayName: displayName.trim() || profile.displayName,
          retentionDays,
        },
        profile.email
      );
      onProfileUpdated({
        ...profile,
        displayName: displayName.trim() || profile.displayName,
        retentionDays,
      });
      setSavedNotice('Settings saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Appearance & Theme Toggle Panel */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Moon className="w-4 h-4 text-blue-400" />
            ) : (
              <Sun className="w-4 h-4 text-blue-700" />
            )}
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Appearance & Interface Theme
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Switch between Light workspace surfaces and Dark Mode aligned with the midnight navigation console.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-md">
            <button
              type="button"
              onClick={() => onThemeChange('light')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeChange('dark')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                theme === 'dark'
                  ? 'bg-[#0B1220] text-white border border-slate-700 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark</span>
            </button>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label="Toggle dark mode"
            onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}
            className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors shrink-0 ${
              theme === 'dark'
                ? 'bg-blue-700 border-blue-600'
                : 'bg-slate-200 border-slate-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                theme === 'dark' ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {profile && <ExperienceCard profile={profile} onProfileUpdated={onProfileUpdated} onChangeAccountType={onChangeAccountType} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Account & Role Panel */}
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Account & Role Access</h2>
          </div>

          {!profile ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                You are currently operating in <strong>Guest</strong> mode. Scans run against the live security engine and store temporarily in your browser session. Sign in with Google to keep your results and see them on any device.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600 transition-colors"
              >
                Sign In with Google
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <dl className="grid grid-cols-2 gap-3 text-xs p-3 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Email</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 truncate">{profile.email}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Account</dt>
                  <dd className="font-semibold text-blue-800 dark:text-blue-400">{ROLE_LABEL[role]}</dd>
                </div>
              </dl>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Account Settings'}
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
              {savedNotice && <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">{savedNotice}</div>}
            </div>
          )}
        </div>

        {/* Data Retention & Privacy Controls */}
        <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Data Retention & Privacy Policy</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            ChekueIT never stores raw credentials or passwords extracted from phishing targets, and treats all uploaded files as untrusted data.
          </p>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Report Retention Window</label>
            <select
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              disabled={!profile}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md disabled:bg-slate-100 dark:disabled:bg-slate-900/50 disabled:text-slate-500"
            >
              <option value={30}>30 Days</option>
              <option value={90}>90 Days (Default)</option>
              <option value={180}>180 Days</option>
              <option value={365}>365 Days</option>
            </select>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-600 dark:text-slate-400">Remove browser-local guest verification cache</span>
            <button
              type="button"
              onClick={onClearGuestHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-100 dark:hover:bg-red-950 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Guest Cache</span>
            </button>
          </div>
        </div>
      </div>

      {/* Audit trail */}
      <Card padded={false} className="overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <History className="size-4.5 text-ink-muted shrink-0" />
            <h3 className="text-[15px] font-semibold text-ink truncate">Security audit trail</h3>
          </div>
          <span className="text-xs text-ink-faint tabular-nums shrink-0">
            {auditLogs.length} {auditLogs.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {!profile ? (
          <EmptyState icon={ScrollText} title="Sign in to see your audit trail" description="Account and security events are recorded once you are signed in." />
        ) : auditLogs.length === 0 ? (
          <EmptyState icon={ScrollText} title="No audit events yet" description="Sign-ins, setting changes and security events will appear here." />
        ) : (
          <>
            <ul className="md:hidden divide-y divide-line">
              {auditLogs.map((log) => (
                <li key={log.id} className="px-4 py-3.5 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-[13px] font-semibold text-ink wrap-anywhere" title={log.action}>{humanizeCode(log.action)}</span>
                    <time dateTime={log.createdAtIso} className="text-xs text-ink-faint tabular-nums shrink-0">
                      {new Date(log.createdAtIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                    </time>
                  </div>
                  {log.details && <p className="text-[13px] text-ink-muted leading-5">{log.details}</p>}
                  <div className="text-xs text-ink-faint wrap-anywhere">{log.actorEmail}</div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block relative overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-sunken text-xs font-medium text-ink-muted">
                    <th scope="col" className="py-3 px-5">Timestamp</th>
                    <th scope="col" className="py-3 px-4">Actor</th>
                    <th scope="col" className="py-3 px-4">Action</th>
                    <th scope="col" className="py-3 px-5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-sunken transition-colors align-top">
                      <td className="py-3 px-5 text-ink-muted tabular-nums whitespace-nowrap">
                        {new Date(log.createdAtIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                      </td>
                      <td className="py-3 px-4 text-ink whitespace-nowrap">{log.actorEmail}</td>
                      <td className="py-3 px-4 text-[13px] font-semibold text-ink whitespace-nowrap" title={log.action}>{humanizeCode(log.action)}</td>
                      <td className="py-3 px-5 text-ink-muted min-w-[16rem]">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
