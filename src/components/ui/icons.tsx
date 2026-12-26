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

/** `turns`: points along the reading direction, so it is mirrored in right-to-left languages. */
function icon(name: keyof typeof Outline & keyof typeof Bold, displayName: string, turns = false): IconComponent {
  const OutlineIcon = Outline[name] as unknown as SolarComponent;
  const BoldIcon = Bold[name] as unknown as SolarComponent;
  const Component = ({ weight = 'outline', ...props }: IconProps) => {
    const Svg = weight === 'bold' ? BoldIcon : OutlineIcon;
    return <Svg aria-hidden={props['aria-label'] ? undefined : true} {...props} className={turns ? `rtl:-scale-x-100 ${props.className ?? ''}` : props.className} />;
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
export const LayoutDashboard = icon('WidgetIcon', 'LayoutDashboard');
export const FileCheck2 = icon('FileCheckIcon', 'FileCheck2');
export const QrCode = icon('QrCodeIcon', 'QrCode');
export const Globe = icon('GlobalIcon', 'Globe');
export const ClipboardList = icon('HistoryIcon', 'ClipboardList');
export const FileText = icon('DocumentTextIcon', 'FileText');
export const Building2 = icon('BuildingsIcon', 'Building2');
export const Plug = icon('PlugCircleIcon', 'Plug');
export const ScrollText = icon('ClipboardCheckIcon', 'ScrollText');
export const Settings = icon('SettingsIcon', 'Settings');
export const Scan = icon('ScannerIcon', 'Scan');
export const MoreHorizontal = icon('MenuDotsIcon', 'MoreHorizontal');
export const Menu = icon('HamburgerMenuIcon', 'Menu');
export const Command = icon('CommandIcon', 'Command');
export const Bell = icon('BellIcon', 'Bell');

// Status & security
export const AlertCircle = icon('DangerCircleIcon', 'AlertCircle');
export const AlertOctagon = icon('ShieldWarningIcon', 'AlertOctagon');
export const AlertTriangle = icon('DangerTriangleIcon', 'AlertTriangle');
export const CheckCircle2 = icon('CheckCircleIcon', 'CheckCircle2');
export const HelpCircle = icon('QuestionCircleIcon', 'HelpCircle');
export const XCircle = icon('CloseCircleIcon', 'XCircle');
export const Shield = icon('ShieldIcon', 'Shield');
export const ShieldAlert = icon('ShieldWarningIcon', 'ShieldAlert');
export const ShieldCheck = icon('ShieldCheckIcon', 'ShieldCheck');
export const Lock = icon('LockKeyholeMinimalisticIcon', 'Lock');
export const KeyRound = icon('KeyMinimalisticIcon', 'KeyRound');
export const UserCheck = icon('UserCheckRoundedIcon', 'UserCheck');
export const Users = icon('UsersGroupRoundedIcon', 'Users');

// Actions
export const ArrowRight = icon('ArrowRightIcon', 'ArrowRight', true);
export const ArrowUp = icon('ArrowUpIcon', 'ArrowUp');
export const ArrowDown = icon('ArrowDownIcon', 'ArrowDown');
export const ArrowUpDown = icon('SortVerticalIcon', 'ArrowUpDown');
export const ArrowLeft = icon('ArrowLeftIcon', 'ArrowLeft', true);
export const ArrowUpRight = icon('ArrowRightUpIcon', 'ArrowUpRight', true);
export const ChevronRight = icon('AltArrowRightIcon', 'ChevronRight', true);
export const ChevronDown = icon('AltArrowDownIcon', 'ChevronDown');
export const Check = icon('CheckCircleIcon', 'Check');
export const Copy = icon('CopyIcon', 'Copy');
export const Download = icon('DownloadMinimalisticIcon', 'Download');
export const Upload = icon('UploadMinimalisticIcon', 'Upload');
export const FileUp = icon('FileSendIcon', 'FileUp');
export const FileSearch = icon('MagnifierIcon', 'FileSearch');
export const Search = icon('MagnifierIcon', 'Search');
export const Plus = icon('AddCircleIcon', 'Plus');
export const Trash2 = icon('TrashBinMinimalisticIcon', 'Trash2');
export const X = icon('CloseCircleIcon', 'X');
export const Send = icon('SendSquareIcon', 'Send');
export const Share2 = icon('ShareIcon', 'Share2');
export const Printer = icon('PrinterMinimalisticIcon', 'Printer');
export const Archive = icon('ArchiveDownMinimalisticIcon', 'Archive');
export const RefreshCw = icon('RefreshIcon', 'RefreshCw');
export const Filter = icon('FilterIcon', 'Filter');
export const LogIn = icon('LoginIcon', 'LogIn');
export const LogOut = icon('LogoutIcon', 'LogOut');

// Objects
export const Wifi = icon('WiFiRouterMinimalisticIcon', 'Wifi');
export const Smartphone = icon('SmartphoneIcon', 'Smartphone');
export const Camera = icon('CameraIcon', 'Camera');
export const CameraOff = icon('CameraMinimalisticIcon', 'CameraOff');
export const Link2 = icon('LinkMinimalistic2Icon', 'Link2');
export const History = icon('HistoryIcon', 'History');
export const Layers = icon('LayersMinimalisticIcon', 'Layers');
export const Star = icon('StarIcon', 'Star');
export const Lightbulb = icon('LightbulbIcon', 'Lightbulb');
export const Bug = icon('BugIcon', 'Bug');
export const Terminal = icon('CodeIcon', 'Terminal');
export const MessageSquarePlus = icon('ChatRoundLineIcon', 'MessageSquarePlus');
export const Moon = icon('MoonIcon', 'Moon');
export const Sun = icon('Sun2Icon', 'Sun');
export const Monitor = icon('MonitorIcon', 'Monitor');
export const Image = icon('GalleryIcon', 'Image');
export const Keyboard = icon('KeyboardIcon', 'Keyboard');
export const Calendar = icon('CalendarMinimalisticIcon', 'Calendar');
export const Database = icon('DatabaseIcon', 'Database');
export const Chart = icon('ChartSquareIcon', 'Chart');
export const Paste = icon('ClipboardPasteIcon', 'Paste');
export const Flashlight = icon('FlashlightIcon', 'Flashlight');
export const FlashlightOn = icon('FlashlightOnIcon', 'FlashlightOn');
export const TextField = icon('TextFieldIcon', 'TextField');
export const Documents = icon('DocumentsIcon', 'Documents');
export const Diploma = icon('DiplomaIcon', 'Diploma');
export const Wallet = icon('WalletIcon', 'Wallet');
export const Agreement = icon('ClipboardTextIcon', 'Agreement');
export const Scale = icon('ScaleIcon', 'Scale');
export const Handshake = icon('HandShakeIcon', 'Handshake');
export const QuestionSquare = icon('QuestionSquareIcon', 'QuestionSquare');
export const InfoCircle = icon('InfoCircleIcon', 'InfoCircle');
export const Checklist = icon('ChecklistMinimalisticIcon', 'Checklist');
