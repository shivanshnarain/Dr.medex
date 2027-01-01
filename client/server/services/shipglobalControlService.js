/**
 * DR.MEDEX Global — ShipGlobal Control Center, Weight Classification & Business Pricing Engine
 *
 * Central server-authoritative engine managing:
 * 1. Explicit Sandbox / Production active environment & health matrix
 * 2. Five independent API enable/disable controls + global master switch
 * 3. Country-wise business shipping pricing table (seeded with US, FR, CA, DE, GB, AE + reference notes)
 * 4. Product Weight Classification (Group A <= 2kg, Group B >2-5kg, Group C > 5kg)
 * 5. Package dimensions & volumetric weight billing rules (L*B*H / 5000, 5 kg threshold policy)
 * 6. Deterministic, server-authoritative Checkout business pricing + currency conversion
 * 7. Sanitized API operation & rate calculator logs + audit trails
 */

const crypto = require("crypto");
const { getClient } = require("./mongoService");
const mongoService = require("./mongoService");
const store = require("./store");
const currencyService = require("./currencyService");
const envConfig = require("../config/env");
const countriesData = require("../data/countries");
const worldwide195 = require("../data/worldwide195Countries");
const { SANCTIONED_COUNTRIES } = require("./paymentEligibilityService");

const SETTINGS_COLLECTION = "site_settings";
const CONTROL_CONFIG_KEY = "shipglobal_control_config";
const COUNTRY_PRICING_COLLECTION = "shipglobal_country_pricing";
const API_LOGS_COLLECTION = "shipglobal_api_logs";
const PRODUCTS_COLLECTION = "products";
const AUDIT_COLLECTION = "admin_audit_logs";

const OFFICIAL_RESEARCH_METADATA = {
  researchedAt: "2027-01-01T07:17:50Z",
  sources: [
    { label: "ShipGlobal Official Service Guide", url: "https://shipglobal.in/service-guide/", status: "Verified HTTP 200" },
    { label: "ShipGlobal International Rate Calculator", url: "https://shipglobal.in/tools/shipping-rate-calculator/", status: "Verified HTTP 200" },
    { label: "ShipGlobal Contact & Country Guide", url: "https://shipglobal.in/contact/", status: "Verified HTTP 200" },
    { label: "ShipGlobal Production Rate API (POST /apiv1/rates/calculate)", url: "https://app.shipglobal.in/apiv1/rates/calculate", status: "Authenticated Account Probe Verified (2027-01-01)" }
  ],
  policies: {
    volumetricFormula: "Length (cm) × Breadth (cm) × Height (cm) ÷ 5000",
    serviceGuideRule: "Official ShipGlobal Service Guide Section II bills max(actual weight, volumetric weight). DR.MEDEX business rule applies dead weight up to 5 kg volumetric threshold and max(dead, volumetric) above 5 kg (configurable per carrier/rule).",
    csbRules: "CSB-IV applies strictly to non-commercial personal gifts/samples up to ₹25,000; CSB-V (csb5_status=1) applies to commercial medical equipment e-commerce exports requiring HSN, IEC, GSTIN, AD code, and commercial invoice.",
    tariffPolicy: "Never fabricate universal tariffs. Business checkout rates are Admin-controlled and decoupled from temporary API quote fluctuations."
  }
};

const REFERENCE_HANDWRITTEN_NOTES = {
  noteTitle: "Owner Handwritten Reference Rates (Preserved for Comparison Only — Not Overwriting Active Business Rates)",
  averageINR: 1623,
  countries: {
    US: { label: "USA", referenceINR: 2308 },
    FR: { label: "France", referenceINR: 1892 },
    GB: { label: "UK", referenceINR: 1259 },
    CA: { label: "Canada", referenceINR: 1670 },
    AE: { label: "UAE", referenceINR: 971 },
    DE: { label: "Germany", referenceINR: 1641 }
  }
};

const WEIGHT_GROUPS = {
  GROUP_A: {
    id: "GROUP_A",
    code: "GROUP_A",
    name: "GROUP A — UP TO 2 KG",
    shortLabel: "Group A (≤ 2 kg)",
    minExclusiveKg: 0,
    maxInclusiveKg: 2,
    ruleLabel: "Packed weight > 0 kg and ≤ 2 kg"
  },
  GROUP_B: {
    id: "GROUP_B",
    code: "GROUP_B",
    name: "GROUP B — ABOVE 2 KG TO 5 KG",
    shortLabel: "Group B (> 2 – 5 kg)",
    minExclusiveKg: 2,
    maxInclusiveKg: 5,
    ruleLabel: "Packed weight > 2 kg and ≤ 5 kg"
  },
  GROUP_C: {
    id: "GROUP_C",
    code: "GROUP_C",
    name: "GROUP C — ABOVE 5 KG",
    shortLabel: "Group C (> 5 kg)",
    minExclusiveKg: 5,
    maxInclusiveKg: null,
    ruleLabel: "Packed weight > 5 kg"
  }
};

const API_KEYS = ["rateCalculator", "addOrder", "getLabel", "cancelOrder", "tracking"];
const API_LABELS = {
  rateCalculator: "Rate Calculator (POST /apiv1/rates/calculate)",
  addOrder: "Add Order (POST /apiv1/order/add)",
  getLabel: "Pay & Get Label (POST /apiv1/order/getLabel)",
  cancelOrder: "Cancel & Refund Order (POST /apiv1/order/cancelRefundOrder)",
  tracking: "Tracking (POST /apiv1/tools/tracking)"
};

const PRICING_GROUPS = {
  HIGH_COST: { id: "HIGH_COST", label: "High Cost", defaultRatePerKgINR: 2300 },
  MEDIUM_COST: { id: "MEDIUM_COST", label: "Medium Cost", defaultRatePerKgINR: 1600 },
  LOW_COST: { id: "LOW_COST", label: "Low Cost", defaultRatePerKgINR: 1000 },
  CUSTOM: { id: "CUSTOM", label: "Custom", defaultRatePerKgINR: null }
};

function buildInitialSeedCountries() {
  const now = "2027-01-01T07:17:50.000Z";
  return [
    {
      countryCode: "US",
      countryName: "United States",
      pricingGroup: "HIGH_COST",
      ratePerKgINR: 2300,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1706,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 10001)",
      referenceNoteINR: 2308,
      adminNotes: "Initial business pricing: ₹2,300/kg (High Cost). Handwritten calc ref: ₹2,308. Live 1 kg API ref (2027-01-01): ₹1,706.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "FR",
      countryName: "France",
      pricingGroup: "HIGH_COST",
      ratePerKgINR: 2300,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1443,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 75001)",
      referenceNoteINR: 1892,
      adminNotes: "Initial business pricing: ₹2,300/kg (High Cost). Handwritten calc ref: ₹1,892. Live 1 kg API ref (2027-01-01): ₹1,443.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "CA",
      countryName: "Canada",
      pricingGroup: "MEDIUM_COST",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1216,
      lastVerifiedApiService: "ShipGlobal CA Post Special (1 kg, M5V2T6)",
      referenceNoteINR: 1670,
      adminNotes: "Initial business pricing: ₹1,600/kg (Medium Cost). Handwritten calc ref: ₹1,670. Live 1 kg API ref (2027-01-01): ₹1,216.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "DE",
      countryName: "Germany",
      pricingGroup: "MEDIUM_COST",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1275,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 10115)",
      referenceNoteINR: 1641,
      adminNotes: "Initial business pricing: ₹1,600/kg (Medium Cost). Handwritten calc ref: ₹1,641. Live 1 kg API ref (2027-01-01): ₹1,275.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "GB",
      countryName: "United Kingdom",
      pricingGroup: "MEDIUM_COST",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 903,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, SW1A1AA)",
      referenceNoteINR: 1259,
      adminNotes: "Initial business pricing: ₹1,600/kg (Medium Cost). Handwritten calc ref: ₹1,259. Live 1 kg API ref (2027-01-01): ₹903.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "AE",
      countryName: "United Arab Emirates",
      pricingGroup: "LOW_COST",
      ratePerKgINR: 1000,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 692,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 00000)",
      referenceNoteINR: 971,
      adminNotes: "Initial business pricing: ₹1,000/kg (Low Cost). Handwritten calc ref: ₹971. Live 1 kg API ref (2027-01-01): ₹692.",
      updatedAt: now,
      updatedBy: "System Seed"
    }
  ];
}

