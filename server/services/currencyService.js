const fs = require("fs");
const os = require("os");
const path = require("path");
const { getClient } = require("./mongoService");

// Base currency: INR (all product prices in the database are authored and stored in INR)
// Initial seed rates relative to 1 INR (1 INR = X target currency) used ONLY if neither
// ExchangeRate-API nor any previously persisted MongoDB/disk snapshot is reachable on cold boot.
const initialSeedRatesAgainstINR = {
  INR: 1.0,
  USD: 0.010743,
  EUR: 0.00991,
  GBP: 0.008265,
  AED: 0.03946,
  SAR: 0.04029,
  CAD: 0.01501,
  AUD: 0.01674,
  ZAR: 0.1945,
  NGN: 17.65,
  SGD: 0.01442,
  JPY: 1.652,
  CHF: 0.00948,
  RUB: 0.893232,
  PKR: 2.976119,
  CNY: 0.0779,
  KRW: 15.05,
  BRL: 0.0625,
  MXN: 0.219,
  TRY: 0.376,
  THB: 0.369,
  MYR: 0.0478,
  IDR: 172.5,
  PHP: 0.629,
  VND: 273.0,
  PLN: 0.0436,
  SEK: 0.118,
  NOK: 0.119,
  DKK: 0.0739,
  NZD: 0.0183,
  HKD: 0.0836,
  EGP: 0.533,
  KES: 1.39,
  BDT: 1.29,
  LKR: 3.14,
  NPR: 1.6,
  QAR: 0.0391,
  KWD: 0.003363,
  OMR: 0.00414,
  BHD: 0.00405,
  TWD: 0.349,
  ILS: 0.0389,
  CZK: 0.251,
  HUF: 4.08,
  RON: 0.0493,
  UAH: 0.448,
  CLP: 10.48,
  COP: 46.8,
  PEN: 0.0403,
  ARS: 10.85,
  MAD: 0.107,
  GHS: 0.168,
  TZS: 28.4,
  UGX: 39.6
};

const EXCHANGE_RATES_URL = "https://open.er-api.com/v6/latest/INR";
const EXCHANGE_RATE_SOURCE = "ExchangeRate-API (open.er-api.com)";
const UPDATE_FREQUENCY_NOTE = "Daily (~24 hours upstream update cycle)";
const DAILY_REFRESH_MS = 24 * 60 * 60 * 1000; // Refresh at least once per day
const SETTINGS_COLLECTION = "site_settings";
const FX_SETTINGS_KEY = "currency_exchange_rates";
const TMP_CACHE_PATH = path.join(os.tmpdir(), "drmedex-fx-rates-cache.json");

let cachedRates = { ...initialSeedRatesAgainstINR };
let lastFetchedAt = 0; // Epoch ms when live rates were fetched
let providerLastUpdatedAt = null;
let providerNextUpdateAt = null;
let providerNextUpdateMs = 0;
let rateStatus = "INITIAL_BASELINE"; // "LIVE_REFRESHED" | "CACHED" | "LAST_KNOWN_STORED" | "INITIAL_BASELINE"
let hasStoredLiveRates = false;
let lastSyncError = null;
let hydratedFromPersistence = false;
let inflightSyncPromise = null;

