/**
 * DR.MEDEX Global — ShipGlobal Shipping & Logistics Service
 * Centralized server-side integration for all 5 ShipGlobal Sandbox / Production APIs:
 * 1. Rate Calculator      -> POST /apiv1/rates/calculate
 * 2. Pay & Get Label      -> POST /apiv1/order/getLabel
 * 3. Cancel & Refund      -> POST /apiv1/order/cancelRefundOrder
 * 4. Tracking             -> POST /apiv1/tools/tracking
 * 5. Add Order            -> POST /apiv1/order/add
 *
 * Security:
 * - Credentials read strictly from server-side environment variables
 *   (SHIPGLOBAL_BASE_URL, SHIPGLOBAL_USERNAME, SHIPGLOBAL_PASSWORD, SHIPGLOBAL_ENV).
 * - Never exposes passwords or raw credentials to callers, logs, or frontend.
 */

const DEFAULT_TIMEOUT_MS = 15000;
const TRACKING_CACHE_TTL_MS = 60 * 1000; // 60s controlled polling cache
const SHIPGLOBAL_SANDBOX_DEFAULT_URL = "https://v1.sandbox.shipglobal.in";
const SHIPGLOBAL_PRODUCTION_DEFAULT_URL = "https://app.shipglobal.in";

const trackingCache = new Map();
const ratesQuoteCache = new Map();
const RATES_QUOTE_CACHE_TTL_MS = 15 * 60 * 1000; // 15m server-side verified shipping rate lookup

function makeRateQuoteKey({ countryIsoCode2, postcode, packageWeightKg }) {
  const iso = String(countryIsoCode2 || "").trim().toUpperCase();
  const post = String(postcode || "").trim().toUpperCase();
  const wt = Number(packageWeightKg);
  const wtKey = Number.isFinite(wt) && wt > 0 ? Number(wt.toFixed(3)) : "0.5";
  return `${iso}:${post}:${wtKey}`;
}

function recordRatesQuote({ countryIsoCode2, postcode, packageWeightKg, services }) {
  if (!Array.isArray(services) || services.length === 0) return;
  const serviceMap = new Map();
  for (const s of services) {
    if (s && s.service && Number.isFinite(Number(s.amountINR)) && Number(s.amountINR) >= 0) {
      serviceMap.set(String(s.service).trim(), Number(Number(s.amountINR).toFixed(2)));
    }
  }
  if (serviceMap.size === 0) return;
  const expiresAt = Date.now() + RATES_QUOTE_CACHE_TTL_MS;
  ratesQuoteCache.set(makeRateQuoteKey({ countryIsoCode2, postcode, packageWeightKg }), { expiresAt, serviceMap });
  // Also record without exact weight key as a secondary match on (country, postcode) when cart matches
  ratesQuoteCache.set(makeRateQuoteKey({ countryIsoCode2, postcode, packageWeightKg: 0.5 }), { expiresAt, serviceMap });
}

function getCachedServiceRateINR({ countryIsoCode2, postcode, packageWeightKg, service }) {
  if (!service) return null;
  const cleanService = String(service).trim();
  const exactKey = makeRateQuoteKey({ countryIsoCode2, postcode, packageWeightKg });
  const now = Date.now();
  for (const key of [exactKey, makeRateQuoteKey({ countryIsoCode2, postcode, packageWeightKg: 0.5 })]) {
    const entry = ratesQuoteCache.get(key);
    if (entry && entry.expiresAt > now && entry.serviceMap.has(cleanService)) {
      return entry.serviceMap.get(cleanService);
    }
  }
  return null;
}

function clearTrackingCache() {
  trackingCache.clear();
  ratesQuoteCache.clear();
}
let lastStatusSnapshot = {
  environment: null,
  baseUrl: null,
  configured: false,
  lastAuthOk: null,
  lastCheckedAt: null,
  lastError: null,
  lastErrorCode: null
};

