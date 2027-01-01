/**
 * DR.MEDEX Global — Centralized ShipGlobal Shipping Service
 *
 * Uses the centralized environment configuration (`server/config/env.js`) and
 * verified HTTP Basic Authentication (`Authorization: Basic ...`).
 *
 * Operations:
 * 1. Rate Calculator      -> POST /apiv1/rates/calculate      (retry-safe, cached)
 * 2. Add/Create Order     -> POST /apiv1/order/add            (idempotency-guarded, no blind retry)
 * 3. Get Shipping Label   -> POST /apiv1/order/getLabel       (retry-safe)
 * 4. Cancel/Refund Order  -> POST /apiv1/order/cancelRefundOrder (idempotency-guarded, no blind retry)
 * 5. Shipment Tracking    -> POST /apiv1/tools/tracking       (retry-safe, 60s TTL cache)
 *
 * Security & Isolation:
 * - Sandbox (https://v1.sandbox.shipglobal.in) and Production (https://app.shipglobal.in)
 *   credentials/URLs remain strictly isolated.
 * - Never exposes usernames, passwords, or Base64 Basic Auth tokens in logs/errors/responses.
 * - Never fabricates shipping rates, labels, tracking events, or order IDs.
 * - Never retries HTTP 400, 401, 403, or 404 responses.
 */

const { getShipGlobalConfig, maskIdentifier } = require("../config/env");

let _controlService = null;
function getControlService() {
  if (!_controlService) {
    try {
      _controlService = require("./shipglobalControlService");
    } catch {
      _controlService = null;
    }
  }
  return _controlService;
}

const DEFAULT_TIMEOUT_MS = 15000;
const SHIPGLOBAL_SANDBOX_DEFAULT_URL = "https://v1.sandbox.shipglobal.in";
const SHIPGLOBAL_PRODUCTION_DEFAULT_URL = "https://app.shipglobal.in";
const RATES_QUOTE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const TRACKING_CACHE_TTL_MS = 60 * 1000; // 60 seconds

const ratesQuoteCache = new Map();
const trackingCache = new Map();
const inFlightRequests = new Map();
const createdOrderRefs = new Map(); // order_reference -> response (prevents duplicate creation)
const cancelledTrackings = new Set(); // tracking -> prevents duplicate cancel/refund calls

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

function buildBasicAuthHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

