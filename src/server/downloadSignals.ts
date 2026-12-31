/**
 * Warning signs of a download, before the file is opened: where it comes from and what it
 * is called. The file itself is never read or sent, so this is not a virus scan, and no
 * signs says nothing about what is inside.
 *
 * Browser Guard runs `judgeDownload` on the device. The rules come from the server, for
 * accounts with full protection only (GET /api/extension/page-rules).
 */
export interface DownloadRules {
  /** File types that run as programs. Common on honest websites too. */
  programs: string[];
  /** File types that run too, and that people are hardly ever sent for a good reason. */
  rare: string[];
  /** File types people expect to be only read. */
  documents: string[];
  /** Files that can hide others, or run small programs when opened. */
  carriers: string[];
}
export const DOWNLOAD_RULES: DownloadRules = {
  programs: ['exe', 'msi', 'msix', 'appx', 'apk', 'xapk', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'jar', 'bat', 'cmd', 'ps1', 'sh', 'command', 'js', 'reg', 'crx'],
  rare: ['scr', 'pif', 'com', 'cpl', 'hta', 'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'lnk', 'msc', 'url'],
  documents: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'csv', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'mp3', 'mp4'],
  carriers: ['zip', 'rar', '7z', 'iso', 'img', 'vhd', 'docm', 'xlsm', 'pptm', 'xlam'],
};

export interface DownloadFacts {
  /** The name it will be saved under. */
  name: string;
  /** Host the file comes from, after redirects. */
  host: string;
  /** Moderators confirmed the file's or the page's website as a scam. */
  confirmed: boolean;
  /** What is known about that website. */
  site: 'danger' | 'caution' | 'none';
  encrypted: boolean;
}
export interface DownloadVerdict {
  /** block: never kept. ask: held until the person decides. */
  action: 'block' | 'ask' | 'none';
  reasons: string[];
}

export function judgeDownload(d: DownloadFacts, rules: DownloadRules): DownloadVerdict {
  if (d.confirmed) return { action: 'block', reasons: [`It comes from ${d.host}, which ChekueIT moderators confirmed as a scam.`] };
  const reasons: string[] = [];
  const parts = d.name.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069]/g, '').toLowerCase().trim().split('.').map((x) => x.trim());
  const ending = parts.length > 1 ? parts.at(-1)! : '';
  const before = parts.length > 2 ? parts.at(-2)! : '';
  const runs = rules.programs.includes(ending) || rules.rare.includes(ending);
  if (/[\u202A-\u202E\u2066-\u2069]/.test(d.name)) reasons.push(`The name uses hidden characters that make it look like another kind of file. It really ends in .${ending}.`);
  if (runs && rules.documents.includes(before)) reasons.push(`It is named like a .${before} file, but it is a program (.${ending}).`);
  else if (rules.rare.includes(ending)) reasons.push(`A .${ending} file can run commands on your computer. Real documents and receipts are never sent this way.`);
  if (d.site === 'danger') reasons.push(`It comes from ${d.host}, which is listed as dangerous.`);
  else if (d.site === 'caution' && (runs || rules.carriers.includes(ending))) reasons.push(`It comes from ${d.host}, which has warning signs.`);
  if (runs && !reasons.length && /^[\d.]+$/.test(d.host)) reasons.push('It is a program from a website that uses a number instead of a name.');
  if (runs && !reasons.length && !d.encrypted) reasons.push('It is a program sent without encryption, so someone on the network could have changed it.');
  return { action: reasons.length ? 'ask' : 'none', reasons };
}
