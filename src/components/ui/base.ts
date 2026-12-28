/** Shared by the form controls in primitives.tsx and dropdown.tsx. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export const CONTROL =
  'w-full bg-surface border border-line-strong rounded-xl text-ink placeholder:text-ink-faint ' +
  'focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors disabled:opacity-60';
