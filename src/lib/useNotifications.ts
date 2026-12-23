import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchNotifications, markNotificationsSeen, type AppNotification } from './storageService';

const POLL_MS = 15_000;
const poppedKey = (uid: string) => `chekueit_popped_notification_${uid}`;

function readPopped(uid: string): string {
  try {
    return localStorage.getItem(poppedKey(uid)) ?? '';
  } catch {
    return '';
  }
}

/**
 * Notifications for the signed-in account: loads them, checks for new ones every
 * 15 seconds while the tab is visible (and at once when it becomes visible or
 * comes back online), and says which scam alert to pop up. Only scam alerts pop
 * up, once per device; everything else waits in the bell. `uid` null = off.
 */
export function useNotifications(uid: string | null) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [popup, setPopup] = useState<AppNotification | null>(null);
  const [error, setError] = useState(false);
  /** Everything up to this one was marked read here, even if the server hasn't answered yet. */
  const seenUpTo = useRef('');

  const load = useCallback(async () => {
    if (!uid) return;
    try {
      const next = (await fetchNotifications()).map((n) => (n.createdAtIso <= seenUpTo.current ? { ...n, unread: false } : n));
      setItems(next);
      setError(false);
      const newest = next.find((n) => n.kind === 'scam_report' && n.unread);
      if (newest && newest.createdAtIso > readPopped(uid)) {
        try {
          localStorage.setItem(poppedKey(uid), newest.createdAtIso);
        } catch {
          // Storage blocked: it may pop up again after a reload.
        }
        setPopup(newest);
      } else {
        // Stays until closed, unless a moderator withdrew it.
        setPopup((p) => (p && next.some((n) => n.id === p.id) ? p : null));
      }
    } catch {
      setError(true); // keeps what is already shown; the next check retries
    }
  }, [uid]);

  useEffect(() => {
    seenUpTo.current = '';
    setItems([]);
    setPopup(null);
    setError(false);
    if (!uid) return;
    void load();
    const check = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [uid, load]);

  const markAllRead = useCallback(() => {
    const newest = items[0];
    if (!newest || !items.some((n) => n.unread)) return;
    seenUpTo.current = newest.createdAtIso;
    setItems((list) => list.map((n) => ({ ...n, unread: false })));
    markNotificationsSeen(newest.id).catch(() => {
      seenUpTo.current = ''; // the next check shows them as unread again
    });
  }, [items]);

  return { items, unread: items.filter((n) => n.unread).length, popup, error, dismissPopup: useCallback(() => setPopup(null), []), markAllRead, reload: load };
}
