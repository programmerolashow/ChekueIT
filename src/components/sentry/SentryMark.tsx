/**
 * Sentry, the ChekueIT Assistant mascot: a glossy 3D robot that floats, casts
 * a ground shadow, glances around over time, tilts toward the pointer
 * (interactive mode) and glows while a check is running.
 * Motion is disabled for people who prefer reduced motion.
 */
import { useEffect, useRef } from 'react';
import sentry128 from '../../assets/sentry/sentry-128.webp';
import sentry384 from '../../assets/sentry/sentry-384.webp';
import { cx } from '../ui/primitives';

export function SentryMark({
  className,
  scanning = false,
  interactive = false,
  title,
}: {
  className?: string;
  /** Faster bob and a teal glow while Sentry is working. */
  scanning?: boolean;
  /** Tilt toward the pointer (use on the larger instances only). */
  interactive?: boolean;
  title?: string;
}) {
  const tiltRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = tiltRef.current;
    if (!interactive || !el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let px = 0;
    let py = 0;
    const apply = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const cx0 = r.left + r.width / 2;
      const cy0 = r.top + r.height / 2;
      // Normalised distance to the pointer, clamped, so far-away pointers give a gentle tilt.
      const dx = Math.max(-1, Math.min(1, (px - cx0) / 420));
      const dy = Math.max(-1, Math.min(1, (py - cy0) / 420));
      el.style.transform = `rotateY(${dx * 16}deg) rotateX(${-dy * 12}deg)`;
    };
    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      el.style.transform = '';
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [interactive]);

  return (
    <span
      className={cx('sentry-mascot relative inline-flex items-end justify-center shrink-0 select-none', scanning && 'is-scanning', className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {/* Ground shadow: shrinks as Sentry floats up. */}
      <span className="sentry-shadow absolute bottom-[2%] left-1/2 h-[9%] w-[58%] -translate-x-1/2 rounded-[50%]" />
      <span className="sentry-float relative block h-full w-full [perspective:400px]">
        <span ref={tiltRef} className="sentry-tilt block h-full w-full transition-transform duration-300 ease-out [transform-style:preserve-3d]">
          <img
            src={sentry384}
            srcSet={`${sentry128} 128w, ${sentry384} 384w`}
            sizes="(max-width: 80px) 128px, 384px"
            alt=""
            draggable={false}
            decoding="async"
            className="sentry-body h-[92%] w-full object-contain object-bottom"
          />
        </span>
      </span>
    </span>
  );
}
