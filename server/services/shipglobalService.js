/**
 * DR.MEDEX Global — ShipGlobal Rate Calculator Service
 * Server-side integration strictly for:
 *   POST /apiv1/rates/calculate
 *
 * Security & Isolation:
 * - Sandbox and Production credentials/URLs are completely isolated.
 * - Reads SHIPGLOBAL_ENVIRONMENT (or SHIPGLOBAL_ENV), plus separate
 *   SHIPGLOBAL_SANDBOX_* and SHIPGLOBAL_PRODUCTION_* variables.
 * - Never exposes usernames, passwords, or auth headers to logs, callers, or frontend.
 * - Never fabricates shipping rates or silently substitutes fallback prices.
 * - Never retries HTTP 401/403/400/404 responses.
 */

const DEFAULT_TIMEOUT_MS = 15000;
const SHIPGLOBAL_SANDBOX_DEFAULT_URL = "https://v1.sandbox.shipglobal.in";
const SHIPGLOBAL_PRODUCTION_DEFAULT_URL = "https://app.shipglobal.in";
const RATES_QUOTE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const ratesQuoteCache = new Map();
const inFlightRequests = new Map();

let lastStatusSnapshot = {
  environment: null,
  baseUrl: null,
  configured: false,
  lastAuthOk: null,
  lastCheckedAt: null,
  lastHttpStatus: null,
  lastError: null,
  lastErrorCode: null
};

class ShipGlobalError extends Error {
  constructor(
    message,
    {
      httpStatus = 502,
      errorCode = "SHIPGLOBAL_ERROR",
      details = null,
      isAuthError = false,
      isTimeout = false
    } = {}
  ) {
    super(message);
    this.name = "ShipGlobalError";
    this.httpStatus = httpStatus;
    this.errorCode = errorCode;
    this.details = details;
    this.isAuthError = isAuthError;
    this.isTimeout = isTimeout;
  }
}

