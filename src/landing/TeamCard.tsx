/**
 * Team photo card. At rest the photo sits in a four-lobed frame; on hover,
 * keyboard focus or tap it morphs into a rounded square, the corner mark springs
 * upright and a dark panel slides up with details and links.
 *
 * Both outlines are polygons with the same number of points, in percentages, so
 * plain CSS can animate between them at any size.
 */
import { useState, type CSSProperties } from 'react';

export type TeamMember = {
  name: string;
  role: string;
  photo: string;
  eyebrow: string;
  headline: string;
  links: Array<{ label: string; href: string }>;
  /** Corner mark: its solid colour, and the colour its second half fades to. */
  mark: [string, string];
};

type Point = [number, number];
/** A cubic curve: start, two control points, end. Straight lines join one curve to the next. */
type Curve = [Point, Point, Point, Point];

/** Four-lobed frame, in percent of the card. */
const BLOB_CURVES: Curve[] = [
  [[56.52, 7.54], [43.14, -7.57], [18.16, 1.52], [17.62, 21.7]],
  [[17.53, 25.04], [17.37, 31.2], [14.66, 37.02], [10.04, 41.1]],
  [[7.54, 43.32], [-7.57, 56.7], [1.52, 81.68], [21.7, 82.22]],
  [[25.04, 82.31], [31.2, 82.47], [37.02, 85.18], [41.1, 89.8]],
  [[43.32, 92.3], [56.7, 107.42], [81.68, 98.32], [82.22, 78.14]],
  [[82.31, 74.8], [82.47, 68.64], [85.18, 62.82], [89.8, 58.74]],
  [[92.3, 56.52], [107.42, 43.14], [98.32, 18.16], [78.14, 17.62]],
  [[74.8, 17.53], [68.64, 17.37], [62.82, 14.66], [58.74, 10.04]],
];
/** Rounded square: each lobe becomes a side and each dip a corner. */
const SQUARE_CURVES: Curve[] = [
  [[90, 0], [63.33, 0], [36.67, 0], [10, 0]],
  [[8, 0], [3.58, 0], [0, 3.58], [0, 8]],
  [[0, 10], [0, 36.67], [0, 63.33], [0, 90]],
  [[0, 92], [0, 96.42], [3.58, 100], [8, 100]],
  [[10, 100], [36.67, 100], [63.33, 100], [90, 100]],
  [[92, 100], [96.42, 100], [100, 96.42], [100, 92]],
  [[100, 90], [100, 63.33], [100, 36.67], [100, 10]],
  [[100, 8], [100, 3.58], [96.42, 0], [92, 0]],
];
const STEPS = 20;

const polygon = (curves: Curve[]) => {
  const points = curves.flatMap(([a, b, c, d]) =>
    Array.from({ length: STEPS + 1 }, (_, s) => {
      const t = s / STEPS;
      const u = 1 - t;
      const at = (k: 0 | 1) => (u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]).toFixed(2);
      return `${at(0)}% ${at(1)}%`;
    }),
  );
  return `polygon(${points.join(',')})`;
};
const BLOB = polygon(BLOB_CURVES);
const SQUARE = polygon(SQUARE_CURVES);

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
        data-open={open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
      >
        <div className="team-frame absolute inset-0" style={{ clipPath: open ? SQUARE : BLOB }}>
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
            className="team-panel absolute inset-x-0 bottom-0 bg-linear-to-t from-[#1e1e1e] from-60% to-[#1e1e1e]/85 px-[9%] pt-[12%] pb-[9%] text-white"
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
          className="team-mark pointer-events-none absolute left-[12%] top-[-1.65%] h-[19.3%] w-[20%]"
        >
          <span className="absolute inset-y-0 right-0 w-[52%] rounded-full bg-linear-to-r from-(--mark-from) to-(--mark-to)" style={{ '--mark-from': mark[0], '--mark-to': mark[1] } as CSSProperties} />
          <span className="absolute inset-y-0 left-0 w-[52%] rounded-full" style={{ background: mark[0] }} />
        </div>
      </div>
      <div className="mx-auto mt-3 w-fit max-w-full rounded-[28px] border border-line-strong bg-surface px-5 py-2.5 text-center">
        <h3 className="text-[14.5px] font-semibold text-ink">{name}</h3>
        <p className="text-[12.5px] text-ink-muted">{role}</p>
      </div>
    </article>
  );
}