function maskEmail(email) {
  return maskIdentifier(email);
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

function getConfig(overrides = {}) {
  const ctrl = getControlService();
  const resolvedEnvOverride =
    overrides?.environment !== undefined
      ? overrides.environment
      : ctrl?.getActiveEnvironmentSync?.();

  const hasExplicitOverrides =
    overrides &&
    (overrides.baseUrl !== undefined ||
      overrides.username !== undefined ||
      overrides.password !== undefined);

  if (!hasExplicitOverrides) {
    const central = getShipGlobalConfig(resolvedEnvOverride);
    return {
      baseUrl: central.baseUrl,
      username: central.username,
      password: central.password,
      environment: central.environment,
      configured: central.configured,
      configErrorCode: central.errorCode,
      configError: central.error
    };
  }

  const centralBase = getShipGlobalConfig(resolvedEnvOverride);
  const environment = centralBase.environment;
  if (centralBase.errorCode === "INVALID_SHIPGLOBAL_ENV") {
    return {
      baseUrl: "",
      username: "",
      password: "",
      environment,
      configured: false,
      configErrorCode: centralBase.errorCode,
      configError: centralBase.error
    };
  }

  const baseUrl = String(overrides.baseUrl ?? centralBase.baseUrl ?? "").trim().replace(/\/+$/, "");
  const username = String(overrides.username ?? centralBase.username ?? "").trim();
  const password = overrides.password !== undefined ? String(overrides.password ?? "") : centralBase.password;

  if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
    return { baseUrl, username, password, environment, configured: false, configErrorCode: "INSECURE_BASE_URL", configError: "ShipGlobal base URL must use HTTPS." };
  }
  if (environment === "sandbox" && /\/\/app\.shipglobal\.in/i.test(baseUrl)) {
    return { baseUrl, username, password, environment, configured: false, configErrorCode: "ENVIRONMENT_MISMATCH", configError: "Sandbox environment cannot target ShipGlobal Production URL (app.shipglobal.in)." };
  }
  if (environment === "production" && /sandbox\.shipglobal\.in/i.test(baseUrl)) {
    return { baseUrl, username, password, environment, configured: false, configErrorCode: "ENVIRONMENT_MISMATCH", configError: "Production environment cannot target ShipGlobal Sandbox URL (v1.sandbox.shipglobal.in)." };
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

function makeRateQuoteKey({
  environment = "sandbox",
  countryIsoCode2,
  postcode,
  packageWeightKg,
  packageLengthCm = null,
  packageBreadthCm = null,
  packageHeightCm = null
}) {
  const env = String(environment || "sandbox").trim().toLowerCase();
  const iso = String(countryIsoCode2 || "").trim().toUpperCase();
  const post = String(postcode || "").trim().toUpperCase();
  const wt = Number(packageWeightKg);
  const wtKey = Number.isFinite(wt) && wt > 0 ? Number(wt.toFixed(3)).toString() : "0";
  const l = Number(packageLengthCm);
  const b = Number(packageBreadthCm);
  const h = Number(packageHeightCm);
  const dimSuffix = Number.isFinite(l) && l > 0 && Number.isFinite(b) && b > 0 && Number.isFinite(h) && h > 0
    ? `:${Math.round(l)}x${Math.round(b)}x${Math.round(h)}`
    : "";
  return `${env}:${iso}:${post}:${wtKey}${dimSuffix}`;
}

function recordRatesQuote({
  environment,
  countryIsoCode2,
  postcode,
  packageWeightKg,
  packageLengthCm = null,
  packageBreadthCm = null,
  packageHeightCm = null,
  services
}) {
  if (!Array.isArray(services) || services.length === 0) return;
  const activeEnv = environment || getConfig().environment || "sandbox";
  const key = makeRateQuoteKey({
    environment: activeEnv,
    countryIsoCode2,
    postcode,
    packageWeightKg,
    packageLengthCm,
    packageBreadthCm,
    packageHeightCm
  });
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

function getCachedQuote({
  environment,
  countryIsoCode2,
  postcode,
  packageWeightKg,
  packageLengthCm = null,
  packageBreadthCm = null,
  packageHeightCm = null
}) {
  const activeEnv = environment || getConfig().environment || "sandbox";
  const key = makeRateQuoteKey({
    environment: activeEnv,
    countryIsoCode2,
    postcode,
    packageWeightKg,
    packageLengthCm,
    packageBreadthCm,
    packageHeightCm
  });
  const entry = ratesQuoteCache.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry;
  if (entry) ratesQuoteCache.delete(key);
  return null;
}

function getCachedServiceRateINR({
  environment,
  countryIsoCode2,
  postcode,
  packageWeightKg,
  packageLengthCm = null,
  packageBreadthCm = null,
  packageHeightCm = null,
  service
}) {
  if (!service) return null;
  const entry = getCachedQuote({
    environment,
    countryIsoCode2,
    postcode,
    packageWeightKg,
    packageLengthCm,
    packageBreadthCm,
    packageHeightCm
  });
  if (!entry) return null;
  const cleanService = String(service).trim();
  return entry.serviceMap.has(cleanService) ? entry.serviceMap.get(cleanService) : null;
}

function clearRateCache() {
  ratesQuoteCache.clear();
  trackingCache.clear();
  inFlightRequests.clear();
}

function clearIdempotencyGuards() {
  createdOrderRefs.clear();
  cancelledTrackings.clear();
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
      400: "Invalid ShipGlobal API request parameters.",
      401: "Authorization Failed, Invalid Username/Password Combination",
      403: "Access forbidden for this ShipGlobal account or API endpoint.",
      404: "ShipGlobal API endpoint not found.",
      429: "ShipGlobal API rate limit reached. Please retry shortly."
    };
    const rawMessage =
      parsed?.error ||
      parsed?.message ||
      parsed?.msg ||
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
  const ctrl = getControlService();
  if (ctrl && !options.skipControlLoad) {
    await ctrl.getControlConfig().catch(() => {});
  }
  const cfg = getConfig(options.configOverrides || {});
  const apiKey = options.apiKey || "unknown";
  const orderNumber = options.orderNumber || payload?.order_reference || null;

  if (ctrl && apiKey !== "unknown" && !options.bypassApiSwitches) {
    const ctrlCfg = ctrl.getControlConfigSync?.();
    if (ctrlCfg && ctrlCfg.masterEnabled === false) {
      const msg = "ShipGlobal Master Switch is disabled by Admin.";
      ctrl.recordApiOperationLog({
        environment: cfg.environment,
        operation: apiKey,
        orderNumber,
        status: "BLOCKED",
        httpStatus: 403,
        requestSummary: options.requestSummary || null,
        errorCode: "SHIPGLOBAL_MASTER_DISABLED",
        errorMessage: msg
      }).catch(() => {});
      throw new ShipGlobalError(msg, { httpStatus: 403, errorCode: "SHIPGLOBAL_MASTER_DISABLED" });
    }
    if (ctrlCfg && ctrlCfg.apiSwitches?.[apiKey]?.enabled === false) {
      const label = ctrl.API_LABELS?.[apiKey] || apiKey;
      const msg = `ShipGlobal ${label} is currently disabled by Admin.`;
      ctrl.recordApiOperationLog({
        environment: cfg.environment,
        operation: apiKey,
        orderNumber,
        status: "BLOCKED",
        httpStatus: 403,
        requestSummary: options.requestSummary || null,
        errorCode: "SHIPGLOBAL_API_DISABLED",
        errorMessage: msg
      }).catch(() => {});
      throw new ShipGlobalError(msg, { httpStatus: 403, errorCode: "SHIPGLOBAL_API_DISABLED" });
    }
  }

  if (cfg.configError) {
    if (ctrl) {
      ctrl.recordApiOperationLog({
        environment: cfg.environment,
        operation: apiKey,
        orderNumber,
        status: "BLOCKED",
        httpStatus: 500,
        errorCode: cfg.configErrorCode || "INVALID_SHIPGLOBAL_CONFIG",
        errorMessage: cfg.configError
      }).catch(() => {});
    }
    throw new ShipGlobalError(cfg.configError, {
      httpStatus: 500,
      errorCode: cfg.configErrorCode || "INVALID_SHIPGLOBAL_CONFIG"
    });
  }
  if (!cfg.configured) {
    const msg = `ShipGlobal ${cfg.environment} API credentials are not configured on the server.`;
    if (ctrl) {
      ctrl.recordApiOperationLog({
        environment: cfg.environment,
        operation: apiKey,
        orderNumber,
        status: "BLOCKED",
        httpStatus: 503,
        errorCode: "SHIPGLOBAL_NOT_CONFIGURED",
        errorMessage: msg
      }).catch(() => {});
    }
    throw new ShipGlobalError(msg, {
      httpStatus: 503,
      errorCode: "SHIPGLOBAL_NOT_CONFIGURED"
    });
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
  const startedAt = Date.now();

  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const parsed = await performSingleShipGlobalRequest(cfg, fetchImpl, endpoint, payload, timeoutMs);
      if (ctrl) {
        ctrl.recordApiOperationLog({
          environment: cfg.environment,
          operation: apiKey,
          orderNumber,
          status: "SUCCESS",
          httpStatus: 200,
          latencyMs: Date.now() - startedAt,
          requestSummary: options.requestSummary || { endpoint },
          responseSummary: options.summarizeResponse ? options.summarizeResponse(parsed) : { success: true }
        }).catch(() => {});
      }
      return parsed;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientRetryableError(err)) {
        if (ctrl) {
          ctrl.recordApiOperationLog({
            environment: cfg.environment,
            operation: apiKey,
            orderNumber,
            status: "FAILED",
            httpStatus: err.httpStatus || 502,
            latencyMs: Date.now() - startedAt,
            requestSummary: options.requestSummary || { endpoint },
            errorCode: err.errorCode || "SHIPGLOBAL_ERROR",
            errorMessage: err.message
          }).catch(() => {});
        }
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
      const subtotalFee = pickFiniteNonNegativeNumber(
        item.subtotal_fee,
        priceObj?.subtotal_fee,
        priceObj?.total_fee,
        item.total_charge,
        item.total_charges
      );
      const rawRate = pickFiniteNonNegativeNumber(
        subtotalFee,
        logisticFee,
        typeof item.price === "number" || typeof item.price === "string" ? item.price : null,
        item.rate,
        item.charge,
        item.shipping_charge,
        item.amount
      );
      if (!serviceName || rawRate === null) return null;
      const baseFreight = logisticFee !== null ? logisticFee : rawRate;
      const additionalCharges =
        subtotalFee !== null && logisticFee !== null && subtotalFee >= logisticFee
          ? Number((subtotalFee - logisticFee).toFixed(2))
          : 0;
      const currency = String(item.currency || item.currency_code || topCurrency || "INR").trim().toUpperCase();
      return {
        service: serviceName,
        courierName: String(item.courier_name || item.carrier || item.title || serviceName).trim(),
        amount: rawRate,
        logisticFee: baseFreight,
        subtotalFee: subtotalFee !== null ? subtotalFee : rawRate,
        additionalCharges,
        currency,
        estimatedDays: String(item.transit_time || item.estimated_delivery || item.tat || item.eta || "").trim() || null,
        notes: String(item.notes || item.note || "").trim() || null,
        zone: item.zone || null
      };
    })
    .filter(Boolean);
}

/**
 * 1. Rate Calculator -> POST /apiv1/rates/calculate
 */
async function calculateRates(
  {
    packageWeightKg,
    packageLengthCm = null,
    packageBreadthCm = null,
    packageHeightCm = null,
    countryIsoCode2,
    postcode
  },
  options = {}
) {
  const weightNum = Number(packageWeightKg);
  if (!Number.isFinite(weightNum) || weightNum <= 0 || weightNum > 5000) {
    throw new ShipGlobalError("package_weight must be a positive number (kg).", { httpStatus: 400, errorCode: "INVALID_WEIGHT" });
  }
  const iso2 = String(countryIsoCode2 || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso2)) {
    throw new ShipGlobalError("country_iso_code_2 must be a valid 2-letter ISO country code.", { httpStatus: 400, errorCode: "INVALID_COUNTRY_CODE" });
  }
  const cleanPostcode = String(postcode || "").trim();
  const allowEmptyPostcode = Boolean(options.allowEmptyPostcode);
  if (
    (!allowEmptyPostcode && !cleanPostcode) ||
    cleanPostcode.length > 20 ||
    (cleanPostcode && !/^[A-Za-z0-9\s-]+$/.test(cleanPostcode))
  ) {
    throw new ShipGlobalError("A valid destination postcode is required for ShipGlobal rate calculation.", { httpStatus: 400, errorCode: "INVALID_POSTCODE" });
  }

  const requestBody = {
    package_weight: String(Number(weightNum.toFixed(3))),
    country_iso_code_2: iso2,
    postcode: cleanPostcode
  };
  const l = Number(packageLengthCm);
  const b = Number(packageBreadthCm);
  const h = Number(packageHeightCm);
  if (Number.isFinite(l) && l > 0 && Number.isFinite(b) && b > 0 && Number.isFinite(h) && h > 0) {
    requestBody.package_length = String(Number(l.toFixed(2)));
    requestBody.package_breadth = String(Number(b.toFixed(2)));
    requestBody.package_height = String(Number(h.toFixed(2)));
  }

  const cfg = getConfig(options.configOverrides || {});
  const dimSuffix = requestBody.package_length ? `:${requestBody.package_length}x${requestBody.package_breadth}x${requestBody.package_height}` : "";
  const dedupKey = `${cfg.environment}:${iso2}:${cleanPostcode.toUpperCase()}:${requestBody.package_weight}${dimSuffix}`;

  if (!options.fetchImpl && inFlightRequests.has(dedupKey)) {
    return inFlightRequests.get(dedupKey);
  }

  const promise = (async () => {
    const raw = await requestShipGlobal("/apiv1/rates/calculate", requestBody, {
      retrySafe: true,
      maxRetries: options.maxRetries ?? 1,
      ...options,
      apiKey: "rateCalculator",
      requestSummary: requestBody,
      summarizeResponse: (parsed) => ({
        billedWeight: extractRateSummary(parsed).billedWeight,
        billedWeightUnit: extractRateSummary(parsed).billedWeightUnit,
        currency: extractRateSummary(parsed).currency,
        servicesCount: normalizeRatesResponse(parsed).length,
        topServices: normalizeRatesResponse(parsed).slice(0, 5).map((s) => ({
          service: s.service,
          amount: s.amount,
          currency: s.currency,
          estimatedDays: s.estimatedDays
        }))
      })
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

function splitCustomerName(fullName, firstName, lastName) {
  const fn = String(firstName || "").trim();
  const ln = String(lastName || "").trim();
  if (fn && ln) return { firstName: fn, lastName: ln };
  const parts = String(fullName || fn || "Customer").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "Customer", lastName: "Account" };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function buildAddOrderPayload(order, overrides = {}) {
  if (!order || !order.orderNumber) {
    throw new ShipGlobalError("Valid DR.MEDEX order is required to create a ShipGlobal shipment.", { httpStatus: 400, errorCode: "INVALID_ORDER" });
  }

  const addr = order.shippingAddress || {};
  const cust = order.customer || {};
  const { firstName, lastName } = splitCustomerName(addr.fullName || cust.fullName, cust.firstName, cust.lastName);
  const mobile = String(addr.phone || cust.phone || "").trim();
  const email = String(cust.email || addr.email || "").trim();
  const address1 = String(addr.addressLine1 || "").trim();
  const city = String(addr.city || "").trim();
  const postcode = String(addr.postalCode || "").trim();
  const countryCode = String(addr.countryCode || cust.countryCode || "").trim().toUpperCase();

  if (!mobile) throw new ShipGlobalError("Customer shipping mobile/phone is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_PHONE" });
  if (!email) throw new ShipGlobalError("Customer shipping email is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_EMAIL" });
  if (!address1) throw new ShipGlobalError("Customer shipping address line 1 is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_ADDRESS" });
  if (!city) throw new ShipGlobalError("Customer shipping city is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_CITY" });
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new ShipGlobalError("Customer shipping 2-letter country code is required.", { httpStatus: 400, errorCode: "MISSING_COUNTRY_CODE" });

  const service = String(overrides.service || order.shipglobal?.selectedService || order.shippingMethod?.shipglobalService || order.shippingMethod?.name || "").trim();
  if (!service) throw new ShipGlobalError("Selected ShipGlobal shipping service is required.", { httpStatus: 400, errorCode: "MISSING_SERVICE" });

  const items = Array.isArray(order.items) ? order.items : [];
  if (items.length === 0) throw new ShipGlobalError("Order contains no line items.", { httpStatus: 400, errorCode: "EMPTY_ORDER_ITEMS" });

  const weightKg = Number(overrides.packageWeightKg ?? order.packageMetrics?.totalWeightKg ?? 0.5);
  if (!Number.isFinite(weightKg) || weightKg <= 0) throw new ShipGlobalError("package_weight must be positive.", { httpStatus: 400, errorCode: "INVALID_WEIGHT" });

  const iossNumber = String(overrides.iossNumber || order.iossNumber || "").trim();
  if (iossNumber && !/^IM\d{10}$/i.test(iossNumber)) {
    throw new ShipGlobalError("IOSS number must match EU IOSS format (IM followed by 10 digits).", { httpStatus: 400, errorCode: "INVALID_IOSS_NUMBER" });
  }

  const createdDate = order.createdAt ? new Date(order.createdAt) : new Date();
  const invoiceDate = Number.isNaN(createdDate.getTime()) ? new Date().toISOString().slice(0, 10) : createdDate.toISOString().slice(0, 10);

  return {
    invoice_no: String(overrides.invoiceNo || order.invoiceNumber || order.orderNumber),
    invoice_date: invoiceDate,
    order_reference: String(overrides.orderReference || order.orderNumber),
    service,
    package_weight: String(Number(weightKg.toFixed(3))),
    package_length: String(Math.max(1, Math.round(Number(overrides.packageLengthCm ?? order.packageMetrics?.lengthCm ?? 30)))),
    package_breadth: String(Math.max(1, Math.round(Number(overrides.packageBreadthCm ?? order.packageMetrics?.breadthCm ?? 25)))),
    package_height: String(Math.max(1, Math.round(Number(overrides.packageHeightCm ?? order.packageMetrics?.heightCm ?? 20)))),
    currency_code: String(overrides.currencyCode || order.pricing?.currency || "USD").trim().toUpperCase(),
    csb5_status: Number(overrides.csb5Status) === 0 ? 0 : 1,
    address_nickname: "",
    customer_shipping_firstname: firstName,
    customer_shipping_lastname: lastName,
    customer_shipping_mobile: mobile,
    customer_shipping_email: email,
    customer_shipping_company: String(addr.companyName || cust.companyName || "").trim(),
    customer_shipping_address: address1,
    customer_shipping_address_2: String(addr.addressLine2 || "").trim(),
    customer_shipping_address_3: "",
    customer_shipping_city: city,
    customer_shipping_postcode: postcode,
    customer_shipping_country_code: countryCode,
    customer_shipping_state: String(addr.state || city).trim(),
    ioss_number: iossNumber,
    "csbv5-limit-comfirmation": overrides.csbv5LimitConfirmation !== undefined ? Number(overrides.csbv5LimitConfirmation) : 1,
    customer_nickname: "",
    vendor_order_channel: "DR.MEDEX",
    vendor_order_channel_other: "DR.MEDEX",
    vendor_order_items: items.map((it) => ({
      vendor_order_item_name: String(it.title || it.productName || "Medical Equipment").trim().slice(0, 150),
      vendor_order_item_sku: String(it.sku || "").trim(),
      vendor_order_item_quantity: String(Math.max(1, parseInt(it.quantity, 10) || 1)),
      vendor_order_item_unit_price: String(Number(it.unitPrice ?? it.unitPriceDisplay ?? it.basePriceINR ?? 0)),
      vendor_order_item_hsn: String(it.hsn || it.hsnCode || "90189099").trim(),
      vendor_order_item_tax_rate: String(it.taxRate !== undefined ? it.taxRate : "0")
    }))
  };
}

function hasCreatedOrderRef(orderReference, environment) {
  const ref = String(orderReference || "").trim();
  if (!ref) return null;
  const cfg = getConfig(environment ? { environment } : {});
  const idemKey = `${cfg.environment}:${ref}`;
  return createdOrderRefs.get(idemKey) || null;
}

/**
 * 2. Add/Create Order -> POST /apiv1/order/add (idempotent, never blind-retries)
 */
async function addOrder(order, overrides = {}, options = {}) {
  const payload = buildAddOrderPayload(order, overrides);
  const cfg = getConfig(options.configOverrides || {});
  const idemKey = `${cfg.environment}:${payload.order_reference}`;

  if (createdOrderRefs.has(idemKey) && !options.allowDuplicate) {
    return { ...createdOrderRefs.get(idemKey), duplicatePrevented: true };
  }

  const raw = await requestShipGlobal("/apiv1/order/add", payload, {
    ...options,
    apiKey: "addOrder",
    orderNumber: payload.order_reference,
    requestSummary: {
      order_reference: payload.order_reference,
      service: payload.service,
      package_weight: payload.package_weight,
      country: payload.customer_shipping_country_code,
      postcode: payload.customer_shipping_postcode
    },
    summarizeResponse: (p) => {
      const d = p?.data && typeof p.data === "object" ? p.data : p;
      return { tracking: d?.tracking || d?.tracking_number || d?.awb || null, shipmentId: d?.order_id || d?.shipment_id || null };
    },
    retrySafe: false,
    maxRetries: 0
  });
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const est = String(dataObj?.estimated_delivery || dataObj?.edd || dataObj?.expected_delivery_date || "").trim() || null;
  const result = {
    success: true,
    environment: cfg.environment,
    orderReference: payload.order_reference,
    trackingNumber: String(dataObj?.tracking || dataObj?.tracking_number || dataObj?.awb || "").trim() || null,
    shipmentId: String(dataObj?.order_id || dataObj?.shipment_id || dataObj?.id || "").trim() || null,
    service: payload.service,
    estimatedDelivery: est,
    duplicatePrevented: false,
    createdAt: new Date().toISOString()
  };
  createdOrderRefs.set(idemKey, result);
  return result;
}

/**
 * 3. Generate/Get Shipping Label -> POST /apiv1/order/getLabel
 */
async function getLabel(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) throw new ShipGlobalError("Tracking number is required.", { httpStatus: 400, errorCode: "MISSING_TRACKING_NUMBER" });

  const raw = await requestShipGlobal("/apiv1/order/getLabel", { tracking, label: true }, {
    retrySafe: true,
    maxRetries: options.maxRetries ?? 1,
    ...options,
    apiKey: "getLabel",
    requestSummary: { tracking },
    summarizeResponse: (p) => {
      const d = p?.data && typeof p.data === "object" ? p.data : p;
      return { hasLabelUrl: Boolean(d?.label_url || d?.labelUrl || d?.url) };
    }
  });
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const labelUrl = String(dataObj?.label_url || dataObj?.labelUrl || dataObj?.url || (typeof dataObj?.label === "string" && dataObj.label.startsWith("http") ? dataObj.label : "")).trim();
  const labelBase64 = String(dataObj?.label_base64 || dataObj?.labelBase64 || dataObj?.pdf_base64 || (typeof dataObj?.label === "string" && !dataObj.label.startsWith("http") ? dataObj.label : "")).trim();

  return {
    success: true,
    tracking,
    available: Boolean(labelUrl || labelBase64),
    labelUrl: labelUrl || null,
    labelBase64: labelBase64 || null
  };
}

