/**
 * Public landing page. Every signed-out visitor sees this; the app itself needs
 * an account (only shared report links stay public).
 *
 * Written for everyday people first. Developer language stays inside the
 * Developers section. Everything advertised exists today: demos are simulated
 * and labelled, result labels follow the analyzers' score bands, pricing is read
 * from the live plan table, and the API example is the documented one.
 *
 * Sign-in and sign-up both call the existing signInWithGoogle(); Google creates
 * the account on first sign-in and the app's onboarding takes over from there.
 */
import { span } from '../lib/planText';
import { currencyName, planPrice, PriceCountry, PriceNote, usePublicPlans, type PricedPlan } from '../lib/publicPlans';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { currentLanguage, subscribeLanguage } from '../i18n';
import { setPageMeta } from '../lib/pageMeta';
import { signInWithGoogle } from '../lib/auth';
import { exampleMeta, exampleUrlVerification } from '../shared/openapi';
import { linkOrigin } from '../shared/site';
import { LanguageMenu } from '../components/settings/LanguagePicker';
import { LogoMark } from '../components/shell/Shell';
import { SentryMark } from '../components/sentry/SentryMark';
import { Phone, StepCaptions, useDemoTimeline } from './PhoneDemo';
import { TeamCard, type TeamMember } from './TeamCard';
import illiasPhoto from '../assets/team/olanrewaju-illias.webp';
import firdauzPhoto from '../assets/team/mustapha-ololade-firdauz.webp';
import abdulhakeemPhoto from '../assets/team/abdulhakeem-abdulraheem.webp';
import sulaimanPhoto from '../assets/team/sulaiman-ismail-bello.webp';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Diploma,
  Download,
  Agreement,
  FileCheck2,
  Globe,
  HelpCircle,
  Layers,
  Loader2,
  Menu,
  MessageSquarePlus,
  Moon,
  Plug,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserCheck,
  Users,
  Wifi,
  X,
  type IconComponent,
} from '../components/ui/icons';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ------------------------------------------------------------------ Results
 * Score bands mirror classifyRiskScore() in src/server/urlAnalyzer.ts:
 * 0–19 low, 20–39 moderate, 40–59 elevated, 60–79 high, 80–100 critical.
 * The plain-language verdicts group them for people who are not specialists.
 */
type Band = 'low' | 'moderate' | 'elevated' | 'high' | 'critical';
const BANDS: Array<{ key: Band; label: string; min: number; max: number; meaning: string }> = [
  { key: 'low', label: 'Low', min: 0, max: 19, meaning: 'Nothing suspicious was found. Still use common sense, and read anything ChekueIT says it could not check.' },
  { key: 'moderate', label: 'Moderate', min: 20, max: 39, meaning: 'A few small things to notice, such as a very new website. Probably fine, but take a second look.' },
  { key: 'elevated', label: 'Elevated', min: 40, max: 59, meaning: 'Several warning signs. Confirm it with the person or company directly, through a contact you already trust.' },
  { key: 'high', label: 'High', min: 60, max: 79, meaning: 'Strong signs of a scam or a fake. Do not pay, sign in or share personal details.' },
  { key: 'critical', label: 'Critical', min: 80, max: 100, meaning: 'Known to be harmful or clearly forged. Stop, and warn whoever sent it to you.' },
];
const bandOf = (score: number) => BANDS.find((b) => score >= b.min && score <= b.max) ?? BANDS[4];
const BAND_STYLE: Record<Band, { mark: string; soft: string; ink: string }> = {
  low: { mark: 'bg-risk-low', soft: 'bg-risk-low-soft', ink: 'text-risk-low-ink' },
  moderate: { mark: 'bg-risk-moderate', soft: 'bg-risk-moderate-soft', ink: 'text-risk-moderate-ink' },
  elevated: { mark: 'bg-risk-elevated', soft: 'bg-risk-elevated-soft', ink: 'text-risk-elevated-ink' },
  high: { mark: 'bg-risk-high', soft: 'bg-risk-high-soft', ink: 'text-risk-high-ink' },
  critical: { mark: 'bg-risk-critical', soft: 'bg-risk-critical-soft', ink: 'text-risk-critical-ink' },
};
function verdictOf(score: number): { label: string; Icon: IconComponent } {
  if (score < 20) return { label: 'Safe indicators found', Icon: CheckCircle2 };
  if (score < 60) return { label: 'Further verification recommended', Icon: HelpCircle };
  return { label: 'Suspicious activity detected', Icon: AlertTriangle };
}

/* ------------------------------------------------------------------ Helpers */

type SignIn = { busy: boolean; error: string | null; signIn: () => Promise<void> };

function useSignIn(): SignIn {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Google sign-in failed. Please try again.');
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
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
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
      <h2 className="mt-3 text-[28px] leading-tight sm:text-4xl font-semibold tracking-tight text-ink text-balance">{title}</h2>
      {intro && <p className="mt-4 text-[15px] sm:text-base leading-relaxed text-ink-muted text-pretty">{intro}</p>}
    </Reveal>
  );
}

const BTN = 'rounded-full inline-flex items-center justify-center gap-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60';
const BTN_SIZE = 'h-12 min-[480px]:h-11 px-5';
const BTN_PRIMARY = 'bg-brand text-brand-ink hover:bg-brand-hover';
const BTN_SECONDARY = 'border border-line-strong bg-surface text-ink hover:bg-sunken';

function LinkButton({ href, children, primary, className }: { href: string; children: ReactNode; primary?: boolean; className?: string }) {
  return (
    <a href={href} className={cx(BTN, BTN_SIZE, primary ? BTN_PRIMARY : BTN_SECONDARY, className)}>
      {children}
    </a>
  );
}

function StartButton({ signIn, label = 'Start verifying', className, tone = 'primary' }: { signIn: SignIn; label?: string; className?: string; tone?: 'primary' | 'secondary' }) {
  return (
    <button type="button" onClick={signIn.signIn} disabled={signIn.busy} className={cx(BTN, BTN_SIZE, tone === 'primary' ? BTN_PRIMARY : BTN_SECONDARY, className)}>
      {signIn.busy ? <Loader2 className="size-4 animate-spin" /> : null}
      {signIn.busy ? 'Opening Google…' : label}
      {!signIn.busy && tone === 'primary' && <ArrowRight className="size-4" />}
    </button>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
    </svg>
  );
}

function SignInError({ signIn, className }: { signIn: SignIn; className?: string }) {
  if (!signIn.error) return null;
  return (
    <p role="alert" className={cx('text-sm text-risk-critical-ink', className)}>
      {signIn.error}
    </p>
  );
}

function ExampleTag({ children = 'Example' }: { children?: ReactNode }) {
  return <span className="text-[11px] font-medium px-2.5 h-6 inline-flex items-center rounded-full bg-sunken text-ink-muted shrink-0">{children}</span>;
}

function Chip({ tone, children }: { tone: Band; children: ReactNode }) {
  const s = BAND_STYLE[tone];
  return <span className={cx('inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[12px] font-semibold whitespace-nowrap', s.soft, s.ink)}>{children}</span>;
}

/* ------------------------------------------------------------------- Header */

const NAV: Array<{ label: string; target: string; external?: boolean }> = [
  { label: 'How it works', target: 'how' },
  { label: 'Sentry AI', target: 'sentry' },
  { label: 'Features', target: 'features' },
  { label: 'For businesses', target: 'business' },
  { label: 'Pricing', target: 'pricing' },
  { label: 'Developers', target: '/developers', external: true },
  { label: 'Docs', target: '/developers/docs/quickstart', external: true },
];

