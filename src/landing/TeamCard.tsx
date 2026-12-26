/**
 * Team photo card. At rest the photo sits in an organic blob; on hover, keyboard
 * focus or tap it morphs into a rounded square, the corner mark straightens and
 * a dark panel slides up with details and links.
 *
 * Both outlines are polygons with the same number of points, in percentages, so
 * plain CSS can animate between them at any size.
 */
import { useState } from 'react';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export type TeamMember = {
  name: string;
  role: string;
  photo: string;
  eyebrow: string;
  headline: string;
  links: Array<{ label: string; href: string }>;
  /** Tailwind background classes for the two halves of the corner mark. */
  mark: [string, string];
};

type Point = [number, number];

/** Blob outline, clockwise from the top, in percent of the card. */
const BLOB_KNOTS: Point[] = [
  [51, 0], [66, 8], [78, 16], [91, 19], [100, 32], [99, 45], [91, 57], [84, 68], [82, 82], [74, 95], [61, 100],
  [49, 95], [41, 87], [31, 82], [19, 81], [7, 78], [0, 67], [3, 56], [11, 47], [16, 37], [18, 25], [25, 11], [38, 2],
];
const STEPS = 8;
const CORNER = 11;

/** Closed Catmull-Rom spline through the knots. */
function smooth(knots: Point[]): Point[] {
  const n = knots.length;
  return knots.flatMap((p1, i) => {
    const p0 = knots[(i - 1 + n) % n];
    const p2 = knots[(i + 1) % n];
    const p3 = knots[(i + 2) % n];
    return Array.from({ length: STEPS }, (_, s): Point => {
      const t = s / STEPS;
      const at = (k: 0 | 1) =>
        0.5 *
        (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t ** 2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t ** 3);
      return [at(0), at(1)];
    });
  });
}

/** Where a ray from the centre through `p` meets the rounded square. */
function toRoundedSquare([x, y]: Point): Point {
  const dx = x - 50;
  const dy = y - 50;
  const inner = 50 - CORNER;
  const scale = 50 / Math.max(Math.abs(dx), Math.abs(dy));
  let px = Math.abs(dx) * scale;
  let py = Math.abs(dy) * scale;
  if (px > inner && py > inner) {
    // Solve |t·d − c| = r for the corner circle centred at (inner, inner).
    const len = Math.hypot(dx, dy);
    const ux = Math.abs(dx) / len;
    const uy = Math.abs(dy) / len;
    const b = inner * (ux + uy);
    const t = b + Math.sqrt(b * b - 2 * inner * inner + CORNER * CORNER);
    px = t * ux;
    py = t * uy;
  }
  return [50 + Math.sign(dx) * px, 50 + Math.sign(dy) * py];
}

const polygon = (points: Point[]) => `polygon(${points.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',')})`;
const outline = smooth(BLOB_KNOTS);
const BLOB = polygon(outline);
const SQUARE = polygon(outline.map(toRoundedSquare));

const EASE = 'duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]';

export function TeamCard({ member }: { member: TeamMember }) {
  const [open, setOpen] = useState(false);
  const { name, role, photo, eyebrow, headline, links, mark } = member;
  return (
    <article
      className="mx-auto w-full max-w-[340px]"
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) setOpen(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div
        className="relative aspect-square"
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
      >
        <div className={cx('absolute inset-0 transition-[clip-path]', EASE)} style={{ clipPath: open ? SQUARE : BLOB }}>
          <img src={photo} alt={`${name}, ${role}`} width={720} height={720} loading="lazy" decoding="async" className="size-full object-cover" />
          <button
            type="button"
            aria-expanded={open}
            aria-label={`About ${name}`}
            className="absolute inset-0 cursor-pointer outline-none"
            // A mouse already opens the card by hovering; only touch and keyboard toggle it.
            onPointerUp={(e) => e.pointerType !== 'mouse' && setOpen((o) => !o)}
            onClick={(e) => e.detail === 0 && setOpen((o) => !o)}
          />
          <div
            inert={!open}
            className={cx(
              'absolute inset-x-0 bottom-0 bg-gradient-to-b from-[#0d1421]/85 to-[#0d1421] to-45% px-6 pt-6 pb-6 text-white transition-transform',
              EASE,
              open ? 'translate-y-0' : 'translate-y-full',
            )}
          >
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70">{eyebrow}</div>
            <p className="mt-1.5 text-[15px] font-semibold leading-snug text-pretty">{headline}</p>
            <ul className="mt-2 flex flex-wrap gap-x-4">
              {links.map((l) => {
                const external = l.href.startsWith('http');
                return (
                  <li key={l.href}>
                    <a
                      href={l.href}
                      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                      className="inline-flex min-h-8 items-center rounded-full text-[13px] text-white/85 underline decoration-white/40 underline-offset-4 hover:text-white hover:decoration-white focus-visible:outline-2 focus-visible:outline-white"
                    >
                      {l.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <div
          aria-hidden="true"
          className={cx('pointer-events-none absolute start-[11%] top-[-3%] flex h-[18%] w-[19%] transition-transform', EASE, open ? 'rotate-0' : 'rotate-45')}
        >
          <span className={cx('h-full w-[54%] rounded-full', mark[0])} />
          <span className={cx('-ms-[8%] h-full w-[54%] rounded-full', mark[1])} />
        </div>
      </div>
      <div className="mx-auto mt-3 w-fit max-w-full rounded-[28px] border border-line-strong bg-surface px-6 py-2.5 text-center">
        <h3 className="text-[14.5px] font-semibold text-ink">{name}</h3>
        <p className="text-[12.5px] text-ink-muted">{role}</p>
      </div>
    </article>
  );
}