function normalizeTrackingEvents(raw) {
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const rawEvents = dataObj?.tracking_events || dataObj?.events || dataObj?.scans || dataObj?.history || raw?.tracking_events || [];
  if (!Array.isArray(rawEvents)) return [];
  return rawEvents
    .filter((ev) => ev && typeof ev === "object")
    .map((ev) => ({
      timestamp: ev.timestamp || ev.event_time || ev.date || ev.updated_at || null,
      status: String(ev.status || ev.activity || ev.event || ev.message || "").trim(),
      location: String(ev.location || ev.city || ev.hub || "").trim(),
      details: String(ev.details || ev.description || ev.remark || "").trim()
    }))
    .filter((ev) => ev.status || ev.details);
}

/**
 * 4. Shipment Tracking -> POST /apiv1/tools/tracking (60s TTL cache)
 */
async function trackShipment(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) throw new ShipGlobalError("Tracking number is required.", { httpStatus: 400, errorCode: "MISSING_TRACKING_NUMBER" });

  const now = Date.now();
  const cached = trackingCache.get(tracking);
  if (!options.forceRefresh && cached && now - cached.cachedAt < TRACKING_CACHE_TTL_MS) {
    return { ...cached.data, fromCache: true };
  }

  const raw = await requestShipGlobal("/apiv1/tools/tracking", { tracking }, {
    retrySafe: true,
    maxRetries: options.maxRetries ?? 1,
    ...options,
    apiKey: "tracking",
    requestSummary: { tracking },
    summarizeResponse: (p) => ({ events: normalizeTrackingEvents(p).length })
  });
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const events = normalizeTrackingEvents(raw);
  const shipmentStatus = String(dataObj?.current_status || dataObj?.shipment_status || dataObj?.status || (events[0]?.status || "") || "PENDING_PICKUP").trim();
  const estimatedDelivery = String(dataObj?.estimated_delivery || dataObj?.edd || dataObj?.expected_delivery_date || dataObj?.eta || "").trim() || null;

  const normalized = {
    success: true,
    tracking,
    shipmentStatus,
    estimatedDelivery,
    events,
    lastTrackingUpdate: new Date(now).toISOString(),
    fromCache: false
  };
  trackingCache.set(tracking, { cachedAt: now, data: normalized });
  return normalized;
}

