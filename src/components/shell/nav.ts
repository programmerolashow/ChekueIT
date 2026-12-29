import type { UserRole } from '../../types/security';
import type { NavPage } from '../DashboardView';
import {
  Agreement,
  Building2,
  ClipboardList,
  FileCheck2,
  FileText,
  Globe,
  LayoutDashboard,
  MessageSquarePlus,
  Plug,
  QrCode,
  ScrollText,
  Settings,
  Shield,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  type IconComponent,
  ShieldCheck,
} from '../ui/icons';

export interface NavItem {
  id: NavPage;
  label: string;
  /** Short label for tight spaces (bottom bar, breadcrumbs on phones). */
  short: string;
  description: string;
  Icon: IconComponent;
  /** Account feature needed to see and open the page (server-computed, see entitlements.ts). */
  requires?: Feature;
}

export type Feature = 'verify' | 'history' | 'developer' | 'organization' | 'admin';

export const NAV: Record<NavPage, NavItem> = {
  dashboard: { id: 'dashboard', label: 'Overview', short: 'Home', description: 'Activity, risk mix and quick scan', Icon: LayoutDashboard },
  documents: { id: 'documents', label: 'Check a document', short: 'Document', description: 'Certificates, IDs, letters and receipts', Icon: FileCheck2 },
  qr: { id: 'qr', label: 'Scan a QR code', short: 'QR', description: 'Camera, photo or PDF', Icon: QrCode },
  url: { id: 'url', label: 'Check a link', short: 'Link', description: 'Links from SMS, email or WhatsApp', Icon: Globe },
  identity: { id: 'identity', label: 'Check an identity', short: 'Identity', description: 'Is this website, email or sender who they claim to be?', Icon: UserCheck },
  community: { id: 'community', label: 'Community reports', short: 'Community', description: 'Report scams and see what others report', Icon: Users },
  extension: { id: 'extension', label: 'Browser Guard', short: 'Guard', description: 'Chrome extension for paid plans: warnings, checks and Sentry', Icon: ShieldCheck },
  security: { id: 'security', label: 'Network & devices', short: 'Security', description: 'Wi-Fi, device, DNS, app privacy and Bluetooth', Icon: Wifi, requires: 'verify' },
  agreements: { id: 'agreements', label: 'Agreements', short: 'Agreement', description: 'Terms, privacy policies and contracts in plain English', Icon: Agreement, requires: 'verify' },
  history: { id: 'history', label: 'History', short: 'History', description: 'Your past checks', Icon: ClipboardList },
  reports: { id: 'reports', label: 'Results', short: 'Result', description: 'Full details of one check', Icon: FileText },
  organization: { id: 'organization', label: 'Organization', short: 'Org', description: 'Team, issued documents and shared checks', Icon: Building2, requires: 'organization' },
  integrations: { id: 'integrations', label: 'Developers', short: 'API', description: 'API keys, usage, webhooks and playground', Icon: Plug, requires: 'developer' },
  audit: { id: 'audit', label: 'Audit log', short: 'Audit', description: 'Platform-wide security events', Icon: ScrollText, requires: 'admin' },
  admin: { id: 'admin', label: 'Administration', short: 'Admin', description: 'Users, organisations, settings and roles', Icon: Shield, requires: 'admin' },
  billing: { id: 'billing', label: 'Subscription & billing', short: 'Billing', description: 'Your plan, usage, payments and invoices', Icon: Wallet, requires: 'verify' },
  support: { id: 'support', label: 'Support', short: 'Support', description: 'Send a complaint and talk to our support team', Icon: MessageSquarePlus },
  settings: { id: 'settings', label: 'Settings', short: 'Settings', description: 'Profile, theme and retention', Icon: Settings },
};

export const NAV_GROUPS: Array<{ label: string | null; items: NavPage[] }> = [
  { label: null, items: ['dashboard'] },
  { label: 'Verify', items: ['documents', 'qr', 'url', 'identity'] },
  { label: 'Protect', items: ['security'] },
  { label: 'Understand', items: ['agreements'] },
  { label: 'Community', items: ['community', 'extension'] },
  { label: 'Records', items: ['history', 'reports'] },
  { label: 'Workspace', items: ['organization', 'integrations', 'audit'] },
  { label: 'Platform', items: ['admin'] },
  { label: 'Account', items: ['billing', 'support'] },
];

/** The mobile "Verify" sheet. */
export const SCAN_PAGES: NavPage[] = ['documents', 'qr', 'url', 'identity', 'security'];
/** Pages reached from the mobile "Verify" sheet, under "Understand". */
export const UNDERSTAND_PAGES: NavPage[] = ['agreements'];
/** The mobile "More" sheet. Every page must be here, in the "Verify" sheet or on the tab bar, or phones cannot reach it. */
export const MORE_GROUPS: Array<{ label: string; items: NavPage[] }> = [
  { label: 'Community and protection', items: ['community', 'extension'] },
  { label: 'Records', items: ['reports'] },
  { label: 'Workspace', items: ['organization', 'integrations', 'audit'] },
  { label: 'Account', items: ['billing', 'support', 'settings'] },
];

/** Navigation visibility only; the Worker enforces the same features on every route. */
export function canSee(item: NavItem, features: readonly string[]): boolean {
  return !item.requires || features.includes(item.requires);
}

export const ROLE_LABEL: Record<UserRole, string> = {
  user: 'Personal',
  business: 'Business',
  admin: 'Administrator',
};
