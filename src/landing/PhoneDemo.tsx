/**
 * Hero walkthrough: a working-phone mock that follows the real app flow, from
 * the moment a scam link arrives to ChekueIT's result. Screens mirror the
 * app's own mobile layout (Overview, Check a link, Analysing, Results) and use
 * its wording. Everything shown is an illustration with made-up data.
 *
 * useDemoTimeline() drives both the phone and the step captions so they stay
 * in sync. Autoplay pauses off-screen and is off for reduced motion, where the
 * steps become plain buttons.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LogoMark } from '../components/shell/Shell';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCheck2,
  Globe,
  History,
  LayoutDashboard,
  Link2,
  Loader2,
  Moon,
  MoreHorizontal,
  Paste,
  QrCode,
  Scan,
  Search,
  Send,
  Share2,
} from '../components/ui/icons';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ----------------------------------------------------------------- Timeline */

export const DEMO_STEPS: Array<{ title: string; body: string }> = [
  { title: 'A message arrives', body: 'A prize message with a link lands on your phone. It looks official, and it’s urgent on purpose.' },
  { title: 'Copy the link, don’t open it', body: 'Press and hold the link, then copy it. Opening it is exactly what the sender wants.' },
  { title: 'Open ChekueIT', body: 'From the overview, choose Link. Documents and QR codes work the same way.' },
  { title: 'Paste and check', body: 'Paste the link and tap Check link. ChekueIT visits it from its own server, so nothing opens on your phone.' },
  { title: 'ChekueIT examines it', body: 'It follows where the link really leads, checks how old the website is, and asks scam-reporting services if it’s known.' },
  { title: 'Get a clear answer', body: 'A risk score, what was found and what to do next. Share the result with whoever sent it to you.' },
];

const FRAMES: Array<{ s: number; u: number; ms: number }> = [
  { s: 0, u: 0, ms: 1100 },
  { s: 0, u: 1, ms: 2800 },
  { s: 1, u: 0, ms: 1800 },
  { s: 1, u: 1, ms: 1500 },
  { s: 2, u: 0, ms: 1500 },
  { s: 2, u: 1, ms: 800 },
  { s: 3, u: 0, ms: 1200 },
  { s: 3, u: 1, ms: 1400 },
  { s: 3, u: 2, ms: 800 },
  { s: 4, u: 0, ms: 1000 },
  { s: 4, u: 1, ms: 1000 },
  { s: 4, u: 2, ms: 1000 },
  { s: 4, u: 3, ms: 800 },
  { s: 5, u: 0, ms: 6000 },
];
const firstFrameOf = (s: number) => FRAMES.findIndex((f) => f.s === s);

export interface DemoTimeline {
  step: number;
  sub: number;
  playing: boolean;
  goTo: (step: number) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export function useDemoTimeline(): DemoTimeline {
  const reduce = useReducedMotion();
  const [frame, setFrame] = useState(() => (reduce ? FRAMES.length - 1 : 0));
  const [visible, setVisible] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const playing = !reduce && visible;
  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => setFrame((f) => (f + 1) % FRAMES.length), FRAMES[frame].ms);
    return () => window.clearTimeout(t);
  }, [frame, playing]);

  const goTo = useCallback(
    (step: number) => {
      // Reduced motion: jump to the settled end state of that step.
      const frames = FRAMES.map((f, i) => ({ ...f, i })).filter((f) => f.s === step);
      setFrame(reduce ? frames[frames.length - 1].i : firstFrameOf(step));
    },
    [reduce]
  );

  const { s, u } = FRAMES[frame];
  return { step: s, sub: u, playing, goTo, containerRef };
}

/* ------------------------------------------------------------------ Captions */