function buildDefaultControlConfig() {
  const initialEnv = envConfig.getShipGlobalConfig().environment === "production" ? "production" : "sandbox";
  const makeApiState = () => ({
    enabled: true,
    updatedAt: null,
    updatedBy: null
  });
  return {
    activeEnvironment: initialEnv,
    masterEnabled: true,
    apiSwitches: {
      rateCalculator: makeApiState(),
      addOrder: makeApiState(),
      getLabel: makeApiState(),
      cancelOrder: makeApiState(),
      tracking: makeApiState()
    },
    packagingRules: {
      defaultLengthCm: 35,
      defaultBreadthCm: 30,
      defaultHeightCm: 5,
      volumetricDivisor: 5000,
      volumetricThresholdKg: 5,
      volumetricRuleMode: "THRESHOLD_5KG", // THRESHOLD_5KG | ALWAYS_MAX | DEAD_WEIGHT_ONLY
      packagingType: "Standard Export Corrugated Medical Box",
      multiItemStrategy: "COMBINED_BOX", // COMBINED_BOX | SUM_CHARGEABLE
      requireExplicitProductDimensions: false,
      fallbackUnconfiguredCountryMode: "BLOCK_QUOTE_PENDING", // BLOCK_QUOTE_PENDING | ADMIN_FALLBACK
      fallbackUnconfiguredCountryRateINR: 0,
      domesticRuleMode: "EXISTING_WORKFLOW", // EXISTING_WORKFLOW | USE_IN_COUNTRY_RATE
      checkoutDeliveryLabel: "FREE",
      checkoutDeliverySubLabel: "Shipping Included",
      updatedAt: null,
      updatedBy: null
    },
    apiHealth: {
      sandbox: {
        rateCalculator: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        addOrder: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        getLabel: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        cancelOrder: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        tracking: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null }
      },
      production: {
        rateCalculator: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        addOrder: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        getLabel: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        cancelOrder: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null },
        tracking: { lastSuccessAt: null, lastFailureAt: null, lastHttpStatus: null, lastError: null, lastLatencyMs: null }
      }
    },
    updatedAt: null,
    updatedBy: null
  };
}

let memoryControlConfig = buildDefaultControlConfig();
let memoryConfigLoaded = false;
let memoryCountryPricing = new Map(buildInitialSeedCountries().map((c) => [c.countryCode, c]));
let memoryCountriesLoaded = false;
let memoryApiLogs = [];