// Locale & symbol hints (disambiguating shared dollar symbols cleanly)
const currencyMeta = {
  INR: { symbol: "₹", locale: "en-IN" },
  USD: { symbol: "$", locale: "en-US" },
  GBP: { symbol: "£", locale: "en-GB" },
  EUR: { symbol: "€", locale: "de-DE" },
  AED: { symbol: "AED", locale: "en-AE" },
  SAR: { symbol: "SAR", locale: "en-SA" },
  CAD: { symbol: "CA$", locale: "en-US" },
  AUD: { symbol: "A$", locale: "en-US" },
  ZAR: { symbol: "R", locale: "en-ZA" },
  NGN: { symbol: "₦", locale: "en-NG" },
  SGD: { symbol: "S$", locale: "en-US" },
  JPY: { symbol: "¥", locale: "ja-JP" },
  CHF: { symbol: "CHF", locale: "de-CH" },
  RUB: { symbol: "₽", locale: "ru-RU" },
  PKR: { symbol: "₨", locale: "en-PK" },
  CNY: { symbol: "¥", locale: "zh-CN" },
  KRW: { symbol: "₩", locale: "ko-KR" },
  BRL: { symbol: "R$", locale: "pt-BR" },
  MXN: { symbol: "MX$", locale: "en-US" },
  TRY: { symbol: "₺", locale: "tr-TR" },
  THB: { symbol: "฿", locale: "th-TH" },
  MYR: { symbol: "RM", locale: "ms-MY" },
  IDR: { symbol: "Rp", locale: "id-ID" },
  PHP: { symbol: "₱", locale: "en-PH" },
  VND: { symbol: "₫", locale: "vi-VN" },
  PLN: { symbol: "zł", locale: "pl-PL" },
  SEK: { symbol: "kr", locale: "sv-SE" },
  NOK: { symbol: "kr", locale: "nb-NO" },
  DKK: { symbol: "kr", locale: "da-DK" },
  NZD: { symbol: "NZ$", locale: "en-US" },
  HKD: { symbol: "HK$", locale: "en-US" },
  EGP: { symbol: "E£", locale: "en-EG" },
  KES: { symbol: "KSh", locale: "en-KE" },
  BDT: { symbol: "৳", locale: "bn-BD" },
  LKR: { symbol: "Rs", locale: "en-LK" },
  NPR: { symbol: "Rs", locale: "ne-NP" },
  QAR: { symbol: "QAR", locale: "en-QA" },
  KWD: { symbol: "KWD", locale: "en-KW" },
  OMR: { symbol: "OMR", locale: "en-OM" },
  BHD: { symbol: "BHD", locale: "en-BH" },
  TWD: { symbol: "NT$", locale: "en-US" }
};

const decimalsCache = new Map();

function getCurrencyDecimals(currency) {
  const code = String(currency || "INR").trim().toUpperCase();
  if (decimalsCache.has(code)) return decimalsCache.get(code);
  try {
    const resolved = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code
    }).resolvedOptions();
    const digits = typeof resolved.maximumFractionDigits === "number" ? resolved.maximumFractionDigits : 2;
    decimalsCache.set(code, digits);
    return digits;
  } catch {
    decimalsCache.set(code, 2);
    return 2;
  }
}

function applySnapshot(snapshot, statusOverride = "CACHED") {
  if (!snapshot || !snapshot.rates || typeof snapshot.rates !== "object") return false;
  const validated = {};
  for (const [rawCode, rawVal] of Object.entries(snapshot.rates)) {
    const code = String(rawCode || "").trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code) && typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0) {
      validated[code] = rawVal;
    }
  }
  if (!validated.USD || !validated.INR || Object.keys(validated).length < 20) return false;
  validated.INR = 1.0;
  cachedRates = validated;
  hasStoredLiveRates = true;
  if (typeof snapshot.fetchedAtMs === "number" && snapshot.fetchedAtMs > 0) {
    lastFetchedAt = snapshot.fetchedAtMs;
  } else if (snapshot.fetchedAt) {
    const parsed = Date.parse(snapshot.fetchedAt);
    if (!Number.isNaN(parsed)) lastFetchedAt = parsed;
  }
  providerLastUpdatedAt = snapshot.providerLastUpdatedAt || providerLastUpdatedAt;
  providerNextUpdateAt = snapshot.providerNextUpdateAt || providerNextUpdateAt;
  providerNextUpdateMs = snapshot.providerNextUpdateAt ? Date.parse(snapshot.providerNextUpdateAt) || 0 : 0;
  rateStatus = statusOverride;
  return true;
}

async function hydrateStoredRates() {
  if (hydratedFromPersistence) return;
  hydratedFromPersistence = true;

  // 1. Try MongoDB persistent cache first (survives serverless cold starts)
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: FX_SETTINGS_KEY });
    if (doc && doc.snapshot && applySnapshot(doc.snapshot, "CACHED")) {
      return;
    }
  } catch {
    // Mongo offline or unreachable — continue to local runtime cache file
  }

  // 2. Fallback to tmp cache file on warm container/host
  try {
    if (fs.existsSync(TMP_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_CACHE_PATH, "utf8"));
      applySnapshot(parsed, "CACHED");
    }
  } catch {
    // No valid cache file present
  }
}

