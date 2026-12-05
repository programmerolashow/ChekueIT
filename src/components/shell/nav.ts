import type { UserRole } from '../../types/security';
import type { NavPage } from '../DashboardView';
import {
  Building2,
  ClipboardList,
  FileCheck2,
  FileText,
  Globe,
  LayoutDashboard,
  Plug,
  QrCode,
  ScrollText,
  Settings,
  Shield,
  type IconComponent,
} from '../ui/icons';

export interface NavItem {
  id: NavPage;
  label: string;
  /** Short label for tight spaces (bottom bar, breadcrumbs on phones). */
  short: string;
  description: string;
  Icon: IconComponent;
  adminOnly?: boolean;
}

export const NAV: Record<NavPage, NavItem> = {
  dashboard: { id: 'dashboard', label: 'Overview', short: 'Home', description: 'Activity, risk mix and quick scan', Icon: LayoutDashboard },
  documents: { id: 'documents', label: 'Documents', short: 'Documents', description: 'Authenticate PDFs and images', Icon: FileCheck2 },
  qr: { id: 'qr', label: 'QR codes', short: 'QR', description: 'Camera, image, PDF or raw payload', Icon: QrCode },
  url: { id: 'url', label: 'Links', short: 'Links', description: 'Phishing and destination forensics', Icon: Globe },
  history: { id: 'history', label: 'History', short: 'History', description: 'Search, filter and export past checks', Icon: ClipboardList },
  reports: { id: 'reports', label: 'Report viewer', short: 'Report', description: 'Full forensic detail for one check', Icon: FileText },
  organization: { id: 'organization', label: 'Organization', short: 'Org', description: 'Hash registry and bulk link queue', Icon: Building2 },
  integrations: { id: 'integrations', label: 'Developers', short: 'API', description: 'API keys, usage, webhooks and playground', Icon: Plug },
  audit: { id: 'audit', label: 'Audit log', short: 'Audit', description: 'Platform-wide security events', Icon: ScrollText, adminOnly: true },
  admin: { id: 'admin', label: 'Administration', short: 'Admin', description: 'Users, organisations, settings and roles', Icon: Shield, adminOnly: true },
  settings: { id: 'settings', label: 'Settings', short: 'Settings', description: 'Profile, theme and retention', Icon: Settings },
};

export const NAV_GROUPS: Array<{ label: string | null; items: NavPage[] }> = [
  { label: null, items: ['dashboard'] },
  { label: 'Verify', items: ['documents', 'qr', 'url'] },
  { label: 'Records', items: ['history', 'reports'] },
  { label: 'Workspace', items: ['organization', 'integrations', 'audit'] },
  { label: 'Platform', items: ['admin'] },
];

export const SCAN_PAGES: NavPage[] = ['documents', 'qr', 'url'];

export function canSee(item: NavItem, role: UserRole): boolean {
  return !item.adminOnly || role === 'admin';
}

export const ROLE_LABEL: Record<UserRole, string> = {
  guest: 'Guest',
  user: 'Personal',
  business: 'Business',
  admin: 'Administrator',
};