class ShipGlobalError extends Error {
  constructor(message, { httpStatus = 502, errorCode = "SHIPGLOBAL_ERROR", details = null, isAuthError = false, isTimeout = false } = {}) {
    super(message);
    this.name = "ShipGlobalError";
    this.httpStatus = httpStatus;
    this.errorCode = errorCode;
    this.details = details;
    this.isAuthError = isAuthError;
    this.isTimeout = isTimeout;
  }
}

function normalizeEnvironmentName(rawEnv) {
  const env = String(rawEnv || "sandbox").trim().toLowerCase();
  if (env === "sandbox" || env === "production") return env;
  return null;
}

function getConfig(overrides = {}) {
  const rawEnvInput = overrides.environment ?? process.env.SHIPGLOBAL_ENV ?? "sandbox";
  const environment = normalizeEnvironmentName(rawEnvInput);
  if (!environment) {
    return {
      baseUrl: "",
      username: "",
      password: "",
      environment: String(rawEnvInput).trim().toLowerCase(),
      configured: false,
      configErrorCode: "INVALID_SHIPGLOBAL_ENV",
      configError: `Invalid SHIPGLOBAL_ENV "${rawEnvInput}". Must be "sandbox" or "production".`
    };
  }

  const globalEnv = normalizeEnvironmentName(process.env.SHIPGLOBAL_ENV || "sandbox") || "sandbox";
  const globalBaseUrl = String(process.env.SHIPGLOBAL_BASE_URL || "").trim().replace(/\/+$/, "");

  let rawBaseUrl = "";
  let rawUsername = "";
  let rawPassword = "";

  if (environment === "sandbox") {
    const safeGlobalBase =
      globalEnv === "sandbox" && globalBaseUrl && !/\/\/app\.shipglobal\.in/i.test(globalBaseUrl)
        ? globalBaseUrl
        : "";
    rawBaseUrl = overrides.baseUrl ?? (process.env.SHIPGLOBAL_SANDBOX_BASE_URL || safeGlobalBase || SHIPGLOBAL_SANDBOX_DEFAULT_URL);
    rawUsername =
      overrides.username ??
      process.env.SHIPGLOBAL_SANDBOX_USERNAME ??
      (globalEnv === "sandbox" ? process.env.SHIPGLOBAL_USERNAME : "");
    rawPassword =
      overrides.password ??
      process.env.SHIPGLOBAL_SANDBOX_PASSWORD ??
      (globalEnv === "sandbox" ? process.env.SHIPGLOBAL_PASSWORD : "");
  } else {
    const safeGlobalBase =
      globalEnv === "production" && globalBaseUrl && !/sandbox\.shipglobal\.in/i.test(globalBaseUrl)
        ? globalBaseUrl
        : "";
    rawBaseUrl = overrides.baseUrl ?? (process.env.SHIPGLOBAL_PRODUCTION_BASE_URL || safeGlobalBase || SHIPGLOBAL_PRODUCTION_DEFAULT_URL);
    rawUsername =
      overrides.username ??
      process.env.SHIPGLOBAL_PRODUCTION_USERNAME ??
      (globalEnv === "production" ? process.env.SHIPGLOBAL_USERNAME : "");
    rawPassword =
      overrides.password ??
      process.env.SHIPGLOBAL_PRODUCTION_PASSWORD ??
      (globalEnv === "production" ? process.env.SHIPGLOBAL_PASSWORD : "");
  }

  const baseUrl = String(rawBaseUrl || "").trim().replace(/\/+$/, "");
  const username = String(rawUsername ?? "").trim();
  const password = rawPassword != null ? String(rawPassword) : "";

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
      usernameMasked: sandbox.username ? maskEmail(sandbox.username) : null
    },
    production: {
      configured: production.configured,
      baseUrl: production.baseUrl || SHIPGLOBAL_PRODUCTION_DEFAULT_URL,
      usernameMasked: production.username ? maskEmail(production.username) : null
    }
  };
}

function maskEmail(email) {
  if (!email || !email.includes("@")) return email ? "***" : "";
  const [local, domain] = email.split("@");
  const visible = local.slice(0, Math.min(3, local.length));
  return `${visible}***@${domain}`;
}

