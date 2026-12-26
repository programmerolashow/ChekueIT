/**
 * The self-check questions behind Device, DNS, App privacy and Bluetooth.
 * A web page cannot read any of these settings, so the person looks and answers.
 */
import { DEVICE_QUESTIONS, type ChecklistKind, type DeviceQuestion, type Platform } from './networkSecurity.ts';

const all = (text: string): DeviceQuestion['how'] => ({ android: text, ios: text, windows: text, mac: text });

const DNS_QUESTIONS: DeviceQuestion[] = [
  {
    id: 'redirects', question: 'Do sites you know open pages you didn’t expect, or show certificate warnings?', good: 'no', weight: 50,
    risk: 'Changed DNS settings can send you to a copy of a real site. The cause can also be the site itself, or a virus.',
    how: all('Try the same site on mobile data. If only this network does it, set DNS back to automatic and check the router.'),
  },
  {
    id: 'changed', question: 'Did an app, call or message get you to change DNS settings?', good: 'no', weight: 50,
    risk: 'Whoever runs that DNS server can see the sites you look up and send you to fake ones.',
    how: {
      android: 'Settings, Network & internet, Private DNS: choose Automatic. Then open your Wi-Fi network’s details and set IP settings to DHCP.',
      ios: 'Settings, Wi-Fi, the (i) beside your network, Configure DNS: Automatic. Also check Settings, General, VPN & Device Management.',
      windows: 'Settings, Network & internet, Wi-Fi, your network’s properties, DNS server assignment: Automatic (DHCP).',
      mac: 'System Settings, Wi-Fi, Details beside your network, DNS: remove servers you did not add.',
    },
  },
  {
    id: 'router', question: 'At home, was the router’s default admin password changed?', good: 'yes', weight: 30,
    risk: 'Someone who opens the router can change DNS for every device in the home.',
    how: all('Open the router’s address (often printed on it) and set a new admin password. Update the router while you are there.'),
  },
  {
    id: 'encrypted', question: 'Is encrypted (private) DNS turned on?', good: 'yes', weight: 15,
    risk: 'The network can see, and could change, the site names you look up.',
    how: {
      android: 'Settings, Network & internet, Private DNS: Automatic, or a provider’s hostname.',
      ios: 'There is no simple switch. Use the DNS provider’s official app or profile.',
      windows: 'Settings, Network & internet, Wi-Fi, Hardware properties, DNS server assignment: turn on DNS over HTTPS.',
      mac: 'There is no simple switch. Use the DNS provider’s official app or profile.',
    },
  },
  {
    id: 'known', question: 'Do you know who provides your DNS, and trust them?', good: 'yes', weight: 10,
    risk: 'It is usually your internet company. That is normal, but it is worth knowing.',
    how: {
      android: 'Settings, Network & internet, Private DNS.', ios: 'Settings, Wi-Fi, the (i) beside your network, Configure DNS.',
      windows: 'Settings, Network & internet, Wi-Fi, Hardware properties.', mac: 'System Settings, Wi-Fi, Details, DNS.',
    },
  },
];

const PRIVACY_QUESTIONS: DeviceQuestion[] = [
  {
    id: 'control', question: 'Does an app you don’t know have accessibility or device admin access?', good: 'no', weight: 55,
    risk: 'These let an app read the screen and act for you, including inside bank apps.',
    how: {
      android: 'Settings, Accessibility, and Settings, Security & privacy, Device admin apps: turn off what you don’t recognise, then uninstall it.',
      mac: 'System Settings, Privacy & Security, Accessibility: remove what you don’t recognise.',
    },
  },
  {
    id: 'profiles', question: 'Is there a device management profile you don’t recognise?', good: 'no', weight: 50,
    risk: 'A profile can change settings and route your traffic. Employers and schools use them properly, so confirm first.',
    how: { ios: 'Settings, General, VPN & Device Management: remove unknown profiles.', mac: 'System Settings, search for Device Management: remove unknown profiles.' },
  },
  {
    id: 'messages', question: 'Can loan, game or unknown apps read your contacts or messages?', good: 'no', weight: 40,
    risk: 'Contacts can be used to pressure you or the people you know. Messages can contain OTPs.',
    how: { android: 'Settings, Security & privacy, Permission manager: check Contacts and SMS.', ios: 'Settings, Privacy & Security, Contacts.' },
  },
  {
    id: 'camera', question: 'Can apps you don’t recognise use the camera or microphone?', good: 'no', weight: 35,
    risk: 'They could record you.',
    how: {
      android: 'Settings, Security & privacy, Permission manager: check Camera and Microphone.', ios: 'Settings, Privacy & Security: check Camera and Microphone.',
      windows: 'Settings, Privacy & security: check Camera and Microphone.', mac: 'System Settings, Privacy & Security: check Camera and Microphone.',
    },
  },
  {
    id: 'store', question: 'Do you install apps only from the official store or the maker’s own site?', good: 'yes', weight: 35,
    risk: 'Apps from links and chats are a common way to spread malware.',
    how: {
      android: 'Settings, Apps, Special app access, Install unknown apps: turn it off for every app.',
      windows: 'Settings, Apps, Advanced app settings: choose Microsoft Store, or be warned before installing.',
      mac: 'System Settings, Privacy & Security: allow apps from the App Store and known developers only.',
    },
  },
  {
    id: 'location', question: 'Do apps that don’t need it always have your location?', good: 'no', weight: 20,
    risk: 'They can build a record of where you live, work and go.',
    how: {
      android: 'Settings, Location, App location permissions: choose Only while using the app.', ios: 'Settings, Privacy & Security, Location Services: choose While Using the App or Never.',
      windows: 'Settings, Privacy & security, Location.', mac: 'System Settings, Privacy & Security, Location Services.',
    },
  },
  {
    id: 'previews', question: 'Do message previews show on the lock screen?', good: 'no', weight: 15,
    risk: 'Anyone who can see the phone can read an OTP without unlocking it.',
    how: { android: 'Settings, Notifications, Notifications on lock screen: hide sensitive content.', ios: 'Settings, Notifications, Show Previews: When Unlocked.' },
  },
];

