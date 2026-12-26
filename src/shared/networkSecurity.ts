/**
 * Network & device security: questions, answers and report shapes shared by the
 * browser and the Worker. A web page cannot read the Wi-Fi name, its encryption,
 * other devices or phone settings, so those come from the person, and every
 * finding says where it came from.
 */

/** The self-checks answered question by question (securityChecklists.ts). */
export type ChecklistKind = 'device_exposure' | 'dns' | 'privacy' | 'bluetooth';
export type AssessmentKind = 'wifi' | ChecklistKind;
export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical' | 'inconclusive';
/** user: the person told us. measured: seen by ChekueIT. comparison: worked out from names or addresses. */
export type EvidenceSource = 'user' | 'measured' | 'comparison';

export interface SecurityFinding {
  title: string;
  detail: string;
  severity: 'positive' | 'info' | 'warning' | 'danger';
  source: EvidenceSource;
  /** 0-100. How much this alone adds to the risk. */
  weight: number;
}

export interface SecurityAssessment {
  id: string;
  kind: AssessmentKind;
  subject: string;
  level: RiskLevel;
  score: number | null;
  summary: string;
  findings: SecurityFinding[];
  /** What was not checked, or could not be. Never counted as a problem. */
  gaps: string[];
  actions: string[];
  limits: string[];
  createdAtIso: string;
}

/** The same check compared with the one before it: same kind, and same network or device. */
export interface AssessmentChange {
  previousAtIso: string;
  previousScore: number | null;
  /** Warnings that are new, and earlier ones that did not come up this time. */
  added: string[];
  gone: string[];
}

export type SecuritySummary = Pick<SecurityAssessment, 'id' | 'kind' | 'subject' | 'level' | 'score' | 'createdAtIso'>;

type Options = ReadonlyArray<readonly [value: string, label: string]>;

export const PLACES = [
  ['home', 'Home'], ['work', 'Work or office'], ['restaurant', 'Restaurant or café'], ['hotel', 'Hotel'], ['airport', 'Airport'],
  ['school', 'School or university'], ['mall', 'Shopping centre'], ['library', 'Library'], ['transport', 'Bus, train or station'], ['other', 'Another public place'],
] as const satisfies Options;
export const WIFI_SECURITY = [
  ['unknown', 'I don’t know'], ['open', 'Open: no password to join'], ['protected', 'Has a password, type unknown'], ['wpa3', 'WPA3'], ['wpa2', 'WPA2'],
  ['wpa', 'WPA (the old version)'], ['wep', 'WEP'], ['owe', 'Enhanced Open (OWE)'],
] as const satisfies Options;
export const YES_NO = [['unsure', 'Not sure'], ['yes', 'Yes'], ['no', 'No']] as const satisfies Options;
export const SIMILAR_NAMES = [
  ['unsure', 'I haven’t looked'], ['none', 'No'], ['same_lock', 'Yes, and they look the same in the list'], ['mixed_lock', 'Yes, but one has a lock and another doesn’t'],
] as const satisfies Options;
export const PORTAL_REQUESTS = [
  ['terms', 'Accept terms or enter a voucher'], ['contact', 'My name, phone number or email'], ['password', 'My email or social media password'],
  ['card', 'Card details'], ['codes', 'OTP, PIN, BVN or NIN'], ['install', 'Install an app, profile or certificate'],
] as const satisfies Options;

type Value<T extends Options> = T[number][0];
export type YesNo = Value<typeof YES_NO>;
export interface WifiInput {
  ssid: string;
  place: Value<typeof PLACES>;
  security: Value<typeof WIFI_SECURITY>;
  /** Did staff or an official sign give this exact name? */
  nameConfirmed: YesNo;
  /** The name staff or the sign gave, if any. */
  officialName: string;
  similarNames: Value<typeof SIMILAR_NAMES>;
  portalRequests: Array<Value<typeof PORTAL_REQUESTS>>;
  /** Address of the Wi-Fi sign-in page. */
  portalUrl: string;
  /** Did the browser or phone show a certificate or "not secure" warning? */
  certificateWarning: YesNo;
  /** The person is using this network right now. */
  connectedNow: boolean;
  /** navigator.connection.type, where the browser gives it. */
  connectionType: string;
}

export const PLATFORMS = [['android', 'Android phone or tablet'], ['ios', 'iPhone or iPad'], ['windows', 'Windows computer'], ['mac', 'Mac']] as const satisfies Options;
export type Platform = Value<typeof PLATFORMS>;

export interface DeviceQuestion {
  id: string;
  question: string;
  /** Answer that means less exposure. */
  good: 'yes' | 'no';
  weight: number;
  /** Shown when the answer is the risky one. */
  risk: string;
  /** Where to change it, per platform. A question applies only to the platforms listed. */
  how: Partial<Record<Platform, string>>;
}

