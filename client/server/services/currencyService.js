const countries = require("../data/countries");

// Base currency: INR
// Fallback exchange rates relative to 1 INR (1 INR = X target currency)
const fallbackRatesAgainstINR = {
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

let cachedRates = { ...fallbackRatesAgainstINR };
let lastFetchedAt = 0; // Initialize to 0 so the first call always fetches live rates
const CACHE_DURATION_MS = 1000 * 60 * 60; // 1 hour cache

// Currency symbol and locale map
const currencyMeta = {
  INR: { symbol: "₹", decimals: 0, locale: "en-IN" },
  USD: { symbol: "$", decimals: 2, locale: "en-US" },
  GBP: { symbol: "£", decimals: 2, locale: "en-GB" },
  EUR: { symbol: "€", decimals: 2, locale: "de-DE" },
  AED: { symbol: "AED", decimals: 2, locale: "ar-AE" },
  SAR: { symbol: "SAR", decimals: 2, locale: "ar-SA" },
  CAD: { symbol: "CA$", decimals: 2, locale: "en-CA" },
  AUD: { symbol: "A$", decimals: 2, locale: "en-AU" },
  ZAR: { symbol: "R", decimals: 2, locale: "en-ZA" },
  NGN: { symbol: "₦", decimals: 2, locale: "en-NG" },
  SGD: { symbol: "S$", decimals: 2, locale: "en-SG" },
  JPY: { symbol: "¥", decimals: 0, locale: "ja-JP" },
  CHF: { symbol: "CHF", decimals: 2, locale: "de-CH" },
  RUB: { symbol: "₽", decimals: 2, locale: "ru-RU" },
  PKR: { symbol: "₨", decimals: 2, locale: "en-PK" },
  CNY: { symbol: "¥", decimals: 2, locale: "zh-CN" },
  KRW: { symbol: "₩", decimals: 0, locale: "ko-KR" },
  BRL: { symbol: "R$", decimals: 2, locale: "pt-BR" },
  MXN: { symbol: "MX$", decimals: 2, locale: "es-MX" },
  TRY: { symbol: "₺", decimals: 2, locale: "tr-TR" },
  THB: { symbol: "฿", decimals: 2, locale: "th-TH" },
  MYR: { symbol: "RM", decimals: 2, locale: "ms-MY" },
  IDR: { symbol: "Rp", decimals: 0, locale: "id-ID" },
  PHP: { symbol: "₱", decimals: 2, locale: "en-PH" },
  VND: { symbol: "₫", decimals: 0, locale: "vi-VN" },
  PLN: { symbol: "zł", decimals: 2, locale: "pl-PL" },
  SEK: { symbol: "kr", decimals: 2, locale: "sv-SE" },
  NOK: { symbol: "kr", decimals: 2, locale: "nb-NO" },
  DKK: { symbol: "kr", decimals: 2, locale: "da-DK" },
  NZD: { symbol: "NZ$", decimals: 2, locale: "en-NZ" },
  HKD: { symbol: "HK$", decimals: 2, locale: "en-HK" },
  EGP: { symbol: "E£", decimals: 2, locale: "en-EG" },
  KES: { symbol: "KSh", decimals: 2, locale: "en-KE" },
  BDT: { symbol: "৳", decimals: 2, locale: "bn-BD" },
  LKR: { symbol: "Rs", decimals: 2, locale: "en-LK" },
  NPR: { symbol: "Rs", decimals: 2, locale: "ne-NP" },
  QAR: { symbol: "QAR ", decimals: 2, locale: "ar-QA" },
  KWD: { symbol: "KWD ", decimals: 2, locale: "ar-KW" },
  OMR: { symbol: "OMR ", decimals: 2, locale: "ar-OM" },
  BHD: { symbol: "BHD ", decimals: 2, locale: "ar-BH" },
  TWD: { symbol: "NT$", decimals: 2, locale: "zh-TW" }
};

async function syncLiveRates() {
  // If cache is still warm, use it
  if (Date.now() - lastFetchedAt < CACHE_DURATION_MS && Object.keys(cachedRates).length > 5) {
    return cachedRates;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const response = await fetch("https://open.er-api.com/v6/latest/INR", {
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      if (data && data.rates && typeof data.rates === "object") {
        const nextRates = { ...fallbackRatesAgainstINR, INR: 1.0 };
        for (const [rawCode, rawRate] of Object.entries(data.rates)) {
          const code = String(rawCode || "").trim().toUpperCase();
          if (/^[A-Z]{3}$/.test(code) && typeof rawRate === "number" && Number.isFinite(rawRate) && rawRate > 0) {
            nextRates[code] = rawRate;
          }
        }
        nextRates.INR = 1.0;
        cachedRates = nextRates;
        lastFetchedAt = Date.now();
      }
    }
  } catch (err) {
    // Graceful fallback to cached/fallback rates
  }

  return cachedRates;
}

function getRateForCurrency(currency) {
  const code = (currency || "INR").toUpperCase();
  return cachedRates[code] || fallbackRatesAgainstINR[code] || 1.0;
}

function convertPrice(basePriceINR, targetCurrency) {
  const code = (targetCurrency || "INR").toUpperCase();
  if (code === "INR") {
    return Math.round(basePriceINR);
  }
  const rate = getRateForCurrency(code);
  const rawConverted = basePriceINR * rate;
  const meta = currencyMeta[code] || { decimals: 2 };
  
  if (meta.decimals === 0) {
    return Math.round(rawConverted);
  }
  return Number(rawConverted.toFixed(2));
}

function getCurrencyMeta(currency) {
  return currencyMeta[currency] || { symbol: currency, decimals: 2, locale: "en-US" };
}

function formatPrice(amount, currency) {
  const code = (currency || "INR").toUpperCase();
  const meta = getCurrencyMeta(code);
  try {
    return new Intl.NumberFormat(meta.locale, {
      style: "currency",
      currency: code === "AED" || code === "SAR" ? undefined : code,
      maximumFractionDigits: meta.decimals,
      minimumFractionDigits: meta.decimals
    }).format(amount);
  } catch (e) {
    return `${meta.symbol}${amount.toLocaleString(undefined, {
      maximumFractionDigits: meta.decimals,
      minimumFractionDigits: meta.decimals
    })}`;
  }
}

// Initial sync in background
syncLiveRates().catch(() => {});

module.exports = {
  syncLiveRates,
  getExchangeRates: () => ({
    baseCurrency: "INR",
    rates: cachedRates,
    lastFetchedAt: new Date(lastFetchedAt).toISOString(),
    supportedCurrencies: Object.keys(cachedRates).map(code => ({
      code,
      symbol: currencyMeta[code]?.symbol || code,
      rateAgainstINR: cachedRates[code],
      inrPerTarget: cachedRates[code] ? Number((1 / cachedRates[code]).toFixed(2)) : 1
    }))
  }),
  getRateForCurrency,
  convertPrice,
  formatPrice,
  getCurrencyMeta
};
