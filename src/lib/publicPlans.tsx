/**
 * Plans and prices for pages anyone can open. The country is the person's own
 * choice, kept on this device. It starts from the device's time zone, never
 * from their internet address.
 */
import { useEffect, useState } from 'react';
import { currentLanguage } from '../i18n';
import { useCountries } from '../components/onboarding/fields';
import { Select } from '../components/ui/primitives';
import { languageOf } from '../shared/languages';
import { money } from '../shared/currencies';
import { deviceZone, isCountry, suggestCountry } from '../shared/regions';

const KEY = 'chekueit_price_country';
const readChoice = (): string => {
  try {
    const saved = localStorage.getItem(KEY);
    if (isCountry(saved)) return saved;
  } catch {
    // Storage can be blocked; the choice then lasts for this visit.
  }
  return suggestCountry(deviceZone());
};

export type Price = { monthly: number; yearly: number };
export interface PriceMarket { country: string | null; currency: string; payCurrency: string }
export interface PricedPlan { isFree: boolean; priceMonthlyKobo: number; priceYearlyKobo: number; local: Price | null }
export interface PublicPlans<P> { plans: P[]; vatPercent: number | null; market: PriceMarket | null }

/** "Ghanaian Cedi (GHS)", in the language on screen. */
export function currencyName(code: string): string {
  const name = new Intl.DisplayNames([languageOf(currentLanguage()).locale, 'en'], { type: 'currency' }).of(code) ?? code;
  return name === code ? code : `${name} (${code})`;
}

export function usePublicPlans<P extends PricedPlan>() {
  const [country, setCountry] = useState(readChoice);
  const [data, setData] = useState<PublicPlans<P> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    fetch(`/api/public-plans${country ? `?country=${country}` : ''}`, { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [country]);
  return {
    data,
    failed,
    country,
    choose: (c: string) => {
      setCountry(c);
      try {
        localStorage.setItem(KEY, c);
      } catch {
        // As above.
      }
    },
  };
}

/** What to print for a plan: the local price, and the naira one when that is what will be paid. */
export function planPrice(p: PricedPlan, market: PriceMarket | null, yearly: boolean): { main: string; perMonth: string; pay: string | null } {
  const currency = p.local ? (market?.currency ?? 'NGN') : 'NGN';
  const price = p.local ?? { monthly: p.priceMonthlyKobo, yearly: p.priceYearlyKobo };
  return {
    main: money(p.isFree ? 0 : yearly ? price.yearly : price.monthly, currency),
    perMonth: money(Math.round(price.yearly / 12), currency),
    pay: !p.isFree && market && market.payCurrency !== currency ? money(yearly ? p.priceYearlyKobo : p.priceMonthlyKobo, market.payCurrency) : null,
  };
}

export function PriceCountry({ country, onChange, id }: { country: string; onChange: (c: string) => void; id: string }) {
  const countries = useCountries();
  return (
    <label htmlFor={id} className="flex items-center gap-3 text-[13px] text-ink-muted">
      <span className="shrink-0">Prices for</span>
      <span className="w-56 max-w-full">
        <Select id={id} value={country} onChange={(e) => onChange(e.target.value)} aria-label="Country for prices">
          {!country && <option value="">Choose your country</option>}
          {countries.map((o) => (
            <option key={o.value} value={o.value} translate="no">{o.label}</option>
          ))}
        </Select>
      </span>
    </label>
  );
}

/** Which currency this is, and which one is charged. Never lets one pass for the other. */
export function PriceNote({ market, className }: { market: PriceMarket | null; className?: string }) {
  if (!market || market.currency === 'NGN') return null;
  return (
    <div className={className}>
      {market.payCurrency !== market.currency && (
        <p>{`Prices in ${currencyName(market.currency)} are a guide. You can't pay in this currency yet, so you are charged in ${currencyName(market.payCurrency)}.`}</p>
      )}
      <RatesCredit />
    </div>
  );
}

/** The rate source asks for this link wherever its rates are used. */
export const RatesCredit = () => (
  <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer" translate="no" className="underline underline-offset-2 hover:text-ink">
    Rates By Exchange Rate API
  </a>
);
