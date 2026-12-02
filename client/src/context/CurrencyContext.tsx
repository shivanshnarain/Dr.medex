import React, { createContext, useContext, useState, useEffect } from "react";
import { Country } from "../types";
import { getCountryByCode } from "../data/geo/geoService";

interface CurrencyContextType {
  currentCountry: Country;
  currentCurrency: string;
  locale: string;
  exchangeRateSource: string;
  exchangeRates: Record<string, number>;
  countries: Country[];
  setCountry: (countryCode: string, options?: { locationDetected?: boolean }) => void;
  setCurrencyManually: (currencyCode: string) => void;
  convertPrice: (inrAmount: number) => number;
  formatPrice: (inrAmount: number, options?: { forceDecimals?: boolean }) => string;
  formatProductPrice: (product: any, type?: "sale" | "regular" | "base") => string;
  getSymbol: () => string;
  isLoading: boolean;
  lastUpdated: string | null;
}

export const defaultFallbackRatesAgainstINR: Record<string, number> = {
  INR: 1.0,
  USD: 0.01156,
  EUR: 0.01093,
  GBP: 0.00922,
  AED: 0.04246,
  SAR: 0.04338,
  CAD: 0.01653,
  AUD: 0.01835,
  ZAR: 0.2085,
  NGN: 18.25,
  SGD: 0.01563,
  JPY: 1.7857,
  CHF: 0.01042,
  RUB: 1.05,
  PKR: 3.22,
  CNY: 0.0838,
  KRW: 16.45,
  BRL: 0.0668,
  MXN: 0.233,
  TRY: 0.415,
  THB: 0.394,
  MYR: 0.0513,
  IDR: 186.5,
  PHP: 0.668,
  VND: 294.0,
  PLN: 0.0462,
  SEK: 0.123,
  NOK: 0.127,
  DKK: 0.0815,
  NZD: 0.0199,
  HKD: 0.09,
  EGP: 0.585,
  KES: 1.49,
  BDT: 1.41,
  LKR: 3.43,
  NPR: 1.6,
  QAR: 0.0421,
  KWD: 0.00356,
  OMR: 0.00445,
  BHD: 0.00436,
  TWD: 0.377,
  ILS: 0.0422,
  CZK: 0.275,
  HUF: 4.44,
  RON: 0.0544,
  UAH: 0.481,
  CLP: 11.15,
  COP: 48.2,
  PEN: 0.0431,
  ARS: 12.25,
  MAD: 0.115,
  GHS: 0.179,
  TZS: 30.8,
  UGX: 42.6
};

const CURRENCY_LOCALE_MAP: Record<string, string> = {
  INR: "en-IN",
  USD: "en-US",
  GBP: "en-GB",
  EUR: "de-DE",
  AED: "en-AE",
  SAR: "en-SA",
  CAD: "en-CA",
  AUD: "en-AU",
  ZAR: "en-ZA",
  NGN: "en-NG",
  SGD: "en-SG",
  JPY: "ja-JP",
  CHF: "de-CH",
  RUB: "ru-RU",
  PKR: "en-PK",
  CNY: "zh-CN",
  KRW: "ko-KR",
  BRL: "pt-BR",
  MXN: "es-MX",
  TRY: "tr-TR",
  THB: "th-TH",
  MYR: "ms-MY",
  IDR: "id-ID",
  PHP: "en-PH",
  VND: "vi-VN",
  PLN: "pl-PL",
  SEK: "sv-SE",
  NOK: "nb-NO",
  DKK: "da-DK",
  NZD: "en-NZ",
  HKD: "en-HK",
  EGP: "en-EG",
  KES: "en-KE",
  BDT: "bn-BD",
  LKR: "en-LK",
  NPR: "ne-NP",
  QAR: "en-QA",
  KWD: "en-KW",
  OMR: "en-OM",
  BHD: "en-BH",
  TWD: "zh-TW"
};

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AED: "AED ",
  SAR: "SAR ",
  CAD: "CA$",
  AUD: "A$",
  ZAR: "R",
  NGN: "₦",
  SGD: "S$",
  JPY: "¥",
  CHF: "CHF ",
  RUB: "₽",
  PKR: "₨",
  CNY: "¥",
  KRW: "₩",
  BRL: "R$",
  MXN: "MX$",
  TRY: "₺",
  THB: "฿",
  MYR: "RM",
  IDR: "Rp",
  PHP: "₱",
  VND: "₫",
  PLN: "zł",
  SEK: "kr",
  NOK: "kr",
  DKK: "kr",
  NZD: "NZ$",
  HKD: "HK$",
  EGP: "E£",
  KES: "KSh",
  BDT: "৳",
  LKR: "Rs",
  NPR: "Rs",
  QAR: "QAR ",
  KWD: "KWD ",
  OMR: "OMR ",
  BHD: "BHD ",
  TWD: "NT$"
};

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND", "IDR"]);

