import { useEffect, useRef, useState } from 'react';
import { experienceApi } from '../../lib/experienceApi';
import type { NavPage } from '../DashboardView';
import { Button, Sheet } from '../ui/primitives';
import { StarRating } from '../ui/StarRating';

const SESSION_KEY = 'chekueit.feedback.asked';
const askedThisSession = () => {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
};
/** Pages where nothing is in progress. Elsewhere we wait for a finished result on screen. */
const CALM_PAGES: readonly NavPage[] = ['dashboard', 'history', 'reports'];
const IDLE_MS = 3_000;
const READING_MS = 15_000;
const CHATTING_MS = 60_000;

/** True when the screen shows no open dialog, camera, spinner, half-filled form or typing. */
function screenIsFree(): boolean {
  if (document.visibilityState !== 'visible' || document.querySelector('[role="dialog"][aria-modal="true"], video, .animate-spin, [aria-busy="true"]')) return false;
  const at = document.activeElement;
  if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || at?.getAttribute('role') === 'combobox' || document.querySelector('.dropdown-pop')) return false;
  if (document.querySelector('[data-result-ready]')) return true;
  return ![...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('#main textarea, #main input:not([type]), #main input[type="text"], #main input[type="url"], #main input[type="email"]')].some((el) => el.value.trim());
}

/**
 * Asks for a rating once someone has used enough features (the server decides,
 * see src/server/feedbackEngagement.ts), at a quiet moment, once per session.
 */
export function FeedbackPrompt({ page, activity, busy, chatOpen, onGiveFeedback }: {
  page: NavPage;
  /** Changes when a check is saved, so eligibility is looked up again. */
  activity: number;
  /** Something is running or needs attention. */
  busy: boolean;
  chatOpen: boolean;
  onGiveFeedback: (rating: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const lastInput = useRef({ any: Date.now(), key: 0 });
  const lookedUp = useRef({ activity: -1, at: 0 });

  useEffect(() => {
    const note = (e: Event) => {
      lastInput.current.any = Date.now();
      if (e.type === 'keydown') lastInput.current.key = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    events.forEach((n) => window.addEventListener(n, note, { passive: true }));
    return () => events.forEach((n) => window.removeEventListener(n, note));
  }, []);

  useEffect(() => {
    if (open || busy || askedThisSession()) return;
    let stopped = false;
    let working = false;
    const calmPage = CALM_PAGES.includes(page);
    const free = () => {
      const now = Date.now();
      const result = !!document.querySelector('[data-result-ready]');
      return (calmPage || result) && screenIsFree()
        && now - lastInput.current.any > (result || page === 'reports' ? READING_MS : IDLE_MS)
        && !(chatOpen && now - lastInput.current.key < CHATTING_MS);
    };
    const timer = setInterval(async () => {
      if (working || stopped || !free()) return;
      const seen = lookedUp.current;
      if (seen.activity === activity && Date.now() - seen.at < 60_000) return;
      working = true;
      lookedUp.current = { activity, at: Date.now() };
      try {
        if (!(await experienceApi.mine(true)).askRating || stopped) return;
        // Something may have started meanwhile; look again soon.
        if (!free()) {
          lookedUp.current = { activity: -1, at: 0 };
          return;
        }
        if (!(await experienceApi.prompt('shown')).show) return;
        try {
          sessionStorage.setItem(SESSION_KEY, '1');
        } catch {
          /* storage unavailable: the server's reminder time still applies */
        }
        setRating(null);
        setOpen(true);
      } catch {
        // Not worth interrupting anyone over; the next visit tries again.
      } finally {
        working = false;
      }
    }, 1_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [page, activity, busy, chatOpen, open]);

  const notNow = () => {
    setOpen(false);
    void experienceApi.prompt('dismissed').catch(() => {}); // showing it already set a reminder
  };
  return (
    <Sheet
      open={open}
      onClose={notNow}
      size="sm"
      title="How's Your Experience with ChekueIT?"
      footer={<>
        <Button variant="secondary" onClick={notNow}>Not Now</Button>
        <Button variant="primary" onClick={() => { setOpen(false); onGiveFeedback(rating); }}>Give Feedback</Button>
      </>}
    >
      <p className="text-sm text-ink-muted leading-6">You've had a chance to explore ChekueIT. We'd love to know how helpful it has been so far. Your feedback helps us build a safer and more useful digital experience.</p>
      <p className="text-sm font-medium text-ink mt-5 mb-1" aria-hidden="true">How would you rate your overall experience?</p>
      <StarRating label="How would you rate your overall experience?" size="lg" value={rating} onChange={setRating} />
    </Sheet>
  );
}