function redactLogText(input) {
  let out = typeof input === "string" ? input : JSON.stringify(input || "");
  for (const key of [
    "SHIPGLOBAL_PASSWORD",
    "SHIPGLOBAL_SANDBOX_PASSWORD",
    "SHIPGLOBAL_PRODUCTION_PASSWORD",
    "SHIPGLOBAL_USERNAME",
    "SHIPGLOBAL_SANDBOX_USERNAME",
    "SHIPGLOBAL_PRODUCTION_USERNAME",
    "MONGODB_URI",
    "SESSION_SECRET"
  ]) {
    const val = envConfig.clean(process.env[key]);
    if (val && val.length >= 4) {
      out = out.split(val).join(key.includes("USER") ? envConfig.maskIdentifier(val) || "[REDACTED]" : "[REDACTED]");
    }
  }
  return out
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

async function getDbSafe() {
  if (process.env.NODE_ENV === "test") return null;
  try {
    const client = await Promise.race([
      getClient(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Mongo timeout")), 2500))
    ]);
    if (!client) return null;
    return client.db(envConfig.getMongoConfig().dbName || "drmedex");
  } catch {
    return null;
  }
}

async function writeAuditEvent(action, targetId, details = {}, adminEmail = "Admin") {
  const entry = {
    id: `sg-audit-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    action,
    entity: "shipglobal",
    targetId: targetId || null,
    details: JSON.parse(redactLogText(details)),
    adminEmail,
    timestamp: new Date().toISOString()
  };
  const db = await getDbSafe();
  if (db) {
    await db.collection(AUDIT_COLLECTION).insertOne(entry).catch(() => {});
  }
  return entry;
}

function mergeControlConfig(raw = {}) {
  const def = buildDefaultControlConfig();
  const next = {
    ...def,
    ...raw,
    activeEnvironment: raw.activeEnvironment === "production" || raw.activeEnvironment === "sandbox" ? raw.activeEnvironment : def.activeEnvironment,
    masterEnabled: raw.masterEnabled !== undefined ? Boolean(raw.masterEnabled) : def.masterEnabled,
    apiSwitches: { ...def.apiSwitches },
    packagingRules: { ...def.packagingRules, ...(raw.packagingRules || {}) },
    apiHealth: {
      sandbox: { ...def.apiHealth.sandbox, ...(raw.apiHealth?.sandbox || {}) },
      production: { ...def.apiHealth.production, ...(raw.apiHealth?.production || {}) }
    }
  };
  for (const k of API_KEYS) {
    if (raw.apiSwitches?.[k]) {
      next.apiSwitches[k] = {
        enabled: raw.apiSwitches[k].enabled !== undefined ? Boolean(raw.apiSwitches[k].enabled) : true,
        updatedAt: raw.apiSwitches[k].updatedAt || null,
        updatedBy: raw.apiSwitches[k].updatedBy || null
      };
    }
  }
  return next;
}

async function getControlConfig(forceRefresh = false) {
  if (!forceRefresh && memoryConfigLoaded) {
    return JSON.parse(JSON.stringify(memoryControlConfig));
  }
  const db = await getDbSafe();
  if (db) {
    try {
      const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: CONTROL_CONFIG_KEY });
      if (doc && doc.config) {
        memoryControlConfig = mergeControlConfig(doc.config);
      } else {
        await db.collection(SETTINGS_COLLECTION).updateOne(
          { key: CONTROL_CONFIG_KEY },
          { $set: { key: CONTROL_CONFIG_KEY, config: memoryControlConfig, updatedAt: new Date().toISOString() } },
          { upsert: true }
        );
      }
    } catch {
      // keep memory fallback
    }
  }
  memoryConfigLoaded = true;
  return JSON.parse(JSON.stringify(memoryControlConfig));
}

function getControlConfigSync() {
  return memoryControlConfig;
}

async function persistControlConfig(nextConfig) {
  memoryControlConfig = mergeControlConfig(nextConfig);
  memoryConfigLoaded = true;
  const db = await getDbSafe();
  if (db) {
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: CONTROL_CONFIG_KEY },
      { $set: { key: CONTROL_CONFIG_KEY, config: memoryControlConfig, updatedAt: new Date().toISOString() } },
      { upsert: true }
    );
  }
  return JSON.parse(JSON.stringify(memoryControlConfig));
}

function getActiveEnvironmentSync() {
  if (memoryConfigLoaded && (memoryControlConfig.activeEnvironment === "sandbox" || memoryControlConfig.activeEnvironment === "production")) {
    return memoryControlConfig.activeEnvironment;
  }
  return envConfig.getShipGlobalConfig().environment === "production" ? "production" : "sandbox";
}

async function setActiveEnvironment(environment, adminEmail = "Admin") {
  const cleanEnv = String(environment || "").trim().toLowerCase();
  if (cleanEnv !== "sandbox" && cleanEnv !== "production") {
    const err = new Error(`Invalid ShipGlobal environment "${environment}". Must be "sandbox" or "production".`);
    err.httpStatus = 400;
    err.errorCode = "INVALID_SHIPGLOBAL_ENV";
    throw err;
  }
  const envStatus = envConfig.getShipGlobalConfig(cleanEnv);
  if (!envStatus.configured) {
    const err = new Error(
      `Cannot activate ShipGlobal ${cleanEnv.toUpperCase()} environment because required credentials are missing (${(envStatus.missing || []).join(", ")}).`
    );
    err.httpStatus = 400;
    err.errorCode = "SHIPGLOBAL_CREDENTIALS_MISSING";
    err.missing = envStatus.missing;
    throw err;
  }

  const cfg = await getControlConfig();
  const prevEnv = cfg.activeEnvironment;
  cfg.activeEnvironment = cleanEnv;
  cfg.updatedAt = new Date().toISOString();
  cfg.updatedBy = adminEmail;
  const saved = await persistControlConfig(cfg);
  await writeAuditEvent("SHIPGLOBAL_SET_ACTIVE_ENVIRONMENT", cleanEnv, { previous: prevEnv, next: cleanEnv }, adminEmail);
  return saved;
}

async function setMasterEnabled(enabled, adminEmail = "Admin") {
  const cfg = await getControlConfig();
  if (Boolean(enabled)) {
    const envStatus = envConfig.getShipGlobalConfig(cfg.activeEnvironment);
    if (!envStatus.configured) {
      const err = new Error(
        `Cannot enable ShipGlobal master switch in ${String(cfg.activeEnvironment || "sandbox").toUpperCase()} because required credentials are missing (${(envStatus.missing || []).join(", ")}).`
      );
      err.httpStatus = 400;
      err.errorCode = "SHIPGLOBAL_CREDENTIALS_MISSING";
      err.missing = envStatus.missing;
      throw err;
    }
  }
  cfg.masterEnabled = Boolean(enabled);
  cfg.updatedAt = new Date().toISOString();
  cfg.updatedBy = adminEmail;
  const saved = await persistControlConfig(cfg);
  await writeAuditEvent("SHIPGLOBAL_SET_MASTER_SWITCH", "master", { masterEnabled: cfg.masterEnabled }, adminEmail);
  return saved;
}

async function setApiSwitch(apiKey, enabled, adminEmail = "Admin") {
  if (!API_KEYS.includes(apiKey)) {
    const err = new Error(`Unknown ShipGlobal API "${apiKey}". Valid keys: ${API_KEYS.join(", ")}`);
    err.httpStatus = 400;
    throw err;
  }
  const cfg = await getControlConfig();
  if (Boolean(enabled)) {
    const envStatus = envConfig.getShipGlobalConfig(cfg.activeEnvironment);
    if (!envStatus.configured) {
      const err = new Error(
        `Cannot enable ${API_LABELS[apiKey] || apiKey} in ${String(cfg.activeEnvironment || "sandbox").toUpperCase()} because required credentials are missing (${(envStatus.missing || []).join(", ")}).`
      );
      err.httpStatus = 400;
      err.errorCode = "SHIPGLOBAL_CREDENTIALS_MISSING";
      err.missing = envStatus.missing;
      throw err;
    }
  }
  const now = new Date().toISOString();
  cfg.apiSwitches[apiKey] = {
    enabled: Boolean(enabled),
    updatedAt: now,
    updatedBy: adminEmail
  };
  cfg.updatedAt = now;
  cfg.updatedBy = adminEmail;
  const saved = await persistControlConfig(cfg);
  await writeAuditEvent("SHIPGLOBAL_TOGGLE_API_SWITCH", apiKey, { apiKey, enabled: Boolean(enabled) }, adminEmail);
  return saved;
}

async function updatePackagingRules(updates = {}, adminEmail = "Admin") {
  const cfg = await getControlConfig();
  const current = cfg.packagingRules;
  const validRuleModes = new Set(["THRESHOLD_5KG", "ALWAYS_MAX", "DEAD_WEIGHT_ONLY"]);
  const validMulti = new Set(["COMBINED_BOX", "SUM_CHARGEABLE"]);
  const validFallback = new Set(["BLOCK_QUOTE_PENDING", "ADMIN_FALLBACK"]);
  const validDomestic = new Set(["EXISTING_WORKFLOW", "USE_IN_COUNTRY_RATE"]);

  const numPos = (v, fb) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fb;
  };
  const numNonNeg = (v, fb) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fb;
  };

  const nextRules = {
    ...current,
    defaultLengthCm: numPos(updates.defaultLengthCm, current.defaultLengthCm),
    defaultBreadthCm: numPos(updates.defaultBreadthCm, current.defaultBreadthCm),
    defaultHeightCm: numPos(updates.defaultHeightCm, current.defaultHeightCm),
    volumetricDivisor: Math.max(100, numPos(updates.volumetricDivisor, current.volumetricDivisor)),
    volumetricThresholdKg: numPos(updates.volumetricThresholdKg, current.volumetricThresholdKg),
    volumetricRuleMode: validRuleModes.has(updates.volumetricRuleMode) ? updates.volumetricRuleMode : current.volumetricRuleMode,
    packagingType: typeof updates.packagingType === "string" && updates.packagingType.trim()
      ? updates.packagingType.trim().slice(0, 140)
      : current.packagingType,
    multiItemStrategy: validMulti.has(updates.multiItemStrategy) ? updates.multiItemStrategy : current.multiItemStrategy,
    requireExplicitProductDimensions:
      updates.requireExplicitProductDimensions !== undefined
        ? Boolean(updates.requireExplicitProductDimensions)
        : current.requireExplicitProductDimensions,
    fallbackUnconfiguredCountryMode: validFallback.has(updates.fallbackUnconfiguredCountryMode)
      ? updates.fallbackUnconfiguredCountryMode
      : current.fallbackUnconfiguredCountryMode,
    fallbackUnconfiguredCountryRateINR: numNonNeg(
      updates.fallbackUnconfiguredCountryRateINR,
      current.fallbackUnconfiguredCountryRateINR
    ),
    domesticRuleMode: validDomestic.has(updates.domesticRuleMode) ? updates.domesticRuleMode : current.domesticRuleMode,
    checkoutDeliveryLabel:
      typeof updates.checkoutDeliveryLabel === "string" && updates.checkoutDeliveryLabel.trim()
        ? updates.checkoutDeliveryLabel.trim().slice(0, 40)
        : current.checkoutDeliveryLabel,
    checkoutDeliverySubLabel:
      typeof updates.checkoutDeliverySubLabel === "string" && updates.checkoutDeliverySubLabel.trim()
        ? updates.checkoutDeliverySubLabel.trim().slice(0, 60)
        : current.checkoutDeliverySubLabel,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };

  cfg.packagingRules = nextRules;
  cfg.updatedAt = nextRules.updatedAt;
  cfg.updatedBy = adminEmail;
  const saved = await persistControlConfig(cfg);
  await writeAuditEvent("SHIPGLOBAL_UPDATE_PACKAGING_RULES", "packagingRules", nextRules, adminEmail);
  return saved;
}

function getEffectiveApiAvailability(apiKey, environment) {
  const cfg = memoryControlConfig;
  const targetEnv = environment === "production" || environment === "sandbox" ? environment : getActiveEnvironmentSync();
  const envStatus = envConfig.getShipGlobalConfig(targetEnv);
  const switchEnabled = cfg.apiSwitches?.[apiKey]?.enabled !== false;
  const masterEnabled = cfg.masterEnabled !== false;
  const credentialsConfigured = Boolean(envStatus.configured);
  const effectivelyAvailable = Boolean(masterEnabled && switchEnabled && credentialsConfigured);

  let blockReason = null;
  let blockCode = null;
  if (!masterEnabled) {
    blockCode = "SHIPGLOBAL_MASTER_DISABLED";
    blockReason = "ShipGlobal Master Switch is disabled by Admin.";
  } else if (!switchEnabled) {
    blockCode = "SHIPGLOBAL_API_DISABLED";
    blockReason = `ShipGlobal ${API_LABELS[apiKey] || apiKey} is disabled by Admin.`;
  } else if (!credentialsConfigured) {
    blockCode = "SHIPGLOBAL_NOT_CONFIGURED";
    blockReason = `ShipGlobal ${targetEnv} credentials are missing (${(envStatus.missing || []).join(", ")}).`;
  }

  return {
    apiKey,
    label: API_LABELS[apiKey] || apiKey,
    environment: targetEnv,
    masterEnabled,
    switchEnabled,
    credentialsConfigured,
    effectivelyAvailable,
    blockCode,
    blockReason,
    missingVars: envStatus.missing || []
  };
}

async function assertApiAllowed(apiKey, environment) {
  await getControlConfig();
  const avail = getEffectiveApiAvailability(apiKey, environment);
  if (!avail.effectivelyAvailable) {
    await recordApiOperationLog({
      environment: avail.environment,
      operation: apiKey,
      status: "BLOCKED",
      httpStatus: avail.blockCode === "SHIPGLOBAL_NOT_CONFIGURED" ? 503 : 403,
      errorCode: avail.blockCode,
      errorMessage: avail.blockReason
    }).catch(() => {});
    const err = new Error(avail.blockReason);
    err.httpStatus = avail.blockCode === "SHIPGLOBAL_NOT_CONFIGURED" ? 503 : 403;
    err.errorCode = avail.blockCode;
    throw err;
  }
  return avail;
}

async function recordApiOperationLog({
  environment = "sandbox",
  operation,
  orderNumber = null,
  status = "SUCCESS", // SUCCESS | FAILED | BLOCKED
  httpStatus = 200,
  latencyMs = null,
  requestSummary = null,
  responseSummary = null,
  errorCode = null,
  errorMessage = null
} = {}) {
  const envName = environment === "production" ? "production" : "sandbox";
  const now = new Date().toISOString();
  const entry = {
    id: `sglog-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    environment: envName,
    operation: String(operation || "unknown"),
    orderNumber: orderNumber || null,
    status,
    httpStatus: httpStatus != null ? Number(httpStatus) : null,
    latencyMs: latencyMs != null ? Number(latencyMs) : null,
    requestSummary: requestSummary ? JSON.parse(redactLogText(requestSummary)) : null,
    responseSummary: responseSummary ? JSON.parse(redactLogText(responseSummary)) : null,
    errorCode: errorCode || null,
    errorMessage: errorMessage ? redactLogText(errorMessage).slice(0, 500) : null,
    timestamp: now
  };

  memoryApiLogs.unshift(entry);
  if (memoryApiLogs.length > 500) memoryApiLogs = memoryApiLogs.slice(0, 500);

  if (API_KEYS.includes(operation)) {
    const slot = memoryControlConfig.apiHealth[envName]?.[operation];
    if (slot) {
      if (status === "SUCCESS") {
        slot.lastSuccessAt = now;
        slot.lastHttpStatus = entry.httpStatus || 200;
        slot.lastLatencyMs = entry.latencyMs;
        slot.lastError = null;
      } else if (status === "FAILED") {
        slot.lastFailureAt = now;
        slot.lastHttpStatus = entry.httpStatus || 502;
        slot.lastLatencyMs = entry.latencyMs;
        slot.lastError = entry.errorMessage || entry.errorCode || "Failed";
      }
      persistControlConfig(memoryControlConfig).catch(() => {});
    }
  }

  const db = await getDbSafe();
  if (db) {
    await db.collection(API_LOGS_COLLECTION).insertOne(entry).catch(() => {});
  }
  return entry;
}

async function getApiLogs({ environment = "ALL", operation = "ALL", status = "ALL", search = "", limit = 100 } = {}) {
  let rows = [...memoryApiLogs];
  const db = await getDbSafe();
  if (db && rows.length < 50) {
    try {
      const dbRows = await db.collection(API_LOGS_COLLECTION).find({}).sort({ timestamp: -1 }).limit(300).toArray();
      const byId = new Map();
      [...rows, ...dbRows].forEach((r) => {
        if (r && r.id) byId.set(r.id, { ...r, _id: undefined });
      });
      rows = Array.from(byId.values()).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    } catch {}
  }

  const cleanEnv = String(environment || "ALL").toLowerCase();
  const cleanOp = String(operation || "ALL");
  const cleanStatus = String(status || "ALL").toUpperCase();
  const q = String(search || "").trim().toLowerCase();

  return rows
    .filter((r) => {
      if (cleanEnv !== "all" && r.environment !== cleanEnv) return false;
      if (cleanOp !== "ALL" && r.operation !== cleanOp) return false;
      if (cleanStatus !== "ALL" && r.status !== cleanStatus) return false;
      if (q) {
        const hay = `${r.operation} ${r.orderNumber || ""} ${r.errorCode || ""} ${r.errorMessage || ""} ${JSON.stringify(r.requestSummary || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, Math.max(1, Math.min(300, Number(limit) || 100)));
}

function getApiHealthMatrix() {
  const cfg = memoryControlConfig;
  const activeEnv = getActiveEnvironmentSync();
  const matrix = {
    activeEnvironment: activeEnv,
    masterEnabled: cfg.masterEnabled,
    environments: {
      sandbox: {
        environment: "sandbox",
        baseUrl: envConfig.getShipGlobalConfig("sandbox").baseUrl,
        configured: envConfig.getShipGlobalConfig("sandbox").configured,
        usernameMasked: envConfig.maskIdentifier(envConfig.getShipGlobalConfig("sandbox").username),
        missing: envConfig.getShipGlobalConfig("sandbox").missing || [],
        apis: {}
      },
      production: {
        environment: "production",
        baseUrl: envConfig.getShipGlobalConfig("production").baseUrl,
        configured: envConfig.getShipGlobalConfig("production").configured,
        usernameMasked: envConfig.maskIdentifier(envConfig.getShipGlobalConfig("production").username),
        missing: envConfig.getShipGlobalConfig("production").missing || [],
        apis: {}
      }
    },
    apis: {}
  };

  for (const key of API_KEYS) {
    const sw = cfg.apiSwitches[key] || { enabled: true };
    matrix.apis[key] = {
      key,
      label: API_LABELS[key],
      switchEnabled: Boolean(sw.enabled),
      updatedAt: sw.updatedAt,
      updatedBy: sw.updatedBy,
      activeAvailability: getEffectiveApiAvailability(key, activeEnv)
    };
    for (const envName of ["sandbox", "production"]) {
      const av = getEffectiveApiAvailability(key, envName);
      const h = cfg.apiHealth?.[envName]?.[key] || {};
      matrix.environments[envName].apis[key] = {
        ...av,
        lastSuccessAt: h.lastSuccessAt || null,
        lastFailureAt: h.lastFailureAt || null,
        lastHttpStatus: h.lastHttpStatus || null,
        lastError: h.lastError || null,
        lastLatencyMs: h.lastLatencyMs || null
      };
    }
  }
  return matrix;
}

// ============================================================================
// COUNTRY-WISE BUSINESS SHIPPING PRICING TABLE
// ============================================================================

function normalizeCountryRow(raw = {}, adminEmail = "Admin") {
  const code = String(raw.countryCode || raw.isoCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) {
    throw new Error(`Invalid ISO-2 country code "${raw.countryCode}".`);
  }
  if (SANCTIONED_COUNTRIES.has(code) && raw.enabled !== false) {
    throw new Error(`Country ${code} is on the restricted/sanctioned export list and cannot be enabled.`);
  }
  const geo = worldwide195.find((c) => c.code === code) || countriesData.find((c) => c.code === code);
  const countryName = String(raw.countryName || geo?.name || code).trim();
  const rawGroup = String(raw.pricingGroup || "CUSTOM").trim().toUpperCase();
  const pricingGroup = PRICING_GROUPS[rawGroup] ? rawGroup : "CUSTOM";
  const rateNum = Number(raw.ratePerKgINR);
  if (!Number.isFinite(rateNum) || rateNum < 0) {
    throw new Error(`ratePerKgINR for ${code} must be a valid non-negative number.`);
  }
  const minNum = Math.max(0, Number(raw.minimumChargeINR || 0) || 0);
  const handlingNum = Math.max(0, Number(raw.additionalHandlingChargeINR || 0) || 0);
  const validSources = new Set(["Manual", "ShipGlobal API", "Verified research"]);
  const rateSource = validSources.has(raw.rateSource) ? raw.rateSource : "Manual";

  return {
    countryCode: code,
    countryName,
    pricingGroup,
    ratePerKgINR: Number(rateNum.toFixed(2)),
    currency: "INR",
    effectiveDate: String(raw.effectiveDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
    enabled: raw.enabled !== false,
    minimumChargeINR: Number(minNum.toFixed(2)),
    additionalHandlingChargeINR: Number(handlingNum.toFixed(2)),
    rateSource,
    lastVerifiedDate: raw.lastVerifiedDate ? String(raw.lastVerifiedDate).slice(0, 10) : null,
    lastVerifiedApiQuoteINR:
      raw.lastVerifiedApiQuoteINR !== undefined && raw.lastVerifiedApiQuoteINR !== null && raw.lastVerifiedApiQuoteINR !== ""
        ? Number(Number(raw.lastVerifiedApiQuoteINR).toFixed(2))
        : null,
    lastVerifiedApiService: raw.lastVerifiedApiService ? String(raw.lastVerifiedApiService).slice(0, 120) : null,
    referenceNoteINR:
      raw.referenceNoteINR !== undefined && raw.referenceNoteINR !== null && raw.referenceNoteINR !== ""
        ? Number(raw.referenceNoteINR)
        : REFERENCE_HANDWRITTEN_NOTES.countries[code]?.referenceINR ?? null,
    adminNotes: String(raw.adminNotes || "").trim().slice(0, 500),
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };
}

async function ensureCountriesLoaded(forceRefresh = false) {
  if (!forceRefresh && memoryCountriesLoaded) return;
  const db = await getDbSafe();
  if (db) {
    try {
      const docs = await db.collection(COUNTRY_PRICING_COLLECTION).find({}).toArray();
      if (docs.length > 0) {
        const nextMap = new Map();
        for (const d of docs) {
          if (d?.countryCode) {
            const clean = { ...d };
            delete clean._id;
            nextMap.set(String(d.countryCode).toUpperCase(), clean);
          }
        }
        memoryCountryPricing = nextMap;
      } else {
        const seed = buildInitialSeedCountries();
        for (const row of seed) {
          await db.collection(COUNTRY_PRICING_COLLECTION).updateOne(
            { countryCode: row.countryCode },
            { $set: row },
            { upsert: true }
          );
        }
        memoryCountryPricing = new Map(seed.map((s) => [s.countryCode, s]));
      }
    } catch {
      // keep seeded map
    }
  }
  memoryCountriesLoaded = true;
}

async function listCountryPricing({ search = "", group = "ALL", enabled = "ALL" } = {}) {
  await ensureCountriesLoaded();
  const q = String(search || "").trim().toLowerCase();
  const g = String(group || "ALL").toUpperCase();
  const e = String(enabled || "ALL").toUpperCase();

  return Array.from(memoryCountryPricing.values())
    .filter((row) => {
      if (g !== "ALL" && row.pricingGroup !== g) return false;
      if (e === "ENABLED" && !row.enabled) return false;
      if (e === "DISABLED" && row.enabled) return false;
      if (q) {
        const hay = `${row.countryCode} ${row.countryName} ${row.pricingGroup} ${row.adminNotes || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.countryName.localeCompare(b.countryName));
}

async function getCountryPricing(countryCode) {
  await ensureCountriesLoaded();
  const code = String(countryCode || "").trim().toUpperCase();
  return memoryCountryPricing.get(code) || null;
}

async function upsertCountryPricing(payload, adminEmail = "Admin") {
  await ensureCountriesLoaded();
  const existing = memoryCountryPricing.get(String(payload.countryCode || "").trim().toUpperCase()) || {};
  const normalized = normalizeCountryRow({ ...existing, ...payload }, adminEmail);
  memoryCountryPricing.set(normalized.countryCode, normalized);
  const db = await getDbSafe();
  if (db) {
    await db.collection(COUNTRY_PRICING_COLLECTION).updateOne(
      { countryCode: normalized.countryCode },
      { $set: normalized },
      { upsert: true }
    );
  }
  await writeAuditEvent("SHIPGLOBAL_UPSERT_COUNTRY_RATE", normalized.countryCode, normalized, adminEmail);
  return normalized;
}

async function deleteCountryPricing(countryCode, adminEmail = "Admin") {
  await ensureCountriesLoaded();
  const code = String(countryCode || "").trim().toUpperCase();
  if (!memoryCountryPricing.has(code)) {
    throw new Error(`Country pricing entry "${code}" not found.`);
  }
  memoryCountryPricing.delete(code);
  const db = await getDbSafe();
  if (db) {
    await db.collection(COUNTRY_PRICING_COLLECTION).deleteOne({ countryCode: code });
  }
  await writeAuditEvent("SHIPGLOBAL_DELETE_COUNTRY_RATE", code, { countryCode: code }, adminEmail);
  return { success: true, countryCode: code };
}

async function bulkUpdateCountryPricing({ countryCodes = [], pricingGroup, ratePerKgINR, enabled, adminEmail = "Admin" } = {}) {
  await ensureCountriesLoaded();
  const updated = [];
  for (const rawCode of countryCodes) {
    const code = String(rawCode || "").trim().toUpperCase();
    const existing = memoryCountryPricing.get(code);
    const geo = worldwide195.find((c) => c.code === code);
    const base = existing || { countryCode: code, countryName: geo?.name || code, ratePerKgINR: 0 };
    const patch = {
      ...base,
      ...(pricingGroup ? { pricingGroup } : {}),
      ...(ratePerKgINR !== undefined && ratePerKgINR !== "" ? { ratePerKgINR: Number(ratePerKgINR) } : {}),
      ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {})
    };
    const saved = await upsertCountryPricing(patch, adminEmail);
    updated.push(saved);
  }
  await writeAuditEvent("SHIPGLOBAL_BULK_COUNTRY_RATE_UPDATE", `${updated.length}_countries`, { countryCodes, pricingGroup, ratePerKgINR, enabled }, adminEmail);
  return updated;
}

async function exportCountryPricingCsv() {
  const rows = await listCountryPricing();
  const headers = [
    "countryCode",
    "countryName",
    "pricingGroup",
    "ratePerKgINR",
    "currency",
    "effectiveDate",
    "enabled",
    "minimumChargeINR",
    "additionalHandlingChargeINR",
    "rateSource",
    "lastVerifiedDate",
    "lastVerifiedApiQuoteINR",
    "adminNotes"
  ];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))
  ].join("\n");
}

async function importCountryPricingCsv(csvText, adminEmail = "Admin") {
  const lines = String(csvText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error("CSV must include a header row and at least one country row.");
  const parseCsvRow = (line) => {
    const cols = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = !inQ;
        }
      } else if (ch === "," && !inQ) {
        cols.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    return cols;
  };

  const headers = parseCsvRow(lines[0]).map((h) => h.trim());
  const imported = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvRow(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? "";
    });
    if (!obj.countryCode) continue;
    obj.enabled = String(obj.enabled).toLowerCase() !== "false";
    const row = await upsertCountryPricing(obj, adminEmail);
    imported.push(row);
  }
  return imported;
}