const defaultCountry: Country = {
  code: "IN",
  name: "India",
  flag: "🇮🇳",
  currency: "INR",
  symbol: "₹",
  dialCode: "+91",
  postalLabel: "PIN Code",
  stateLabel: "State",
  postalRegex: "^[1-9][0-9]{5}$",
  defaultRate: 1.0,
  voltage: "230V / 50Hz",
  plugType: "Type C / D / M",
  leadTimeAirDays: "2–4 Days",
  regulatoryStandards: "CDSCO / ISO 13485:2016"
};

const INITIAL_COUNTRIES: Country[] = [
  defaultCountry,
  {
    code: "US",
    name: "United States",
    flag: "🇺🇸",
    currency: "USD",
    symbol: "$",
    dialCode: "+1",
    postalLabel: "ZIP Code",
    stateLabel: "State",
    postalRegex: "^[0-9]{5}(?:-[0-9]{4})?$",
    defaultRate: 0.01156,
    voltage: "120V / 60Hz",
    plugType: "Type A / B",
    leadTimeAirDays: "3–5 Days",
    regulatoryStandards: "FDA 510(k) / ISO 13485"
  },
  {
    code: "GB",
    name: "United Kingdom",
    flag: "🇬🇧",
    currency: "GBP",
    symbol: "£",
    dialCode: "+44",
    postalLabel: "Postcode",
    stateLabel: "County / Region",
    postalRegex: "^[A-Z]{1,2}[0-9R][0-9A-Z]?\\s?[0-9][ABD-HJLNP-UW-Z]{2}$",
    defaultRate: 0.00922,
    voltage: "230V / 50Hz",
    plugType: "Type G",
    leadTimeAirDays: "3–5 Days",
    regulatoryStandards: "UKCA / MHRA Approved"
  },
  {
    code: "DE",
    name: "Germany",
    flag: "🇩🇪",
    currency: "EUR",
    symbol: "€",
    dialCode: "+49",
    postalLabel: "Postleitzahl (PLZ)",
    stateLabel: "Bundesland",
    postalRegex: "^[0-9]{5}$",
    defaultRate: 0.01093,
    voltage: "230V / 50Hz",
    plugType: "Type C / F",
    leadTimeAirDays: "3–5 Days",
    regulatoryStandards: "CE Marked / MDR (EU) 2017/745"
  },
  {
    code: "FR",
    name: "France",
    flag: "🇫🇷",
    currency: "EUR",
    symbol: "€",
    dialCode: "+33",
    postalLabel: "Postal Code",
    stateLabel: "Region",
    postalRegex: "^[0-9]{5}$",
    defaultRate: 0.01093,
    voltage: "230V / 50Hz",
    plugType: "Type C / E",
    leadTimeAirDays: "3–5 Days",
    regulatoryStandards: "ANSM / MDR (EU) 2017/745"
  },
  {
    code: "CA",
    name: "Canada",
    flag: "🇨🇦",
    currency: "CAD",
    symbol: "CA$",
    dialCode: "+1",
    postalLabel: "Postal Code",
    stateLabel: "Province / Territory",
    postalRegex: "^[A-Za-z][0-9][A-Za-z][ -]?[0-9][A-Za-z][0-9]$",
    defaultRate: 0.01653,
    voltage: "120V / 60Hz",
    plugType: "Type A / B",
    leadTimeAirDays: "3–6 Days",
    regulatoryStandards: "Health Canada / ISO 13485"
  },
  {
    code: "AU",
    name: "Australia",
    flag: "🇦🇺",
    currency: "AUD",
    symbol: "A$",
    dialCode: "+61",
    postalLabel: "Postcode",
    stateLabel: "State / Territory",
    postalRegex: "^[0-9]{4}$",
    defaultRate: 0.01835,
    voltage: "230V / 50Hz",
    plugType: "Type I",
    leadTimeAirDays: "4–6 Days",
    regulatoryStandards: "TGA Listed / ISO 13485"
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    flag: "🇦🇪",
    currency: "AED",
    symbol: "AED",
    dialCode: "+971",
    postalLabel: "PO Box / Emirate",
    stateLabel: "Emirate",
    postalRegex: "^.*$",
    defaultRate: 0.04246,
    voltage: "230V / 50Hz",
    plugType: "Type G",
    leadTimeAirDays: "2–4 Days",
    regulatoryStandards: "MOHAP Approved / ISO 13485"
  }
];

