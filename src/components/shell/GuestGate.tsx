import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, History, LogIn, Share2, ShieldCheck } from '../ui/icons';
import { Button, Sheet } from '../ui/primitives';
import { LogoMark } from './Shell';

/**
 * Guest sign-in gate.
 *
 * While signed out, every action inside the main content (buttons, links, file
 * pickers, form submits, file drops) is paused and a sign-in prompt is shown.
 * "Continue as guest" replays the paused action once; closing the prompt
 * cancels it. The prompt returns on the next action, every time, until the
 * user signs in.
 *
 * Plain form-field interactions (typing, selects, checkboxes, tabs) are not
 * actions and are never interrupted. Mark any element with
 * `data-guest-allow` to exempt it.
 */

const ACTIONABLE = 'button, a[href], [role="button"], label[for], label:has(input[type="file"]), input[type="file"], input[type="submit"]';
const EXEMPT = '[data-guest-allow], [role="tab"], input[type="checkbox"], input[type="radio"]';

type Pending =
  | { kind: 'click'; el: HTMLElement }
  | { kind: 'submit'; form: HTMLFormElement; submitter: HTMLElement | null }
  | { kind: 'drop'; target: Element; files: File[] };

export function useGuestGate({ enabled, onSignIn }: { enabled: boolean; onSignIn: () => void }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<Pending | null>(null);
  const bypass = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      pending.current = null;
      return;
    }
    const root = () => document.getElementById('main');

    const intercept = (e: Event, p: Pending) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      pending.current = p;
      setOpen(true);
    };

    const onClick = (e: MouseEvent) => {
      if (bypass.current) return;
      const target = e.target as Element | null;
      const main = root();
      if (!target || !main || !main.contains(target)) return;
      if (target.closest(EXEMPT)) return;
      const el = target.closest<HTMLElement>(ACTIONABLE);
      if (!el || !main.contains(el)) return;
      if ((el as HTMLButtonElement).disabled) return;
      intercept(e, { kind: 'click', el });
    };

    // Enter in a text field submits without a click.
    const onSubmit = (e: SubmitEvent) => {
      if (bypass.current) return;
      const form = e.target as HTMLFormElement | null;
      const main = root();
      if (!form || !main || !main.contains(form) || form.closest(EXEMPT)) return;
      intercept(e, { kind: 'submit', form, submitter: (e.submitter as HTMLElement | null) ?? null });
    };

    const onDrop = (e: DragEvent) => {
      if (bypass.current) return;
      const target = e.target as Element | null;
      const main = root();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!target || !main || !main.contains(target) || files.length === 0) return;
      intercept(e, { kind: 'drop', target, files });
    };

    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('drop', onDrop, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('drop', onDrop, true);
    };
  }, [enabled]);

  const cancel = useCallback(() => {
    pending.current = null;
    setOpen(false);
  }, []);

  const continueAsGuest = useCallback(() => {
    const p = pending.current;
    pending.current = null;
    setOpen(false);
    if (!p) return;
    // Let the sheet unmount (and restore focus) before replaying the action.
    window.setTimeout(() => {
      bypass.current = true;
      try {
        if (p.kind === 'click') {
          if (p.el.isConnected) p.el.click();
        } else if (p.kind === 'submit') {
          if (p.form.isConnected) {
            const s = p.submitter;
            if (s && (s instanceof HTMLButtonElement || s instanceof HTMLInputElement)) p.form.requestSubmit(s);
            else p.form.requestSubmit();
          }
        } else if (p.target.isConnected) {
          const dt = new DataTransfer();
          p.files.forEach((f) => dt.items.add(f));
          p.target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
      } finally {
        bypass.current = false;
      }
    }, 0);
  }, []);

  const signIn = useCallback(() => {
    pending.current = null;
    setOpen(false);
    onSignIn();
  }, [onSignIn]);

  return { open, cancel, continueAsGuest, signIn };
}

export function GuestSignInPrompt({
  open,
  onCancel,
  onContinue,
  onSignIn,
}: {
  open: boolean;
  onCancel: () => void;
  onContinue: () => void;
  onSignIn: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      size="sm"
      title="Sign in to continue"
      description="You're using ChekueIT as a guest."
      footer={
        <>
          <Button variant="ghost" onClick={onContinue} data-guest-allow>
            Continue as guest
          </Button>
          <Button variant="primary" icon={LogIn} onClick={onSignIn} data-guest-allow>
            Sign in with Google
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-brand-soft">
        <LogoMark className="size-9 shrink-0" />
        <p className="text-[13px] leading-5 text-brand-soft-ink">
          Verify before you trust. A free account keeps every check safe and available on any device.
        </p>
      </div>
      <ul className="mt-4 space-y-3">
        {[
          { Icon: History, text: 'Your verification history is saved to your account, not just this browser.' },
          { Icon: Share2, text: 'Share signed reports and export them as PDF.' },
          { Icon: ShieldCheck, text: 'Get security alerts and an audit trail of account activity.' },
          { Icon: CheckCircle2, text: 'Guest checks stay on this device only and can be lost.' },
        ].map(({ Icon, text }) => (
          <li key={text} className="flex items-start gap-3 text-[13px] leading-5 text-ink-muted">
            <span className="size-8 rounded-full bg-sunken flex items-center justify-center shrink-0">
              <Icon className="size-4 text-ink-muted" />
            </span>
            <span className="pt-1.5">{text}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