function Header({ signIn }: { signIn: SignIn }) {
  const [dark, toggleTheme] = useTheme();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    const onResize = () => window.innerWidth >= 1024 && setMenuOpen(false);
    // Lock <html>, not <body>: <html> has `overflow-x: clip`, so hiding overflow on
    // <body> makes it a scroll box and the sticky header (and this menu) leaves the screen.
    document.documentElement.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.documentElement.style.overflow = '';
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);
  const go = (id: string) => {
    setMenuOpen(false);
    window.setTimeout(() => scrollToId(id), 60);
  };
  return (
    <header
      className={cx(
        'sticky top-0 z-30 transition-colors pt-[env(safe-area-inset-top)]',
        scrolled || menuOpen ? 'bg-canvas/90 backdrop-blur border-b border-line' : 'border-b border-transparent'
      )}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center gap-2">
        <a href="/" className="flex items-center gap-2 shrink-0 me-1 sm:me-3" aria-label="ChekueIT home">
          <LogoMark className="size-7" />
          <span className="font-semibold text-ink tracking-tight">ChekueIT</span>
        </a>
        {/* One line in every language: items that do not fit are clipped, and are in the footer too. */}
        <nav className="hidden lg:flex flex-1 min-w-0 flex-wrap h-9 overflow-hidden items-center gap-x-0.5" aria-label="Main">
          {NAV.map((n) =>
            n.external ? (
              <a key={n.label} href={n.target} className="h-9 px-2.5 rounded-full text-[13px] font-medium whitespace-nowrap text-ink-muted hover:text-ink hover:bg-sunken inline-flex items-center transition-colors">
                {n.label}
              </a>
            ) : (
              <button key={n.label} type="button" onClick={() => scrollToId(n.target)} className="h-9 px-2.5 rounded-full text-[13px] font-medium whitespace-nowrap text-ink-muted hover:text-ink hover:bg-sunken transition-colors">
                {n.label}
              </button>
            )
          )}
        </nav>
        <div className="ms-auto shrink-0 flex items-center gap-1 sm:gap-1.5">
          <div className="hidden sm:block"><LanguageMenu /></div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="hidden min-[400px]:inline-flex size-10 sm:size-9 rounded-full items-center justify-center text-ink-muted hover:text-ink hover:bg-sunken"
          >
            {dark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>
          <button
            type="button"
            onClick={signIn.signIn}
            disabled={signIn.busy}
            className="hidden sm:inline-flex h-9 px-3 rounded-full items-center whitespace-nowrap text-[13px] font-medium text-ink hover:bg-sunken disabled:opacity-60"
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={signIn.signIn}
            disabled={signIn.busy}
            className="h-10 sm:h-9 px-4 rounded-full bg-brand text-brand-ink text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-brand-hover whitespace-nowrap disabled:opacity-60"
          >
            {signIn.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Get started
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            aria-controls="landing-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            className="lg:hidden size-10 rounded-full inline-flex items-center justify-center text-ink hover:bg-sunken"
          >
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>
      {menuOpen && (
        <div
          id="landing-menu"
          className="lg:hidden absolute inset-x-0 top-full border-t border-line bg-canvas h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] sm:h-[calc(100dvh-4rem-env(safe-area-inset-top))] overflow-y-auto overscroll-contain"
        >
          <nav className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-col" aria-label="Menu">
            {NAV.map((n) =>
              n.external ? (
                <a key={n.label} href={n.target} className="h-14 px-1 text-[17px] font-medium text-ink border-b border-line flex items-center justify-between">
                  {n.label}
                  <ArrowUpRight className="size-4 text-ink-faint" />
                </a>
              ) : (
                <button key={n.label} type="button" onClick={() => go(n.target)} className="h-14 px-1 text-start text-[17px] font-medium text-ink border-b border-line flex items-center justify-between">
                  {n.label}
                  <ChevronRight className="size-4 text-ink-faint" />
                </button>
              )
            )}
            <div className="sm:hidden min-h-14 px-1 border-b border-line flex items-center justify-between gap-3">
              <span className="text-[17px] font-medium text-ink">Language</span>
              <LanguageMenu />
            </div>
            <button type="button" onClick={toggleTheme} className="min-[400px]:hidden h-14 px-1 text-start text-[17px] font-medium text-ink border-b border-line flex items-center justify-between">
              {dark ? 'Light theme' : 'Dark theme'}
              {dark ? <Sun className="size-4 text-ink-faint" /> : <Moon className="size-4 text-ink-faint" />}
            </button>
          </nav>
          <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] flex flex-col gap-3">
            <StartButton signIn={signIn} label="Get started, it’s free" className="w-full h-12" />
            <button type="button" onClick={signIn.signIn} disabled={signIn.busy} className={cx(BTN, 'h-12 px-5 w-full', BTN_SECONDARY)}>
              <GoogleMark /> Sign in with Google
            </button>
            <SignInError signIn={signIn} />
          </div>
        </div>
      )}
    </header>
  );
}

/* --------------------------------------------------------------------- Hero */