export function resolveCountryByCode(
  countryCode: string,
  countryList: Country[],
  rates: Record<string, number> = defaultFallbackRatesAgainstINR
): Country {
  const upper = (countryCode || "IN").trim().toUpperCase();
  const inList = countryList.find((c) => c.code === upper);
  if (inList) return inList;

  const inInitial = INITIAL_COUNTRIES.find((c) => c.code === upper);
  if (inInitial) return inInitial;

  const geo = getCountryByCode(upper);
  if (geo) {
    const rawCurr = (geo.currency || "USD").toUpperCase();
    const resolvedRate = rates[rawCurr] || defaultFallbackRatesAgainstINR[rawCurr];
    const supportedCurr = typeof resolvedRate === "number" && resolvedRate > 0 ? rawCurr : "USD";
    const sym = CURRENCY_SYMBOL_MAP[supportedCurr]?.trim() || geo.symbol || supportedCurr;
    return {
      code: geo.code,
      name: geo.name,
      flag: geo.flag || "🌐",
      currency: supportedCurr,
      symbol: sym,
      locale: CURRENCY_LOCALE_MAP[supportedCurr] || "en-US",
      dialCode: geo.dialCode || "+1",
      postalLabel: geo.postalLabel || "Postal Code",
      stateLabel: geo.stateLabel || "State / Province",
      postalRegex: geo.postalRegex || "^.*$",
      defaultRate: resolvedRate || defaultFallbackRatesAgainstINR.USD || 0.01156,
      voltage: "110V–240V / 50–60Hz",
      plugType: "Regional Medical Adapter",
      leadTimeAirDays: "4–7 Days",
      regulatoryStandards: "ISO 13485:2016 / CE / WHO GMP"
    };
  }

  return defaultCountry;
}