export function StepCaptions({ t }: { t: DemoTimeline }) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold uppercase tracking-[0.14em] text-brand">How a check looks</span>
        <span className="text-[11px] font-medium px-2.5 h-6 inline-flex items-center rounded-full bg-sunken text-ink-muted">Illustration</span>
      </div>

      {/* Phones and tablets: the active step only, with step dots. */}
      <div className="lg:hidden mt-3 rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center gap-2 text-[12px] text-ink-faint">
          <span className="font-mono text-brand">0{t.step + 1}</span> of 0{DEMO_STEPS.length}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={t.step} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
            <div className="mt-1 text-[15px] font-semibold text-ink">{DEMO_STEPS[t.step].title}</div>
            <p className="mt-1 text-[13.5px] leading-relaxed text-ink-muted min-h-[60px]">{DEMO_STEPS[t.step].body}</p>
          </motion.div>
        </AnimatePresence>
        <div className="mt-3 flex gap-1.5" role="group" aria-label="Walkthrough steps">
          {DEMO_STEPS.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => t.goTo(i)}
              aria-label={`Step ${i + 1}: ${s.title}`}
              aria-current={i === t.step ? 'step' : undefined}
              className="flex-1 h-6 flex items-center"
            >
              <span className={cx('block h-1.5 w-full rounded-full transition-colors', i < t.step ? 'bg-brand/50' : i === t.step ? 'bg-brand' : 'bg-line')} />
            </button>
          ))}
        </div>
      </div>

      {/* Desktop: the full list beside the phone, active step expanded. */}
      <ol className="hidden lg:block mt-4 space-y-1" aria-label="Walkthrough steps">
        {DEMO_STEPS.map((s, i) => {
          const active = i === t.step;
          return (
            <li key={s.title}>
              <button
                type="button"
                onClick={() => t.goTo(i)}
                aria-current={active ? 'step' : undefined}
                className={cx('w-full text-left rounded-2xl px-4 py-3 transition-colors', active ? 'bg-surface border border-line' : 'border border-transparent hover:bg-sunken')}
              >
                <div className="flex items-center gap-3">
                  <span className={cx('font-mono text-[12px] w-5 shrink-0', active ? 'text-brand' : 'text-ink-faint')}>0{i + 1}</span>
                  <span className={cx('text-[14px] font-medium', active ? 'text-ink' : 'text-ink-muted')}>{s.title}</span>
                </div>
                <AnimatePresence initial={false}>
                  {active && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3 }} className="overflow-hidden">
                      <p className="pl-8 pt-1.5 pb-0.5 text-[13px] leading-relaxed text-ink-muted">{s.body}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* --------------------------------------------------------------------- Phone */

/** Screens are laid out at 360×780 (a common phone viewport) and scaled to fit the frame. */
const SCREEN_W = 360;
const SCREEN_H = 780;

export function Phone({ t }: { t: DemoTimeline }) {
  const screenRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.8);
  useLayoutEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / SCREEN_W);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { step, sub } = t;
  const screen =
    step <= 1 ? <MessagesScreen step={step} sub={sub} /> : step === 2 ? <OverviewScreen sub={sub} /> : step <= 4 ? <CheckScreen step={step} sub={sub} /> : <ResultScreen />;
  const screenKey = step <= 1 ? 'msg' : step === 2 ? 'overview' : step <= 4 ? 'check' : 'result';

  return (
    <div
      ref={t.containerRef}
      role="img"
      aria-label={`Phone showing step ${step + 1} of ${DEMO_STEPS.length}: ${DEMO_STEPS[step].title}. ${DEMO_STEPS[step].body}`}
      className="relative mx-auto w-[min(290px,78vw)] sm:w-[300px]"
    >
      {/* Side buttons */}
      <span aria-hidden="true" className="absolute -left-[3px] top-[18%] h-10 w-[3px] rounded-l bg-[#1b2230]" />
      <span aria-hidden="true" className="absolute -left-[3px] top-[27%] h-14 w-[3px] rounded-l bg-[#1b2230]" />
      <span aria-hidden="true" className="absolute -right-[3px] top-[24%] h-20 w-[3px] rounded-r bg-[#1b2230]" />
      <div aria-hidden="true" className="rounded-[46px] bg-[#0d121b] p-[10px] ring-1 ring-black/10 dark:ring-white/10">
        <div ref={screenRef} className="relative overflow-hidden rounded-[37px] bg-canvas" style={{ aspectRatio: `${SCREEN_W} / ${SCREEN_H}` }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: SCREEN_W, height: SCREEN_H, transform: `scale(${scale})` }}>
            <StatusBar />
            <div className="absolute inset-x-0 top-[44px] bottom-0">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={screenKey}
                  className="absolute inset-0"
                  initial={{ opacity: 0, x: 40 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -40 }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                >
                  {screen}
                </motion.div>
              </AnimatePresence>
            </div>
            {/* Dynamic island and home indicator */}
            <div className="absolute top-[11px] left-1/2 -translate-x-1/2 h-[26px] w-[96px] rounded-full bg-[#0d121b]" />
            <div className="absolute bottom-[7px] left-1/2 -translate-x-1/2 h-[5px] w-[120px] rounded-full bg-ink/70" />
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusBar() {
  return (
    <div className="absolute inset-x-0 top-0 h-[44px] px-7 flex items-center justify-between text-[14px] font-semibold text-ink z-10">
      <span>10:08</span>
      <span className="flex items-center gap-1.5">
        <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
          <rect x="0" y="8" width="3" height="4" rx="1" />
          <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
          <rect x="10" y="3" width="3" height="9" rx="1" />
          <rect x="15" y="0" width="3" height="12" rx="1" />
        </svg>
        <svg width="25" height="12" viewBox="0 0 25 12" fill="none">
          <rect x="0.5" y="0.5" width="21" height="11" rx="3" stroke="currentColor" opacity="0.5" />
          <rect x="2" y="2" width="15" height="8" rx="1.8" fill="currentColor" />
          <rect x="22.5" y="4" width="2" height="4" rx="1" fill="currentColor" opacity="0.5" />
        </svg>
      </span>
    </div>
  );
}

function Tap({ x, y, show }: { x: number; y: number; show: boolean }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.span
          className="absolute z-30 size-11 -ml-[22px] -mt-[22px] rounded-full bg-ink/25 ring-2 ring-ink/30 pointer-events-none"
          style={{ left: x, top: y }}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: [0.4, 1, 0.85], opacity: [0, 1, 0.9] }}
          exit={{ opacity: 0, scale: 1.3 }}
          transition={{ duration: 0.45 }}
        />
      )}
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------------ Screens */