function sanitizeLogPayload(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const clone = Array.isArray(obj) ? [...obj] : { ...obj };
  for (const key of Object.keys(clone)) {
    if (/password|secret|token|authorization|email|phone|mobile/i.test(key)) {
      clone[key] = "[REDACTED]";
    }
  }
  return clone;
}

function getStatus() {
  const cfg = getConfig();
  return {
    configured: cfg.configured,
    environment: cfg.environment,
    baseUrl: cfg.baseUrl || null,
    usernameMasked: cfg.username ? maskEmail(cfg.username) : null,
    environments: getEnvironmentMatrix(),
    lastAuthOk: lastStatusSnapshot.lastAuthOk,
    lastCheckedAt: lastStatusSnapshot.lastCheckedAt,
    lastError: lastStatusSnapshot.lastError,
    lastErrorCode: lastStatusSnapshot.lastErrorCode
  };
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
        Username: cfg.username,
        Password: cfg.password
      },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    rawText = await response.text();
    let invalidJson = false;
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      invalidJson = true;
      parsed = { rawText };
    }
    if (invalidJson && response.ok) {
      throw new ShipGlobalError(
        `Invalid non-JSON response received from ShipGlobal API (${endpoint}).`,
        {
          httpStatus: 502,
          errorCode: "INVALID_API_RESPONSE",
          details: { rawText: String(rawText || "").slice(0, 300) }
        }
      );
    }
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof ShipGlobalError) {
      lastStatusSnapshot = {
        environment: cfg.environment,
        baseUrl: cfg.baseUrl,
        configured: true,
        lastAuthOk: lastStatusSnapshot.lastAuthOk,
        lastCheckedAt: new Date().toISOString(),
        lastError: err.message,
        lastErrorCode: err.errorCode
      };
      throw err;
    }
    const isAbort = err?.name === "AbortError" || /abort|timeout/i.test(err?.message || "");
    const errMsg = isAbort
      ? `ShipGlobal API request timed out after ${timeoutMs}ms (${endpoint})`
      : `ShipGlobal API network error (${endpoint}): ${err?.message || "Unknown network error"}`;

    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: new Date().toISOString(),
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

  const nowIso = new Date().toISOString();
  const apiSuccess = response.ok && parsed && parsed.success !== false && !parsed.error && !parsed.error_code;

  if (!apiSuccess) {
    const errorCode = parsed?.error_code || parsed?.code || `HTTP_${response.status}`;
    const errorMessage =
      parsed?.error ||
      parsed?.message ||
      (response.status === 401 ? "Authorization Failed, Invalid Username/Password Combination" : `ShipGlobal API returned HTTP ${response.status}`);
    const isAuthError = response.status === 401 || response.status === 403 || String(errorCode).startsWith("EA_40");

    lastStatusSnapshot = {
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      configured: true,
      lastAuthOk: isAuthError ? false : lastStatusSnapshot.lastAuthOk,
      lastCheckedAt: nowIso,
      lastError: errorMessage,
      lastErrorCode: String(errorCode)
    };

    console.warn("[ShipGlobal] API error", {
      endpoint,
      httpStatus: response.status,
      errorCode,
      errorMessage,
      payload: sanitizeLogPayload(payload)
    });

    throw new ShipGlobalError(errorMessage, {
      httpStatus: response.status >= 400 ? response.status : 400,
      errorCode: String(errorCode),
      details: parsed,
      isAuthError
    });
  }

  lastStatusSnapshot = {
    environment: cfg.environment,
    baseUrl: cfg.baseUrl,
    configured: true,
    lastAuthOk: true,
    lastCheckedAt: nowIso,
    lastError: null,
    lastErrorCode: null
  };

  return parsed;
}