function getInitialCountryState(): Country {
  try {
    const savedCode = typeof window !== "undefined" ? localStorage.getItem("drmedex_country") : null;
    if (savedCode) {
      return resolveCountryByCode(savedCode, INITIAL_COUNTRIES);
    }
  } catch {}
  return defaultCountry;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export const CurrencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialCountry = getInitialCountryState();
  const [countries, setCountries] = useState<Country[]>(INITIAL_COUNTRIES);
  const [currentCountry, setCurrentCountryState] = useState<Country>(initialCountry);
  const [currentCurrency, setCurrentCurrencyState] = useState<string>(initialCountry.currency || "INR");
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>(defaultFallbackRatesAgainstINR);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Load authoritative countries and live exchange rates from backend
  useEffect(() => {
    async function initData() {
      try {
        const [countryRes, rateRes] = await Promise.all([
          fetch("/api/countries"),
          fetch("/api/currency/rates")
        ]);

        let activeRates = { ...defaultFallbackRatesAgainstINR };
        if (rateRes.ok) {
          const rateData = await rateRes.json();
          if (rateData.success && rateData.rates) {
            activeRates = {
              ...defaultFallbackRatesAgainstINR,
              ...rateData.rates
            };
            setExchangeRates(activeRates);
            if (rateData.lastFetchedAt) {
              setLastUpdated(rateData.lastFetchedAt);
            }
          }
        }

        let activeCountryList = countries;
        if (countryRes.ok) {
          const countryData = await countryRes.json();
          if (countryData.success && Array.isArray(countryData.countries) && countryData.countries.length > 0) {
            activeCountryList = countryData.countries;
            setCountries(activeCountryList);
          }
        }

        const savedCode = localStorage.getItem("drmedex_country");
        if (savedCode) {
          const matched = resolveCountryByCode(savedCode, activeCountryList, activeRates);
          setCurrentCountryState(matched);
          setCurrentCurrencyState(matched.currency);
          try {
            localStorage.setItem("drmedex_currency", matched.currency);
          } catch {}
        } else if (activeCountryList.length > 0) {
          const india = activeCountryList.find((c: Country) => c.code === "IN") || activeCountryList[0];
          setCurrentCountryState(india);
          setCurrentCurrencyState(india.currency || "INR");
          try {
            localStorage.setItem("drmedex_country", india.code);
            localStorage.setItem("drmedex_currency", india.currency || "INR");
          } catch {}
        }
      } catch (err) {
        console.error("Failed to initialize currency/country data:", err);
      } finally {
        setIsLoading(false);
      }
    }

    initData();

    const handleMarketsSync = () => {
      initData();
    };
    window.addEventListener("drmedex_markets_updated", handleMarketsSync);
    return () => window.removeEventListener("drmedex_markets_updated", handleMarketsSync);
  }, []);

  const setCountry = (countryCode: string, options?: { locationDetected?: boolean }) => {
    const selected = resolveCountryByCode(countryCode, countries, exchangeRates);
    setCurrentCountryState(selected);
    setCurrentCurrencyState(selected.currency);
    try {
      localStorage.setItem("drmedex_country", selected.code);
      localStorage.setItem("drmedex_currency", selected.currency);
      const rawDraft = localStorage.getItem("drmedex_guest_checkout_v4");
      if (rawDraft) {
        const parsedDraft = JSON.parse(rawDraft);
        if (parsedDraft && typeof parsedDraft === "object") {
          parsedDraft.countryCode = selected.code;
          parsedDraft.country = selected.name;
          localStorage.setItem("drmedex_guest_checkout_v4", JSON.stringify(parsedDraft));
        }
      }

      const rawCustomer = localStorage.getItem("drmedex_customer_profile");
      if (rawCustomer) {
        const parsedUser = JSON.parse(rawCustomer);
        if (parsedUser && (parsedUser.id || parsedUser.email)) {
          parsedUser.countryCode = selected.code;
          parsedUser.country = selected.name;
          localStorage.setItem("drmedex_customer_profile", JSON.stringify(parsedUser));
          fetch("/api/customer/profile", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              customerId: parsedUser.id,
              email: parsedUser.email,
              preferredCountryCode: selected.code,
              preferredCurrency: selected.currency,
              ...(options?.locationDetected !== undefined ? { locationDetected: options.locationDetected } : {})
            })
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.warn("[CurrencyContext] Failed to save country:", err);
    }
  };

  const setCurrencyManually = (currencyCode: string) => {
    const normalized = (currencyCode || "INR").toUpperCase();
    setCurrentCurrencyState(normalized);
    try {
      localStorage.setItem("drmedex_currency", normalized);
    } catch (err) {
      console.warn("[CurrencyContext] Failed to save currency:", err);
    }
  };

  const convertPrice = (inrAmount: number): number => {
    if (typeof inrAmount !== "number" || isNaN(inrAmount)) return 0;
    const code = (currentCurrency || "INR").toUpperCase();
    if (code === "INR") {
      return Number(inrAmount.toFixed(2));
    }
    const rate = exchangeRates[code] || defaultFallbackRatesAgainstINR[code] || 1.0;
    const converted = inrAmount * rate;
    if (ZERO_DECIMAL_CURRENCIES.has(code)) {
      return Math.round(converted);
    }
    return Number(converted.toFixed(2));
  };

  const getSymbol = (): string => {
    const code = (currentCurrency || "INR").toUpperCase();
    if (CURRENCY_SYMBOL_MAP[code]) return CURRENCY_SYMBOL_MAP[code];
    const matched = countries.find((c) => c.currency === code);
    if (matched && matched.symbol) return matched.symbol;
    return `${code} `;
  };

  const locale =
    currentCountry.locale ||
    CURRENCY_LOCALE_MAP[(currentCurrency || "INR").toUpperCase()] ||
    "en-US";

  const formatTargetAmount = (targetAmount: number, options?: { forceDecimals?: boolean }): string => {
    const code = (currentCurrency || "INR").toUpperCase();
    const symbol = getSymbol();
    const isZeroDecimal = ZERO_DECIMAL_CURRENCIES.has(code);
    const rounded = isZeroDecimal ? Math.round(targetAmount) : Number(targetAmount.toFixed(2));
    const hasDecimals = !isZeroDecimal && ((rounded % 1 !== 0) || options?.forceDecimals || code === "INR" || code === "USD" || code === "GBP" || code === "EUR");
    const decimals = isZeroDecimal ? 0 : (hasDecimals ? 2 : 0);
    const formattedNum = rounded.toLocaleString(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
    return `${symbol}${formattedNum}`;
  };

  const formatPrice = (inrAmount: number, options?: { forceDecimals?: boolean }): string => {
    if (typeof inrAmount !== "number" || isNaN(inrAmount) || inrAmount <= 0) return "Quote";
    const converted = convertPrice(inrAmount);
    return formatTargetAmount(converted, options);
  };

  const formatProductPrice = (product: any, type: "sale" | "regular" | "base" = "sale"): string => {
    if (!product) return "Quote";
    if (product.priceStatus === "PRICE_NOT_AVAILABLE") return "Contact for Price";

    // Mode 2: Check explicit country-specific market price override configured in Admin
    const marketOverride = product.marketPrices?.[currentCountry.code];
    const currUpper = (currentCurrency || "INR").toUpperCase();
    if (
      marketOverride &&
      typeof marketOverride === "object" &&
      (!marketOverride.currency || String(marketOverride.currency).toUpperCase() === currUpper)
    ) {
      const overrideVal = type === "regular" ? marketOverride.regularPrice : marketOverride.price;
      if (typeof overrideVal === "number" && overrideVal > 0) {
        return formatTargetAmount(overrideVal, { forceDecimals: true });
      }
    }

    // Mode 1: Canonical base INR price converted dynamically using cached exchange rate
    let inrVal = product.basePrice;
    if (type === "regular") {
      inrVal = product.regularPrice || product.originalPrice || product.basePrice;
    } else if (type === "sale") {
      inrVal = product.salePrice || product.basePrice;
    }

    return formatPrice(inrVal, { forceDecimals: true });
  };

  return (
    <CurrencyContext.Provider
      value={{
        currentCountry,
        currentCurrency,
        locale,
        exchangeRateSource: "ExchangeRate-API (open.er-api.com)",
        exchangeRates,
        countries,
        setCountry,
        setCurrencyManually,
        convertPrice,
        formatPrice,
        formatProductPrice,
        getSymbol,
        isLoading,
        lastUpdated
      }}
    >
      {children}
    </CurrencyContext.Provider>
  );
};

export const useCurrency = () => {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error("useCurrency must be used within CurrencyProvider");
  return ctx;
};