const SCAM_LINK = 'https://nairagift-promo.example/claim';

function MessagesScreen({ step, sub }: { step: number; sub: number }) {
  const arrived = step > 0 || sub >= 1;
  const menu = step === 1 && sub === 0;
  const copied = step === 1 && sub === 1;
  return (
    <div className="absolute inset-0 flex flex-col bg-sunken">
      <div className="h-[60px] px-3 flex items-center gap-2.5 bg-surface border-b border-line">
        <ArrowLeft className="size-5 text-ink" />
        <span className="size-9 rounded-full bg-brand-soft text-brand-soft-ink inline-flex items-center justify-center text-[12px] font-semibold">+234</span>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-ink leading-tight">+234 813 ••• 4417</div>
          <div className="text-[12px] text-ink-faint">Text message</div>
        </div>
      </div>
      <div className="relative flex-1 px-3 py-4 flex flex-col gap-2.5 overflow-hidden">
        <span className="self-center text-[11px] text-ink-faint bg-surface border border-line rounded-full px-2.5 py-0.5">Today</span>
        <div className="self-end max-w-[75%] rounded-[18px] rounded-br-md bg-brand text-brand-ink px-3.5 py-2 text-[14px]">
          Hello, who is this?
          <div className="text-[10px] opacity-70 text-right mt-0.5">10:02</div>
        </div>
        {!arrived ? (
          <div className="self-start rounded-[18px] rounded-bl-md bg-surface border border-line px-4 py-3 flex gap-1">
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="size-2 rounded-full bg-ink-faint" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />
            ))}
          </div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className={cx('relative self-start max-w-[86%] rounded-[18px] rounded-bl-md bg-surface border px-3.5 py-2.5 text-[14px] leading-relaxed text-ink', menu ? 'border-brand z-20' : 'border-line')}
          >
            🎉 Congratulations! Your number won <b>₦50,000</b> in the NairaGift anniversary promo. Claim before midnight:{' '}
            <span className={cx('underline break-all', menu ? 'bg-brand/15 text-brand' : 'text-brand')}>{SCAM_LINK}</span>
            <div className="mt-2 rounded-xl bg-sunken border border-line p-2.5 flex items-center gap-2.5">
              <span className="size-9 rounded-lg bg-risk-elevated-soft text-risk-elevated-ink inline-flex items-center justify-center text-[15px]">₦</span>
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-ink truncate">NAIRAGIFT ANNIVERSARY</div>
                <div className="text-[11px] text-ink-faint truncate">Claim your ₦50,000 now</div>
              </div>
            </div>
            <div className="text-[10px] text-ink-faint text-right mt-1">10:07</div>
          </motion.div>
        )}

        <AnimatePresence>
          {menu && (
            <>
              <motion.div className="absolute inset-0 bg-ink/30 z-10" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
              <motion.div
                className="absolute left-4 top-[300px] z-20 w-[200px] rounded-2xl bg-surface border border-line overflow-hidden text-[14px] text-ink"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
              >
                <div className="h-11 px-4 flex items-center justify-between bg-sunken">
                  Copy link <Copy className="size-4" />
                </div>
                <div className="h-11 px-4 flex items-center justify-between border-t border-line">
                  Open link <ArrowRight className="size-4" />
                </div>
                <div className="h-11 px-4 flex items-center justify-between border-t border-line">
                  Share <Share2 className="size-4" />
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
        <Tap x={110} y={322} show={menu} />
        <AnimatePresence>
          {copied && (
            <motion.div
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 h-10 px-4 rounded-full bg-ink text-canvas text-[13px] font-medium inline-flex items-center gap-2 whitespace-nowrap"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <Check className="size-4" weight="bold" /> Link copied
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="h-[64px] px-3 flex items-center gap-2 bg-surface border-t border-line">
        <Camera className="size-5 text-ink-faint" />
        <div className="flex-1 h-10 rounded-full border border-line px-4 flex items-center text-[14px] text-ink-faint">Text message</div>
        <span className="size-10 rounded-full bg-brand text-brand-ink inline-flex items-center justify-center">
          <Send className="size-4" />
        </span>
      </div>
    </div>
  );
}

function AppHeader({ title }: { title: string }) {
  return (
    <div className="h-[56px] px-4 flex items-center gap-2.5 bg-canvas border-b border-line">
      <LogoMark className="size-8" />
      <span className="text-[16px] font-semibold text-ink">{title}</span>
      <span className="ml-auto flex items-center gap-4 text-ink">
        <Search className="size-5" />
        <Moon className="size-5" />
        <span className="size-8 rounded-full bg-brand-soft text-brand-soft-ink inline-flex items-center justify-center text-[11px] font-semibold">AO</span>
      </span>
    </div>
  );
}

function BottomNav({ active }: { active: 'home' | 'verify' | 'history' | 'more' }) {
  const items = [
    { k: 'home', label: 'Home', Icon: LayoutDashboard },
    { k: 'verify', label: 'Verify', Icon: Scan },
    { k: 'history', label: 'History', Icon: History },
    { k: 'more', label: 'More', Icon: MoreHorizontal },
  ] as const;
  return (
    <div className="absolute inset-x-0 bottom-0 h-[70px] pb-3 bg-surface border-t border-line grid grid-cols-4">
      {items.map(({ k, label, Icon }) => (
        <div key={k} className="flex flex-col items-center justify-center gap-1">
          <span className={cx('h-7 w-12 rounded-full inline-flex items-center justify-center', active === k ? 'bg-brand-soft text-brand' : 'text-ink-muted')}>
            <Icon className="size-5" weight={active === k ? 'bold' : 'outline'} />
          </span>
          <span className={cx('text-[11px]', active === k ? 'text-ink font-medium' : 'text-ink-muted')}>{label}</span>
        </div>
      ))}
    </div>
  );
}

function OverviewScreen({ sub }: { sub: number }) {
  const tiles = [
    { label: 'Document', Icon: FileCheck2 },
    { label: 'QR code', Icon: QrCode },
    { label: 'Link', Icon: Globe },
  ];
  const stats = [
    ['Documents analysed', '4', '+4 in the last 7 days', 'text-ink'],
    ['QR codes scanned', '2', '+2 in the last 7 days', 'text-ink'],
    ['Threats detected', '3', '+1 in the last 7 days', 'text-risk-critical-ink'],
    ['Suspicious documents', '1', 'None in the last 7 days', 'text-risk-elevated-ink'],
  ];
  return (
    <div className="absolute inset-0 bg-canvas">
      <AppHeader title="ChekueIT" />
      <div className="px-3.5 pt-4">
        <div className="text-[22px] font-semibold text-ink">Overview</div>
        <div className="text-[13px] text-ink-muted mt-0.5">Your verification activity.</div>
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          {tiles.map(({ label, Icon }) => (
            <div key={label} className={cx('rounded-2xl border bg-surface h-[104px] flex flex-col items-center justify-center gap-2', label === 'Link' && sub === 1 ? 'border-brand' : 'border-line')}>
              <span className="size-11 rounded-full bg-brand-soft text-brand inline-flex items-center justify-center">
                <Icon className="size-5" weight="bold" />
              </span>
              <span className="text-[13px] font-medium text-ink">{label}</span>
            </div>
          ))}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2.5">
          {stats.map(([l, n, d, c]) => (
            <div key={l} className="rounded-2xl border border-line bg-surface p-3.5">
              <div className="text-[12px] text-ink-muted">{l}</div>
              <div className={cx('text-[26px] font-semibold mt-1', c)}>{n}</div>
              <div className="text-[11px] text-ink-faint">{d}</div>
            </div>
          ))}
        </div>
      </div>
      <Tap x={298} y={118} show={sub === 1} />
      <BottomNav active="home" />
    </div>
  );
}

const ANALYSIS_LINES = ['Following redirects safely (private networks blocked)', 'Checking TLS certificate and domain age', 'Querying threat-intelligence feeds'];

function CheckScreen({ step, sub }: { step: number; sub: number }) {
  const filled = step === 4 || sub >= 1;
  const pressed = step === 3 && sub === 2;
  const analysing = step === 4;
  return (
    <div className="absolute inset-0 bg-canvas">
      <AppHeader title="Check a link" />
      <div className="px-3.5 pt-4">
        <div className="text-[22px] font-semibold text-ink">Check a link</div>
        <div className="text-[13px] text-ink-muted mt-0.5 leading-snug">Find out where a link really goes and whether it’s phishing, before anyone opens it.</div>
        <div className="mt-4 rounded-2xl border border-line bg-surface p-3.5">
          <div className="text-[13px] font-medium text-ink">Link to check</div>
          <div className="mt-2 flex gap-2">
            <div
              className={cx(
                'flex-1 min-w-0 h-11 rounded-xl border px-3 flex items-center gap-2 font-mono text-[13px]',
                filled ? 'border-brand bg-brand-soft/40 text-ink' : 'border-line-strong text-ink-faint'
              )}
            >
              <Link2 className="size-4 text-ink-faint shrink-0" />
              <span className="truncate">{filled ? SCAM_LINK : 'https://…'}</span>
            </div>
            <span className={cx('size-11 rounded-full border inline-flex items-center justify-center shrink-0', step === 3 && sub === 0 ? 'border-brand text-brand' : 'border-line-strong text-ink')}>
              <Paste className="size-4" />
            </span>
          </div>
          <div className="mt-1.5 text-[11.5px] text-ink-faint">Paste a link from an SMS, email, WhatsApp message or website.</div>
          <div className="mt-3 rounded-xl border border-line px-3 py-2.5 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium text-ink">
                Add context <span className="text-[11px] text-brand font-normal">Optional</span>
              </div>
              <div className="text-[11px] text-ink-muted">Say what the link claims to be.</div>
            </div>
            <ChevronDown className="size-4 text-ink-faint" />
          </div>
          {analysing && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-3 rounded-xl border border-line p-3 overflow-hidden">
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <motion.span className="size-2 rounded-full bg-brand" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1, repeat: Infinity }} />
                Analysing…
              </div>
              <ul className="mt-2 space-y-1.5">
                {ANALYSIS_LINES.map((l, i) => {
                  const done = sub > i;
                  const current = sub === i;
                  return (
                    <li key={l} className={cx('flex items-start gap-2 text-[12px] leading-snug', done || current ? 'text-ink-muted' : 'text-ink-faint/60')}>
                      <span className="mt-0.5 size-3.5 shrink-0 inline-flex items-center justify-center">
                        {done ? <Check className="size-3.5 text-brand" weight="bold" /> : current ? <Loader2 className="size-3 animate-spin text-brand" /> : <span className="size-1.5 rounded-full bg-line-strong" />}
                      </span>
                      {l}
                    </li>
                  );
                })}
              </ul>
            </motion.div>
          )}
          <div
            className={cx(
              'mt-3 h-12 rounded-full text-[15px] font-semibold inline-flex items-center justify-center gap-2 w-full transition-all',
              analysing ? 'bg-brand/50 text-brand-ink' : filled ? 'bg-brand text-brand-ink' : 'bg-brand/40 text-brand-ink',
              pressed && 'scale-[0.97]'
            )}
          >
            {analysing ? <Loader2 className="size-4 animate-spin" /> : <Globe className="size-4" />}
            {analysing ? 'Checking link…' : 'Check link'}
          </div>
          <div className="mt-2 text-[11px] text-ink-faint text-center">ChekueIT visits the link from its own server, so nothing opens on your device.</div>
        </div>
      </div>
      <Tap x={318} y={226} show={step === 3 && sub === 0} />
      <Tap x={180} y={analysing ? 0 : 391} show={pressed} />
      <BottomNav active="verify" />
    </div>
  );
}