async function requestShipGlobal(endpoint, payload, options = {}) {
  const cfg = getConfig(options.credentialsOverride || {});
  if (!cfg.configured) {
    throw new ShipGlobalError(
      cfg.configError ||
        `ShipGlobal ${cfg.environment || "sandbox"} API credentials are not configured on the server.`,
      {
        httpStatus: cfg.configErrorCode === "ENVIRONMENT_MISMATCH" || cfg.configErrorCode === "INVALID_SHIPGLOBAL_ENV" ? 500 : 503,
        errorCode: cfg.configErrorCode || "SHIPGLOBAL_NOT_CONFIGURED",
        isAuthError: !cfg.configErrorCode
      }
    );
  }

  const fetchImpl = options.fetchFn || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new ShipGlobalError("Global fetch implementation unavailable.", { httpStatus: 500, errorCode: "FETCH_UNAVAILABLE" });
  }

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxRetries = options.retrySafe === true ? Math.max(0, Math.min(2, Number(options.maxRetries ?? 1))) : 0;

  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await performSingleShipGlobalRequest(cfg, fetchImpl, endpoint, payload, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientRetryableError(err)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw lastErr;
}

function pickFinitePositiveNumber(...values) {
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

/**
 * Validate and extract clean rate options from ShipGlobal Rate Calculator response
 */
function normalizeRatesResponse(parsed) {
  const dataObj = parsed?.data && !Array.isArray(parsed.data) && typeof parsed.data === "object" ? parsed.data : null;
  const { currency: topCurrency } = extractRateSummary(parsed);
  const candidates =
    parsed?.services ||
    dataObj?.services ||
    dataObj?.rates ||
    dataObj?.available_courier_companies ||
    (Array.isArray(dataObj?.data) ? dataObj.data : null) ||
    (Array.isArray(parsed?.data) ? parsed.data : null) ||
    parsed?.rates ||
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
      const logisticFee = pickFinitePositiveNumber(priceObj?.logistic_fee, item.logistic_fee);
      const rawRate = pickFinitePositiveNumber(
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
        zone: item.zone || null,
        raw: item
      };
    })
    .filter(Boolean);
}

/**
 * API 1: Rate Calculator -> POST /apiv1/rates/calculate
 */