// ============================================================================
// PRODUCT WEIGHT CLASSIFICATION MANAGER
// ============================================================================

function classifyWeightGroup(weightKg) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return null;
  if (w <= 2) return "GROUP_A";
  if (w <= 5) return "GROUP_B";
  return "GROUP_C";
}

function doesWeightMatchGroup(weightKg, groupId) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return false;
  if (groupId === "GROUP_A") return w > 0 && w <= 2;
  if (groupId === "GROUP_B") return w > 2 && w <= 5;
  if (groupId === "GROUP_C") return w > 5;
  return false;
}

function extractUnitShippingAudit(prod = {}) {
  const sc = prod.shippingConfig && typeof prod.shippingConfig === "object" ? prod.shippingConfig : {};
  const rawPacked = Number(sc.packedWeight ?? sc.packedWeightKg ?? prod.packageWeightKg ?? prod.weightKg ?? 0);
  const rawActual = Number(sc.actualWeight ?? sc.actualWeightKg ?? 0);
  const weightUnit = sc.weightUnit || "kg";
  const toKg = (val) => {
    if (!Number.isFinite(val) || val <= 0) return 0;
    if (weightUnit === "g") return val / 1000;
    if (weightUnit === "lb") return val * 0.45359237;
    return val;
  };
  let packedWeightKg = toKg(rawPacked);
  let actualWeightKg = toKg(rawActual);
  if (packedWeightKg <= 0 && actualWeightKg > 0) packedWeightKg = actualWeightKg;
  if (actualWeightKg <= 0 && packedWeightKg > 0) actualWeightKg = packedWeightKg;

  const dimUnit = sc.dimensionUnit === "in" ? "in" : "cm";
  const mul = dimUnit === "in" ? 2.54 : 1;
  const lengthCm = Number(sc.length ?? sc.lengthCm ?? prod.lengthCm ?? 0) * mul;
  const breadthCm = Number(sc.width ?? sc.breadthCm ?? sc.widthCm ?? prod.widthCm ?? 0) * mul;
  const heightCm = Number(sc.height ?? sc.heightCm ?? prod.heightCm ?? 0) * mul;

  const hasWeight = packedWeightKg > 0;
  const hasDimensions = lengthCm > 0 && breadthCm > 0 && heightCm > 0;
  const inferredGroup = hasWeight ? classifyWeightGroup(packedWeightKg) : null;
  const explicitGroup = prod.weightGroup && WEIGHT_GROUPS[prod.weightGroup] ? prod.weightGroup : null;
  const weightGroup = explicitGroup || inferredGroup || null;
  const groupMatchesWeight = hasWeight && weightGroup ? doesWeightMatchGroup(packedWeightKg, weightGroup) : true;

  const warnings = [];
  if (!hasWeight) warnings.push("Missing packed weight");
  if (!hasDimensions) warnings.push("Missing package dimensions (L×B×H)");
  if (hasWeight && explicitGroup && !groupMatchesWeight) {
    warnings.push(`Assigned to ${WEIGHT_GROUPS[explicitGroup].shortLabel} but packed weight is ${packedWeightKg} kg`);
  }

  const divisor = Number(sc.volumetricDivisor || memoryControlConfig.packagingRules?.volumetricDivisor || 5000);
  const volumetricWeightKg = hasDimensions ? Number(((lengthCm * breadthCm * heightCm) / divisor).toFixed(3)) : 0;

  return {
    productId: prod.id,
    title: prod.title || prod.productName || prod.id,
    sku: prod.sku || "",
    category: prod.categoryName || prod.category || "General",
    categorySlug: prod.category || "",
    status: prod.status || "ACTIVE",
    actualWeightKg: hasWeight ? Number(actualWeightKg.toFixed(3)) : null,
    packedWeightKg: hasWeight ? Number(packedWeightKg.toFixed(3)) : null,
    lengthCm: hasDimensions ? Number(lengthCm.toFixed(2)) : null,
    breadthCm: hasDimensions ? Number(breadthCm.toFixed(2)) : null,
    heightCm: hasDimensions ? Number(heightCm.toFixed(2)) : null,
    volumetricWeightKg: hasDimensions ? volumetricWeightKg : null,
    hasWeight,
    hasDimensions,
    isMetadataComplete: hasWeight && hasDimensions,
    weightGroup,
    weightGroupLabel: weightGroup ? WEIGHT_GROUPS[weightGroup].name : "Unassigned",
    groupMatchesWeight,
    warnings
  };
}

