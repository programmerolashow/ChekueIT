/** What differs between browsers. The rest of the extension is the same everywhere. */
export const inFirefox = chrome.runtime.getURL('').startsWith('moz-extension:');
const ua = navigator.userAgent;
/** Brave says it is Chrome. */
export const BROWSER = inFirefox ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : 'Chrome';
/** Extensions may not open Firefox's own new tab page. */
export const EMPTY_TAB = inFirefox ? 'about:blank' : 'chrome://newtab/';

interface Sidebar { open(): Promise<void> }
/**
 * Opens the panel beside the page. Must run straight from a click or a shortcut.
 * Where the browser cannot open it for us (Opera), it opens in a tab and stays about the page it was asked for.
 */
export function openPanel(tab: { id?: number; windowId: number }): void {
  const sidebar = (chrome as unknown as { sidebarAction?: Partial<Sidebar> }).sidebarAction;
  if (chrome.sidePanel?.open) void chrome.sidePanel.open({ windowId: tab.windowId });
  else if (sidebar?.open) void sidebar.open();
  else void chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html${tab.id === undefined ? '' : `?for=${tab.id}`}`) });
}

type Commands = typeof chrome.commands & { openShortcutSettings?: () => Promise<void> };
export function openShortcuts(): void {
  const c = chrome.commands as Commands;
  if (c.openShortcutSettings) void c.openShortcutSettings();
  else void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
}