async function calculateRates({ packageWeightKg, countryIsoCode2, postcode }, options = {}) {
  const weightNum = Number(packageWeightKg);
  if (!Number.isFinite(weightNum) || weightNum <= 0) {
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
  if (!cleanPostcode) {
    throw new ShipGlobalError("postcode is required for ShipGlobal rate calculation.", {
      httpStatus: 400,
      errorCode: "INVALID_POSTCODE"
    });
  }

  const requestBody = {
    package_weight: String(Number(weightNum.toFixed(3))),
    country_iso_code_2: iso2,
    postcode: cleanPostcode
  };

  const raw = await requestShipGlobal("/apiv1/rates/calculate", requestBody, {
    retrySafe: options.timeoutMs ? false : true,
    maxRetries: 1,
    ...options
  });
  const summary = extractRateSummary(raw);
  const services = normalizeRatesResponse(raw);
  return {
    success: true,
    request: requestBody,
    billedWeight: summary.billedWeight,
    billedWeightUnit: summary.billedWeightUnit,
    providerCurrency: summary.currency,
    services,
    raw
  };
}

/**
 * Helper: split customer name cleanly into first/last name for ShipGlobal Add Order
 */
function splitCustomerName(fullName, firstName, lastName) {
  const fn = String(firstName || "").trim();
  const ln = String(lastName || "").trim();
  if (fn && ln) return { firstName: fn, lastName: ln };
  const parts = String(fullName || fn || "Customer")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { firstName: "Customer", lastName: "Account" };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/**
 * Build and validate ShipGlobal Add Order payload strictly from real DR.MEDEX order data
 */
function buildAddOrderPayload(order, overrides = {}) {
  if (!order || !order.orderNumber) {
    throw new ShipGlobalError("Valid DR.MEDEX order is required to create a ShipGlobal shipment.", {
      httpStatus: 400,
      errorCode: "INVALID_ORDER"
    });
  }

  const addr = order.shippingAddress || {};
  const cust = order.customer || {};
  const { firstName, lastName } = splitCustomerName(
    addr.fullName || cust.fullName,
    cust.firstName,
    cust.lastName
  );

  const mobile = String(addr.phone || cust.phone || "").trim();
  const email = String(cust.email || addr.email || "").trim();
  const address1 = String(addr.addressLine1 || "").trim();
  const address2 = String(addr.addressLine2 || "").trim();
  const city = String(addr.city || "").trim();
  const postcode = String(addr.postalCode || "").trim();
  const countryCode = String(addr.countryCode || cust.countryCode || "").trim().toUpperCase();
  const state = String(addr.state || city || "").trim();

  if (!mobile) {
    throw new ShipGlobalError("Customer shipping mobile/phone is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_PHONE" });
  }
  if (!email) {
    throw new ShipGlobalError("Customer shipping email is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_EMAIL" });
  }
  if (!address1) {
    throw new ShipGlobalError("Customer shipping address line 1 is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_ADDRESS" });
  }
  if (!city) {
    throw new ShipGlobalError("Customer shipping city is required.", { httpStatus: 400, errorCode: "MISSING_SHIPPING_CITY" });
  }
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw new ShipGlobalError("Customer shipping 2-letter country code is required.", { httpStatus: 400, errorCode: "MISSING_COUNTRY_CODE" });
  }

  const service = String(
    overrides.service ||
      order.shipglobal?.selectedService ||
      order.shippingMethod?.shipglobalService ||
      order.shippingMethod?.name ||
      ""
  ).trim();
  if (!service) {
    throw new ShipGlobalError("Selected ShipGlobal shipping service is required.", {
      httpStatus: 400,
      errorCode: "MISSING_SERVICE"
    });
  }

  const items = Array.isArray(order.items) ? order.items : [];
  if (items.length === 0) {
    throw new ShipGlobalError("Order contains no line items.", { httpStatus: 400, errorCode: "EMPTY_ORDER_ITEMS" });
  }

  const weightKg = Number(overrides.packageWeightKg ?? order.packageMetrics?.totalWeightKg ?? 0.5);
  const lengthCm = Number(overrides.packageLengthCm ?? order.packageMetrics?.lengthCm ?? 30);
  const breadthCm = Number(overrides.packageBreadthCm ?? order.packageMetrics?.breadthCm ?? 25);
  const heightCm = Number(overrides.packageHeightCm ?? order.packageMetrics?.heightCm ?? 20);

  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new ShipGlobalError("package_weight must be positive.", { httpStatus: 400, errorCode: "INVALID_WEIGHT" });
  }

  const currencyCode = String(overrides.currencyCode || order.pricing?.currency || "USD").trim().toUpperCase();
  const csb5StatusRaw = overrides.csb5Status !== undefined ? Number(overrides.csb5Status) : 1;
  const csb5Status = csb5StatusRaw === 0 ? 0 : 1;
  const csb5Confirmation = overrides.csbv5LimitConfirmation !== undefined ? Number(overrides.csbv5LimitConfirmation) : 1;
  const iossNumber = String(overrides.iossNumber || order.iossNumber || "").trim();

  if (iossNumber && !/^IM\d{10}$/i.test(iossNumber)) {
    throw new ShipGlobalError("IOSS number must match EU IOSS format (IM followed by 10 digits).", {
      httpStatus: 400,
      errorCode: "INVALID_IOSS_NUMBER"
    });
  }

  const createdDate = order.createdAt ? new Date(order.createdAt) : new Date();
  const invoiceDate = Number.isNaN(createdDate.getTime())
    ? new Date().toISOString().slice(0, 10)
    : createdDate.toISOString().slice(0, 10);

  const invoiceNo = String(overrides.invoiceNo || order.invoiceNumber || order.orderNumber);
  const orderReference = String(overrides.orderReference || order.orderNumber);

  const mappedItems = items.map((it) => {
    const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
    const unitPrice = Number(it.unitPrice ?? it.unitPriceDisplay ?? it.basePriceINR ?? 0);
    // Medical physiotherapy / electrosurgical equipment HSN fallback 90189099 if SKU/product omits explicit HSN
    const hsn = String(it.hsn || it.hsnCode || "90189099").trim();
    const taxRate = String(it.taxRate !== undefined ? it.taxRate : "0");
    return {
      vendor_order_item_name: String(it.title || it.productName || "Medical Equipment").trim().slice(0, 150),
      vendor_order_item_sku: String(it.sku || "").trim(),
      vendor_order_item_quantity: String(qty),
      vendor_order_item_unit_price: String(unitPrice),
      vendor_order_item_hsn: hsn,
      vendor_order_item_tax_rate: taxRate
    };
  });

  return {
    invoice_no: invoiceNo,
    invoice_date: invoiceDate,
    order_reference: orderReference,
    service,
    package_weight: String(Number(weightKg.toFixed(3))),
    package_length: String(Math.max(1, Math.round(lengthCm))),
    package_breadth: String(Math.max(1, Math.round(breadthCm))),
    package_height: String(Math.max(1, Math.round(heightCm))),
    currency_code: currencyCode,
    csb5_status: csb5Status,
    address_nickname: "",
    customer_shipping_firstname: firstName,
    customer_shipping_lastname: lastName,
    customer_shipping_mobile: mobile,
    customer_shipping_email: email,
    customer_shipping_company: String(addr.companyName || cust.companyName || "").trim(),
    customer_shipping_address: address1,
    customer_shipping_address_2: address2,
    customer_shipping_address_3: "",
    customer_shipping_city: city,
    customer_shipping_postcode: postcode,
    customer_shipping_country_code: countryCode,
    customer_shipping_state: state,
    ioss_number: iossNumber,
    "csbv5-limit-comfirmation": csb5Confirmation,
    customer_nickname: "",
    vendor_order_channel: "DR.MEDEX",
    vendor_order_channel_other: "DR.MEDEX",
    vendor_order_items: mappedItems
  };
}