export const DEVICE_QUESTIONS: DeviceQuestion[] = [
  {
    id: 'sharing', question: 'Can people nearby or on the same network send you files or open your shared folders?', good: 'no', weight: 35,
    risk: 'Others on the same network may be able to see or reach what you share.',
    how: {
      android: 'Settings, search for Quick Share, and set who can share with you to Your devices or Contacts.',
      ios: 'Settings, General, AirDrop, then Contacts Only or Receiving Off.',
      windows: 'Settings, Network & internet, Advanced network settings, Advanced sharing settings: turn off file and printer sharing for public networks.',
      mac: 'System Settings, General, Sharing: turn off File Sharing. In AirDrop, allow contacts only.',
    },
  },
  {
    id: 'firewall', question: 'Is the firewall turned on?', good: 'yes', weight: 40,
    risk: 'Without a firewall, services on the computer can be reached by others on the network.',
    how: { windows: 'Windows Security, Firewall & network protection: every network type should say it is on.', mac: 'System Settings, Network, Firewall: turn it on.' },
  },
  {
    id: 'public_profile', question: 'Is this Wi-Fi set as a public network?', good: 'yes', weight: 25,
    risk: 'A private network setting lets other devices discover this computer.',
    how: { windows: 'Settings, Network & internet, Wi-Fi, your network’s properties: choose Public network.' },
  },
  {
    id: 'remote', question: 'Is remote access turned on (Remote Desktop, screen sharing or USB/wireless debugging)?', good: 'no', weight: 40,
    risk: 'Remote access gives others on the network something to try to break into.',
    how: {
      android: 'Settings, System, Developer options: turn off USB debugging and Wireless debugging. If you don’t see Developer options, they are off.',
      windows: 'Settings, System, Remote Desktop: off.',
      mac: 'System Settings, General, Sharing: turn off Screen Sharing, Remote Login and Remote Management.',
    },
  },
  {
    id: 'auto_join', question: 'Does it join open or public Wi-Fi by itself?', good: 'no', weight: 20,
    risk: 'It could connect to a fake hotspot that copies a name you used before.',
    how: {
      android: 'Settings, Network & internet, Internet, the network: turn off Auto-connect. Forget public networks you no longer use.',
      ios: 'Settings, Wi-Fi: set Auto-Join Hotspot to Never, and turn off Auto-Join for public networks.',
      windows: 'Settings, Network & internet, Wi-Fi, Manage known networks: turn off Connect automatically for public ones.',
      mac: 'System Settings, Wi-Fi, Advanced: turn off Auto-Join for public networks.',
    },
  },
  {
    id: 'updates', question: 'Are the latest system updates installed?', good: 'yes', weight: 30,
    risk: 'Updates close known holes that attackers on a shared network can use.',
    how: {
      android: 'Settings, System, Software updates.', ios: 'Settings, General, Software Update.',
      windows: 'Settings, Windows Update.', mac: 'System Settings, General, Software Update.',
    },
  },
  {
    id: 'screen_lock', question: 'Does it lock with a PIN, password, fingerprint or face?', good: 'yes', weight: 35,
    risk: 'Anyone who picks it up in a public place can open it.',
    how: {
      android: 'Settings, Security & privacy, Device unlock.', ios: 'Settings, Face ID & Passcode (or Touch ID & Passcode).',
      windows: 'Settings, Accounts, Sign-in options.', mac: 'System Settings, Lock Screen: require a password.',
    },
  },
  {
    id: 'private_dns', question: 'Is private (encrypted) DNS turned on?', good: 'yes', weight: 8,
    risk: 'The network can see, and could change, which site names you look up.',
    how: {
      android: 'Settings, Network & internet, Private DNS: Automatic, or a provider you trust.',
      windows: 'Settings, Network & internet, Wi-Fi, Hardware properties, DNS server assignment: turn on DNS over HTTPS.',
    },
  },
];

export interface DeviceInput { kind: ChecklistKind; platform: Platform; answers: Record<string, YesNo> }

/** An assessment older than this no longer counts towards the score. */
export const FRESH_DAYS = 30;
export type AreaStatus = 'assessed' | 'inconclusive' | 'out_of_date' | 'active' | 'not_assessed' | 'not_available';
export interface SecurityArea {
  id: AssessmentKind | 'browser' | 'identity' | 'accounts' | 'breaches';
  label: string;
  status: AreaStatus;
  /** 0-100, higher is better. Only for assessed areas. */
  score: number | null;
  level: RiskLevel | null;
  note: string;
  assessment: SecuritySummary | null;
}
export interface SecurityOverview {
  /** Null until two areas are assessed. */
  score: number | null;
  scoredAreas: number;
  explanation: string;
  areas: SecurityArea[];
  /** Monthly reminder to check again. */
  reminders: boolean;
}