async function persistSnapshot(snapshot) {
  try {
    fs.writeFileSync(TMP_CACHE_PATH, JSON.stringify(snapshot), "utf8");
  } catch {
    // Non-fatal on read-only paths
  }
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: FX_SETTINGS_KEY },
      { $set: { key: FX_SETTINGS_KEY, snapshot, updatedAt: snapshot.fetchedAt } },
      { upsert: true }
    );
  } catch {
    // Offline fallback safely preserves in-memory + tmp cache
  }
}

function isCacheFresh() {
  if (!hasStoredLiveRates || lastFetchedAt <= 0) return false;
  const age = Date.now() - lastFetchedAt;
  if (age >= DAILY_REFRESH_MS) return false;
  if (providerNextUpdateMs > 0 && Date.now() >= providerNextUpdateMs) return false;
  return Object.keys(cachedRates).length >= 10;
}

async function syncLiveRates(forceRefresh = false, options = {}) {
  await hydrateStoredRates();

  if (!forceRefresh && isCacheFresh()) {
    rateStatus = "CACHED";
    return cachedRates;
  }

  if (inflightSyncPromise && !options.fetchFn) {
    return inflightSyncPromise;
  }

  const performSync = async () => {
    try {
      const fetchFn = options.fetchFn || fetch;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const response = await fetchFn(EXCHANGE_RATES_URL, {
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (response && response.ok) {
        const data = await response.json();
        if (data && data.rates && typeof data.rates === "object") {
          const nextRates = { INR: 1.0 };
          for (const [rawCode, rawRate] of Object.entries(data.rates)) {
            const code = String(rawCode || "").trim().toUpperCase();
            if (/^[A-Z]{3}$/.test(code) && typeof rawRate === "number" && Number.isFinite(rawRate) && rawRate > 0) {
              nextRates[code] = rawRate;
            }
          }
          if (typeof nextRates.USD === "number" && nextRates.USD > 0) {
            const nowMs = Date.now();
            const provLastIso = data.time_last_update_unix
              ? new Date(data.time_last_update_unix * 1000).toISOString()
              : null;
            const provNextIso = data.time_next_update_unix
              ? new Date(data.time_next_update_unix * 1000).toISOString()
              : null;

            cachedRates = nextRates;
            lastFetchedAt = nowMs;
            providerLastUpdatedAt = provLastIso;
            providerNextUpdateAt = provNextIso;
            providerNextUpdateMs = provNextIso ? Date.parse(provNextIso) || 0 : 0;
            hasStoredLiveRates = true;
            rateStatus = "LIVE_REFRESHED";
            lastSyncError = null;

            const snapshot = {
              baseCurrency: "INR",
              source: EXCHANGE_RATE_SOURCE,
              updateFrequency: UPDATE_FREQUENCY_NOTE,
              fetchedAt: new Date(nowMs).toISOString(),
              fetchedAtMs: nowMs,
              providerLastUpdatedAt: provLastIso,
              providerNextUpdateAt: provNextIso,
              rates: nextRates
            };
            if (!options.skipPersist && !options.fetchFn) {
              await persistSnapshot(snapshot);
            }
            return cachedRates;
          }
        }
      }
      lastSyncError = `Upstream exchange-rate API returned unexpected status (${response?.status || "unknown"})`;
    } catch (err) {
      lastSyncError = err?.message || "Exchange-rate API request failed";
    }

    // Failure fallback: retain last successfully retrieved valid rates; NEVER replace with 0, 1, or fake overrides
    rateStatus = hasStoredLiveRates ? "LAST_KNOWN_STORED" : "INITIAL_BASELINE";
    return cachedRates;
  };

  if (options.fetchFn) {
    return performSync();
  }

  inflightSyncPromise = performSync().finally(() => {
    inflightSyncPromise = null;
  });
  return inflightSyncPromise;
}

function getRateForCurrency(currency) {
  const code = String(currency || "INR").trim().toUpperCase();
  if (code === "INR") return 1.0;
  const r = cachedRates[code];
  if (typeof r === "number" && Number.isFinite(r) && r > 0) {
    return r;
  }
  return null;
}

/**
 * Converts a canonical base price in INR into targetCurrency.
 * Uses integer paise normalization to avoid binary floating-point drift and rounds
 * ONLY at the final step to targetCurrency's ISO 4217 decimal precision (0, 2, or 3).
 * Never alters original stored INR price or substitutes 1.0 for missing currencies.
 */
function convertPrice(basePriceINR, targetCurrency) {
  const amountINR = Number(basePriceINR);
  if (!Number.isFinite(amountINR) || amountINR < 0) return 0;

  const code = String(targetCurrency || "INR").trim().toUpperCase();
  const decimals = getCurrencyDecimals(code);
  const scale = Math.pow(10, decimals);

  if (code === "INR") {
    return Math.round(amountINR * scale) / scale;
  }

  const rateAgainstINR = getRateForCurrency(code);
  if (rateAgainstINR === null) {
    return null;
  }

  // Integer minor-unit normalization of INR (paise = 100 per INR):
  // equivalent to basePriceINR / inrPerUnit where inrPerUnit = 1 / rateAgainstINR
  const paise = Math.round(amountINR * 100);
  const rawConverted = (paise * rateAgainstINR) / 100;
  return Math.round((rawConverted + Number.EPSILON) * scale) / scale;
}

function getCurrencyMeta(currency) {
  const code = String(currency || "INR").trim().toUpperCase();
  const base = currencyMeta[code] || { symbol: code, locale: "en-US" };
  return {
    ...base,
    decimals: getCurrencyDecimals(code)
  };
}

function formatPrice(amount, currency) {
  const code = String(currency || "INR").trim().toUpperCase();
  const meta = getCurrencyMeta(code);
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount)) return `${meta.symbol}0`;

  try {
    return new Intl.NumberFormat(meta.locale, {
      style: "currency",
      currency: code
    }).format(numAmount);
  } catch {
    return `${meta.symbol} ${numAmount.toLocaleString("en-US", {
      minimumFractionDigits: meta.decimals,
      maximumFractionDigits: meta.decimals
    })}`;
  }
}