/**
 * API 5: Add Order -> POST /apiv1/order/add
 */
async function addOrder(order, overrides = {}, options = {}) {
  const payload = buildAddOrderPayload(order, overrides);
  const raw = await requestShipGlobal("/apiv1/order/add", payload, options);
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;

  const trackingNumber = String(
    dataObj?.tracking ||
      dataObj?.tracking_number ||
      dataObj?.awb ||
      dataObj?.awb_code ||
      raw?.tracking ||
      ""
  ).trim();
  const shipmentId = String(
    dataObj?.shipment_id ||
      dataObj?.order_id ||
      dataObj?.id ||
      raw?.shipment_id ||
      trackingNumber ||
      ""
  ).trim();

  if (!trackingNumber && !shipmentId) {
    throw new ShipGlobalError("ShipGlobal Add Order response did not contain a shipment ID or tracking number.", {
      httpStatus: 502,
      errorCode: "INCOMPLETE_SHIPMENT_RESPONSE",
      details: raw
    });
  }

  return {
    success: true,
    shipmentId,
    trackingNumber,
    service: payload.service,
    status: String(dataObj?.status || "CREATED").trim(),
    request: payload,
    raw
  };
}

/**
 * API 2: Pay & Get Label -> POST /apiv1/order/getLabel
 */
async function getLabel(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) {
    throw new ShipGlobalError("Tracking number is required to retrieve a ShipGlobal label.", {
      httpStatus: 400,
      errorCode: "MISSING_TRACKING_NUMBER"
    });
  }

  const requestBody = { tracking, label: true };
  const raw = await requestShipGlobal("/apiv1/order/getLabel", requestBody, {
    retrySafe: options.timeoutMs ? false : true,
    maxRetries: 1,
    ...options
  });
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;

  const labelUrl = String(
    dataObj?.label_url ||
      dataObj?.labelUrl ||
      dataObj?.url ||
      (typeof dataObj?.label === "string" && dataObj.label.startsWith("http") ? dataObj.label : "") ||
      ""
  ).trim();
  const labelBase64 = String(
    dataObj?.label_base64 ||
      dataObj?.labelBase64 ||
      dataObj?.pdf_base64 ||
      (typeof dataObj?.label === "string" && !dataObj.label.startsWith("http") ? dataObj.label : "") ||
      ""
  ).trim();

  return {
    success: true,
    tracking,
    available: Boolean(labelUrl || labelBase64),
    labelUrl: labelUrl || null,
    labelBase64: labelBase64 || null,
    raw
  };
}