const BLUETOOTH_QUESTIONS: DeviceQuestion[] = [
  {
    id: 'tracker', question: 'Has your phone warned you that an unknown tracker is moving with you?', good: 'no', weight: 55,
    risk: 'Someone may be following your location. If you feel unsafe, go to a public place and contact someone you trust or the police.',
    how: { android: 'Open the alert and use Play sound to find the tracker. The alert also shows how to turn it off.', ios: 'Open the alert and use Play Sound to find the tracker. The alert also shows how to turn it off.' },
  },
  {
    id: 'request', question: 'Did you accept a pairing request you didn’t expect?', good: 'no', weight: 45,
    risk: 'The other device may be able to reach your calls, contacts or files.',
    how: {
      android: 'Settings, Connected devices: tap the device, then Forget.', ios: 'Settings, Bluetooth, the (i) beside the device: Forget This Device.',
      windows: 'Settings, Bluetooth & devices: remove the device.', mac: 'System Settings, Bluetooth: open the device’s details and forget it.',
    },
  },
  {
    id: 'unknown', question: 'Are there paired devices you don’t recognise?', good: 'no', weight: 40,
    risk: 'A paired device can reconnect without asking.',
    how: {
      android: 'Settings, Connected devices, Saved devices: forget what you don’t know.', ios: 'Settings, Bluetooth: forget what you don’t know.',
      windows: 'Settings, Bluetooth & devices, Devices: remove what you don’t know.', mac: 'System Settings, Bluetooth: forget what you don’t know.',
    },
  },
  {
    id: 'updates', question: 'Are the latest system updates installed?', good: 'yes', weight: 25,
    risk: 'Updates close known Bluetooth weaknesses.',
    how: { android: 'Settings, System, Software updates.', ios: 'Settings, General, Software Update.', windows: 'Settings, Windows Update.', mac: 'System Settings, General, Software Update.' },
  },
  {
    id: 'old', question: 'Are cars, speakers or phones you no longer use still paired?', good: 'no', weight: 12,
    risk: 'A sold or shared car can keep your contacts and call list.',
    how: all('Forget the old device in your Bluetooth settings. For a car, also delete your phone in the car’s own menu.'),
  },
  {
    id: 'left_on', question: 'Does Bluetooth stay on in public when you are not using it?', good: 'no', weight: 8,
    risk: 'It gives people nearby one more thing to try.',
    how: all('Turn Bluetooth off when you don’t need it, and never accept a pairing request you did not start.'),
  },
];

export interface Checklist {
  kind: ChecklistKind;
  /** Part of the page address: #/security/device/<slug>. */
  slug: string;
  label: string;
  title: string;
  questions: DeviceQuestion[];
  /** What stays unchecked whatever the answers. */
  gap: string;
}
export const CHECKLISTS: Checklist[] = [
  { kind: 'device_exposure', slug: 'exposure', label: 'Shared networks', title: 'How exposed is your device on a shared network?', questions: DEVICE_QUESTIONS, gap: 'Installed apps, open ports and app permissions were not checked. A web page cannot read them.' },
  { kind: 'dns', slug: 'dns', label: 'DNS', title: 'Could someone be sending you to the wrong site?', questions: DNS_QUESTIONS, gap: 'The DNS servers your device uses were not looked up. A web page cannot read them.' },
  { kind: 'privacy', slug: 'privacy', label: 'App privacy', title: 'Do your apps have more access than they need?', questions: PRIVACY_QUESTIONS, gap: 'Your installed apps and their permissions were not read. A web page cannot see them.' },
  { kind: 'bluetooth', slug: 'bluetooth', label: 'Bluetooth', title: 'Is your Bluetooth open to strangers?', questions: BLUETOOTH_QUESTIONS, gap: 'Paired and nearby Bluetooth devices were not scanned.' },
];
export const checklistOf = (kind: ChecklistKind) => CHECKLISTS.find((c) => c.kind === kind)!;
export const questionsFor = (kind: ChecklistKind, p: Platform) => checklistOf(kind).questions.filter((q) => p in q.how);

/** Free public DNS services that also block known harmful sites. ChekueIT runs neither and is not paid by them. */
export const DNS_PROVIDERS = [
  { name: 'Quad9', hostname: 'dns.quad9.net', address: '9.9.9.9' },
  { name: 'Cloudflare (blocks malware)', hostname: 'security.cloudflare-dns.com', address: '1.1.1.2' },
];
