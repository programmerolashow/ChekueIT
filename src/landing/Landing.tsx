/**
 * Public landing page, shown at "/" to signed-out visitors who did not ask for
 * an app screen (no #/route). Everything here describes what the product does
 * today: demos are simulated and labelled, the risk bands are the ones the
 * analyzers use, and the API example is the documented OpenAPI example.
 *
 * Sign-in calls the existing signInWithGoogle(); there is no other sign-in path.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { signInWithGoogle } from '../lib/auth';
import { exampleMeta, exampleUrlVerification } from '../shared/openapi';
import { LogoMark } from '../components/shell/Shell';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Diploma,
  FileCheck2,
  Globe,
  Lock,
  Loader2,
  Moon,
  Plug,
  QrCode,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Share2,
  Sun,
  Terminal,
  UserCheck,
  type IconComponent,
} from '../components/ui/icons';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ------------------------------------------------------------------ Risk bands
 * Mirror of classifyRiskScore() in src/server/urlAnalyzer.ts and riskTone() in
 * primitives: 0–19 low, 20–39 moderate, 40–59 elevated, 60–79 high, 80–100 critical.
 */
type Band = 'low' | 'moderate' | 'elevated' | 'high' | 'critical';
const BANDS: Array<{ key: Band; label: string; min: number; max: number; meaning: string }> = [
  { key: 'low', label: 'Low Risk', min: 0, max: 19, meaning: 'No provider flagged it and nothing suspicious was found. Still read the limitations.' },
  { key: 'moderate', label: 'Moderate Risk', min: 20, max: 39, meaning: 'Minor signals worth noticing, such as a young domain or an unusual redirect.' },
  { key: 'elevated', label: 'Elevated Risk', min: 40, max: 59, meaning: 'Several warning signs. Confirm through a channel you already trust before acting.' },
  { key: 'high', label: 'High Risk', min: 60, max: 79, meaning: 'Strong indicators of fraud or impersonation. Do not pay, sign in or share details.' },
  { key: 'critical', label: 'Critical Risk', min: 80, max: 100, meaning: 'Known malicious or clearly forged. Stop and report it.' },
];
const bandOf = (score: number) => BANDS.find((b) => score >= b.min && score <= b.max) ?? BANDS[4];
const BAND_STYLE: Record<Band, { mark: string; soft: string; ink: string }> = {
  low: { mark: 'bg-risk-low', soft: 'bg-risk-low-soft', ink: 'text-risk-low-ink' },
  moderate: { mark: 'bg-risk-moderate', soft: 'bg-risk-moderate-soft', ink: 'text-risk-moderate-ink' },
  elevated: { mark: 'bg-risk-elevated', soft: 'bg-risk-elevated-soft', ink: 'text-risk-elevated-ink' },
  high: { mark: 'bg-risk-high', soft: 'bg-risk-high-soft', ink: 'text-risk-high-ink' },
  critical: { mark: 'bg-risk-critical', soft: 'bg-risk-critical-soft', ink: 'text-risk-critical-ink' },
};

/* -------------------------------------------------------------------- Helpers */

function useSignIn() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Google sign-in failed.');
      setBusy(false);
    }
  };
  return { busy, error, signIn };
}

function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('chekueit_theme_v1', next ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
    setDark(next);
  };
  return [dark, toggle];
}

const scrollToId = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-brand">{children}</div>;
}

function SectionHead({ eyebrow, title, intro, center }: { eyebrow: string; title: ReactNode; intro?: ReactNode; center?: boolean }) {
  return (
    <Reveal className={cx('max-w-2xl', center && 'mx-auto text-center')}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="mt-3 text-3xl sm:text-4xl font-semibold tracking-tight text-ink text-balance">{title}</h2>
      {intro && <p className="mt-4 text-[15px] sm:text-base leading-relaxed text-ink-muted text-pretty">{intro}</p>}
    </Reveal>
  );
}

function PillLink({ href, children, primary, className }: { href: string; children: ReactNode; primary?: boolean; className?: string }) {
  return (
    <a
      href={href}
      className={cx(
        'h-11 px-5 rounded-full inline-flex items-center justify-center gap-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40',
        primary ? 'bg-brand text-brand-ink hover:bg-brand-hover' : 'border border-line-strong text-ink hover:bg-sunken',
        className
      )}
    >
      {children}
    </a>
  );
}