// Initial background hydrate + sync on module load
syncLiveRates().catch(() => {});

module.exports = {
  syncLiveRates,
  getCurrencyDecimals,
  getExchangeRates: () => ({
    baseCurrency: "INR",
    source: EXCHANGE_RATE_SOURCE,
    updateFrequency: UPDATE_FREQUENCY_NOTE,
    rateStatus,
    isCachedFallback: rateStatus === "LAST_KNOWN_STORED" || rateStatus === "INITIAL_BASELINE",
    lastError: lastSyncError,
    rates: cachedRates,
    lastFetchedAt: lastFetchedAt > 0 ? new Date(lastFetchedAt).toISOString() : null,
    providerLastUpdatedAt,
    providerNextUpdateAt,
    supportedCurrencies: Object.keys(cachedRates).map((code) => ({
      code,
      symbol: currencyMeta[code]?.symbol || code,
      decimals: getCurrencyDecimals(code),
      rateAgainstINR: cachedRates[code],
      inrPerTarget: cachedRates[code] ? Number((1 / cachedRates[code]).toFixed(4)) : null
    }))
  }),
  getRateForCurrency,
  convertPrice,
  formatPrice,
  getCurrencyMeta,
  // Test helper strictly for verifying failure-fallback & daily-refresh paths cleanly
  _getInternalStateForTest: () => ({
    cachedRates,
    lastFetchedAt,
    providerLastUpdatedAt,
    providerNextUpdateAt,
    rateStatus,
    hasStoredLiveRates
  }),
  _resetForTest: () => {
    cachedRates = { ...initialSeedRatesAgainstINR };
    lastFetchedAt = 0;
    providerLastUpdatedAt = null;
    providerNextUpdateAt = null;
    providerNextUpdateMs = 0;
    rateStatus = "INITIAL_BASELINE";
    hasStoredLiveRates = false;
    lastSyncError = null;
    hydratedFromPersistence = true; // Prevent auto-reading external Mongo in unit fallback tests
  }
};
