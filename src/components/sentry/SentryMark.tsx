/**
 * Sentry's mark: a shield-shaped guardian bot with a scanning visor eye and an
 * antenna beacon. Original artwork for ChekueIT. Colours follow the theme
 * tokens, so it works in light and dark mode.
 */
export function SentryMark({ className, scanning = false, title }: { className?: string; scanning?: boolean; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {/* antenna */}
      <path d="M24 3.5v5" stroke="var(--brand)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="24" cy="3.6" r="2.6" fill="var(--risk-moderate, #f5b400)" className={scanning ? 'sentry-beacon' : undefined} />
      {/* shield head */}
      <path d="M24 8.5c5.8 0 11.6 1.6 15.2 3.6 1 .6 1.6 1.6 1.6 2.8v9.4c0 9.2-6.6 16.6-15.8 19.6a3.2 3.2 0 0 1-2 0C13.8 40.9 7.2 33.5 7.2 24.3v-9.4c0-1.2.6-2.2 1.6-2.8C12.4 10.1 18.2 8.5 24 8.5Z" fill="var(--brand)" />
      {/* inner rim */}
      <path d="M24 12.3c4.6 0 9.2 1.2 12.2 2.7v9.2c0 7.2-5.1 13.1-12.2 15.6-7.1-2.5-12.2-8.4-12.2-15.6V15c3-1.5 7.6-2.7 12.2-2.7Z" fill="none" stroke="var(--brand-ink)" strokeOpacity=".28" strokeWidth="1.2" />
      {/* visor */}
      <rect x="12.6" y="18.2" width="22.8" height="9.6" rx="4.8" fill="var(--brand-ink)" fillOpacity=".95" />
      {/* scanning eye */}
      <g className={scanning ? 'sentry-scan' : undefined}>
        <circle cx="24" cy="23" r="3.3" fill="var(--brand)" />
        <circle cx="25.1" cy="21.9" r="1" fill="var(--brand-ink)" />
      </g>
      {/* chin check */}
      <path d="M19.6 32.4l3 2.8 5.8-5.6" fill="none" stroke="var(--brand-ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