async function listProductsWithShippingAudit({ search = "", category = "ALL", group = "ALL", incompleteOnly = false } = {}) {
  let products = store.getProducts(true);
  if (process.env.NODE_ENV !== "test" && mongoService.isConfigured()) {
    try {
      const mongoProds = await mongoService.getAllProducts({ includeDeleted: false });
      if (Array.isArray(mongoProds) && mongoProds.length > 0) {
        const byId = new Map(products.map((p) => [p.id, p]));
        for (const mp of mongoProds) {
          if (mp?.id) byId.set(mp.id, { ...(byId.get(mp.id) || {}), ...mp });
        }
        products = Array.from(byId.values());
      }
    } catch {}
  }

  const q = String(search || "").trim().toLowerCase();
  const cat = String(category || "ALL").trim().toLowerCase();
  const grp = String(group || "ALL").trim().toUpperCase();

  const audited = products
    .filter((p) => p && !p.isDeleted && p.status !== "ARCHIVED")
    .map(extractUnitShippingAudit);

  const summary = {
    totalProducts: audited.length,
    groupA: audited.filter((p) => p.weightGroup === "GROUP_A").length,
    groupB: audited.filter((p) => p.weightGroup === "GROUP_B").length,
    groupC: audited.filter((p) => p.weightGroup === "GROUP_C").length,
    unassigned: audited.filter((p) => !p.weightGroup).length,
    incompleteMetadata: audited.filter((p) => !p.isMetadataComplete).length,
    missingWeight: audited.filter((p) => !p.hasWeight).length,
    missingDimensions: audited.filter((p) => !p.hasDimensions).length
  };

  const filtered = audited.filter((item) => {
    if (cat !== "all" && item.categorySlug.toLowerCase() !== cat && item.category.toLowerCase() !== cat) return false;
    if (grp === "UNASSIGNED" && item.weightGroup) return false;
    if (grp !== "ALL" && grp !== "UNASSIGNED" && item.weightGroup !== grp) return false;
    if (incompleteOnly && item.isMetadataComplete) return false;
    if (q) {
      const hay = `${item.title} ${item.sku} ${item.productId} ${item.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return { summary, products: filtered };
}

async function assignProductsToWeightGroup({ productIds = [], weightGroup, adminEmail = "Admin" } = {}) {
  const cleanGroup = weightGroup === null || weightGroup === "" || weightGroup === "UNASSIGNED" ? null : String(weightGroup).trim().toUpperCase();
  if (cleanGroup !== null && !WEIGHT_GROUPS[cleanGroup]) {
    throw new Error(`Invalid weight group "${weightGroup}". Expected GROUP_A, GROUP_B, GROUP_C, or UNASSIGNED.`);
  }
  if (!Array.isArray(productIds) || productIds.length === 0) {
    throw new Error("Select at least one product to assign.");
  }

  const assigned = [];
  const rejected = [];
  const warnings = [];
  const now = new Date().toISOString();
  const db = await getDbSafe();

  for (const pid of productIds) {
    const prod = store.getProductById(pid, true);
    if (!prod) {
      rejected.push({ productId: pid, reason: "Product not found." });
      continue;
    }
    const audit = extractUnitShippingAudit(prod);
    if (cleanGroup && audit.hasWeight && !doesWeightMatchGroup(audit.packedWeightKg, cleanGroup)) {
      rejected.push({
        productId: pid,
        title: audit.title,
        reason: `Packed weight (${audit.packedWeightKg} kg) falls outside ${WEIGHT_GROUPS[cleanGroup].name}. Edit weight in Product Shipping Config first.`
      });
      continue;
    }

    const updates = {
      weightGroup: cleanGroup,
      weightGroupUpdatedAt: now,
      weightGroupUpdatedBy: adminEmail,
      updatedAt: now,
      updatedBy: adminEmail
    };
    store.updateProduct(prod.id, updates);
    if (db) {
      await db.collection(PRODUCTS_COLLECTION).updateOne({ id: prod.id }, { $set: updates }).catch(() => {});
    }
    if (cleanGroup && (!audit.hasWeight || !audit.hasDimensions)) {
      warnings.push({
        productId: prod.id,
        title: audit.title,
        warning: !audit.hasWeight
          ? "Assigned to group, but packed weight is missing. Configure weight before international checkout calculation."
          : "Assigned to group, but package dimensions (L×B×H) are missing."
      });
    }
    assigned.push({ productId: prod.id, title: audit.title, weightGroup: cleanGroup });
  }

  if (db && assigned.length > 0) {
    mongoService.invalidateMongoCache();
  }
  await writeAuditEvent(
    "SHIPGLOBAL_ASSIGN_WEIGHT_GROUP",
    cleanGroup || "UNASSIGNED",
    { count: assigned.length, rejectedCount: rejected.length, productIds: assigned.map((a) => a.productId) },
    adminEmail
  );

  return { success: true, weightGroup: cleanGroup, assigned, rejected, warnings };
}

async function exportProductClassificationCsv() {
  const { products } = await listProductsWithShippingAudit();
  const headers = [
    "productId",
    "sku",
    "title",
    "category",
    "weightGroup",
    "weightGroupLabel",
    "actualWeightKg",
    "packedWeightKg",
    "lengthCm",
    "breadthCm",
    "heightCm",
    "volumetricWeightKg",
    "isMetadataComplete",
    "warnings"
  ];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [
    headers.join(","),
    ...products.map((p) =>
      headers
        .map((h) => (h === "warnings" ? esc((p.warnings || []).join("; ")) : esc(p[h])))
        .join(",")
    )
  ].join("\n");
}

// ============================================================================
// PACKAGE DIMENSIONS, VOLUMETRIC WEIGHT & BUSINESS PRICING ENGINE
// ============================================================================

function computeCombinedPackageMetrics(items = [], packagingRulesInput = null, overrideDimensions = null) {
  const rules = packagingRulesInput || memoryControlConfig.packagingRules || buildDefaultControlConfig().packagingRules;
  const divisor = Math.max(100, Number(rules.volumetricDivisor || 5000));
  const thresholdKg = Number(rules.volumetricThresholdKg ?? 5);
  const ruleMode = rules.volumetricRuleMode || "THRESHOLD_5KG";

  let totalActualWeightKg = 0;
  let totalPackedWeightKg = 0;
  let maxLen = 0;
  let maxBrd = 0;
  let sumHeight = 0;
  let totalItemCount = 0;
  const incompleteProducts = [];
  const missingDimensionProducts = [];
  const weightGroups = new Set();
  const itemBreakdown = [];

  for (const rawItem of items || []) {
    if (!rawItem || (!rawItem.productId && !rawItem.id)) continue;
    const pid = rawItem.productId || rawItem.id;
    const prod = store.getProductById(pid, true) || {};
    const qty = Math.max(1, parseInt(rawItem.quantity, 10) || 1);
    const audit = extractUnitShippingAudit(prod);

    // Allow explicit admin-preview weight override (only via preview tool, never untrusted checkout input)
    const unitPackedKg =
      rawItem._previewPackedWeightKg !== undefined && Number(rawItem._previewPackedWeightKg) > 0
        ? Number(rawItem._previewPackedWeightKg)
        : audit.packedWeightKg;
    const unitActualKg =
      rawItem._previewActualWeightKg !== undefined && Number(rawItem._previewActualWeightKg) > 0
        ? Number(rawItem._previewActualWeightKg)
        : audit.actualWeightKg || unitPackedKg;

    if (!unitPackedKg || unitPackedKg <= 0) {
      incompleteProducts.push({
        productId: pid,
        title: audit.title || pid,
        sku: audit.sku || "",
        reason: "Missing product packed weight"
      });
    } else {
      totalActualWeightKg += unitActualKg * qty;
      totalPackedWeightKg += unitPackedKg * qty;
    }

    const effGroup = rawItem._previewWeightGroup || audit.weightGroup || (unitPackedKg ? classifyWeightGroup(unitPackedKg) : null);
    if (effGroup) weightGroups.add(effGroup);

    let uLen = audit.lengthCm;
    let uBrd = audit.breadthCm;
    let uHgt = audit.heightCm;
    if (!uLen || !uBrd || !uHgt) {
      missingDimensionProducts.push({
        productId: pid,
        title: audit.title || pid,
        sku: audit.sku || "",
        reason: "Missing package dimensions (L×B×H)"
      });
      uLen = Number(rules.defaultLengthCm || 35);
      uBrd = Number(rules.defaultBreadthCm || 30);
      uHgt = Number(rules.defaultHeightCm || 5);
    }

    maxLen = Math.max(maxLen, uLen);
    maxBrd = Math.max(maxBrd, uBrd);
    sumHeight += uHgt * qty;
    totalItemCount += qty;

    itemBreakdown.push({
      productId: pid,
      title: audit.title || pid,
      sku: audit.sku || "",
      quantity: qty,
      unitPackedWeightKg: unitPackedKg || null,
      unitActualWeightKg: unitActualKg || null,
      weightGroup: effGroup,
      hasExplicitDimensions: audit.hasDimensions,
      unitDimensionsCm: { length: uLen, breadth: uBrd, height: uHgt }
    });
  }

  let lengthCm = overrideDimensions?.lengthCm > 0 ? Number(overrideDimensions.lengthCm) : maxLen || Number(rules.defaultLengthCm || 35);
  let breadthCm = overrideDimensions?.breadthCm > 0 ? Number(overrideDimensions.breadthCm) : maxBrd || Number(rules.defaultBreadthCm || 30);
  let heightCm = overrideDimensions?.heightCm > 0 ? Number(overrideDimensions.heightCm) : sumHeight || Number(rules.defaultHeightCm || 5);

  lengthCm = Number(lengthCm.toFixed(2));
  breadthCm = Number(breadthCm.toFixed(2));
  heightCm = Number(heightCm.toFixed(2));

  const volumetricWeightKg = Number(((lengthCm * breadthCm * heightCm) / divisor).toFixed(3));
  const deadWeightKg = Number(totalPackedWeightKg.toFixed(3));

  let billableWeightKg = deadWeightKg;
  let weightRuleApplied = "DEAD_WEIGHT";
  if (ruleMode === "THRESHOLD_5KG") {
    if (volumetricWeightKg > thresholdKg) {
      billableWeightKg = Math.max(deadWeightKg, volumetricWeightKg);
      weightRuleApplied =
        billableWeightKg === volumetricWeightKg && volumetricWeightKg > deadWeightKg
          ? "VOLUMETRIC_EXCEEDS_5KG_HIGHER_APPLIED"
          : "DEAD_WEIGHT_EXCEEDS_VOLUMETRIC_ABOVE_5KG";
    } else {
      billableWeightKg = deadWeightKg;
      weightRuleApplied = "DEAD_WEIGHT_UP_TO_5KG_THRESHOLD";
    }
  } else if (ruleMode === "ALWAYS_MAX") {
    billableWeightKg = Math.max(deadWeightKg, volumetricWeightKg);
    weightRuleApplied =
      volumetricWeightKg > deadWeightKg ? "VOLUMETRIC_HIGHER_APPLIED" : "DEAD_WEIGHT_HIGHER_APPLIED";
  } else if (ruleMode === "DEAD_WEIGHT_ONLY") {
    billableWeightKg = deadWeightKg;
    weightRuleApplied = "DEAD_WEIGHT_ONLY";
  }

  billableWeightKg = Number(billableWeightKg.toFixed(3));

  return {
    itemCount: totalItemCount,
    actualWeightKg: Number(totalActualWeightKg.toFixed(3)),
    packedWeightKg: deadWeightKg,
    dimensionsCm: { length: lengthCm, breadth: breadthCm, height: heightCm },
    volumetricDivisor: divisor,
    volumetricThresholdKg: thresholdKg,
    volumetricRuleMode: ruleMode,
    volumetricWeightKg,
    billableWeightKg,
    weightRuleApplied,
    packagingType: rules.packagingType || "Standard Export Corrugated Medical Box",
    weightGroups: Array.from(weightGroups),
    incompleteProducts,
    missingDimensionProducts,
    dimensionsFallbackUsed: missingDimensionProducts.length > 0 && !overrideDimensions,
    itemBreakdown
  };
}

async function calculateBusinessShipping({
  items = [],
  countryCode = "IN",
  postcode = "",
  currency = "INR",
  overrideDimensions = null,
  requirePostcode = false
} = {}) {
  await getControlConfig();
  await ensureCountriesLoaded();

  const cleanCountry = String(countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cleanCountry)) {
    return {
      success: false,
      blocked: true,
      quotePending: true,
      errorCode: "INVALID_COUNTRY_CODE",
      message: "Please select a valid 2-letter destination country."
    };
  }

  if (SANCTIONED_COUNTRIES.has(cleanCountry)) {
    return {
      success: false,
      blocked: true,
      quotePending: false,
      errorCode: "SANCTIONED_DESTINATION",
      message: `Shipping is unavailable to restricted destination ${cleanCountry}.`
    };
  }

  const rules = memoryControlConfig.packagingRules;
  const metrics = computeCombinedPackageMetrics(items, rules, overrideDimensions);
  const shippingType = cleanCountry === "IN" ? "DOMESTIC" : "INTERNATIONAL";

  // Domestic India uses existing domestic workflow unless Admin explicitly sets USE_IN_COUNTRY_RATE
  if (shippingType === "DOMESTIC" && rules.domesticRuleMode !== "USE_IN_COUNTRY_RATE") {
    return {
      success: true,
      blocked: false,
      quotePending: false,
      useExistingDomesticWorkflow: true,
      shippingType: "DOMESTIC",
      countryCode: cleanCountry,
      countryName: "India",
      pricingGroup: "DOMESTIC_WORKFLOW",
      ratePerKgINR: 0,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      shippingINR: 0,
      displayCurrency: String(currency || "INR").toUpperCase(),
      shippingDisplayAmount: 0,
      exchangeRateUsed: currencyService.getRateForCurrency(currency || "INR"),
      metrics,
      deliveryLabel: rules.checkoutDeliveryLabel || "FREE",
      deliverySubLabel: "Domestic Standard Workflow",
      calculatedAt: new Date().toISOString()
    };
  }

  if (requirePostcode && !String(postcode || "").trim()) {
    return {
      success: false,
      blocked: true,
      quotePending: true,
      errorCode: "MISSING_POSTCODE",
      message: "Destination postcode / ZIP is required to validate shipping availability.",
      shippingType,
      countryCode: cleanCountry,
      metrics
    };
  }

  // Country pricing lookup (never silently default to ₹1,000!)
  const countryRow = memoryCountryPricing.get(cleanCountry);
  let rateSourceUsed = countryRow?.rateSource || null;
  let effectiveRow = countryRow && countryRow.enabled ? countryRow : null;

  if (!effectiveRow) {
    if (
      rules.fallbackUnconfiguredCountryMode === "ADMIN_FALLBACK" &&
      Number(rules.fallbackUnconfiguredCountryRateINR) > 0
    ) {
      effectiveRow = {
        countryCode: cleanCountry,
        countryName: worldwide195.find((c) => c.code === cleanCountry)?.name || cleanCountry,
        pricingGroup: "CUSTOM",
        ratePerKgINR: Number(rules.fallbackUnconfiguredCountryRateINR),
        minimumChargeINR: 0,
        additionalHandlingChargeINR: 0,
        rateSource: "Admin Fallback"
      };
      rateSourceUsed = "Admin Fallback";
    } else {
      const geoName = worldwide195.find((c) => c.code === cleanCountry)?.name || cleanCountry;
      return {
        success: false,
        blocked: true,
        quotePending: true,
        errorCode: "COUNTRY_PRICING_UNCONFIGURED",
        message: `International delivery quote for ${geoName} (${cleanCountry}) is pending verification. Please contact DR.MEDEX support or choose another destination.`,
        shippingType,
        countryCode: cleanCountry,
        countryName: geoName,
        metrics
      };
    }
  }

  // Product completeness enforcement (never silently assume 1 kg when packed weight is missing!)
  if (metrics.incompleteProducts.length > 0) {
    return {
      success: false,
      blocked: true,
      quotePending: true,
      errorCode: "MISSING_PRODUCT_WEIGHT",
      message: `Shipping calculation requires verified packed weight for: ${metrics.incompleteProducts.map((p) => p.title).join(", ")}. Delivery quote is pending Admin configuration.`,
      shippingType,
      countryCode: cleanCountry,
      countryName: effectiveRow.countryName,
      incompleteProducts: metrics.incompleteProducts,
      metrics
    };
  }

  if (rules.requireExplicitProductDimensions && metrics.missingDimensionProducts.length > 0) {
    return {
      success: false,
      blocked: true,
      quotePending: true,
      errorCode: "MISSING_PRODUCT_DIMENSIONS",
      message: `Package dimensions are incomplete for: ${metrics.missingDimensionProducts.map((p) => p.title).join(", ")}.`,
      shippingType,
      countryCode: cleanCountry,
      countryName: effectiveRow.countryName,
      incompleteProducts: metrics.missingDimensionProducts,
      metrics
    };
  }

  const ratePerKgINR = Number(effectiveRow.ratePerKgINR || 0);
  const weightCostINR = Number((ratePerKgINR * metrics.billableWeightKg).toFixed(2));
  const minChargeINR = Number(effectiveRow.minimumChargeINR || 0);
  const handlingINR = Number(effectiveRow.additionalHandlingChargeINR || 0);
  const baseShippingINR = Math.max(weightCostINR, minChargeINR);
  const finalShippingINR = Number((baseShippingINR + handlingINR).toFixed(2));

  const targetCurrency = String(currency || "INR").toUpperCase();
  const convertedDisplay = currencyService.convertPrice(finalShippingINR, targetCurrency);
  const exchangeRateUsed = currencyService.getRateForCurrency(targetCurrency);

  return {
    success: true,
    blocked: false,
    quotePending: false,
    useExistingDomesticWorkflow: false,
    shippingType,
    countryCode: cleanCountry,
    countryName: effectiveRow.countryName,
    pricingGroup: effectiveRow.pricingGroup,
    rateSource: rateSourceUsed,
    ratePerKgINR,
    weightCostINR,
    minimumChargeINR: minChargeINR,
    additionalHandlingChargeINR: handlingINR,
    shippingINR: finalShippingINR,
    displayCurrency: targetCurrency,
    shippingDisplayAmount: convertedDisplay !== null ? convertedDisplay : finalShippingINR,
    exchangeRateUsed,
    metrics,
    deliveryLabel: rules.checkoutDeliveryLabel || "FREE",
    deliverySubLabel: rules.checkoutDeliverySubLabel || "Shipping Included",
    calculatedAt: new Date().toISOString()
  };
}

async function previewShippingCalculation({
  countryCode,
  productId,
  weightGroup,
  packedWeightKg,
  quantity = 1,
  lengthCm,
  breadthCm,
  heightCm,
  currency = "INR"
} = {}) {
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  let syntheticWeight = Number(packedWeightKg || 0);
  if ((!syntheticWeight || syntheticWeight <= 0) && weightGroup && !productId) {
    if (weightGroup === "GROUP_A") syntheticWeight = 2;
    else if (weightGroup === "GROUP_B") syntheticWeight = 5;
    else if (weightGroup === "GROUP_C") syntheticWeight = 6;
  }
  const items = [
    {
      productId: productId || "__preview__",
      quantity: qty,
      ...(syntheticWeight > 0 ? { _previewPackedWeightKg: syntheticWeight, _previewActualWeightKg: syntheticWeight } : {}),
      ...(weightGroup ? { _previewWeightGroup: weightGroup } : {})
    }
  ];
  const overrideDims =
    Number(lengthCm) > 0 && Number(breadthCm) > 0 && Number(heightCm) > 0
      ? { lengthCm: Number(lengthCm), breadthCm: Number(breadthCm), heightCm: Number(heightCm) }
      : null;

  return calculateBusinessShipping({
    items,
    countryCode,
    currency,
    overrideDimensions: overrideDims
  });
}

function resetInMemoryStateForTests() {
  memoryControlConfig = buildDefaultControlConfig();
  memoryConfigLoaded = true;
  memoryCountryPricing = new Map(buildInitialSeedCountries().map((c) => [c.countryCode, c]));
  memoryCountriesLoaded = true;
  memoryApiLogs = [];
}

module.exports = {
  OFFICIAL_RESEARCH_METADATA,
  REFERENCE_HANDWRITTEN_NOTES,
  WEIGHT_GROUPS,
  API_KEYS,
  API_LABELS,
  PRICING_GROUPS,
  getControlConfig,
  getControlConfigSync,
  getActiveEnvironmentSync,
  setActiveEnvironment,
  setMasterEnabled,
  setApiSwitch,
  updatePackagingRules,
  getEffectiveApiAvailability,
  assertApiAllowed,
  recordApiOperationLog,
  getApiLogs,
  getApiHealthMatrix,
  listCountryPricing,
  getCountryPricing,
  upsertCountryPricing,
  deleteCountryPricing,
  bulkUpdateCountryPricing,
  exportCountryPricingCsv,
  importCountryPricingCsv,
  classifyWeightGroup,
  doesWeightMatchGroup,
  extractUnitShippingAudit,
  listProductsWithShippingAudit,
  assignProductsToWeightGroup,
  exportProductClassificationCsv,
  computeCombinedPackageMetrics,
  calculateBusinessShipping,
  previewShippingCalculation,
  resetInMemoryStateForTests
};
