/**
 * What the extension remembers.
 * storage.local (on this device): connection, settings, the scam list, and the warnings shown.
 * storage.session (memory only, gone when Chrome closes): open tabs and site results.
 * Both are closed to web pages and content scripts (see background.ts).
 */
import type { PageResult } from '../../../src/server/pageSignals.ts';
import type { GuardAccount, SiteLevel, SiteScan } from '../../../src/shared/browserGuard.ts';
import type { Outcome } from './checks.ts';
import type { KnownBrand } from './shared.ts';

export interface Settings {
  /** Send the name of each website visited to ChekueIT for a quick check. Off until the person chooses. */
  siteChecks: boolean;
  /** Read every page for warning signs, on this device. Needs Chrome's permission as well. */
  pageChecks: boolean;
  /** Warn beside a link before it is opened. Needs Chrome's permission as well. */
  linkHover: boolean;
  /** Look at the name and origin of downloads. Needs Chrome's permission as well. */
  downloadChecks: boolean;
  /** Pause before a website whose name imitates a known one. */
  askLookalikes: boolean;
  phishingWarnings: boolean;
  redirectWarnings: boolean;
  notifications: boolean;
  contextMenu: boolean;
  /** Websites where Browser Guard does nothing. */
  pausedSites: string[];
}
export const DEFAULT_SETTINGS: Settings = { siteChecks: false, pageChecks: false, linkHover: false, downloadChecks: false, askLookalikes: false, phishingWarnings: true, redirectWarnings: true, notifications: false, contextMenu: true, pausedSites: [] };

export interface Snapshot {
  data: GuardAccount;
  at: number;
}
export interface Blocklist {
  fetchedAt: number;
  hashes: string[];
  brands: KnownBrand[];
}
/** A warning shown on this device. Never sent anywhere. */
export interface GuardEvent {
  at: number;
  host: string;
  kind: 'stopped' | 'paused' | 'warned' | 'opened_anyway' | 'download_stopped' | 'download_held' | 'download_kept';
  reason: string;
}
export interface LocalState {
  auth: { token: string };
  snapshot: Snapshot;
  settings: Settings;
  /** When the person read what is checked and chose. */
  consentAt: number;
  blocklist: Blocklist;
  events: GuardEvent[];
}

export type ViewLevel = SiteLevel | 'checking' | 'unchecked' | 'paused' | 'not_web' | 'off';
export interface SiteView {
  host: string;
  level: ViewLevel;
  reasons: string[];
  scan?: SiteScan;
  /** The website the person was on or opened before being sent here. */
  redirectedFrom?: string;
  /** Confirmed by ChekueIT moderators: stays blocked, whatever the settings say. */
  confirmed?: true;
  /** Why a check could not be done. */
  problem?: string;
}
export interface TabState {
  url: string;
  view: SiteView;
  /** Last page in this tab without a danger warning. */
  safeUrl: string | null;
  /** The warning page is shown instead of the website. */
  stopped?: true;
}
/** A QR code found on a page, read on this device. */
export interface PageQr {
  payload: string;
  /** Where it leads, when it is a link. */
  host: string | null;
  confirmed: boolean;
  reason: string | null;
}
/** What reading the page in a tab showed. In memory only, and gone when the tab moves on. */
export interface PageState {
  url: string;
  at: number;
  /** private: mail and chat are never read. cannot: Chrome closes this page to extensions. */
  status: 'read' | 'needs_access' | 'private' | 'cannot';
  result?: PageResult;
  qr?: PageQr[];
  unreadPictures?: number;
}
export type Task = { id: number } & (
  | { kind: 'verify'; url: string }
  | { kind: 'sentry'; text: string }
  | { kind: 'qr' }
  | { kind: 'open'; tab: 'overview' | 'sentry' | 'activity' | 'settings' | 'account' }
);
/** A link being checked on its own page (check.html#<id>). Kept in memory, so opening the page again does not use another check. */
export interface CheckJob {
  text: string;
  at: number;
  startedAt?: number;
  outcome?: Outcome;
  error?: string;
}
export interface Link {
  userCode: string;
  pollSecret: string;
  verifyUrl: string;
  expiresAt: number;
  error?: string;
}

export async function local<K extends keyof LocalState>(...keys: K[]): Promise<Partial<Pick<LocalState, K>>> {
  return (await chrome.storage.local.get(keys)) as Partial<Pick<LocalState, K>>;
}
export const saveLocal = (v: Partial<LocalState>) => chrome.storage.local.set(v);
export async function session<T>(key: string): Promise<T | undefined> {
  return (await chrome.storage.session.get(key))[key] as T | undefined;
}
export const saveSession = (key: string, v: unknown) => chrome.storage.session.set({ [key]: v });

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await local('settings')).settings };
}
export async function patchSettings(patch: Partial<Settings>): Promise<void> {
  await saveLocal({ settings: { ...(await getSettings()), ...patch } });
}

/** Without an answer from the server for this long, protection stops until it can be confirmed again. */
export const OFFLINE_MS = 24 * 60 * 60_000;
/** basic: every account. active: full protection, from a paid plan or an administrator role. */
export type Access = 'disconnected' | 'basic' | 'active' | 'unconfirmed';
export const isOn = (a: Access) => a === 'basic' || a === 'active';
/**
 * What to show. This is only the display: the server decides again on every
 * request, so editing these values unlocks nothing.
 */
export function accessOf(auth: { token: string } | undefined, snapshot: Snapshot | undefined, now = Date.now()): Access {
  if (!auth) return 'disconnected';
  if (!snapshot || Math.abs(now - snapshot.at) > OFFLINE_MS) return 'unconfirmed';
  return snapshot.data.access.allowed ? 'active' : 'basic';
}

/** One at a time: two warnings in the same moment must not overwrite each other. */
let adding: Promise<void> = Promise.resolve();
export function addEvent(e: GuardEvent): Promise<void> {
  const mine = adding.then(() => store(e));
  adding = mine.catch(() => undefined);
  return mine;
}
async function store(e: GuardEvent): Promise<void> {
  const { events = [] } = await local('events');
  const last = events[0];
  if (last && last.host === e.host && last.kind === e.kind && e.at - last.at < 60_000) return;
  await saveLocal({ events: [e, ...events].slice(0, 300) });
}