function Hero({ signIn }: { signIn: SignIn }) {
  const t = useDemoTimeline();
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-60 dark:opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
        style={{ backgroundImage: 'radial-gradient(var(--line-strong) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
      />
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-10 sm:pt-16 lg:pt-20 pb-14 sm:pb-24 grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-x-14 gap-y-8 sm:gap-y-10">
        <Reveal className="min-w-0">
          <span className="inline-flex items-center gap-2 h-7 px-3 rounded-full border border-line bg-surface text-[11px] min-[360px]:text-[12px] whitespace-nowrap font-medium text-ink-muted">
            <span className="size-1.5 rounded-full bg-brand" /> Links · QR codes · Documents · Identities · Wi-Fi
          </span>
          <h1 className="mt-5 text-[40px] min-[380px]:text-[46px] leading-[1.02] sm:text-6xl lg:text-[70px] font-semibold tracking-[-0.035em] text-ink text-balance">
            Verify Before You Trust.
          </h1>
          <p className="mt-5 sm:mt-6 text-[16px] sm:text-lg leading-relaxed text-ink-muted max-w-xl text-pretty">
            Received a suspicious link? Scanned an unfamiliar QR code? Someone sent you a document you’re not sure about?
          </p>
          <p className="mt-3 text-[16px] sm:text-lg leading-relaxed text-ink max-w-xl text-pretty">Check it with ChekueIT before you click, scan, share, pay or trust it.</p>
          <div className="mt-8 flex flex-col min-[480px]:flex-row gap-3">
            <StartButton signIn={signIn} />
            <button type="button" onClick={() => scrollToId('how')} className={cx(BTN, BTN_SIZE, BTN_SECONDARY)}>
              Learn how it works
            </button>
          </div>
          <SignInError signIn={signIn} className="mt-3" />
          <p className="mt-4 text-[13px] text-ink-faint flex items-center gap-2">
            <GoogleMark /> Free to start. Sign in with your Google account.
          </p>
        </Reveal>
        <Reveal delay={0.05} className="min-w-0 lg:col-start-1 lg:row-start-2">
          <StepCaptions t={t} />
        </Reveal>
        <Reveal delay={0.1} className="min-w-0 lg:row-span-2 lg:col-start-2 lg:row-start-1 lg:self-center">
          <Phone t={t} />
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Situations */

function QrArt({ className }: { className?: string }) {
  // Decorative, deterministic QR-like pattern (not a scannable code).
  const cells = useMemo(() => {
    const out: Array<[number, number]> = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (let y = 0; y < 21; y++)
      for (let x = 0; x < 21; x++) {
        const finder = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);
        if (!finder && rnd() > 0.52) out.push([x, y]);
      }
    return out;
  }, []);
  const finder = (x: number, y: number) => (
    <g key={`${x}-${y}`}>
      <rect x={x} y={y} width="7" height="7" rx="1.6" fill="currentColor" />
      <rect x={x + 1} y={y + 1} width="5" height="5" rx="1.1" fill="var(--surface)" />
      <rect x={x + 2} y={y + 2} width="3" height="3" rx="0.7" fill="currentColor" />
    </g>
  );
  return (
    <svg viewBox="0 0 21 21" className={className} aria-hidden="true">
      {cells.map(([x, y]) => (
        <rect key={`${x}.${y}`} x={x + 0.08} y={y + 0.08} width="0.84" height="0.84" rx="0.25" fill="currentColor" />
      ))}
      {finder(0, 0)}
      {finder(14, 0)}
      {finder(0, 14)}
    </svg>
  );
}

function SituationCard({ tag, title, body, art, delay }: { tag: string; title: string; body: string; art: ReactNode; delay: number }) {
  return (
    <Reveal delay={delay} className="group h-full">
      <article className="h-full rounded-[24px] sm:rounded-[28px] border border-line bg-surface overflow-hidden flex flex-col transition-colors hover:border-line-strong">
        <div aria-hidden="true" className="relative h-[200px] sm:h-[220px] bg-sunken border-b border-line overflow-hidden flex items-center justify-center p-5">
          {art}
        </div>
        <div className="p-5 sm:p-6 flex-1">
          <div className="text-[12px] font-semibold text-brand">{tag}</div>
          <h3 className="mt-1.5 text-lg font-semibold text-ink">{title}</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-ink-muted">{body}</p>
        </div>
      </article>
    </Reveal>
  );
}

function Situations() {
  return (
    <section id="situations" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead
          eyebrow="Sound familiar?"
          title="Made for the moments you’re not sure."
          intro="Most links, QR codes, documents and networks are fine. ChekueIT helps you spot the ones that aren’t, before they cost you money or personal details."
        />
        <div className="mt-10 sm:mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SituationCard
            delay={0}
            tag="Someone sends you a payment link"
            title="“You’ve won. Claim it now.”"
            body="A message says you’ve won money, qualified for a giveaway or must claim an urgent payment. Before you enter any details or pay anything, check the link."
            art={
              <div className="w-full max-w-[300px] space-y-2.5 transition-transform duration-500 group-hover:-translate-y-1">
                <div className="rounded-[18px] rounded-es-md bg-surface border border-line px-3.5 py-2.5 text-[12.5px] text-ink leading-relaxed">
                  Final notice: your ₦75,000 refund is waiting. Verify now: <span className="font-mono text-brand">refund-ng.example</span>
                </div>
                <div className="flex justify-end">
                  <Chip tone="high">
                    <AlertTriangle className="size-3.5" weight="bold" /> Suspicious activity detected
                  </Chip>
                </div>
              </div>
            }
          />
          <SituationCard
            delay={0.06}
            tag="Someone sends you a QR code"
            title="Where does it really lead?"
            body="A QR code on a poster, parking meter or flyer looks harmless, but you can’t see where it goes. Check its destination before you open it."
            art={
              <div className="flex items-center gap-4 transition-transform duration-500 group-hover:-translate-y-1">
                <div className="rounded-2xl bg-surface border border-line p-3 shrink-0">
                  <QrArt className="size-24 sm:size-28 text-ink" />
                </div>
                <div className="space-y-2 min-w-0">
                  <div className="text-[11px] text-ink-faint">Leads to</div>
                  <div className="font-mono text-[12px] text-ink bg-surface border border-line rounded-full px-3 h-7 inline-flex items-center max-w-[150px] truncate">pay-park.example</div>
                  <div>
                    <Chip tone="elevated">Check further</Chip>
                  </div>
                </div>
              </div>
            }
          />
          <SituationCard
            delay={0}
            tag="Someone sends you a document"
            title="An offer letter that seems too good"
            body="Offer letters, receipts, certificates and invoices can be edited or faked. ChekueIT looks for suspicious signs so you can make a more informed decision."
            art={
              <div className="relative w-[180px] sm:w-[200px] transition-transform duration-500 group-hover:-translate-y-1 group-hover:-rotate-1">
                <div className="rounded-xl bg-surface border border-line p-4 space-y-2">
                  <div className="h-2.5 w-20 rounded-full bg-ink/80" />
                  <div className="h-2 w-28 rounded-full bg-line-strong" />
                  <div className="h-2 w-full rounded-full bg-line" />
                  <div className="h-2 w-full rounded-full bg-line" />
                  <div className="h-2 w-3/4 rounded-full bg-risk-elevated/60" />
                  <div className="h-2 w-full rounded-full bg-line" />
                  <div className="pt-2 flex items-end justify-between">
                    <div className="h-5 w-14 rounded border border-dashed border-line-strong" />
                    <Diploma className="size-6 text-ink-faint" />
                  </div>
                </div>
                <div className="absolute -end-2 sm:-end-6 -bottom-3">
                  <Chip tone="elevated">2 things to double-check</Chip>
                </div>
              </div>
            }
          />
          <SituationCard
            delay={0.06}
            tag="You’re about to join free Wi-Fi"
            title="Is this really the hotel’s network?"
            body="Anyone can create a hotspot with a familiar name. Tell ChekueIT what you see, and it points out warning signs before you connect."
            art={
              <div className="w-full max-w-[300px] space-y-2.5 transition-transform duration-500 group-hover:-translate-y-1">
                <div className="rounded-2xl bg-surface border border-line divide-y divide-line text-[12.5px]">
                  {[
                    ['Hotel_Guest', 'Password needed'],
                    ['Hotel-Guest Free', 'Open'],
                  ].map(([name, lock]) => (
                    <div key={name} className="flex items-center gap-2.5 px-3.5 h-11">
                      <Wifi className="size-4 text-ink-muted shrink-0" />
                      <span className="font-medium text-ink truncate flex-1">{name}</span>
                      <span className="text-ink-faint shrink-0">{lock}</span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Chip tone="high">
                    <AlertTriangle className="size-3.5" weight="bold" /> Possible copied network
                  </Chip>
                </div>
              </div>
            }
          />
          <SituationCard
            delay={0}
            tag="You came across a scam"
            title="Warn the next person"
            body="Report it to the community. Once a moderator confirms it, ChekueIT warns people who check it, and Browser Guard stops it in Chrome."
            art={
              <div className="w-full max-w-[300px] rounded-2xl bg-surface border border-line p-4 transition-transform duration-500 group-hover:-translate-y-1">
                <div className="font-mono text-[12px] text-ink truncate">free-data-bonus.example</div>
                <ul className="mt-3 space-y-2 text-[12.5px] text-ink-muted">
                  {['Reported by the community', 'Confirmed by a moderator', 'Stopped by Browser Guard'].map((s) => (
                    <li key={s} className="flex items-center gap-2">
                      <CheckCircle2 className="size-4 text-brand shrink-0" weight="bold" /> {s}
                    </li>
                  ))}
                </ul>
              </div>
            }
          />
          <SituationCard
            delay={0.06}
            tag="You want to protect your business"
            title="Keep customers and staff safe"
            body="Check payment receipts before releasing goods, screen supplier links in bulk, and publish the documents you issue so others can confirm they’re real."
            art={
              <div className="w-full max-w-[300px] rounded-2xl bg-surface border border-line divide-y divide-line text-[12px] transition-transform duration-500 group-hover:-translate-y-1">
                {(
                  [
                    ['supplier-portal.example', 'low', 'Safe indicators'],
                    ['invoice-pay.example', 'high', 'Suspicious'],
                    ['partner-docs.example', 'moderate', 'Looks fine'],
                  ] as const
                ).map(([d, t, l]) => (
                  <div key={d} className="flex items-center justify-between gap-2 px-3.5 h-11">
                    <span className="font-mono text-ink truncate">{d}</span>
                    <span className={cx('h-6 px-2.5 rounded-full inline-flex items-center font-semibold shrink-0', BAND_STYLE[t].soft, BAND_STYLE[t].ink)}>{l}</span>
                  </div>
                ))}
              </div>
            }
          />
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Demo */

type DemoKind = 'url' | 'qr' | 'document';
interface Sample {
  id: string;
  received: string;
  from: string;
  score: number;
  findings: Array<{ ok: boolean; text: string }>;
  next: string;
}
const DEMOS: Record<DemoKind, { label: string; Icon: IconComponent; samples: Sample[] }> = {
  url: {
    label: 'Link',
    Icon: Globe,
    samples: [
      {
        id: 'u1',
        received: 'bank-alert.example/unlock-account',
        from: 'SMS from “Your Bank”',
        score: 91,
        findings: [
          { ok: false, text: 'This website is already known for stealing bank details.' },
          { ok: false, text: 'It asks for your card PIN and one-time code. Real banks never do.' },
          { ok: false, text: 'The website was created three days ago.' },
        ],
        next: 'Don’t open it. Call your bank using the number on the back of your card.',
      },
      {
        id: 'u2',
        received: 'promo-giveaway.example/claim',
        from: 'WhatsApp forward',
        score: 47,
        findings: [
          { ok: true, text: 'No one has reported this website yet.' },
          { ok: false, text: 'The website is less than a month old.' },
          { ok: false, text: 'It uses a brand name that doesn’t belong to it.' },
        ],
        next: 'Check the offer on the brand’s official website or app before going further.',
      },
      {
        id: 'u3',
        received: 'www.example.com',
        from: 'Email from a colleague',
        score: 6,
        findings: [
          { ok: true, text: 'No one has reported this website.' },
          { ok: true, text: 'The website has been around for many years.' },
          { ok: true, text: 'It doesn’t ask for passwords or card details.' },
        ],
        next: 'No warning signs found. Stay careful with unexpected payment requests.',
      },
    ],
  },
  qr: {
    label: 'QR code',
    Icon: QrCode,
    samples: [
      {
        id: 'q1',
        received: 'Sticker on a parking meter',
        from: 'Scanned with your camera',
        score: 72,
        findings: [
          { ok: false, text: 'It opens a payment page on a website unrelated to the car park.' },
          { ok: false, text: 'The website was created last week.' },
          { ok: true, text: 'The connection is encrypted.' },
        ],
        next: 'Pay through the operator’s official app or at the counter instead.',
      },
      {
        id: 'q2',
        received: 'Card on a café table',
        from: 'Scanned with your camera',
        score: 12,
        findings: [
          { ok: true, text: 'It’s a Wi-Fi network login, not a website.' },
          { ok: true, text: 'Nothing harmful was found in it.' },
        ],
        next: 'Only join networks you expect to find at this place.',
      },
    ],
  },
  document: {
    label: 'Document',
    Icon: FileCheck2,
    samples: [
      {
        id: 'd1',
        received: 'job-offer-letter.pdf',
        from: 'Email from a recruiter',
        score: 64,
        findings: [
          { ok: false, text: 'Dates on the letter don’t match each other.' },
          { ok: false, text: 'The salary line uses a different font from the rest of the page.' },
          { ok: true, text: 'The company named in it is real.' },
        ],
        next: 'Contact the company through its official website to confirm the offer.',
      },
      {
        id: 'd2',
        received: 'payment-receipt.png',
        from: 'Sent by a customer',
        score: 28,
        findings: [
          { ok: true, text: 'Amounts and totals add up.' },
          { ok: false, text: 'The image was saved again by an editing app.' },
          { ok: true, text: 'Layout looks consistent.' },
        ],
        next: 'Confirm the money is in your account before releasing goods.',
      },
    ],
  },
};
const DEMO_STEPS = ['You receive it', 'You bring it to ChekueIT', 'ChekueIT examines it', 'You get a clear result'];

function Demo({ signIn }: { signIn: SignIn }) {
  const reduce = useReducedMotion();
  const [kind, setKind] = useState<DemoKind>('url');
  const [sampleIdx, setSampleIdx] = useState(0);
  const [step, setStep] = useState(0); // 0 idle … 4 result
  const timers = useRef<number[]>([]);
  const demo = DEMOS[kind];
  const sample = demo.samples[Math.min(sampleIdx, demo.samples.length - 1)];
  const v = verdictOf(sample.score);
  const band = bandOf(sample.score);
  const style = BAND_STYLE[band.key];

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(() => clear, []);
  const reset = () => {
    clear();
    setStep(0);
  };
  const run = () => {
    clear();
    if (reduce) {
      setStep(4);
      return;
    }
    setStep(1);
    [2, 3, 4].forEach((s, i) => timers.current.push(window.setTimeout(() => setStep(s), 700 * (i + 1))));
  };

  return (
    <section id="demo" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead
          eyebrow="See it in action"
          title="From “is this real?” to a clear answer."
          intro="Pick an example and press Check it. This is an illustrated walkthrough with made-up examples, and nothing is sent anywhere. Sign in to check your own."
        />
        <Reveal className="mt-8 sm:mt-10 rounded-[24px] sm:rounded-[28px] border border-line bg-surface overflow-hidden">
          <div className="flex items-center gap-2 p-1.5 sm:p-2 border-b border-line">
            <div role="tablist" aria-label="What do you want to check?" className="flex gap-1 flex-1 sm:flex-none">
              {(Object.keys(DEMOS) as DemoKind[]).map((k) => {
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
                      'h-10 px-3 sm:px-4 flex-1 sm:flex-none justify-center rounded-full inline-flex items-center gap-1.5 sm:gap-2 text-[13px] sm:text-sm font-medium whitespace-nowrap transition-colors',
                      active ? 'bg-sunken text-ink' : 'text-ink-muted hover:text-ink'
                    )}
                  >
                    <d.Icon className="size-4 hidden min-[380px]:block" weight={active ? 'bold' : 'outline'} />
                    {d.label}
                  </button>
                );
              })}
            </div>
            <span className="hidden sm:inline-flex ms-auto me-1">
              <ExampleTag>Illustration · made-up examples</ExampleTag>
            </span>
          </div>

          <div id="demo-panel" role="tabpanel" aria-labelledby={`demo-tab-${kind}`} className="grid grid-cols-1 lg:grid-cols-[1fr_1.1fr]">
            <div className="p-4 sm:p-8 border-b lg:border-b-0 lg:border-e border-line min-w-0">
              <span className="sm:hidden mb-4 inline-flex">
                <ExampleTag>Illustration · made-up examples</ExampleTag>
              </span>
              <ol className="grid grid-cols-4 gap-1.5 mb-6" aria-label="Progress">
                {DEMO_STEPS.map((s, i) => (
                  <li key={s} className="min-w-0">
                    <div className={cx('h-1.5 rounded-full transition-colors duration-500', step > i ? 'bg-brand' : 'bg-line')} />
                    <div className={cx('mt-2 text-[10.5px] sm:text-[11px] leading-tight transition-colors', step > i ? 'text-ink' : 'text-ink-faint')}>{s}</div>
                  </li>
                ))}
              </ol>
              <div className="text-[12px] font-medium text-ink-faint">{sample.from}</div>
              <div className="mt-2 min-h-12 px-4 py-3 rounded-2xl bg-sunken border border-line flex items-center gap-2.5 text-[13px] text-ink">
                <demo.Icon className="size-4 text-ink-faint shrink-0" />
                <span className={cx('min-w-0 break-all', kind === 'url' && 'font-mono')}>{sample.received}</span>
              </div>
              <div className="mt-5 text-[12px] font-medium text-ink-faint" id="demo-examples">
                Examples
              </div>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-labelledby="demo-examples">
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
                      'h-9 px-3.5 rounded-full text-[12.5px] font-medium border transition-colors',
                      i === sampleIdx ? 'border-brand text-brand bg-brand-soft' : 'border-line text-ink-muted hover:text-ink hover:border-line-strong'
                    )}
                  >
                    Example {i + 1}
                  </button>
                ))}
              </div>
              <div className="mt-6 flex flex-col min-[480px]:flex-row gap-3">
                <button type="button" onClick={run} disabled={step > 0 && step < 4} className={cx(BTN, BTN_SIZE, BTN_PRIMARY)}>
                  {step > 0 && step < 4 ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" weight="bold" />}
                  {step === 4 ? 'Check again' : 'Check it'}
                </button>
                <StartButton signIn={signIn} label="Check something real" tone="secondary" />
              </div>
            </div>

            <div className="p-4 sm:p-8 bg-raised min-h-[320px] min-w-0" aria-live="polite">
              {step === 0 && (
                <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center text-ink-faint px-6">
                  <demo.Icon className="size-8" />
                  <p className="mt-3 text-sm">Press “Check it” to see what ChekueIT would tell you.</p>
                </div>
              )}
              {step > 0 && step < 4 && (
                <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center">
                  <div className="relative size-16">
                    <span className="absolute inset-0 rounded-full border-2 border-line" />
                    <span className="absolute inset-0 rounded-full border-2 border-brand border-t-transparent animate-spin" />
                  </div>
                  <p className="mt-4 text-sm text-ink">{DEMO_STEPS[step - 1]}…</p>
                </div>
              )}
              {step === 4 && (
                <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                  <div className={cx('rounded-2xl p-4 flex items-center gap-3', style.soft)}>
                    <span className={cx('size-10 rounded-full bg-surface inline-flex items-center justify-center shrink-0', style.ink)}>
                      <v.Icon className="size-5" weight="bold" />
                    </span>
                    <div className="min-w-0">
                      <div className={cx('text-[15px] font-semibold', style.ink)}>{v.label}</div>
                      <div className="text-[12px] text-ink-muted">
                        Risk {sample.score}/100 · {band.label}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 text-[12px] font-semibold text-ink">What ChekueIT found</div>
                  <ul className="mt-2 space-y-2">
                    {sample.findings.map((f, i) => (
                      <motion.li
                        key={f.text}
                        initial={reduce ? false : { opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: reduce ? 0 : 0.08 * i }}
                        className="flex items-start gap-2.5 text-[13px] text-ink leading-snug"
                      >
                        {f.ok ? (
                          <CheckCircle2 className="size-[18px] text-risk-low shrink-0" weight="bold" />
                        ) : (
                          <AlertTriangle className="size-[18px] text-risk-high shrink-0" weight="bold" />
                        )}
                        <span className="min-w-0">{f.text}</span>
                      </motion.li>
                    ))}
                  </ul>
                  <div className="mt-4 rounded-2xl border border-line bg-surface p-3.5 text-[13px] text-ink leading-snug">
                    <span className="font-semibold">What to do next: </span>
                    {sample.next}
                  </div>
                </motion.div>
              )}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- How it works */

function HowItWorks() {
  const reduce = useReducedMotion();
  const steps: Array<{ n: string; title: string; body: string; art: ReactNode }> = [
    {
      n: '01',
      title: 'Submit',
      body: 'Bring the link, QR code or document you want to check. Paste it, scan it or upload it.',
      art: (
        <div className="flex gap-2">
          {[Globe, QrCode, FileCheck2].map((I, i) => (
            <span key={i} className="size-11 rounded-2xl bg-surface border border-line inline-flex items-center justify-center text-ink">
              <I className="size-5" />
            </span>
          ))}
        </div>
      ),
    },
    {
      n: '02',
      title: 'Verify',
      body: 'ChekueIT examines it and looks for suspicious signs, such as a fake website or an edited document.',
      art: (
        <div className="w-full max-w-[180px] space-y-2">
          {[78, 56, 92].map((w, i) => (
            <div key={i} className="h-2.5 rounded-full bg-line overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-brand/70"
                initial={reduce ? false : { width: 0 }}
                whileInView={{ width: `${w}%` }}
                viewport={{ once: true }}
                transition={{ duration: 1.1, delay: 0.2 + i * 0.2, ease: [0.22, 1, 0.36, 1] }}
                style={reduce ? { width: `${w}%` } : undefined}
              />
            </div>
          ))}
        </div>
      ),
    },
    {
      n: '03',
      title: 'Make an informed decision',
      body: 'Understand the result, review what was found, and decide what to do next. The final decision is always yours.',
      art: (
        <div className="flex flex-col gap-1.5 items-start">
          <Chip tone="low">
            <CheckCircle2 className="size-3.5" weight="bold" /> Safe indicators found
          </Chip>
          <Chip tone="elevated">
            <HelpCircle className="size-3.5" weight="bold" /> Verify further
          </Chip>
        </div>
      ),
    },
  ];
  return (
    <section id="how" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="How it works" title="Three simple steps." intro="No technical knowledge needed. If you can share a link or take a photo, you can use ChekueIT." />
        <ol className="mt-10 sm:mt-12 grid grid-cols-1 gap-4 md:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.n} className="list-none min-w-0">
              <Reveal delay={i * 0.08} className="h-full rounded-[24px] sm:rounded-[28px] border border-line bg-surface overflow-hidden">
                <div aria-hidden="true" className="h-28 sm:h-32 bg-sunken border-b border-line flex items-center justify-center px-6">
                  {s.art}
                </div>
                <div className="p-5 sm:p-6">
                  <div className="font-mono text-sm text-brand">{s.n}</div>
                  <h3 className="mt-2 text-xl font-semibold text-ink">{s.title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-ink-muted">{s.body}</p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
        <Reveal className="mt-6 rounded-2xl bg-sunken px-4 sm:px-5 py-4 text-[13.5px] leading-relaxed text-ink-muted max-w-3xl">
          <b className="text-ink">Good to know:</b> no automatic check can promise that something is genuine or completely safe. ChekueIT tells you what it found and
          what it couldn’t check, so you can decide with more confidence.
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ Result scale */

function ResultScale() {
  const [score, setScore] = useState(52);
  const band = bandOf(score);
  const style = BAND_STYLE[band.key];
  const v = verdictOf(score);
  return (
    <section id="results" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-10 lg:gap-16 items-center">
        <SectionHead
          eyebrow="Understanding your result"
          title="Every result comes with a score from 0 to 100."
          intro="The higher the score, the more warning signs ChekueIT found. Slide to see what each level means."
        />
        <Reveal className="rounded-[24px] sm:rounded-[28px] border border-line bg-surface p-5 sm:p-8 min-w-0">
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-[12px] font-medium text-ink-faint">Score</div>
              <div className="text-4xl sm:text-5xl font-semibold tabular-nums tracking-tight text-ink">{score}</div>
            </div>
            <span className={cx('h-8 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[13px] font-semibold', style.soft, style.ink)}>
              <v.Icon className="size-4 shrink-0" weight="bold" />
              <span className="hidden min-[440px]:inline">{v.label}</span>
              <span className="min-[440px]:hidden">{band.label}</span>
            </span>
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
              aria-label="Score"
              aria-valuetext={`${score}, ${band.label}: ${v.label}`}
              className="absolute inset-x-0 -top-3 w-full h-9 opacity-0 cursor-pointer"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-1.5 size-6 rounded-full border-[3px] border-surface bg-ink"
              style={{ left: `calc(${score}% - ${score * 0.24}px)` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-ink-faint tabular-nums" aria-hidden="true">
            {[0, 20, 40, 60, 80, 100].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </div>
          <p className="mt-5 text-[14px] leading-relaxed text-ink-muted min-h-[66px] sm:min-h-[44px]">{band.meaning}</p>
          <ul className="mt-5 grid grid-cols-5 gap-1 sm:gap-1.5">
            {BANDS.map((b) => (
              <li key={b.key} className="min-w-0">
                <button
                  type="button"
                  onClick={() => setScore(Math.round((b.min + b.max) / 2))}
                  aria-label={`${b.label}, ${b.min} to ${b.max}`}
                  className={cx(
                    'w-full min-w-0 rounded-xl sm:rounded-2xl px-0.5 sm:px-1.5 py-2 text-center border transition-colors',
                    b.key === band.key ? cx(BAND_STYLE[b.key].soft, 'border-transparent') : 'border-line hover:bg-sunken'
                  )}
                >
                  <div className={cx('text-[10px] min-[380px]:text-[11px] sm:text-[12px] font-semibold truncate', b.key === band.key ? BAND_STYLE[b.key].ink : 'text-ink')}>
                    {b.label}
                  </div>
                  <div className="text-[9.5px] min-[380px]:text-[10px] sm:text-[11px] text-ink-faint tabular-nums">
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

/* -------------------------------------------------------------- Meet Sentry
 * The conversation below is a labelled example. Its card mirrors a real link
 * check (the same lure-word look-alike the identity checker flags), and every
 * claim in the copy describes what the Sentry panel does today.
 */

const SENTRY_POINTS: Array<{ title: string; body: string }> = [
  {
    title: 'Ask in your own words',
    body: 'Paste a link, a message, an email address or a photo of a QR code, and ask what you want to know. No menus, no jargon.',
  },
  {
    title: 'It runs the real check',
    body: 'Sentry chooses the right ChekueIT check, runs it, and shows you the result with its reference number. Its verdicts come from the check, never from guesswork.',
  },
  {
    title: 'Then it tells you what to do',
    body: 'You get a plain-language explanation and clear next steps, like how to confirm with your bank or where to report a scam.',
  },
  {
    title: 'Always one tap away',
    body: 'Sentry waits in the corner of every page. Your conversations are saved to your account so you can pick them up later.',
  },
];

function MeetSentry({ signIn }: { signIn: SignIn }) {
  return (
    <section id="sentry" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] gap-10 lg:gap-16 items-center">
        <div className="min-w-0">
          <SectionHead
            eyebrow="Meet Sentry · Your AI assistant"
            title="Not sure about something? Just ask Sentry."
            intro={
              <>
                Sentry is ChekueIT’s friendly AI assistant. Tell it what you received, whether that’s a strange link, an “urgent” SMS from your
                bank or a job offer that sounds too good, and Sentry checks it for you and explains what it found, the way a careful friend would.
              </>
            }
          />
          <ul className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            {SENTRY_POINTS.map((p, i) => (
              <Reveal key={p.title} delay={(i % 2) * 0.05} className="min-w-0">
                <li className="flex gap-3">
                  <span className="mt-0.5 size-6 rounded-full bg-brand-soft text-brand-soft-ink inline-flex items-center justify-center shrink-0">
                    <Check className="size-3.5" weight="bold" />
                  </span>
                  <span>
                    <span className="block text-[14.5px] font-semibold text-ink">{p.title}</span>
                    <span className="mt-1 block text-[13.5px] leading-relaxed text-ink-muted">{p.body}</span>
                  </span>
                </li>
              </Reveal>
            ))}
          </ul>
          <Reveal className="mt-8 flex flex-col min-[480px]:flex-row gap-3">
            <StartButton signIn={signIn} label="Ask Sentry" />
          </Reveal>
          <Reveal className="mt-4 text-[13px] text-ink-faint">Sentry never asks for your OTP, PIN, BVN or passwords, and you should never share them with it.</Reveal>
        </div>

        <Reveal delay={0.08} className="min-w-0">
          <div className="relative rounded-[28px] border border-line bg-surface overflow-hidden">
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-56 opacity-70 dark:opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent)]"
              style={{ backgroundImage: 'radial-gradient(var(--line-strong) 1px, transparent 1px)', backgroundSize: '18px 18px' }}
            />
            <div className="relative flex items-center justify-between gap-3 px-5 pt-5">
              <div className="flex items-center gap-2.5 min-w-0">
                <SentryMark className="size-9" />
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-ink leading-tight">Sentry</div>
                  <div className="text-[12px] text-ink-muted leading-tight">ChekueIT Assistant</div>
                </div>
              </div>
              <ExampleTag />
            </div>
            <div className="relative flex flex-col items-center text-center px-6 pt-4">
              <SentryMark className="size-36 sm:size-44" interactive title="Sentry, the ChekueIT Assistant" />
              <div className="mt-2 text-[17px] font-semibold text-ink">Hi, I’m Sentry</div>
              <p className="mt-1 text-[13px] text-ink-muted max-w-xs">Paste a link, a message, an email address or a photo of a QR code. I’ll check it and explain what I find.</p>
            </div>
            <div className="relative px-5 pb-5 pt-6 space-y-4">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-[20px] rounded-ee-md bg-brand text-brand-ink px-4 py-2.5 text-[13.5px] leading-relaxed">
                  Is this link safe? <span className="font-mono break-all">hsbc-verify.com/login</span>
                </div>
              </div>
              <div className="flex gap-2.5 items-start">
                <SentryMark className="size-8 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="rounded-[18px] border border-line bg-canvas p-3.5">
                    <div className="flex items-center justify-between gap-2 text-[12px] text-ink-muted">
                      <span className="font-medium">Link check</span>
                      <span>Risk 48/100</span>
                    </div>
                    <div className="mt-1 font-mono text-[12px] text-ink truncate">https://hsbc-verify.com/login</div>
                    <div className="mt-2.5">
                      <Chip tone="elevated">
                        <AlertTriangle className="size-3.5" weight="bold" /> Suspicious destination
                      </Chip>
                    </div>
                    <ul className="mt-3 space-y-1.5 text-[12.5px] leading-relaxed text-ink-muted">
                      <li className="flex gap-2">
                        <span className={cx('mt-1.5 size-1.5 rounded-full shrink-0', BAND_STYLE.high.mark)} />
                        Looks like HSBC, but adds “-verify” to the name. HSBC’s official site is hsbc.com.
                      </li>
                      <li className="flex gap-2">
                        <span className={cx('mt-1.5 size-1.5 rounded-full shrink-0', BAND_STYLE.elevated.mark)} />
                        The website could not be reached, so it may be new or already taken down.
                      </li>
                    </ul>
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-ink">
                    This link imitates HSBC, so don’t sign in or enter any details. Open your banking app or type <span className="font-mono">hsbc.com</span>{' '}
                    yourself instead.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- Features */

const CAPABILITIES: Array<{ Icon: IconComponent; title: string; body: string; isNew?: boolean }> = [
  { Icon: MessageSquarePlus, title: 'Sentry, your AI assistant', body: 'Paste anything you’re unsure about and ask in your own words. Sentry runs the right check and explains the result.', isNew: true },
  { Icon: Globe, title: 'Links and websites', body: 'See where a link really goes, how old the website is, and whether it has been reported for scams or stealing details.' },
  { Icon: QrCode, title: 'QR codes', body: 'Scan with your camera, or upload a photo or PDF. See what’s inside first, including payment details and Wi-Fi codes.' },
  { Icon: FileCheck2, title: 'Documents', body: 'Certificates, IDs, letters, receipts and invoices are examined for signs of editing and details that don’t add up.' },
  { Icon: ShieldAlert, title: 'Identity and impersonation', body: 'Is that email, website or “bank officer” really who they say? ChekueIT compares them with official domains and spots look-alikes.', isNew: true },
  { Icon: Wifi, title: 'Wi-Fi and device safety', body: 'Answer a few questions about a Wi-Fi network, your device, DNS, app privacy or Bluetooth. See the warning signs, a clear risk level and what to change.', isNew: true },
  { Icon: Users, title: 'Community scam reports', body: 'Report a scam you came across and see what others are reporting. A moderator confirms each one before it is used to warn people.', isNew: true },
  { Icon: ShieldCheck, title: 'Browser Guard for Chrome', body: 'A Chrome extension for every account. It stops confirmed scam sites, checks links from the address bar or a right-click, and puts Sentry beside the page.', isNew: true },
  { Icon: Agreement, title: 'Agreements in plain English', body: 'Terms of service, privacy policies and contracts explained simply, with the clauses worth a second look.', isNew: true },
  { Icon: Download, title: 'Install it on your phone', body: 'Add ChekueIT to your home screen. On Android, share a link straight from WhatsApp, SMS or email to check it.', isNew: true },
  { Icon: Share2, title: 'Shareable reports', body: 'Send a result to family, friends or colleagues. Shared reports are signed by ChekueIT, so they can’t be faked.' },
  { Icon: UserCheck, title: 'Your history in one place', body: 'Keep a record of your checks and reopen any result to see what was found, what to do next and what could not be checked.' },
];

function Features() {
  return (
    <section id="features" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="Features" title="Everything you need to check before you trust." intro="All of this is available in ChekueIT today." />
        <div className="mt-10 sm:mt-12 grid grid-cols-1 gap-px bg-line border border-line rounded-[24px] sm:rounded-[28px] overflow-hidden sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 3) * 0.05} className="bg-surface p-5 sm:p-7 group">
              <span className="size-10 rounded-full bg-brand-soft text-brand-soft-ink inline-flex items-center justify-center transition-transform duration-300 group-hover:-translate-y-0.5">
                <f.Icon className="size-5" weight="bold" />
              </span>
              <h3 className="mt-4 text-[15px] font-semibold text-ink flex items-center gap-2">
                {f.title}
                {f.isNew && <span className="h-5 px-2 rounded-full bg-brand-soft text-brand-soft-ink text-[10px] font-semibold uppercase tracking-wide inline-flex items-center">New</span>}
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink-muted">{f.body}</p>
            </Reveal>
          ))}
        </div>
        <Reveal className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
          <span className="h-6 px-2.5 rounded-full bg-sunken text-[11px] font-semibold inline-flex items-center text-ink-muted">Coming later</span>
          Sentry on WhatsApp, and Browser Guard in the Chrome Web Store.
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------ Businesses & institutions */

function Business({ signIn }: { signIn: SignIn }) {
  const items: Array<{ Icon: IconComponent; title: string; body: string }> = [
    { Icon: Layers, title: 'Check many links at once', body: 'Paste a list of supplier, partner or customer links and review them together.' },
    { Icon: FileCheck2, title: 'Screen receipts and documents', body: 'Look for signs of editing before you release goods or accept paperwork.' },
    {
      Icon: Diploma,
      title: 'Issuer Verification Network',
      body: 'Teach ChekueIT what your genuine receipts, certificates and letters look like, and add signed QR codes, so anyone can tell a real copy from an edited one. Available once your organisation is verified.',
    },
    { Icon: Plug, title: 'Build it into your systems', body: 'Your developers can add the same checks to your website, app or back office.' },
  ];
  return (
    <section id="business" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-[1fr_1.1fr] gap-10 lg:gap-16 items-start">
        <div className="min-w-0">
          <SectionHead
            eyebrow="For businesses and institutions"
            title="Verification for your whole organisation."
            intro="Protect your customers, staff and reputation from fake payments, forged documents and scam links."
          />
          <Reveal className="mt-8 flex flex-col min-[480px]:flex-row gap-3">
            <StartButton signIn={signIn} label="Set up your organisation" />
            <button type="button" onClick={() => scrollToId('pricing')} className={cx(BTN, BTN_SIZE, BTN_SECONDARY)}>
              See business plans
            </button>
          </Reveal>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
          {items.map((it, i) => (
            <Reveal key={it.title} delay={(i % 2) * 0.06} className="rounded-[24px] border border-line bg-surface p-5">
              <it.Icon className="size-6 text-brand" weight="bold" />
              <h3 className="mt-4 text-[15px] font-semibold text-ink">{it.title}</h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-muted">{it.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Pricing */

interface PublicPlan extends PricedPlan {
  id: string;
  audience: 'personal' | 'organization' | 'developer';
  name: string;
  description: string | null;
  appMonthlyChecks: number | null;
  /** Rolling limits on in-app checks; null = no limit. */
  checksPerMinute: number | null;
  checksPerHour: number | null;
  sentryMonthlyMessages: number | null;
  /** Days of saved reports shown; null = all. */
  historyDays: number | null;
  maxMembers?: number | null;
  liveMonthlyQuota?: number;
  browserGuard?: boolean;
}
const AUDIENCE_TABS: Array<{ key: PublicPlan['audience']; label: string; short: string }> = [
  { key: 'personal', label: 'Personal', short: 'Personal' },
  { key: 'organization', label: 'Businesses & institutions', short: 'Business' },
  { key: 'developer', label: 'Developers', short: 'Developers' },
];

function Pricing({ signIn }: { signIn: SignIn }) {
  const { data, failed, country, choose } = usePublicPlans<PublicPlan>();
  const [audience, setAudience] = useState<PublicPlan['audience']>('personal');
  const [yearly, setYearly] = useState(false);
  const plans = (data?.plans ?? []).filter((p) => p.audience === audience).sort((a, b) => a.priceMonthlyKobo - b.priceMonthlyKobo);
  const fmt = (n: number) => n.toLocaleString('en-NG');
  return (
    <section id="pricing" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead
          eyebrow="Pricing"
          title="Start free. Upgrade when you need more."
          intro={
            <>
              Prices in {currencyName(data?.market?.currency ?? 'NGN')}{data?.vatPercent != null ? `, plus ${data.vatPercent}% VAT at checkout` : ''}. Pay yearly and save 10%. Cancel any time and keep your
              plan until the end of the period.
            </>
          }
        />
        <Reveal className="mt-8 flex flex-col sm:flex-row sm:items-center gap-3">
          <div role="tablist" aria-label="Plans for" className="flex gap-1 p-1 rounded-full bg-sunken w-full sm:w-auto">
            {AUDIENCE_TABS.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={audience === t.key}
                onClick={() => setAudience(t.key)}
                className={cx(
                  'h-10 px-3 sm:px-4 rounded-full text-[13px] font-medium whitespace-nowrap flex-1 sm:flex-none transition-colors',
                  audience === t.key ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink'
                )}
              >
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-1 p-1 rounded-full bg-sunken self-start sm:ms-auto" role="group" aria-label="Billing period">
            {[false, true].map((y) => (
              <button
                key={String(y)}
                type="button"
                aria-pressed={yearly === y}
                onClick={() => setYearly(y)}
                className={cx('h-9 px-4 rounded-full text-[13px] font-medium transition-colors', yearly === y ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink')}
              >
                {y ? 'Yearly · save 10%' : 'Monthly'}
              </button>
            ))}
          </div>
        </Reveal>

        <div className="mt-4 space-y-2">
          <PriceCountry id="landing-price-country" country={country} onChange={choose} />
          <PriceNote market={data?.market ?? null} className="text-[12.5px] leading-relaxed text-ink-muted max-w-2xl space-y-1" />
        </div>

        {failed ? (
          <p className="mt-8 text-[14px] text-ink-muted">Prices couldn’t load right now. You’ll see every plan after you sign in.</p>
        ) : !data ? (
          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-64 rounded-[24px] border border-line bg-surface animate-pulse" />
            ))}
          </div>
        ) : (
          <div className={cx('mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3', plans.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
            {plans.map((p, i) => {
              const featured = !p.isFree && i === Math.min(1, plans.length - 1);
              const price = planPrice(p, data.market, yearly);
              return (
                <div key={p.id} className={cx('rounded-[24px] border bg-surface p-5 sm:p-6 flex flex-col min-w-0', featured ? 'border-brand' : 'border-line')}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[16px] font-semibold text-ink">{p.name}</h3>
                    {featured && <span className="h-6 px-2.5 rounded-full bg-brand-soft text-brand-soft-ink text-[11px] font-semibold inline-flex items-center">Popular</span>}
                  </div>
                  <div className="mt-4 flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-3xl font-semibold tracking-tight text-ink tabular-nums">{price.main}</span>
                    <span className="text-[13px] text-ink-faint">{p.isFree ? 'forever' : yearly ? '/ year' : '/ month'}</span>
                  </div>
                  {!p.isFree && yearly && <div className="mt-1 text-[12px] text-ink-faint">{price.perMonth} a month, billed yearly</div>}
                  {price.pay && <div className="mt-1 text-[12px] text-ink-muted">{`You pay ${price.pay}`}</div>}
                  <ul className="mt-5 space-y-2 text-[13.5px] text-ink flex-1">
                    <li className="flex gap-2">
                      <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                      {p.appMonthlyChecks == null ? 'No monthly limit on checks' : `${fmt(p.appMonthlyChecks)} checks a month`}
                      {p.audience === 'organization' && ', shared by your team'}
                    </li>
                    {p.checksPerMinute != null && p.checksPerHour != null && (
                      <li className="flex gap-2">
                        <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                        Up to {fmt(p.checksPerMinute)} checks a minute, {fmt(p.checksPerHour)} an hour
                      </li>
                    )}
                    {p.sentryMonthlyMessages != null && (
                      <li className="flex gap-2">
                        <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                        {`${fmt(p.sentryMonthlyMessages)} Sentry messages a month`}
                      </li>
                    )}
                    <li className="flex gap-2">
                      <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                      {p.browserGuard ? 'Browser Guard: full protection' : 'Browser Guard: basic protection'}
                    </li>
                    {p.maxMembers != null && (
                      <li className="flex gap-2">
                        <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                        {`Up to ${fmt(p.maxMembers)} people in the team`}
                      </li>
                    )}
                    {p.audience === 'personal' && (
                      <li className="flex gap-2">
                        <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                        {p.historyDays == null ? 'Full check history' : `Check history for ${span(p.historyDays)}`}
                      </li>
                    )}
                    {!!p.liveMonthlyQuota && p.audience !== 'personal' && (
                      <li className="flex gap-2">
                        <Check className="size-4 text-brand shrink-0 mt-0.5" weight="bold" />
                        {fmt(p.liveMonthlyQuota)} API requests a month
                      </li>
                    )}
                    {p.description && <li className="text-[13px] text-ink-muted leading-relaxed pt-1">{p.description}</li>}
                  </ul>
                  <button type="button" onClick={signIn.signIn} disabled={signIn.busy} className={cx(BTN, 'mt-6 h-11 px-5 w-full', featured ? BTN_PRIMARY : BTN_SECONDARY)}>
                    {p.isFree ? 'Start free' : `Choose ${p.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}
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
      className="h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/70 hover:text-white hover:bg-white/10"
      aria-label={copied ? 'Copied' : 'Copy code'}
    >
      {copied ? <Check className="size-3.5" weight="bold" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Developers() {
  const base = `${linkOrigin(window.location.origin)}/api/v1`;
  const [tab, setTab] = useState<'request' | 'response'>('request');
  const code = useMemo(
    () => ({
      request: `curl -X POST "${base}/verify/url" \\\n  -H "Authorization: Bearer $CHEKUEIT_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "url": "https://example.com",\n    "intended_purpose": "Company homepage"\n  }'`,
      response: JSON.stringify({ success: true, data: exampleUrlVerification, meta: exampleMeta }, null, 2),
    }),
    [base]
  );
  return (
    <section id="developers" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-[1fr_1.3fr] gap-10 lg:gap-14 items-start">
        <div className="min-w-0">
          <SectionHead
            eyebrow="For developers"
            title="Add verification to your product."
            intro="A REST API for link, QR code and document verification. Each response has a verdict, a 0–100 risk score, findings and limitations in a stable JSON shape. Scoped API keys, signed webhooks and test-mode keys included."
          />
          <Reveal className="mt-8 flex flex-col min-[480px]:flex-row gap-3">
            <LinkButton href="/developers/docs/quickstart" primary>
              Read the quickstart <ArrowRight className="size-4" />
            </LinkButton>
            <LinkButton href="/developers/docs/api-reference">API reference</LinkButton>
          </Reveal>
          <Reveal className="mt-8 grid grid-cols-1 min-[420px]:grid-cols-2 gap-2.5 text-[13px]">
            {['POST /verify/url', 'POST /verify/qr', 'POST /verify/document', 'GET /verifications/{id}'].map((e) => (
              <div key={e} className="font-mono text-ink-muted px-3.5 h-10 inline-flex items-center rounded-full border border-line truncate">
                {e}
              </div>
            ))}
          </Reveal>
        </div>
        <Reveal className="rounded-[24px] sm:rounded-[28px] border border-line bg-[#0b1220] text-[#e8ecf2] overflow-hidden min-w-0">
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
            <span className="ms-2 text-[11px] text-white/40 hidden sm:inline">{tab === 'request' ? 'cURL' : '200 OK · documented example'}</span>
            <div className="ms-auto">
              <CopyButton text={code[tab]} />
            </div>
          </div>
          <pre className="p-4 sm:p-5 text-[11.5px] sm:text-[12.5px] leading-relaxed font-mono overflow-auto scrollbar-on-dark h-[320px] sm:h-[380px]">
            <code>{code[tab]}</code>
          </pre>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- Trust */

function Trust() {
  const items: Array<{ title: string; body: string }> = [
    { title: 'We tell you what we couldn’t check', body: 'If part of a check couldn’t be completed, the result says so. A missing check is never shown as safe.' },
    { title: 'Results can’t be faked', body: 'Reports are signed by ChekueIT, and only signed reports can be shared under our name.' },
    { title: 'Private networks stay private', body: 'ChekueIT refuses links that point into private or internal networks instead of opening them.' },
    { title: 'Card details stay with the payment company', body: 'You pay for a plan on Paystack’s or Flutterwave’s secure page. ChekueIT never sees your card number.' },
  ];
  return (
    <section className="py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="Honest by design" title="Built to earn your trust, not demand it." />
        <div className="mt-10 sm:mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((t, i) => (
            <Reveal key={t.title} delay={i * 0.05} className="rounded-[24px] border border-line bg-surface p-5 sm:p-6">
              <div className="font-mono text-[12px] text-brand">0{i + 1}</div>
              <h3 className="mt-3 text-[15px] font-semibold text-ink">{t.title}</h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink-muted">{t.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Team */

const TEAM: TeamMember[] = [
  {
    name: 'Illias Olanrewaju',
    role: 'Founder & Chief Technology Officer',
    photo: illiasPhoto,
    eyebrow: 'Software Engineer',
    headline: 'Fullstack Product & AI Engineer',
    links: [
      { label: 'Portfolio', href: 'https://olanrewaju-illias-portfolio.olanrewajuillias.workers.dev' },
      { label: 'LinkedIn', href: 'https://www.linkedin.com/in/olanrewaju-illias-993a982bb' },
      { label: 'GitHub', href: 'https://github.com/programmerolashow' },
      { label: 'Email', href: 'mailto:olanrewajuillias@gmail.com' },
    ],
    mark: ['#fc413d', '#ff5fa2'],
  },
  {
    name: 'Mustapha Ololade Firdauz',
    role: 'Ambassador & Content Creator',
    photo: firdauzPhoto,
    eyebrow: 'Content Creator',
    headline: 'Security Awareness Specialist',
    links: [
      { label: 'Email', href: 'mailto:lolade617@gmail.com' },
      { label: 'X (Twitter)', href: 'https://x.com/Firdauz_001' },
      { label: 'TikTok', href: 'https://www.tiktok.com/@firdauz_001' },
    ],
    mark: ['#ffcc00', '#ffee4d'],
  },
  {
    name: 'Abdulhakeem Abdulraheem',
    role: 'Frontend Developer',
    photo: abdulhakeemPhoto,
    eyebrow: 'Frontend Developer',
    headline: 'Web Developer',
    links: [
      { label: 'LinkedIn', href: 'https://www.linkedin.com/in/abdulhakeem-abdulraheem-321a7642b' },
      { label: 'GitHub', href: 'https://github.com/keemdev123' },
      { label: 'X (Twitter)', href: 'https://x.com/dev_keem' },
      { label: 'Email', href: 'mailto:abdulhakeemabdulraheem258@gmail.com' },
    ],
    mark: ['#1fa34f', '#7ddc8a'],
  },
  {
    name: 'Sulaiman Ismail Bello',
    role: 'Fullstack Developer',
    photo: sulaimanPhoto,
    eyebrow: 'Fullstack Developer',
    headline: 'Cybersecurity',
    links: [
      { label: 'Portfolio', href: 'https://sulash-portfolio.vercel.app/' },
      { label: 'LinkedIn', href: 'https://www.linkedin.com/in/sulaiman-ismail-bello-a76b72391' },
      { label: 'GitHub', href: 'https://github.com/As-Sulamy' },
      { label: 'Email', href: 'mailto:sulaimanbello249@gmail.com' },
    ],
    mark: ['#3186ff', '#a8a0ff'],
  },
];

function Team() {
  return (
    <section id="team" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHead center eyebrow="Our team" title="Meet the people behind ChekueIT." />
        <div className="mx-auto mt-12 sm:mt-14 grid max-w-3xl grid-cols-1 gap-x-10 gap-y-14 sm:grid-cols-2 lg:max-w-none lg:grid-cols-3">
          {TEAM.map((m, i) => (
            <Reveal key={m.name} delay={i * 0.08} className="min-w-0 sm:first:col-span-full sm:last:col-span-full lg:last:col-span-1">
              <TeamCard member={m} />
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------- FAQ */

function Faq() {
  const items: Array<[string, string]> = [
    ['Do I need to be technical to use ChekueIT?', 'No. Paste a link, scan a QR code or upload a document, and you’ll get a result in plain language with a suggested next step.'],
    [
      'Can I use ChekueIT outside Nigeria?',
      'Yes. You can check links, QR codes, messages and documents from any country. ChekueIT knows some countries’ organisations better than others, and it tells you when it couldn’t confirm something. Prices are shown in your currency. Where you can’t pay in it yet, you pay in Nigerian naira.',
    ],
    ['Is it free?', 'Yes. Every account starts on a free plan with a monthly number of checks. Paid plans add more.'],
    [
      'Does a good result mean it’s definitely safe?',
      'No automatic check can guarantee that. ChekueIT shows the warning signs it found and anything it couldn’t check, so you can make a better-informed decision.',
    ],
    [
      'What is Sentry?',
      'Sentry is ChekueIT’s AI assistant. Paste a link, a message, an email address or a photo of a QR code and ask your question. Sentry runs the right check and explains the result in plain language. Its verdicts always come from the check itself, never from guesswork.',
    ],
    [
      'Can ChekueIT scan my Wi-Fi?',
      'No. A website can’t read your Wi-Fi or the other devices on it. You describe what you see, and ChekueIT explains the risk. It never asks for your Wi-Fi password.',
    ],
    ['Does Browser Guard work on my phone?', 'No. Browser Guard needs Chrome on a computer, because phone browsers don’t support extensions. On your phone, you can still check links, QR codes, documents and Wi-Fi in ChekueIT.'],
    ['How do I sign in?', 'With your Google account. Your first sign-in creates your ChekueIT account, then a short setup asks how you’ll use it.'],
  ];
  return (
    <section id="faq" className="scroll-mt-20 py-16 sm:py-28">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <SectionHead eyebrow="Questions" title="Common questions" />
        <div className="mt-8 border-t border-line">
          {items.map(([q, a]) => (
            <details key={q} className="group border-b border-line">
              <summary className="min-h-14 py-4 flex items-center justify-between gap-4 cursor-pointer text-[15px] font-medium text-ink">
                {q}
                <ChevronDown className="size-4 shrink-0 text-ink-faint transition-transform group-open:rotate-180" />
              </summary>
              <p className="pb-5 -mt-1 text-[14px] leading-relaxed text-ink-muted">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Final CTA */

function FinalCta({ signIn }: { signIn: SignIn }) {
  return (
    <section className="py-16 sm:py-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <Reveal className="relative overflow-hidden rounded-[28px] sm:rounded-[36px] bg-brand text-brand-ink px-5 py-12 sm:px-14 sm:py-20 text-center">
          <div aria-hidden="true" className="absolute inset-0 opacity-[0.12]" style={{ backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)', backgroundSize: '18px 18px' }} />
          <h2 className="relative text-[28px] leading-tight sm:text-5xl font-semibold tracking-tight text-balance">Before you click. Before you scan. Before you trust.</h2>
          <p className="relative mt-3 text-xl sm:text-2xl font-medium opacity-90">Verify with ChekueIT.</p>
          <div className="relative mt-8 flex flex-col min-[480px]:flex-row justify-center gap-3">
            <button type="button" onClick={signIn.signIn} disabled={signIn.busy} className={cx(BTN, BTN_SIZE, 'bg-brand-ink text-brand hover:opacity-90')}>
              {signIn.busy ? <Loader2 className="size-4 animate-spin" /> : null}
              Start verifying <ArrowRight className="size-4" />
            </button>
            <button type="button" onClick={() => scrollToId('how')} className={cx(BTN, BTN_SIZE, 'border border-current/30 hover:bg-white/10')}>
              Learn how it works
            </button>
          </div>
          <SignInError signIn={signIn} className="relative mt-3 !text-brand-ink" />
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- Footer */

function Footer() {
  const scrollLinks: Array<[string, string]> = [
    ['How it works', 'how'],
    ['Sentry AI', 'sentry'],
    ['Features', 'features'],
    ['For businesses', 'business'],
    ['Pricing', 'pricing'],
    ['Our team', 'team'],
    ['Questions', 'faq'],
  ];
  const cols: Array<{ title: string; links: Array<[string, string]> }> = [
    {
      title: 'Developers',
      links: [
        ['Developer portal', '/developers'],
        ['Quickstart', '/developers/docs/quickstart'],
        ['API reference', '/developers/docs/api-reference'],
        ['Webhooks', '/developers/docs/webhooks'],
      ],
    },
    {
      title: 'Resources',
      links: [
        ['Security', '/developers/docs/security'],
        ['Changelog', '/developers/docs/changelog'],
        ['For organisations', '/business'],
        ['System status', '/status'],
        ['Support', '/developers/support'],
        ['Terms', '/terms'],
        ['Refunds', '/refund-policy'],
        ['Privacy', '/privacy'],
      ],
    },
  ];
  return (
    <footer>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-14 grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="col-span-2 lg:col-span-1">
          <a href="/" className="flex items-center gap-2" aria-label="ChekueIT home">
            <LogoMark className="size-7" />
            <span className="font-semibold text-ink">ChekueIT</span>
          </a>
          <p className="mt-3 text-[13px] text-ink-muted max-w-xs">Verify Before You Trust. Check links, QR codes, documents, identities and Wi-Fi networks before you act on them, with Sentry by your side.</p>
        </div>
        <nav aria-label="Product">
          <div className="text-[12px] font-semibold text-ink">Product</div>
          <ul className="mt-3 space-y-2.5">
            {scrollLinks.map(([label, id]) => (
              <li key={id}>
                <button type="button" onClick={() => scrollToId(id)} className="text-[13px] text-ink-muted hover:text-ink text-start">
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <div className="text-[12px] font-semibold text-ink">{c.title}</div>
            <ul className="mt-3 space-y-2.5">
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
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-[max(2.5rem,env(safe-area-inset-bottom))] text-[12px] text-ink-faint">© {new Date().getFullYear()} ChekueIT</div>
    </footer>
  );
}

/* --------------------------------------------------------------------- Page */

export default function Landing() {
  const signIn = useSignIn();
  const language = useSyncExternalStore(subscribeLanguage, currentLanguage);
  useEffect(() => {
    setPageMeta({
      title: 'ChekueIT — Check links, QR codes and documents before you trust them',
      description: 'Check suspicious links, messages, QR codes, documents, senders and Wi-Fi networks from any country before you click, pay or sign. ChekueIT explains the risk in plain language.',
      path: '/',
    });
  }, [language]);
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <a
        href="#landing-main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('landing-main')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-50 focus:h-10 focus:px-4 focus:rounded-full focus:bg-brand focus:text-brand-ink focus:inline-flex focus:items-center"
      >
        Skip to content
      </a>
      <Header signIn={signIn} />
      <main id="landing-main" tabIndex={-1} className="outline-none">
        <Hero signIn={signIn} />
        <Situations />
        <Demo signIn={signIn} />
        <MeetSentry signIn={signIn} />
        <HowItWorks />
        <ResultScale />
        <Features />
        <Business signIn={signIn} />
        <Pricing signIn={signIn} />
        <Developers />
        <Trust />
        <Team />
        <Faq />
        <FinalCta signIn={signIn} />
      </main>
      <Footer />
    </div>
  );
}