/**
 * 5. Cancel & Refund Order -> POST /apiv1/order/cancelRefundOrder (idempotent, no blind retry)
 */
async function cancelOrder(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) throw new ShipGlobalError("Tracking number is required to cancel a ShipGlobal shipment.", { httpStatus: 400, errorCode: "MISSING_TRACKING_NUMBER" });

  const cfg = getConfig(options.configOverrides || {});
  const idemKey = `${cfg.environment}:${tracking}`;
  if (cancelledTrackings.has(idemKey)) {
    return {
      success: true,
      tracking,
      cancellationStatus: "CANCELLED",
      duplicatePrevented: true,
      message: "Shipment cancellation was already processed for this tracking number."
    };
  }

  const raw = await requestShipGlobal("/apiv1/order/cancelRefundOrder", { tracking }, {
    ...options,
    apiKey: "cancelOrder",
    requestSummary: { tracking },
    summarizeResponse: () => ({ cancellationStatus: "CANCELLED" }),
    retrySafe: false,
    maxRetries: 0
  });
  cancelledTrackings.add(idemKey);
  trackingCache.delete(tracking);

  return {
    success: true,
    tracking,
    cancellationStatus: "CANCELLED",
    duplicatePrevented: false,
    message: String(raw?.message || "ShipGlobal shipment cancelled successfully.").trim(),
    cancelledAt: new Date().toISOString()
  };
}

module.exports = {
  ShipGlobalError,
  getConfig,
  getEnvironmentMatrix,
  getStatus,
  calculateRates,
  buildAddOrderPayload,
  hasCreatedOrderRef,
  addOrder,
  getLabel,
  trackShipment,
  cancelOrder,
  normalizeRatesResponse,
  normalizeTrackingEvents,
  extractRateSummary,
  recordRatesQuote,
  getCachedQuote,
  getCachedServiceRateINR,
  clearRateCache,
  clearIdempotencyGuards,
  maskEmail,
  redactSecrets
};
