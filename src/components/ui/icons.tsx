/**
 * Icon adapter: Solar icons (480 Design) behind stable, semantic names.
 *
 * Every icon renders Solar "Outline" by default and Solar "Bold" when
 * `weight="bold"` (design rule: Bold = active, Outline = inactive).
 * Names intentionally mirror the previous lucide-react names so call sites only
 * change their import path. Size with Tailwind (`className="size-4"`); colour
 * follows `currentColor`.
 */
import type { ComponentType, SVGProps } from 'react';
import * as Bold from '@solar-icons/react/bold';
import * as Outline from '@solar-icons/react/outline';

type SolarComponent = ComponentType<SVGProps<SVGSVGElement>>;
export type IconWeight = 'outline' | 'bold';
export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & { weight?: IconWeight };
export type IconComponent = ComponentType<IconProps>;

/** Each icon is named in the code (Outline.X), never looked up by a text: a lookup keeps all 2,400 icons in the first download. */
function icon(outline: unknown, bold: unknown, displayName: string): IconComponent {
  const OutlineIcon = outline as SolarComponent;
  const BoldIcon = bold as SolarComponent;
  const Component = ({ weight = 'outline', ...props }: IconProps) => {
    const Svg = weight === 'bold' ? BoldIcon : OutlineIcon;
    return <Svg aria-hidden={props['aria-label'] ? undefined : true} {...props} />;
  };
  Component.displayName = displayName;
  return Component;
}