function cleanEnv(val) {
  return String(val ?? "").trim().replace(/^["']|["']$/g, "");
}

function maskEmail(email) {
  const s = String(email || "").trim();
  if (!s) return null;
  if (!s.includes("@")) return "***";
  const [local, domain] = s.split("@");
  const visible = local.slice(0, Math.min(3, local.length));
  return `${visible}***@${domain}`;
}

function buildBasicAuthHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

function redactSecrets(text, cfg = {}) {
  let out = String(text || "");
  if (cfg.username && cfg.password) {
    const b64 = Buffer.from(`${cfg.username}:${cfg.password}`, "utf8").toString("base64");
    if (b64.length >= 4) out = out.split(b64).join("[REDACTED]");
  }
  if (cfg.password && cfg.password.length >= 4) {
    out = out.split(cfg.password).join("[REDACTED]");
  }
  if (cfg.username && cfg.username.length >= 4) {
    out = out.split(cfg.username).join(maskEmail(cfg.username) || "[REDACTED]");
  }
  return out;
}

function normalizeEnvironmentName(rawEnv) {
  const env = cleanEnv(rawEnv || "sandbox").toLowerCase();
  if (env === "sandbox" || env === "production") return env;
  return null;
}

function getConfig(overrides = {}) {
  const rawEnvInput =
    overrides.environment ??
    process.env.SHIPGLOBAL_ENVIRONMENT ??
    process.env.SHIPGLOBAL_ENV ??
    "sandbox";
  const environment = normalizeEnvironmentName(rawEnvInput);

  if (!environment) {
    return {
      baseUrl: "",
      username: "",
      password: "",
      environment: cleanEnv(rawEnvInput).toLowerCase(),
      configured: false,
      configErrorCode: "INVALID_SHIPGLOBAL_ENV",
      configError: `Invalid SHIPGLOBAL_ENVIRONMENT "${cleanEnv(rawEnvInput)}". Must be "sandbox" or "production".`
    };
  }

  const globalEnv =
    normalizeEnvironmentName(process.env.SHIPGLOBAL_ENVIRONMENT || process.env.SHIPGLOBAL_ENV || "sandbox") ||
    "sandbox";
  const globalBaseUrl = cleanEnv(process.env.SHIPGLOBAL_BASE_URL).replace(/\/+$/, "");

  let rawBaseUrl = "";
  let rawUsername = "";
  let rawPassword = "";

  if (environment === "sandbox") {
    const safeGlobalBase =
      globalEnv === "sandbox" && globalBaseUrl && !/\/\/app\.shipglobal\.in/i.test(globalBaseUrl)
        ? globalBaseUrl
        : "";
    rawBaseUrl =
      overrides.baseUrl ??
      (cleanEnv(process.env.SHIPGLOBAL_SANDBOX_BASE_URL) ||
        safeGlobalBase ||
        SHIPGLOBAL_SANDBOX_DEFAULT_URL);
    rawUsername =
      overrides.username ??
      (cleanEnv(process.env.SHIPGLOBAL_SANDBOX_USERNAME) ||
        (globalEnv === "sandbox" ? cleanEnv(process.env.SHIPGLOBAL_USERNAME) : ""));
    rawPassword =
      overrides.password ??
      (process.env.SHIPGLOBAL_SANDBOX_PASSWORD !== undefined && process.env.SHIPGLOBAL_SANDBOX_PASSWORD !== ""
        ? String(process.env.SHIPGLOBAL_SANDBOX_PASSWORD)
        : globalEnv === "sandbox" && process.env.SHIPGLOBAL_PASSWORD !== undefined
          ? String(process.env.SHIPGLOBAL_PASSWORD)
          : "");
  } else {
    const safeGlobalBase =
      globalEnv === "production" && globalBaseUrl && !/sandbox\.shipglobal\.in/i.test(globalBaseUrl)
        ? globalBaseUrl
        : "";
    rawBaseUrl =
      overrides.baseUrl ??
      (cleanEnv(process.env.SHIPGLOBAL_PRODUCTION_BASE_URL) ||
        safeGlobalBase ||
        SHIPGLOBAL_PRODUCTION_DEFAULT_URL);
    rawUsername =
      overrides.username ??
      (cleanEnv(process.env.SHIPGLOBAL_PRODUCTION_USERNAME) ||
        (globalEnv === "production" ? cleanEnv(process.env.SHIPGLOBAL_USERNAME) : ""));
    rawPassword =
      overrides.password ??
      (process.env.SHIPGLOBAL_PRODUCTION_PASSWORD !== undefined && process.env.SHIPGLOBAL_PRODUCTION_PASSWORD !== ""
        ? String(process.env.SHIPGLOBAL_PRODUCTION_PASSWORD)
        : globalEnv === "production" && process.env.SHIPGLOBAL_PASSWORD !== undefined
          ? String(process.env.SHIPGLOBAL_PASSWORD)
          : "");
  }

  const baseUrl = cleanEnv(rawBaseUrl).replace(/\/+$/, "");
  const username = cleanEnv(rawUsername);
  const password = rawPassword != null ? String(rawPassword).replace(/^["']|["']$/g, "") : "";

  if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
    return {
      baseUrl,
      username,
      password,
      environment,
      configured: false,
      configErrorCode: "INSECURE_BASE_URL",
      configError: "ShipGlobal base URL must use HTTPS."
    };
  }

  if (environment === "sandbox" && /\/\/app\.shipglobal\.in/i.test(baseUrl)) {
    return {
      baseUrl,
      username,
      password,
      environment,
      configured: false,
      configErrorCode: "ENVIRONMENT_MISMATCH",
      configError: "Sandbox environment cannot target ShipGlobal Production URL (app.shipglobal.in)."
    };
  }

  if (environment === "production" && /sandbox\.shipglobal\.in/i.test(baseUrl)) {
    return {
      baseUrl,
      username,
      password,
      environment,
      configured: false,
      configErrorCode: "ENVIRONMENT_MISMATCH",
      configError: "Production environment cannot target ShipGlobal Sandbox URL (v1.sandbox.shipglobal.in)."
    };
  }

  return {
    baseUrl,
    username,
    password,
    environment,
    configured: Boolean(baseUrl && username && password),
    configErrorCode: null,
    configError: null
  };
}

function getEnvironmentMatrix() {
  const active = getConfig();
  const sandbox = getConfig({ environment: "sandbox" });
  const production = getConfig({ environment: "production" });
  return {
    activeEnvironment: active.environment,
    sandbox: {
      configured: sandbox.configured,
      baseUrl: sandbox.baseUrl || SHIPGLOBAL_SANDBOX_DEFAULT_URL,
      usernameMasked: maskEmail(sandbox.username),
      configErrorCode: sandbox.configErrorCode
    },
    production: {
      configured: production.configured,
      baseUrl: production.baseUrl || SHIPGLOBAL_PRODUCTION_DEFAULT_URL,
      usernameMasked: maskEmail(production.username),
      configErrorCode: production.configErrorCode
    }
  };
}

function getStatus() {
  const cfg = getConfig();
  return {
    configured: cfg.configured,
    environment: cfg.environment,
    baseUrl: cfg.baseUrl || null,
    usernameMasked: maskEmail(cfg.username),
    environments: getEnvironmentMatrix(),
    lastAuthOk: lastStatusSnapshot.lastAuthOk,
    lastCheckedAt: lastStatusSnapshot.lastCheckedAt,
    lastHttpStatus: lastStatusSnapshot.lastHttpStatus,
    lastError: lastStatusSnapshot.lastError,
    lastErrorCode: lastStatusSnapshot.lastErrorCode
  };
}

function makeRateQuoteKey({ environment = "sandbox", countryIsoCode2, postcode, packageWeightKg }) {
  const env = String(environment || "sandbox").trim().toLowerCase();
  const iso = String(countryIsoCode2 || "").trim().toUpperCase();
  const post = String(postcode || "").trim().toUpperCase();
  const wt = Number(packageWeightKg);
  const wtKey = Number.isFinite(wt) && wt > 0 ? Number(wt.toFixed(3)).toString() : "0";
  return `${env}:${iso}:${post}:${wtKey}`;
}

function recordRatesQuote({ environment, countryIsoCode2, postcode, packageWeightKg, services }) {
  if (!Array.isArray(services) || services.length === 0) return;
  const activeEnv = environment || getConfig().environment || "sandbox";
  const key = makeRateQuoteKey({ environment: activeEnv, countryIsoCode2, postcode, packageWeightKg });
  const serviceMap = new Map();
  for (const s of services) {
    if (s && s.service && Number.isFinite(Number(s.amountINR)) && Number(s.amountINR) >= 0) {
      serviceMap.set(String(s.service).trim(), Number(Number(s.amountINR).toFixed(2)));
    }
  }
  if (serviceMap.size === 0) return;
  ratesQuoteCache.set(key, {
    expiresAt: Date.now() + RATES_QUOTE_CACHE_TTL_MS,
    serviceMap,
    formattedServices: services
  });
}

function getCachedQuote({ environment, countryIsoCode2, postcode, packageWeightKg }) {
  const activeEnv = environment || getConfig().environment || "sandbox";
  const key = makeRateQuoteKey({ environment: activeEnv, countryIsoCode2, postcode, packageWeightKg });
  const entry = ratesQuoteCache.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry;
  if (entry) ratesQuoteCache.delete(key);
  return null;
}

function getCachedServiceRateINR({ environment, countryIsoCode2, postcode, packageWeightKg, service }) {
  if (!service) return null;
  const entry = getCachedQuote({ environment, countryIsoCode2, postcode, packageWeightKg });
  if (!entry) return null;
  const cleanService = String(service).trim();
  return entry.serviceMap.has(cleanService) ? entry.serviceMap.get(cleanService) : null;
}

function clearRateCache() {
  ratesQuoteCache.clear();
  inFlightRequests.clear();
}

function isTransientRetryableError(err) {
  if (!err || err.isAuthError) return false;
  if (err.errorCode === "NETWORK_ERROR" || err.isTimeout) return true;
  return [408, 429, 502, 503, 504].includes(Number(err.httpStatus));
}

async function performSingleShipGlobalRequest(cfg, fetchImpl, endpoint, payload, timeoutMs) {
  const url = `${cfg.baseUrl}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  let rawText = "";
  let parsed = null;

  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: buildBasicAuthHeader(cfg.username, cfg.password)
      },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    rawText = await response.text();
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err?.name === "AbortError" || /abort|timeout/i.test(err?.message || "");
    const errMsg = isAbort
      ? `ShipGlobal API request timed out after ${timeoutMs}ms (${endpoint})`
      : `ShipGlobal API network error (${endpoint}): ${redactSecrets(err?.message || "Unknown network error", cfg)}`;

    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: new Date().toISOString(),
      lastHttpStatus: isAbort ? 504 : 502,
      lastError: errMsg,
      lastErrorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR"
    };

    throw new ShipGlobalError(errMsg, {
      httpStatus: isAbort ? 504 : 502,
      errorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
      isTimeout: isAbort
    });
  } finally {
    clearTimeout(timer);
  }

  const trimmed = String(rawText || "").trim();
  if (!trimmed) {
    const emptyErr = new ShipGlobalError(
      `Empty response received from ShipGlobal API (${endpoint}, HTTP ${response.status}).`,
      {
        httpStatus: response.ok ? 502 : response.status || 502,
        errorCode: "EMPTY_API_RESPONSE"
      }
    );
    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: new Date().toISOString(),
      lastHttpStatus: response.status,
      lastError: emptyErr.message,
      lastErrorCode: emptyErr.errorCode
    };
    throw emptyErr;
  }

  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const jsonErr = new ShipGlobalError(
      `Invalid non-JSON response received from ShipGlobal API (${endpoint}, HTTP ${response.status}).`,
      {
        httpStatus: response.ok ? 502 : response.status || 502,
        errorCode: "INVALID_API_RESPONSE",
        details: { rawSnippet: redactSecrets(trimmed.slice(0, 200), cfg) }
      }
    );
    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: new Date().toISOString(),
      lastHttpStatus: response.status,
      lastError: jsonErr.message,
      lastErrorCode: jsonErr.errorCode
    };
    throw jsonErr;
  }

  const nowIso = new Date().toISOString();
  const apiSuccess =
    response.ok &&
    parsed &&
    typeof parsed === "object" &&
    parsed.success !== false &&
    !parsed.error &&
    !parsed.error_code;

  if (!apiSuccess) {
    const status = response.status || 502;
    const errorCode = String(parsed?.error_code || parsed?.code || `HTTP_${status}`);
    const defaultByStatus = {
      400: "Invalid shipping rate request parameters.",
      401: "Authorization Failed, Invalid Username/Password Combination",
      403: "Access forbidden for this ShipGlobal account or API endpoint.",
      404: "ShipGlobal rate calculator endpoint not found.",
      429: "ShipGlobal API rate limit reached. Please retry shortly."
    };
    const rawMessage =
      parsed?.error ||
      parsed?.message ||
      defaultByStatus[status] ||
      `ShipGlobal API returned HTTP ${status}`;
    const safeMessage = redactSecrets(String(rawMessage), cfg);
    const isAuthError = status === 401 || /EA_401/i.test(errorCode) || /authoriz/i.test(safeMessage);

    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: isAuthError ? false : lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: nowIso,
      lastHttpStatus: status,
      lastError: safeMessage,
      lastErrorCode: errorCode
    };

    throw new ShipGlobalError(safeMessage, {
      httpStatus: status >= 400 ? status : 502,
      errorCode,
      isAuthError,
      details: { providerStatus: status, errorCode }
    });
  }

  lastStatusSnapshot = {
    environment: cfg.environment,
    baseUrl: cfg.baseUrl,
    configured: true,
    lastAuthOk: true,
    lastCheckedAt: nowIso,
    lastHttpStatus: response.status,
    lastError: null,
    lastErrorCode: null
  };

  return parsed;
}

async function requestShipGlobal(endpoint, payload, options = {}) {
  const cfg = getConfig(options.configOverrides || {});
  if (cfg.configError) {
    throw new ShipGlobalError(cfg.configError, {
      httpStatus: 500,
      errorCode: cfg.configErrorCode || "INVALID_SHIPGLOBAL_CONFIG"
    });
  }
  if (!cfg.configured) {
    throw new ShipGlobalError(
      `ShipGlobal ${cfg.environment} API credentials are not configured on the server.`,
      {
        httpStatus: 503,
        errorCode: "SHIPGLOBAL_NOT_CONFIGURED"
      }
    );
  }

  const fetchImpl = options.fetchImpl || global.fetch;
  if (typeof fetchImpl !== "function") {
    throw new ShipGlobalError("Server HTTP client (fetch) is unavailable.", {
      httpStatus: 500,
      errorCode: "FETCH_UNAVAILABLE"
    });
  }

  const timeoutMs = Math.max(1000, Math.min(30000, Number(options.timeoutMs || DEFAULT_TIMEOUT_MS)));
  const maxRetries = options.retrySafe !== false ? Math.max(0, Math.min(2, Number(options.maxRetries ?? 1))) : 0;

  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await performSingleShipGlobalRequest(cfg, fetchImpl, endpoint, payload, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientRetryableError(err)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function pickFiniteNonNegativeNumber(...values) {
  for (const val of values) {
    if (val === null || val === undefined || val === "" || typeof val === "object") continue;
    const num = Number(val);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return null;
}

function extractRateSummary(parsed) {
  const dataObj = parsed?.data && !Array.isArray(parsed.data) && typeof parsed.data === "object" ? parsed.data : null;
  const billedWeightRaw = parsed?.billed_weight ?? dataObj?.billed_weight ?? null;
  const billedWeight =
    billedWeightRaw !== null && billedWeightRaw !== undefined && billedWeightRaw !== "" && Number.isFinite(Number(billedWeightRaw))
      ? Number(billedWeightRaw)
      : null;
  const billedWeightUnit = String(parsed?.billed_weight_unit ?? dataObj?.billed_weight_unit ?? "").trim() || null;
  const currency = String(parsed?.currency || dataObj?.currency || dataObj?.currency_code || "INR").trim().toUpperCase();
  return { billedWeight, billedWeightUnit, currency };
}

function normalizeRatesResponse(parsed) {
  if (!parsed || typeof parsed !== "object") return [];
  const dataObj = parsed.data && !Array.isArray(parsed.data) && typeof parsed.data === "object" ? parsed.data : null;
  const { currency: topCurrency } = extractRateSummary(parsed);
  const candidates =
    parsed.services ||
    dataObj?.services ||
    dataObj?.rates ||
    dataObj?.available_courier_companies ||
    (Array.isArray(dataObj?.data) ? dataObj.data : null) ||
    (Array.isArray(parsed.data) ? parsed.data : null) ||
    parsed.rates ||
    [];

  if (!Array.isArray(candidates)) return [];

  return candidates
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const serviceName = String(
        item.title ||
          item.service_name ||
          item.service ||
          item.provider_name ||
          item.courier_name ||
          item.name ||
          ""
      ).trim();
      const priceObj = item.price && typeof item.price === "object" ? item.price : null;
      const logisticFee = pickFiniteNonNegativeNumber(priceObj?.logistic_fee, item.logistic_fee);
      const rawRate = pickFiniteNonNegativeNumber(
        item.subtotal_fee,
        item.total_charge,
        item.total_charges,
        priceObj?.subtotal_fee,
        priceObj?.total_fee,
        priceObj?.logistic_fee,
        typeof item.price === "number" || typeof item.price === "string" ? item.price : null,
        item.logistic_fee,
        item.rate,
        item.charge,
        item.shipping_charge,
        item.amount
      );
      if (!serviceName || rawRate === null) return null;
      const currency = String(item.currency || item.currency_code || topCurrency || "INR").trim().toUpperCase();
      return {
        service: serviceName,
        courierName: String(item.courier_name || item.carrier || item.title || serviceName).trim(),
        amount: rawRate,
        logisticFee,
        currency,
        estimatedDays: String(item.transit_time || item.estimated_delivery || item.tat || item.eta || "").trim() || null,
        notes: String(item.notes || item.note || "").trim() || null,
        zone: item.zone || null
      };
    })
    .filter(Boolean);
}

/**
 * Calculate live shipping rates via POST /apiv1/rates/calculate
 */
async function calculateRates({ packageWeightKg, countryIsoCode2, postcode }, options = {}) {
  const weightNum = Number(packageWeightKg);
  if (!Number.isFinite(weightNum) || weightNum <= 0 || weightNum > 5000) {
    throw new ShipGlobalError("package_weight must be a positive number (kg).", {
      httpStatus: 400,
      errorCode: "INVALID_WEIGHT"
    });
  }
  const iso2 = String(countryIsoCode2 || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso2)) {
    throw new ShipGlobalError("country_iso_code_2 must be a valid 2-letter ISO country code.", {
      httpStatus: 400,
      errorCode: "INVALID_COUNTRY_CODE"
    });
  }
  const cleanPostcode = String(postcode || "").trim();
  if (!cleanPostcode || cleanPostcode.length > 20 || !/^[A-Za-z0-9\s-]+$/.test(cleanPostcode)) {
    throw new ShipGlobalError("A valid destination postcode is required for ShipGlobal rate calculation.", {
      httpStatus: 400,
      errorCode: "INVALID_POSTCODE"
    });
  }

  const requestBody = {
    package_weight: String(Number(weightNum.toFixed(3))),
    country_iso_code_2: iso2,
    postcode: cleanPostcode
  };

  const cfg = getConfig(options.configOverrides || {});
  const dedupKey = `${cfg.environment}:${iso2}:${cleanPostcode.toUpperCase()}:${requestBody.package_weight}`;

  // Deduplicate concurrent identical calls when using default live fetch
  if (!options.fetchImpl && inFlightRequests.has(dedupKey)) {
    return inFlightRequests.get(dedupKey);
  }

  const promise = (async () => {
    const raw = await requestShipGlobal("/apiv1/rates/calculate", requestBody, {
      retrySafe: true,
      maxRetries: options.maxRetries ?? 1,
      ...options
    });
    const summary = extractRateSummary(raw);
    const services = normalizeRatesResponse(raw);
    return {
      success: true,
      environment: cfg.environment,
      request: requestBody,
      billedWeight: summary.billedWeight,
      billedWeightUnit: summary.billedWeightUnit,
      providerCurrency: summary.currency,
      services
    };
  })();

  if (!options.fetchImpl) {
    inFlightRequests.set(dedupKey, promise);
  }

  try {
    return await promise;
  } finally {
    if (!options.fetchImpl) {
      inFlightRequests.delete(dedupKey);
    }
  }
}

module.exports = {
  ShipGlobalError,
  getConfig,
  getEnvironmentMatrix,
  getStatus,
  calculateRates,
  normalizeRatesResponse,
  extractRateSummary,
  recordRatesQuote,
  getCachedQuote,
  getCachedServiceRateINR,
  clearRateCache,
  maskEmail,
  redactSecrets
};