function GoogleButton({ signIn, label = 'Sign in with Google', className }: { signIn: ReturnType<typeof useSignIn>; label?: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={signIn.signIn}
      disabled={signIn.busy}
      className={cx(
        'h-11 px-5 rounded-full inline-flex items-center justify-center gap-2.5 text-sm font-medium border border-line-strong bg-surface text-ink hover:bg-sunken transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40',
        className
      )}
    >
      {signIn.busy ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
          <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
          <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
          <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
          <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
        </svg>
      )}
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------- Header */

function Header({ signIn }: { signIn: ReturnType<typeof useSignIn> }) {
  const [dark, toggleTheme] = useTheme();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const navBtn = (id: string, label: string) => (
    <button type="button" onClick={() => scrollToId(id)} className="h-9 px-3 rounded-full text-[13px] font-medium text-ink-muted hover:text-ink hover:bg-sunken transition-colors">
      {label}
    </button>
  );
  return (
    <header className={cx('sticky top-0 z-30 transition-colors', scrolled ? 'bg-canvas/85 backdrop-blur border-b border-line' : 'border-b border-transparent')}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-2">
        <a href="/" className="flex items-center gap-2 shrink-0 mr-2" aria-label="ChekueIT home">
          <LogoMark className="size-7" />
          <span className="font-semibold text-ink tracking-tight">ChekueIT</span>
        </a>
        <nav className="hidden md:flex items-center gap-0.5" aria-label="Sections">
          {navBtn('demo', 'Demo')}
          {navBtn('features', 'Features')}
          {navBtn('how', 'How it works')}
          {navBtn('risk', 'Risk scale')}
          <a href="/developers" className="h-9 px-3 rounded-full text-[13px] font-medium text-ink-muted hover:text-ink hover:bg-sunken inline-flex items-center transition-colors">
            Developers
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="size-9 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-sunken"
          >
            {dark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>
          <button
            type="button"
            onClick={signIn.signIn}
            disabled={signIn.busy}
            className="hidden sm:inline-flex h-9 px-4 rounded-full items-center text-[13px] font-medium text-ink hover:bg-sunken disabled:opacity-60"
          >
            {signIn.busy ? 'Opening Google…' : 'Sign in'}
          </button>
          <a href="/#/dashboard" className="h-9 px-4 rounded-full bg-brand text-brand-ink text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-brand-hover">
            Open app <ArrowRight className="size-3.5" />
          </a>
        </div>
      </div>
    </header>
  );
}

/* --------------------------------------------------------------------- Hero */

const HERO_STEPS = [
  { label: 'Followed 3 redirects safely', Icon: ArrowUpRight },
  { label: 'TLS certificate issued 2 days ago', Icon: Lock },
  { label: 'Domain registered this week', Icon: Globe },
  { label: 'Listed by a phishing feed', Icon: ShieldAlert },
];
const HERO_SCORE = 86;

function HeroVisual() {
  const reduce = useReducedMotion();
  const [step, setStep] = useState(reduce ? HERO_STEPS.length + 1 : 0);
  useEffect(() => {
    if (reduce) return;
    const t = window.setTimeout(() => setStep((s) => (s > HERO_STEPS.length + 4 ? 0 : s + 1)), step === 0 ? 900 : 750);
    return () => window.clearTimeout(t);
  }, [step, reduce]);
  const done = step > HERO_STEPS.length;
  const band = bandOf(HERO_SCORE);
  const style = BAND_STYLE[band.key];
  return (
    <div className="relative" aria-label="Illustration of a link check using sample data" role="img">
      <div aria-hidden="true" className="absolute -inset-6 rounded-[36px] bg-gradient-to-br from-brand/15 via-transparent to-risk-critical/10 blur-2xl" />
      <div aria-hidden="true" className="relative rounded-[28px] border border-line bg-surface p-5 sm:p-6">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Link check</span>
          <span className="text-[11px] font-medium px-2.5 h-6 inline-flex items-center rounded-full bg-sunken text-ink-muted">Sample data</span>
        </div>
        <div className="mt-3 h-11 px-4 rounded-full bg-sunken border border-line flex items-center gap-2 font-mono text-[13px] text-ink overflow-hidden">
          <Globe className="size-4 text-ink-faint shrink-0" />
          <span className="truncate">https://refund-claim.example/verify-account</span>
        </div>
        <ul className="mt-4 space-y-2">
          {HERO_STEPS.map((s, i) => {
            const shown = step > i;
            const last = i === HERO_STEPS.length - 1;
            return (
              <li key={s.label} className={cx('flex items-center gap-3 h-9 px-3 rounded-full transition-all duration-500', shown ? 'opacity-100 bg-sunken/70' : 'opacity-30')}>
                <span className={cx('size-5 rounded-full inline-flex items-center justify-center shrink-0', shown ? (last ? 'bg-risk-critical text-white' : 'bg-brand text-brand-ink') : 'bg-line')}>
                  {shown ? last ? <AlertTriangle className="size-3" weight="bold" /> : <Check className="size-3" weight="bold" /> : null}
                </span>
                <span className="text-[13px] text-ink truncate">{s.label}</span>
              </li>
            );
          })}
        </ul>
        <div className={cx('mt-4 rounded-2xl p-4 flex items-center gap-4 transition-all duration-500', done ? style.soft : 'bg-sunken')}>
          <ScoreRing score={done ? HERO_SCORE : 0} band={done ? band.key : null} />
          <div className="min-w-0">
            <div className={cx('text-sm font-semibold', done ? style.ink : 'text-ink-faint')}>{done ? band.label : 'Analysing…'}</div>
            <div className="text-[12px] text-ink-muted mt-0.5 leading-snug">{done ? 'Do not sign in or pay through this link.' : 'Checking the destination, not just the text.'}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ScoreRing({ score, band, size = 64 }: { score: number; band: Band | null; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const color = band ? `var(--risk-${band})` : 'var(--line-strong)';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - score / 100)}
          style={{ transition: 'stroke-dashoffset 900ms cubic-bezier(.22,1,.36,1), stroke 300ms' }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[15px] font-semibold tabular-nums text-ink">{score}</span>
    </div>
  );
}

function Hero({ signIn }: { signIn: ReturnType<typeof useSignIn> }) {
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.5] dark:opacity-[0.35] [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
        style={{ backgroundImage: 'linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)', backgroundSize: '44px 44px' }}
      />
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-14 sm:pt-20 pb-16 sm:pb-24 grid lg:grid-cols-[1.1fr_1fr] gap-12 lg:gap-16 items-center">
        <Reveal>
          <span className="inline-flex items-center gap-2 h-7 px-3 rounded-full border border-line bg-surface text-[12px] font-medium text-ink-muted">
            <ShieldCheck className="size-3.5 text-brand" weight="bold" /> Links · QR codes · Documents
          </span>
          <h1 className="mt-5 text-[44px] leading-[1.02] sm:text-6xl lg:text-[68px] font-semibold tracking-[-0.035em] text-ink text-balance">
            Verify Before
            <br />
            You Trust.
          </h1>
          <p className="mt-6 text-base sm:text-lg leading-relaxed text-ink-muted max-w-xl text-pretty">
            ChekueIT checks suspicious links, QR codes and documents before you act on them, then explains the risk in plain language: what it found, what it
            could not check, and what to do next.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <PillLink href="/#/url" primary>
              Check a link now <ArrowRight className="size-4" />
            </PillLink>
            <GoogleButton signIn={signIn} />
          </div>
          {signIn.error && (
            <p role="alert" className="mt-3 text-sm text-risk-critical-ink">
              {signIn.error}
            </p>
          )}
          <p className="mt-4 text-[13px] text-ink-faint">Try it without an account. Sign in to keep your history and share signed reports.</p>
        </Reveal>
        <Reveal delay={0.1}>
          <HeroVisual />
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Demo */

type DemoKind = 'url' | 'qr' | 'document';
interface Sample {
  id: string;
  input: string;
  score: number;
  checks: Array<{ ok: boolean; text: string }>;
  advice: string;
}
const DEMOS: Record<DemoKind, { label: string; Icon: IconComponent; route: string; cta: string; inputLabel: string; samples: Sample[] }> = {
  url: {
    label: 'Link',
    Icon: Globe,
    route: '/#/url',
    cta: 'Check a real link',
    inputLabel: 'Link received by SMS',
    samples: [
      {
        id: 'u1',
        input: 'https://bank-alert.example/unlock?acct=…',
        score: 91,
        checks: [
          { ok: false, text: 'Listed by a phishing threat-intelligence feed' },
          { ok: false, text: 'Page asks for a card PIN and one-time code' },
          { ok: false, text: 'Domain registered 3 days ago' },
          { ok: true, text: 'Redirects followed without leaving the public internet' },
        ],
        advice: 'Do not enter any details. Contact your bank using the number on your card.',
      },
      {
        id: 'u2',
        input: 'https://promo-giveaway.example/claim',
        score: 47,
        checks: [
          { ok: true, text: 'No threat-intelligence provider flagged it' },
          { ok: false, text: 'Domain is less than a month old' },
          { ok: false, text: 'Link text names a brand the domain does not belong to' },
          { ok: true, text: 'Valid TLS certificate' },
        ],
        advice: 'Confirm the offer on the brand’s official website or app before going further.',
      },
      {
        id: 'u3',
        input: 'https://www.example.com/',
        score: 6,
        checks: [
          { ok: true, text: 'No threat-intelligence provider flagged it' },
          { ok: true, text: 'Long-established domain' },
          { ok: true, text: 'No credential capture on the page' },
          { ok: true, text: 'Valid TLS certificate' },
        ],
        advice: 'No warning signs found. Stay careful with unexpected payment or login requests.',
      },
    ],
  },
  qr: {
    label: 'QR code',
    Icon: QrCode,
    route: '/#/qr',
    cta: 'Scan a real QR code',
    inputLabel: 'Decoded from a sticker on a parking meter',
    samples: [
      {
        id: 'q1',
        input: 'https://pay-parking.example/p?id=4471',
        score: 72,
        checks: [
          { ok: false, text: 'QR payload opens a payment page on an unrelated domain' },
          { ok: false, text: 'Domain registered last week' },
          { ok: true, text: 'Not yet listed by threat-intelligence providers' },
          { ok: true, text: 'Valid TLS certificate' },
        ],
        advice: 'Pay through the operator’s official app or at the counter instead.',
      },
      {
        id: 'q2',
        input: 'WIFI:T:WPA;S:Cafe-Guest;P:••••••;;',
        score: 12,
        checks: [
          { ok: true, text: 'Payload is a Wi-Fi network, not a link' },
          { ok: true, text: 'No web destination to visit' },
          { ok: true, text: 'Nothing malicious detected in the payload' },
        ],
        advice: 'Only join networks you expect to find at this location.',
      },
    ],
  },
  document: {
    label: 'Document',
    Icon: FileCheck2,
    route: '/#/documents',
    cta: 'Check a real document',
    inputLabel: 'Uploaded certificate (PDF)',
    samples: [
      {
        id: 'd1',
        input: 'degree-certificate.pdf',
        score: 64,
        checks: [
          { ok: false, text: 'Issue date does not match the dates stated elsewhere on the page' },
          { ok: false, text: 'Font in the name field differs from the rest of the page' },
          { ok: false, text: 'Issuer has not published this document on ChekueIT' },
          { ok: true, text: 'Embedded QR code points to the issuer’s real domain' },
        ],
        advice: 'Ask the issuing institution to confirm the certificate before relying on it.',
      },
      {
        id: 'd2',
        input: 'payment-receipt.png',
        score: 28,
        checks: [
          { ok: true, text: 'Layout and fields are internally consistent' },
          { ok: false, text: 'Image was re-saved by an editing app' },
          { ok: true, text: 'Amounts and totals add up' },
        ],
        advice: 'Confirm the payment arrived in your account before releasing goods.',
      },
    ],
  },
};

function Demo() {
  const reduce = useReducedMotion();
  const [kind, setKind] = useState<DemoKind>('url');
  const [sampleIdx, setSampleIdx] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [shown, setShown] = useState(0);
  const demo = DEMOS[kind];
  const sample = demo.samples[Math.min(sampleIdx, demo.samples.length - 1)];
  const timers = useRef<number[]>([]);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(() => clear, []);

  const reset = () => {
    clear();
    setPhase('idle');
    setShown(0);
  };

  const run = () => {
    clear();
    if (reduce) {
      setShown(sample.checks.length);
      setPhase('done');
      return;
    }
    setPhase('running');
    setShown(0);
    sample.checks.forEach((_, i) => timers.current.push(window.setTimeout(() => setShown(i + 1), 450 * (i + 1))));
    timers.current.push(window.setTimeout(() => setPhase('done'), 450 * (sample.checks.length + 1)));
  };

  const band = bandOf(sample.score);
  const style = BAND_STYLE[band.key];
  const tabs: DemoKind[] = ['url', 'qr', 'document'];

  return (
    <section id="demo" className="scroll-mt-20 py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead
          eyebrow="Interactive demo"
          title="See how a check reads."
          intro="Pick a sample and run it. These demos are simulated in your browser with sample data and send nothing to our servers. Real checks run on the live analyzers."
        />
        <Reveal className="mt-10 rounded-[28px] border border-line bg-surface overflow-hidden">
          <div role="tablist" aria-label="Demo type" className="flex gap-1 p-2 border-b border-line overflow-x-auto">
            {tabs.map((k) => {
              const d = DEMOS[k];
              const active = k === kind;
              return (
                <button
                  key={k}
                  role="tab"
                  aria-selected={active}
                  aria-controls="demo-panel"
                  id={`demo-tab-${k}`}
                  onClick={() => {
                    setKind(k);
                    setSampleIdx(0);
                    reset();
                  }}
                  className={cx(
                    'h-10 px-4 rounded-full inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap transition-colors',
                    active ? 'bg-sunken text-ink' : 'text-ink-muted hover:text-ink'
                  )}
                >
                  <d.Icon className="size-4" weight={active ? 'bold' : 'outline'} />
                  {d.label}
                </button>
              );
            })}
            <span className="ml-auto self-center shrink-0 text-[11px] font-medium px-2.5 h-6 inline-flex items-center rounded-full bg-risk-elevated-soft text-risk-elevated-ink">
              Simulated · sample data
            </span>
          </div>
          <div id="demo-panel" role="tabpanel" aria-labelledby={`demo-tab-${kind}`} className="grid lg:grid-cols-2">
            <div className="p-5 sm:p-8 border-b lg:border-b-0 lg:border-r border-line">
              <div className="text-[12px] font-medium text-ink-faint">{demo.inputLabel}</div>
              <div className="mt-2 h-12 px-4 rounded-full bg-sunken border border-line flex items-center gap-2 font-mono text-[13px] text-ink overflow-hidden">
                <demo.Icon className="size-4 text-ink-faint shrink-0" />
                <span className="truncate">{sample.input}</span>
              </div>
              <div className="mt-4 text-[12px] font-medium text-ink-faint">Samples</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {demo.samples.map((s, i) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSampleIdx(i);
                      reset();
                    }}
                    aria-pressed={i === sampleIdx}
                    className={cx(
                      'h-8 px-3 rounded-full text-[12px] font-medium border transition-colors',
                      i === sampleIdx ? 'border-brand text-brand bg-brand-soft' : 'border-line text-ink-muted hover:text-ink'
                    )}
                  >
                    Sample {i + 1}
                  </button>
                ))}
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={run}
                  disabled={phase === 'running'}
                  className="h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium inline-flex items-center gap-2 hover:bg-brand-hover disabled:opacity-60"
                >
                  {phase === 'running' ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" weight="bold" />}
                  {phase === 'done' ? 'Run again' : 'Run sample check'}
                </button>
                <PillLink href={demo.route}>
                  {demo.cta} <ArrowRight className="size-4" />
                </PillLink>
              </div>
            </div>
            <div className="p-5 sm:p-8 bg-raised min-h-[340px]" aria-live="polite">
              {phase === 'idle' ? (
                <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center text-ink-faint">
                  <Shield className="size-8" />
                  <p className="mt-3 text-sm">Run the sample to see the result.</p>
                </div>
              ) : (
                <div>
                  <ul className="space-y-2">
                    <AnimatePresence initial={false}>
                      {sample.checks.slice(0, shown).map((c) => (
                        <motion.li
                          key={c.text}
                          initial={reduce ? false : { opacity: 0, x: -8 }}
                          animate={{ opacity: 1, x: 0 }}
                          className="flex items-start gap-3 py-2 px-3 rounded-2xl bg-surface border border-line"
                        >
                          {c.ok ? (
                            <CheckCircle2 className="size-[18px] text-risk-low shrink-0 mt-px" weight="bold" />
                          ) : (
                            <AlertTriangle className="size-[18px] text-risk-high shrink-0 mt-px" weight="bold" />
                          )}
                          <span className="text-[13px] text-ink leading-snug">{c.text}</span>
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ul>
                  {phase === 'done' && (
                    <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cx('mt-4 rounded-2xl p-4 flex items-center gap-4', style.soft)}>
                      <ScoreRing score={sample.score} band={band.key} />
                      <div className="min-w-0">
                        <div className={cx('text-sm font-semibold', style.ink)}>
                          {band.label} · {sample.score}/100
                        </div>
                        <p className="text-[13px] text-ink-muted mt-1 leading-snug">{sample.advice}</p>
                      </div>
                    </motion.div>
                  )}
                </div>
              )}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- Features */

const FEATURES: Array<{ Icon: IconComponent; title: string; body: string }> = [
  {
    Icon: Globe,
    title: 'Link checks',
    body: 'Follows redirects safely, inspects TLS, domain age and lexical signals, and asks threat-intelligence providers such as Google Safe Browsing, URLhaus and OpenPhish.',
  },
  { Icon: QrCode, title: 'QR code scanning', body: 'Scan with your camera, or upload a photo or PDF. The decoded content is analysed before you open it.' },
  {
    Icon: FileCheck2,
    title: 'Document checks',
    body: 'Certificates, IDs, letters and receipts are reviewed for inconsistencies, embedded QR codes and, where the issuer publishes them, a match against their records.',
  },
  { Icon: ClipboardList, title: 'History and full results', body: 'Every check is saved with its findings, recommendations and limitations, so you can come back to it.' },
  { Icon: Share2, title: 'Signed share links', body: 'Reports are signed on our server. Only signed reports can be shared, so a result cannot be faked under the ChekueIT name.' },
  { Icon: Building2, title: 'Organizations', body: 'Publish the documents you issue so others can check them, and run link checks in bulk.' },
  { Icon: Plug, title: 'Developer API', body: 'REST endpoints for links, QR codes and documents, with API keys, usage, signed webhooks and a playground.' },
  { Icon: ShieldAlert, title: 'Risk alerts', body: 'High and Critical results are flagged the moment they come back, so they are hard to miss.' },
];

function Features() {
  return (
    <section id="features" className="scroll-mt-20 py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="What it does" title="One place to check what you were sent." intro="Everything below is available in ChekueIT today." />
        <div className="mt-12 grid gap-px bg-line border border-line rounded-[28px] overflow-hidden sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 4) * 0.05} className="bg-surface p-6 group">
              <span className="size-10 rounded-full bg-brand-soft text-brand-soft-ink inline-flex items-center justify-center transition-transform duration-300 group-hover:-translate-y-0.5">
                <f.Icon className="size-5" weight="bold" />
              </span>
              <h3 className="mt-4 text-[15px] font-semibold text-ink">{f.title}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{f.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- How it works */

function HowItWorks() {
  const steps = [
    { n: '01', title: 'Submit', body: 'Paste a link, scan or upload a QR code, or upload a document. You can add what it claims to be for extra context.' },
    { n: '02', title: 'Analyze', body: 'The destination, content and file are checked against live signals and threat-intelligence providers. Private networks are never fetched.' },
    { n: '03', title: 'Understand', body: 'You get a 0–100 risk score, a classification, plain-language findings and recommendations, and the limits of what could be checked.' },
  ];
  return (
    <section id="how" className="scroll-mt-20 py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="How it works" title="Three steps, no guesswork." />
        <ol className="mt-12 grid gap-4 md:grid-cols-3">
          {steps.map((s, i) => (
            <Reveal key={s.n} delay={i * 0.08} className="relative rounded-[28px] border border-line bg-surface p-6 sm:p-7">
              <li className="list-none">
                <div className="font-mono text-sm text-brand">{s.n}</div>
                <h3 className="mt-6 text-xl font-semibold text-ink">{s.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-ink-muted">{s.body}</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Risk scale */

function RiskScale() {
  const [score, setScore] = useState(52);
  const band = bandOf(score);
  const style = BAND_STYLE[band.key];
  return (
    <section id="risk" className="scroll-mt-20 py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid lg:grid-cols-[1fr_1.2fr] gap-10 lg:gap-16 items-center">
        <SectionHead
          eyebrow="Risk scale"
          title="Every score lands in one of five bands."
          intro="Drag the slider. These are the same thresholds ChekueIT uses to classify every link, QR code and document."
        />
        <Reveal className="rounded-[28px] border border-line bg-surface p-6 sm:p-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-[12px] font-medium text-ink-faint">Risk score</div>
              <div className="text-5xl font-semibold tabular-nums tracking-tight text-ink">{score}</div>
            </div>
            <span className={cx('h-8 px-3.5 rounded-full inline-flex items-center text-sm font-semibold', style.soft, style.ink)}>{band.label}</span>
          </div>
          <div className="mt-6 relative">
            <div className="flex h-3 rounded-full overflow-hidden gap-0.5" aria-hidden="true">
              {BANDS.map((b) => (
                <div key={b.key} className={cx(BAND_STYLE[b.key].mark, 'transition-opacity', b.key === band.key ? 'opacity-100' : 'opacity-35')} style={{ flex: b.max - b.min + 1 }} />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={score}
              onChange={(e) => setScore(Number(e.target.value))}
              aria-label="Risk score"
              aria-valuetext={`${score}, ${band.label}`}
              className="absolute inset-x-0 -top-1.5 w-full h-6 opacity-0 cursor-pointer"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-1.5 size-6 rounded-full border-[3px] border-surface bg-ink"
              style={{ left: `calc(${score}% - ${score * 0.24}px)` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-ink-faint tabular-nums" aria-hidden="true">
            <span>0</span>
            <span>20</span>
            <span>40</span>
            <span>60</span>
            <span>80</span>
            <span>100</span>
          </div>
          <p className="mt-5 text-[14px] leading-relaxed text-ink-muted min-h-[44px]">{band.meaning}</p>
          <ul className="mt-5 grid grid-cols-5 gap-1.5">
            {BANDS.map((b) => (
              <li key={b.key}>
                <button
                  type="button"
                  onClick={() => setScore(Math.round((b.min + b.max) / 2))}
                  className={cx('w-full rounded-2xl px-1.5 py-2 text-center border transition-colors', b.key === band.key ? cx(BAND_STYLE[b.key].soft, 'border-transparent') : 'border-line hover:bg-sunken')}
                >
                  <div className={cx('text-[11px] sm:text-[12px] font-semibold', b.key === band.key ? BAND_STYLE[b.key].ink : 'text-ink')}>{b.label.replace(' Risk', '')}</div>
                  <div className="text-[10px] sm:text-[11px] text-ink-faint tabular-nums">
                    {b.min}–{b.max}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Audiences */

function Audiences() {
  const items: Array<{ Icon: IconComponent; title: string; body: string; href: string; cta: string }> = [
    { Icon: UserCheck, title: 'Individuals', body: 'Check links from SMS, email and WhatsApp, payment QR codes and documents people send you, before you click, pay or sign.', href: '/#/url', cta: 'Check a link' },
    { Icon: Terminal, title: 'Developers', body: 'Add link, QR and document checks to your product with the REST API, API keys, signed webhooks and test-mode keys.', href: '/developers', cta: 'Read the docs' },
    { Icon: Building2, title: 'Businesses', body: 'Screen payment receipts, supplier links and customer documents, and run link checks in bulk across your team.', href: '/#/documents', cta: 'Check a document' },
    { Icon: Diploma, title: 'Institutions', body: 'Publish the certificates and letters you issue so anyone can check a copy against your records. Issuer features open after verification.', href: '/#/dashboard', cta: 'Open the app' },
  ];
  return (
    <section className="py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="Who it’s for" title="Built for everyone who has to decide what to trust." />
        <div className="mt-12 grid gap-4 sm:grid-cols-2">
          {items.map((a, i) => (
            <Reveal key={a.title} delay={(i % 2) * 0.06}>
              <a href={a.href} className="group block h-full rounded-[28px] border border-line bg-surface p-6 sm:p-7 hover:border-line-strong transition-colors">
                <a.Icon className="size-6 text-brand" weight="bold" />
                <h3 className="mt-5 text-lg font-semibold text-ink">{a.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-ink-muted">{a.body}</p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-brand">
                  {a.cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </a>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Developers */

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {
          // clipboard blocked: nothing to do
        }
      }}
      className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-muted hover:text-ink hover:bg-sunken"
      aria-label={copied ? 'Copied' : 'Copy code'}
    >
      {copied ? <Check className="size-3.5" weight="bold" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Developers() {
  const base = `${window.location.origin}/api/v1`;
  const [tab, setTab] = useState<'request' | 'response'>('request');
  const code = useMemo(
    () => ({
      request: `curl -X POST "${base}/verify/url" \\\n  -H "Authorization: Bearer $CHEKUEIT_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{
    "url": "https://example.com",
    "intended_purpose": "Company homepage"
  }'`,
      response: JSON.stringify({ success: true, data: exampleUrlVerification, meta: exampleMeta }, null, 2),
    }),
    [base]
  );
  return (
    <section id="developers" className="scroll-mt-20 py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid lg:grid-cols-[1fr_1.3fr] gap-10 lg:gap-14 items-start">
        <div>
          <SectionHead
            eyebrow="For developers"
            title="One request. A result you can act on."
            intro="POST a link, QR code or document and get a verdict, a 0–100 risk score, findings and limitations in a stable JSON shape. Use test-mode keys while you build."
          />
          <Reveal className="mt-8 flex flex-wrap gap-3">
            <PillLink href="/developers/docs/quickstart" primary>
              Quickstart <ArrowRight className="size-4" />
            </PillLink>
            <PillLink href="/developers/docs/api-reference">API reference</PillLink>
          </Reveal>
          <Reveal className="mt-8 grid grid-cols-2 gap-3 text-[13px]">
            {['POST /verify/url', 'POST /verify/qr', 'POST /verify/document', 'GET /verifications/{id}'].map((e) => (
              <div key={e} className="font-mono text-ink-muted px-3 h-9 inline-flex items-center rounded-full border border-line truncate">
                {e}
              </div>
            ))}
          </Reveal>
        </div>
        <Reveal className="rounded-[28px] border border-line bg-[#0b1220] text-[#e8ecf2] overflow-hidden">
          <div className="flex items-center gap-1 px-3 h-12 border-b border-white/10">
            {(['request', 'response'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                aria-pressed={tab === t}
                className={cx('h-8 px-3.5 rounded-full text-[12px] font-medium capitalize', tab === t ? 'bg-white/10 text-white' : 'text-white/60 hover:text-white')}
              >
                {t}
              </button>
            ))}
            <span className="ml-2 text-[11px] text-white/40 hidden sm:inline">{tab === 'request' ? 'cURL' : '200 OK · documented example'}</span>
            <div className="ml-auto [&_button]:text-white/70 [&_button:hover]:text-white [&_button:hover]:bg-white/10">
              <CopyButton text={code[tab]} />
            </div>
          </div>
          <pre className="p-5 text-[12.5px] leading-relaxed font-mono overflow-auto h-[380px]">
            <code>{code[tab]}</code>
          </pre>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- Trust */

function Trust() {
  const items: Array<{ Icon: IconComponent; title: string; body: string }> = [
    { Icon: Lock, title: 'Private networks are never fetched', body: 'Links that resolve to private or reserved addresses are blocked before any request is made.' },
    { Icon: ShieldCheck, title: 'Signed reports', body: 'Each report is signed on the server, and share links only work for reports with a valid signature.' },
    { Icon: AlertTriangle, title: 'Honest limitations', body: 'If a provider did not answer, the result says so. A missing check is never reported as clean.' },
    { Icon: CheckCircle2, title: 'Card details stay with Paystack', body: 'Subscriptions are paid on Paystack’s checkout page. ChekueIT never receives your card number.' },
  ];
  return (
    <section className="py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="Trust and security" title="How we keep results honest." />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((t, i) => (
            <Reveal key={t.title} delay={i * 0.05} className="rounded-[28px] border border-line bg-surface p-6">
              <t.Icon className="size-6 text-brand" weight="bold" />
              <h3 className="mt-4 text-[15px] font-semibold text-ink">{t.title}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{t.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Final CTA */

function FinalCta({ signIn }: { signIn: ReturnType<typeof useSignIn> }) {
  return (
    <section className="py-20 sm:py-28 border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <Reveal className="relative overflow-hidden rounded-[36px] bg-brand text-brand-ink px-6 py-14 sm:px-14 sm:py-20 text-center">
          <div aria-hidden="true" className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(circle at 20% 0%, white, transparent 45%), radial-gradient(circle at 90% 100%, white, transparent 40%)' }} />
          <h2 className="relative text-3xl sm:text-5xl font-semibold tracking-tight text-balance">
            Before you click. Before you scan. Before you trust.
          </h2>
          <p className="relative mt-4 text-base opacity-85 max-w-xl mx-auto">Run your first check now. No account needed to start.</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <a href="/#/url" className="h-11 px-5 rounded-full bg-brand-ink text-brand text-sm font-medium inline-flex items-center gap-2 hover:opacity-90">
              Check a link <ArrowRight className="size-4" />
            </a>
            <button
              type="button"
              onClick={signIn.signIn}
              disabled={signIn.busy}
              className="h-11 px-5 rounded-full border border-current/30 text-sm font-medium inline-flex items-center gap-2 hover:bg-white/10 disabled:opacity-60"
            >
              {signIn.busy ? <Loader2 className="size-4 animate-spin" /> : null}
              Sign in with Google
            </button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- Footer */

function Footer() {
  const cols: Array<{ title: string; links: Array<[string, string]> }> = [
    { title: 'Product', links: [['Check a link', '/#/url'], ['Scan a QR code', '/#/qr'], ['Check a document', '/#/documents'], ['Open the app', '/#/dashboard']] },
    { title: 'Developers', links: [['Developer portal', '/developers'], ['Quickstart', '/developers/docs/quickstart'], ['API reference', '/developers/docs/api-reference'], ['Webhooks', '/developers/docs/webhooks']] },
    { title: 'Resources', links: [['Security', '/developers/docs/security'], ['Changelog', '/developers/docs/changelog'], ['Status', '/status']] },
  ];
  return (
    <footer className="border-t border-line">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <a href="/" className="flex items-center gap-2" aria-label="ChekueIT home">
            <LogoMark className="size-7" />
            <span className="font-semibold text-ink">ChekueIT</span>
          </a>
          <p className="mt-3 text-[13px] text-ink-muted max-w-xs">Verify Before You Trust.</p>
        </div>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <div className="text-[12px] font-semibold text-ink">{c.title}</div>
            <ul className="mt-3 space-y-2">
              {c.links.map(([label, href]) => (
                <li key={href}>
                  <a href={href} className="text-[13px] text-ink-muted hover:text-ink">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-10 text-[12px] text-ink-faint">© {new Date().getFullYear()} ChekueIT</div>
    </footer>
  );
}

/* --------------------------------------------------------------------- Page */

export default function Landing() {
  const signIn = useSignIn();
  useEffect(() => {
    document.title = 'ChekueIT — Verify links, QR codes and documents before you trust them';
  }, []);
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <a href="#landing-main" onClick={(e) => { e.preventDefault(); document.getElementById('landing-main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:h-10 focus:px-4 focus:rounded-full focus:bg-brand focus:text-brand-ink focus:inline-flex focus:items-center">
        Skip to content
      </a>
      <Header signIn={signIn} />
      <main id="landing-main" tabIndex={-1} className="outline-none">
        <Hero signIn={signIn} />
        <Demo />
        <Features />
        <HowItWorks />
        <RiskScale />
        <Audiences />
        <Developers />
        <Trust />
        <FinalCta signIn={signIn} />
      </main>
      <Footer />
    </div>
  );
}