/**
 * Normalize tracking events safely without inventing fake events
 */
function normalizeTrackingEvents(raw) {
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const rawEvents =
    dataObj?.tracking_events ||
    dataObj?.events ||
    dataObj?.scans ||
    dataObj?.history ||
    raw?.tracking_events ||
    [];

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
 * API 4: Tracking -> POST /apiv1/tools/tracking (with controlled TTL caching)
 */
async function trackShipment(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) {
    throw new ShipGlobalError("Tracking number is required.", {
      httpStatus: 400,
      errorCode: "MISSING_TRACKING_NUMBER"
    });
  }

  const now = Date.now();
  const forceRefresh = Boolean(options.forceRefresh);
  const cached = trackingCache.get(tracking);
  if (!forceRefresh && cached && now - cached.cachedAt < TRACKING_CACHE_TTL_MS) {
    return { ...cached.data, fromCache: true };
  }

  const requestBody = { tracking };
  const raw = await requestShipGlobal("/apiv1/tools/tracking", requestBody, {
    retrySafe: options.timeoutMs ? false : true,
    maxRetries: 1,
    ...options
  });
  const dataObj = raw?.data && typeof raw.data === "object" ? raw.data : raw;
  const events = normalizeTrackingEvents(raw);
  const shipmentStatus = String(
    dataObj?.current_status ||
      dataObj?.shipment_status ||
      dataObj?.status ||
      (events.length > 0 ? events[0].status : "") ||
      "PENDING_PICKUP"
  ).trim();

  const normalized = {
    success: true,
    tracking,
    shipmentStatus,
    events,
    lastTrackingUpdate: new Date(now).toISOString(),
    fromCache: false,
    raw
  };

  trackingCache.set(tracking, { cachedAt: now, data: normalized });
  return normalized;
}

/**
 * API 3: Cancel & Refund Order -> POST /apiv1/order/cancelRefundOrder
 * NOTE: Cancels ShipGlobal shipment ONLY. Does NOT trigger Razorpay/PayPal refunds.
 */
async function cancelOrder(trackingNumber, options = {}) {
  const tracking = String(trackingNumber || "").trim();
  if (!tracking) {
    throw new ShipGlobalError("Tracking number is required to cancel a ShipGlobal shipment.", {
      httpStatus: 400,
      errorCode: "MISSING_TRACKING_NUMBER"
    });
  }

  const requestBody = { tracking };
  const raw = await requestShipGlobal("/apiv1/order/cancelRefundOrder", requestBody, options);
  trackingCache.delete(tracking);

  return {
    success: true,
    tracking,
    cancellationStatus: "CANCELLED",
    message: String(raw?.message || "ShipGlobal shipment cancelled successfully.").trim(),
    cancelledAt: new Date().toISOString(),
    raw
  };
}

/**
 * Lightweight Sandbox / Auth connectivity check (non-destructive)
 */
async function testConnection(options = {}) {
  try {
    await calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, options);
    return { ok: true, ...getStatus() };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      errorCode: err.errorCode || "CONNECTION_FAILED",
      httpStatus: err.httpStatus || 502,
      ...getStatus()
    };
  }
}

module.exports = {
  ShipGlobalError,
  getConfig,
  getEnvironmentMatrix,
  getStatus,
  requestShipGlobal,
  calculateRates,
  buildAddOrderPayload,
  addOrder,
  getLabel,
  trackShipment,
  cancelOrder,
  testConnection,
  clearTrackingCache,
  normalizeRatesResponse,
  normalizeTrackingEvents,
  splitCustomerName,
  maskEmail,
  sanitizeLogPayload,
  recordRatesQuote,
  getCachedServiceRateINR
};