function ResultScreen() {
  const reveal = (i: number, children: ReactNode) => (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.12 }}>
      {children}
    </motion.div>
  );
  return (
    <div className="absolute inset-0 bg-canvas">
      <AppHeader title="Results" />
      <div className="px-3.5 pt-3">
        <div className="rounded-2xl border border-line bg-surface p-4">
          {reveal(0, <div className="font-mono text-[11px] text-ink-faint">CHK-20261206-7A2F9C · URL · 10:08 AM</div>)}
          {reveal(1, <div className="mt-1.5 text-[19px] font-semibold text-ink break-all leading-snug">nairagift-promo.example</div>)}
          {reveal(
            2,
            <p className="mt-1.5 text-[13px] text-ink-muted leading-snug">Reported as a phishing site. The website was registered 2 days ago and asks for card details.</p>
          )}
          {reveal(
            3,
            <div className="mt-3 flex items-center gap-2.5">
              <span className="h-7 px-2.5 rounded-full bg-risk-critical-soft text-risk-critical-ink text-[12px] font-semibold inline-flex items-center gap-1.5">
                <AlertOctagon className="size-3.5" weight="bold" /> Critical risk
              </span>
              <span className="font-mono text-[13px] font-semibold text-risk-critical-ink">92</span>
              <span className="flex-1 h-1.5 rounded-full bg-line overflow-hidden">
                <motion.span className="block h-full bg-risk-critical rounded-full" initial={{ width: 0 }} animate={{ width: '92%' }} transition={{ delay: 0.6, duration: 0.8 }} />
              </span>
            </div>
          )}
          {reveal(
            4,
            <div className="mt-3 flex gap-2">
              <span className="h-9 px-3.5 rounded-full border border-line text-[13px] text-ink inline-flex items-center gap-1.5">
                <Share2 className="size-3.5" /> Share
              </span>
              <span className="h-9 px-3.5 rounded-full bg-ink text-canvas text-[13px] inline-flex items-center gap-1.5">
                <Download className="size-3.5" /> Export to PDF
              </span>
            </div>
          )}
        </div>
        {reveal(
          5,
          <div className="mt-2.5 rounded-2xl border border-line bg-surface p-4">
            <div className="text-[14px] font-semibold text-ink">Recommended Actions</div>
            <ul className="mt-2 space-y-2 text-[13px] text-ink-muted leading-snug">
              <li className="flex gap-2">
                <ChevronRight className="size-4 text-brand shrink-0 mt-0.5" />
                Do NOT open this link or enter card, bank or personal details.
              </li>
              <li className="flex gap-2">
                <ChevronRight className="size-4 text-brand shrink-0 mt-0.5" />
                Delete the message and warn whoever forwarded it to you.
              </li>
            </ul>
          </div>
        )}
        {reveal(
          6,
          <div className="mt-2.5 rounded-2xl border border-line bg-surface p-4">
            <div className="text-[14px] font-semibold text-ink">What ChekueIT found</div>
            <ul className="mt-2 space-y-1.5 text-[12.5px] text-ink-muted">
              <li>• Listed by a phishing feed</li>
              <li>• Domain registered 2 days ago</li>
              <li>• Page asks for card number and PIN</li>
            </ul>
          </div>
        )}
      </div>
      <BottomNav active="history" />
    </div>
  );
}
