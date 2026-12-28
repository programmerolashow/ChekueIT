/**
 * Every country's currency (ISO 3166-1 → ISO 4217) and how each currency is
 * written. This is the only place that knows. Showing a price in a currency
 * does not mean anyone can pay in it: see provider_currencies.
 */
import { COUNTRY_CODES } from './regions.ts';

/** Prices are set in this currency; every other one is worked out from it. */
export const BASE_CURRENCY = 'NGN';
/** For countries without a currency of their own. */
const SHARED = 'USD';

/**
 * "Currency: countries". Where a country uses more than one, the one people pay
 * subscriptions in: Panama (PAB) and Zimbabwe (ZWG) use US dollars, Bhutan,
 * Lesotho and Namibia their own money rather than their neighbour's.
 */
const BY_CURRENCY = `
AED:AE AFN:AF ALL:AL AMD:AM AOA:AO ARS:AR AUD:AU,CC,CX,HM,KI,NF,NR,TV AWG:AW AZN:AZ BAM:BA BBD:BB BDT:BD BHD:BH BIF:BI BMD:BM BND:BN
BOB:BO BRL:BR BSD:BS BTN:BT BWP:BW BYN:BY BZD:BZ CAD:CA CDF:CD CHF:CH,LI CLP:CL CNY:CN COP:CO CRC:CR CUP:CU CVE:CV CZK:CZ DJF:DJ
DKK:DK,FO,GL DOP:DO DZD:DZ EGP:EG ERN:ER ETB:ET FJD:FJ FKP:FK GEL:GE GHS:GH GIP:GI GMD:GM GNF:GN GTQ:GT GYD:GY HKD:HK HNL:HN HTG:HT
HUF:HU IDR:ID ILS:IL,PS INR:IN IQD:IQ IRR:IR ISK:IS JMD:JM JOD:JO JPY:JP KES:KE KGS:KG KHR:KH KMF:KM KPW:KP KRW:KR KWD:KW KYD:KY
KZT:KZ LAK:LA LBP:LB LKR:LK LRD:LR LSL:LS LYD:LY MAD:MA,EH MDL:MD MGA:MG MKD:MK MMK:MM MNT:MN MOP:MO MRU:MR MUR:MU MVR:MV MWK:MW
MXN:MX MYR:MY MZN:MZ NAD:NA NGN:NG NIO:NI NOK:NO,BV,SJ NPR:NP NZD:NZ,CK,NU,PN,TK OMR:OM PEN:PE PGK:PG PHP:PH PKR:PK PLN:PL PYG:PY
QAR:QA RON:RO RSD:RS RUB:RU RWF:RW SAR:SA SBD:SB SCR:SC SDG:SD SEK:SE SGD:SG SHP:SH SLE:SL SOS:SO SRD:SR SSP:SS STN:ST SYP:SY SZL:SZ
THB:TH TJS:TJ TMT:TM TND:TN TOP:TO TRY:TR TTD:TT TWD:TW TZS:TZ UAH:UA UGX:UG UYU:UY UZS:UZ VES:VE VND:VN VUV:VU WST:WS YER:YE ZAR:ZA ZMW:ZM
EUR:AD,AT,AX,BE,BG,BL,CY,DE,EE,ES,FI,FR,GF,GP,GR,HR,IE,IT,LT,LU,LV,MC,ME,MF,MQ,MT,NL,PM,PT,RE,SI,SK,SM,TF,VA,XK,YT
GBP:GB,GG,GS,IM,JE USD:US,AQ,AS,BQ,EC,FM,GU,IO,MH,MP,PA,PR,PW,SV,TC,TL,UM,VG,VI,ZW
XAF:CF,CG,CM,GA,GQ,TD XOF:BF,BJ,CI,GW,ML,NE,SN,TG XPF:NC,PF,WF XCD:AG,AI,DM,GD,KN,LC,MS,VC XCG:CW,SX`;

const COUNTRY_CURRENCY: Record<string, string> = {};
for (const pair of BY_CURRENCY.trim().split(/\s+/)) {
  const [currency, countries] = pair.split(':');
  for (const c of countries.split(',')) if (COUNTRY_CODES.includes(c)) COUNTRY_CURRENCY[c] = currency;
}

/** The currency a country's prices are shown in. No country: naira. */
export const currencyOf = (country: string | null | undefined): string => (country ? (COUNTRY_CURRENCY[country] ?? SHARED) : BASE_CURRENCY);
export const ALL_CURRENCIES: string[] = [...new Set(Object.values(COUNTRY_CURRENCY))].sort();
export const countriesOf = (currency: string): string[] => COUNTRY_CODES.filter((c) => currencyOf(c) === currency);

const NO_DECIMALS = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' '));
const THREE_DECIMALS = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
/** Digits after the point (ISO 4217). Amounts are always whole numbers of the smallest unit. */
export const decimalsOf = (currency: string): number => (NO_DECIMALS.has(currency) ? 0 : THREE_DECIMALS.has(currency) ? 3 : 2);

/**
 * An amount for people to read. Whole amounts lose their empty decimals unless
 * `exact`. Naira keeps its sign; the rest show their code, because "$" alone
 * could be a dozen currencies.
 */
export function money(minor: number, currency: string, exact = false): string {
  const digits = decimalsOf(currency);
  const unit = 10 ** digits;
  const shown = exact || minor % unit ? digits : 0;
  const n = Math.abs(minor) / unit;
  const sign = minor < 0 ? '-' : '';
  const number = n.toLocaleString('en', { minimumFractionDigits: shown, maximumFractionDigits: shown });
  if (currency === 'NGN') return `${sign}₦${number}`;
  const symbol = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency;
  // "$1.49 USD", but "KES 199" when the currency has no sign of its own.
  return /^[A-Za-z.\s]+$/.test(symbol) ? `${sign}${currency} ${number}` : `${sign}${symbol}${number} ${currency}`;
}