/** Solar has no spinner glyph; a neutral ring keeps loading states consistent. */
export function Loader2({ className = '', weight: _weight, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={`animate-spin ${className}`} {...props}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

// Navigation
export const LayoutDashboard = icon(Outline.WidgetIcon, Bold.WidgetIcon, 'LayoutDashboard');
export const FileCheck2 = icon(Outline.FileCheckIcon, Bold.FileCheckIcon, 'FileCheck2');
export const QrCode = icon(Outline.QrCodeIcon, Bold.QrCodeIcon, 'QrCode');
export const Globe = icon(Outline.GlobalIcon, Bold.GlobalIcon, 'Globe');
export const ClipboardList = icon(Outline.HistoryIcon, Bold.HistoryIcon, 'ClipboardList');
export const FileText = icon(Outline.DocumentTextIcon, Bold.DocumentTextIcon, 'FileText');
export const Building2 = icon(Outline.BuildingsIcon, Bold.BuildingsIcon, 'Building2');
export const Plug = icon(Outline.PlugCircleIcon, Bold.PlugCircleIcon, 'Plug');
export const ScrollText = icon(Outline.ClipboardCheckIcon, Bold.ClipboardCheckIcon, 'ScrollText');
export const Settings = icon(Outline.SettingsIcon, Bold.SettingsIcon, 'Settings');
export const Scan = icon(Outline.ScannerIcon, Bold.ScannerIcon, 'Scan');
export const MoreHorizontal = icon(Outline.MenuDotsIcon, Bold.MenuDotsIcon, 'MoreHorizontal');
export const Menu = icon(Outline.HamburgerMenuIcon, Bold.HamburgerMenuIcon, 'Menu');
export const Command = icon(Outline.CommandIcon, Bold.CommandIcon, 'Command');
export const Bell = icon(Outline.BellIcon, Bold.BellIcon, 'Bell');

// Status & security
export const AlertCircle = icon(Outline.DangerCircleIcon, Bold.DangerCircleIcon, 'AlertCircle');
export const AlertOctagon = icon(Outline.ShieldWarningIcon, Bold.ShieldWarningIcon, 'AlertOctagon');
export const AlertTriangle = icon(Outline.DangerTriangleIcon, Bold.DangerTriangleIcon, 'AlertTriangle');
export const CheckCircle2 = icon(Outline.CheckCircleIcon, Bold.CheckCircleIcon, 'CheckCircle2');
export const HelpCircle = icon(Outline.QuestionCircleIcon, Bold.QuestionCircleIcon, 'HelpCircle');
export const XCircle = icon(Outline.CloseCircleIcon, Bold.CloseCircleIcon, 'XCircle');
export const Shield = icon(Outline.ShieldIcon, Bold.ShieldIcon, 'Shield');
export const ShieldAlert = icon(Outline.ShieldWarningIcon, Bold.ShieldWarningIcon, 'ShieldAlert');
export const ShieldCheck = icon(Outline.ShieldCheckIcon, Bold.ShieldCheckIcon, 'ShieldCheck');
export const Lock = icon(Outline.LockKeyholeMinimalisticIcon, Bold.LockKeyholeMinimalisticIcon, 'Lock');
export const KeyRound = icon(Outline.KeyMinimalisticIcon, Bold.KeyMinimalisticIcon, 'KeyRound');
export const UserCheck = icon(Outline.UserCheckRoundedIcon, Bold.UserCheckRoundedIcon, 'UserCheck');
export const Users = icon(Outline.UsersGroupRoundedIcon, Bold.UsersGroupRoundedIcon, 'Users');

// Actions
export const ArrowRight = icon(Outline.ArrowRightIcon, Bold.ArrowRightIcon, 'ArrowRight');
export const ArrowUp = icon(Outline.ArrowUpIcon, Bold.ArrowUpIcon, 'ArrowUp');
export const ArrowDown = icon(Outline.ArrowDownIcon, Bold.ArrowDownIcon, 'ArrowDown');
export const ArrowUpDown = icon(Outline.SortVerticalIcon, Bold.SortVerticalIcon, 'ArrowUpDown');
export const ArrowLeft = icon(Outline.ArrowLeftIcon, Bold.ArrowLeftIcon, 'ArrowLeft');
export const ArrowUpRight = icon(Outline.ArrowRightUpIcon, Bold.ArrowRightUpIcon, 'ArrowUpRight');
export const ChevronRight = icon(Outline.AltArrowRightIcon, Bold.AltArrowRightIcon, 'ChevronRight');
export const ChevronDown = icon(Outline.AltArrowDownIcon, Bold.AltArrowDownIcon, 'ChevronDown');
export const Check = icon(Outline.CheckCircleIcon, Bold.CheckCircleIcon, 'Check');
export const Copy = icon(Outline.CopyIcon, Bold.CopyIcon, 'Copy');
export const Download = icon(Outline.DownloadMinimalisticIcon, Bold.DownloadMinimalisticIcon, 'Download');
export const Upload = icon(Outline.UploadMinimalisticIcon, Bold.UploadMinimalisticIcon, 'Upload');
export const FileUp = icon(Outline.FileSendIcon, Bold.FileSendIcon, 'FileUp');
export const FileSearch = icon(Outline.MagnifierIcon, Bold.MagnifierIcon, 'FileSearch');
export const Search = icon(Outline.MagnifierIcon, Bold.MagnifierIcon, 'Search');
export const Plus = icon(Outline.AddCircleIcon, Bold.AddCircleIcon, 'Plus');
export const Trash2 = icon(Outline.TrashBinMinimalisticIcon, Bold.TrashBinMinimalisticIcon, 'Trash2');
export const X = icon(Outline.CloseCircleIcon, Bold.CloseCircleIcon, 'X');
export const Send = icon(Outline.SendSquareIcon, Bold.SendSquareIcon, 'Send');
export const Share2 = icon(Outline.ShareIcon, Bold.ShareIcon, 'Share2');
export const Printer = icon(Outline.PrinterMinimalisticIcon, Bold.PrinterMinimalisticIcon, 'Printer');
export const Archive = icon(Outline.ArchiveDownMinimalisticIcon, Bold.ArchiveDownMinimalisticIcon, 'Archive');
export const RefreshCw = icon(Outline.RefreshIcon, Bold.RefreshIcon, 'RefreshCw');
export const Filter = icon(Outline.FilterIcon, Bold.FilterIcon, 'Filter');
export const LogIn = icon(Outline.LoginIcon, Bold.LoginIcon, 'LogIn');
export const LogOut = icon(Outline.LogoutIcon, Bold.LogoutIcon, 'LogOut');

// Objects
export const Wifi = icon(Outline.WiFiRouterMinimalisticIcon, Bold.WiFiRouterMinimalisticIcon, 'Wifi');
export const Smartphone = icon(Outline.SmartphoneIcon, Bold.SmartphoneIcon, 'Smartphone');
export const Camera = icon(Outline.CameraIcon, Bold.CameraIcon, 'Camera');
export const CameraOff = icon(Outline.CameraMinimalisticIcon, Bold.CameraMinimalisticIcon, 'CameraOff');
export const Link2 = icon(Outline.LinkMinimalistic2Icon, Bold.LinkMinimalistic2Icon, 'Link2');
export const History = icon(Outline.HistoryIcon, Bold.HistoryIcon, 'History');
export const Layers = icon(Outline.LayersMinimalisticIcon, Bold.LayersMinimalisticIcon, 'Layers');
export const Star = icon(Outline.StarIcon, Bold.StarIcon, 'Star');
export const Lightbulb = icon(Outline.LightbulbIcon, Bold.LightbulbIcon, 'Lightbulb');
export const Bug = icon(Outline.BugIcon, Bold.BugIcon, 'Bug');
export const Terminal = icon(Outline.CodeIcon, Bold.CodeIcon, 'Terminal');
export const MessageSquarePlus = icon(Outline.ChatRoundLineIcon, Bold.ChatRoundLineIcon, 'MessageSquarePlus');
export const Moon = icon(Outline.MoonIcon, Bold.MoonIcon, 'Moon');
export const Sun = icon(Outline.Sun2Icon, Bold.Sun2Icon, 'Sun');
export const Monitor = icon(Outline.MonitorIcon, Bold.MonitorIcon, 'Monitor');
export const Image = icon(Outline.GalleryIcon, Bold.GalleryIcon, 'Image');
export const Keyboard = icon(Outline.KeyboardIcon, Bold.KeyboardIcon, 'Keyboard');
export const Calendar = icon(Outline.CalendarMinimalisticIcon, Bold.CalendarMinimalisticIcon, 'Calendar');
export const Database = icon(Outline.DatabaseIcon, Bold.DatabaseIcon, 'Database');
export const Chart = icon(Outline.ChartSquareIcon, Bold.ChartSquareIcon, 'Chart');
export const Paste = icon(Outline.ClipboardPasteIcon, Bold.ClipboardPasteIcon, 'Paste');
export const Flashlight = icon(Outline.FlashlightIcon, Bold.FlashlightIcon, 'Flashlight');
export const FlashlightOn = icon(Outline.FlashlightOnIcon, Bold.FlashlightOnIcon, 'FlashlightOn');
export const TextField = icon(Outline.TextFieldIcon, Bold.TextFieldIcon, 'TextField');
export const Documents = icon(Outline.DocumentsIcon, Bold.DocumentsIcon, 'Documents');
export const Diploma = icon(Outline.DiplomaIcon, Bold.DiplomaIcon, 'Diploma');
export const Wallet = icon(Outline.WalletIcon, Bold.WalletIcon, 'Wallet');
export const Agreement = icon(Outline.ClipboardTextIcon, Bold.ClipboardTextIcon, 'Agreement');
export const Scale = icon(Outline.ScaleIcon, Bold.ScaleIcon, 'Scale');
export const Handshake = icon(Outline.HandShakeIcon, Bold.HandShakeIcon, 'Handshake');
export const QuestionSquare = icon(Outline.QuestionSquareIcon, Bold.QuestionSquareIcon, 'QuestionSquare');
export const InfoCircle = icon(Outline.InfoCircleIcon, Bold.InfoCircleIcon, 'InfoCircle');
export const Checklist = icon(Outline.ChecklistMinimalisticIcon, Bold.ChecklistMinimalisticIcon, 'Checklist');
