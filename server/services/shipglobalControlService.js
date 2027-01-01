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
const RATE_HISTORY_COLLECTION = "shipglobal_rate_history";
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
    name: "Category A — Up to 2 kg",
    shortLabel: "Up to 2 kg",
    badgeLabel: "Up to 2 kg",
    minExclusiveKg: 0,
    maxInclusiveKg: 2,
    ruleLabel: "Packed weight 0–2 kg (≤ 2 kg)",
    specialDimensionalRule: false
  },
  GROUP_B: {
    id: "GROUP_B",
    code: "GROUP_B",
    name: "Category B — Above 2 kg to 5 kg",
    shortLabel: "2–5 kg",
    badgeLabel: "2–5 kg",
    minExclusiveKg: 2,
    maxInclusiveKg: 5,
    ruleLabel: "Packed weight > 2 kg and ≤ 5 kg",
    specialDimensionalRule: false
  },
  GROUP_C: {
    id: "GROUP_C",
    code: "GROUP_C",
    name: "Category C — Above 5 kg",
    shortLabel: "Above 5 kg",
    badgeLabel: "Above 5 kg",
    minExclusiveKg: 5,
    maxInclusiveKg: null,
    ruleLabel: "Packed weight > 5 kg (uses higher of actual/packed vs volumetric)",
    specialDimensionalRule: true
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

const ROUNDING_RULES = new Set(["NONE", "CEIL_1", "CEIL_10", "CEIL_50", "CEIL_100", "ROUND_1"]);

const RATE_GROUPS = {
  ECONOMY: { id: "ECONOMY", legacyId: "LOW_COST", label: "Economy", defaultRatePerKgINR: 1000, description: "Low-cost international tier (₹1,000/kg baseline)" },
  STANDARD: { id: "STANDARD", legacyId: "MEDIUM_COST", label: "Standard", defaultRatePerKgINR: 1600, description: "Mid-tier international destinations (₹1,600/kg baseline)" },
  PREMIUM: { id: "PREMIUM", legacyId: "HIGH_COST", label: "Premium", defaultRatePerKgINR: 2300, description: "High-cost export lanes (₹2,300/kg baseline)" },
  SPECIAL: { id: "SPECIAL", legacyId: "CUSTOM", label: "Special", defaultRatePerKgINR: null, description: "Individually configured country shipping recovery" }
};

const PRICING_GROUPS = {
  HIGH_COST: { id: "HIGH_COST", rateGroupId: "PREMIUM", label: "Premium (High Cost)", defaultRatePerKgINR: 2300 },
  MEDIUM_COST: { id: "MEDIUM_COST", rateGroupId: "STANDARD", label: "Standard (Medium Cost)", defaultRatePerKgINR: 1600 },
  LOW_COST: { id: "LOW_COST", rateGroupId: "ECONOMY", label: "Economy (Low Cost)", defaultRatePerKgINR: 1000 },
  CUSTOM: { id: "CUSTOM", rateGroupId: "SPECIAL", label: "Special (Custom)", defaultRatePerKgINR: null },
  PREMIUM: { id: "HIGH_COST", rateGroupId: "PREMIUM", label: "Premium (High Cost)", defaultRatePerKgINR: 2300 },
  STANDARD: { id: "MEDIUM_COST", rateGroupId: "STANDARD", label: "Standard (Medium Cost)", defaultRatePerKgINR: 1600 },
  ECONOMY: { id: "LOW_COST", rateGroupId: "ECONOMY", label: "Economy (Low Cost)", defaultRatePerKgINR: 1000 },
  SPECIAL: { id: "CUSTOM", rateGroupId: "SPECIAL", label: "Special (Custom)", defaultRatePerKgINR: null }
};

function toLegacyPricingGroup(rawGroup) {
  const g = String(rawGroup || "CUSTOM").trim().toUpperCase();
  if (g === "PREMIUM" || g === "HIGH_COST") return "HIGH_COST";
  if (g === "STANDARD" || g === "MEDIUM_COST") return "MEDIUM_COST";
  if (g === "ECONOMY" || g === "LOW_COST") return "LOW_COST";
  return "CUSTOM";
}

function toRateGroupId(rawGroup) {
  const g = String(rawGroup || "SPECIAL").trim().toUpperCase();
  if (g === "HIGH_COST" || g === "PREMIUM") return "PREMIUM";
  if (g === "MEDIUM_COST" || g === "STANDARD") return "STANDARD";
  if (g === "LOW_COST" || g === "ECONOMY") return "ECONOMY";
  return "SPECIAL";
}

function buildInitialSeedCountries() {
  const now = "2027-01-01T07:17:50.000Z";
  return [
    {
      countryCode: "US",
      countryName: "United States",
      pricingGroup: "HIGH_COST",
      rateGroup: "PREMIUM",
      ratePerKgINR: 2300,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1706,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 10001)",
      referenceNoteINR: 2308,
      adminNotes: "Indicative estimate: ₹2,300/kg (Premium; not a carrier quote). Handwritten calc ref: ₹2,308. Live 1 kg API ref (2027-01-01): ₹1,706.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "FR",
      countryName: "France",
      pricingGroup: "HIGH_COST",
      rateGroup: "PREMIUM",
      ratePerKgINR: 2300,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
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
      rateGroup: "STANDARD",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1216,
      lastVerifiedApiService: "ShipGlobal CA Post Special (1 kg, M5V2T6)",
      referenceNoteINR: 1670,
      adminNotes: "Indicative estimate: ₹1,600/kg (Standard / Premium — verify; not a carrier quote). Handwritten calc ref: ₹1,670.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "DE",
      countryName: "Germany",
      pricingGroup: "MEDIUM_COST",
      rateGroup: "STANDARD",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 1275,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 10115)",
      referenceNoteINR: 1641,
      adminNotes: "Indicative estimate: ₹1,600/kg (Standard / Premium — verify; not a carrier quote). Handwritten calc ref: ₹1,641.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "GB",
      countryName: "United Kingdom",
      pricingGroup: "MEDIUM_COST",
      rateGroup: "STANDARD",
      ratePerKgINR: 1600,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 903,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, SW1A1AA)",
      referenceNoteINR: 1259,
      adminNotes: "Indicative estimate: ₹1,600/kg (Standard; not a carrier quote). Handwritten calc ref: ₹1,259.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "AE",
      countryName: "United Arab Emirates",
      pricingGroup: "LOW_COST",
      rateGroup: "ECONOMY",
      ratePerKgINR: 1000,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: "2027-01-01",
      lastVerifiedApiQuoteINR: 692,
      lastVerifiedApiService: "ShipGlobal Direct (1 kg, 00000)",
      referenceNoteINR: 971,
      adminNotes: "Indicative estimate: ₹1,000/kg (Economy; not a carrier quote). Handwritten calc ref: ₹971.",
      updatedAt: now,
      updatedBy: "System Seed"
    },
    {
      countryCode: "SA",
      countryName: "Saudi Arabia",
      pricingGroup: "CUSTOM",
      rateGroup: "SPECIAL",
      ratePerKgINR: 4103,
      currency: "INR",
      effectiveDate: "2027-01-01",
      enabled: true,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Manual",
      lastVerifiedDate: null,
      lastVerifiedApiQuoteINR: null,
      lastVerifiedApiService: null,
      referenceNoteINR: 4103,
      adminNotes: "Indicative estimate: ₹4,103/kg (Special individual rate; editable starting estimate, not a verified carrier quote).",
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
    weightCategories: JSON.parse(JSON.stringify(WEIGHT_GROUPS)),
    rateGroups: JSON.parse(JSON.stringify(RATE_GROUPS)),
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
let memoryRateHistory = [];
let memoryAuditLogs = [];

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
  memoryAuditLogs.unshift(entry);
  if (memoryAuditLogs.length > 300) memoryAuditLogs.length = 300;
  const db = await getDbSafe();
  if (db) {
    await db.collection(AUDIT_COLLECTION).insertOne(entry).catch(() => {});
  }
  return entry;
}

async function recordRateHistoryEvent({ targetType = "COUNTRY", targetId, previous = null, next = null, reason = "", adminEmail = "Admin" } = {}) {
  const entry = {
    id: `sg-rate-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    targetType,
    targetId: targetId || null,
    previous,
    next,
    reason: String(reason || "").slice(0, 240),
    adminEmail,
    timestamp: new Date().toISOString()
  };
  memoryRateHistory.unshift(entry);
  if (memoryRateHistory.length > 300) memoryRateHistory.length = 300;
  const db = await getDbSafe();
  if (db) {
    await db.collection(RATE_HISTORY_COLLECTION).insertOne(entry).catch(() => {});
  }
  return entry;
}

async function getRateHistory({ countryCode = "", limit = 100 } = {}) {
  const cap = Math.max(1, Math.min(300, Number(limit) || 100));
  const cleanCode = String(countryCode || "").trim().toUpperCase();
  const db = await getDbSafe();
  if (db) {
    try {
      const q = cleanCode ? { targetId: cleanCode } : {};
      const rows = await db.collection(RATE_HISTORY_COLLECTION).find(q).sort({ timestamp: -1 }).limit(cap).toArray();
      if (rows.length > 0) memoryRateHistory = rows;
    } catch {}
  }
  return memoryRateHistory
    .filter((r) => !cleanCode || r.targetId === cleanCode)
    .slice(0, cap);
}

async function getAuditEvents(limit = 100) {
  const cap = Math.max(1, Math.min(300, Number(limit) || 100));
  const db = await getDbSafe();
  if (db) {
    try {
      const rows = await db.collection(AUDIT_COLLECTION).find({ entity: "shipglobal" }).sort({ timestamp: -1 }).limit(cap).toArray();
      if (rows.length > 0) return rows;
    } catch {}
  }
  return memoryAuditLogs.slice(0, cap);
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
    weightCategories: { ...def.weightCategories, ...(raw.weightCategories || {}) },
    rateGroups: { ...def.rateGroups, ...(raw.rateGroups || {}) },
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
  const requestedGroup = String(raw.rateGroup || raw.pricingGroup || "SPECIAL").trim().toUpperCase();
  const pricingGroup = toLegacyPricingGroup(requestedGroup);
  const rateGroup = toRateGroupId(requestedGroup);
  const rateNum = Number(raw.ratePerKgINR);
  if (!Number.isFinite(rateNum) || rateNum < 0) {
    throw new Error(`ratePerKgINR for ${code} must be a valid non-negative number.`);
  }
  const minNum = Math.max(0, Number(raw.minimumRecoveryINR ?? raw.minimumChargeINR ?? 0) || 0);
  const handlingNum = Math.max(0, Number(raw.additionalHandlingChargeINR || 0) || 0);
  const rawRound = String(raw.roundingRule || "NONE").trim().toUpperCase();
  const roundingRule = ROUNDING_RULES.has(rawRound) ? rawRound : "NONE";

  const parseCatRate = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`Category-specific rate for ${code} must be a non-negative number.`);
    return Number(n.toFixed(2));
  };
  const rawCats = raw.categoryRates && typeof raw.categoryRates === "object" ? raw.categoryRates : {};
  const categoryRates = {
    GROUP_A: parseCatRate(rawCats.GROUP_A),
    GROUP_B: parseCatRate(rawCats.GROUP_B),
    GROUP_C: parseCatRate(rawCats.GROUP_C)
  };

  const validSources = new Set(["Manual", "ShipGlobal API", "Verified research"]);
  const rateSource = validSources.has(raw.rateSource) ? raw.rateSource : "Manual";

  return {
    countryCode: code,
    countryName,
    pricingGroup,
    rateGroup,
    ratePerKgINR: Number(rateNum.toFixed(2)),
    currency: "INR",
    effectiveDate: String(raw.effectiveDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
    enabled: raw.enabled !== false,
    minimumChargeINR: Number(minNum.toFixed(2)),
    minimumRecoveryINR: Number(minNum.toFixed(2)),
    additionalHandlingChargeINR: Number(handlingNum.toFixed(2)),
    roundingRule,
    categoryRates,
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
    manualOverrideLocked: Boolean(raw.manualOverrideLocked),
    adminNotes: String(raw.adminNotes || "").trim().slice(0, 500),
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };
}

function applyRoundingRule(amount, roundingRule = "NONE") {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  switch (String(roundingRule || "NONE").toUpperCase()) {
    case "CEIL_1":
      return Math.ceil(n);
    case "ROUND_1":
      return Math.round(n);
    case "CEIL_10":
      return Math.ceil(n / 10) * 10;
    case "CEIL_50":
      return Math.ceil(n / 50) * 50;
    case "CEIL_100":
      return Math.ceil(n / 100) * 100;
    default:
      return Number(n.toFixed(2));
  }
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
  const codeKey = String(payload.countryCode || "").trim().toUpperCase();
  const existing = memoryCountryPricing.get(codeKey) || null;
  const normalized = normalizeCountryRow({ ...(existing || {}), ...payload }, adminEmail);
  memoryCountryPricing.set(normalized.countryCode, normalized);
  const db = await getDbSafe();
  if (db) {
    await db.collection(COUNTRY_PRICING_COLLECTION).updateOne(
      { countryCode: normalized.countryCode },
      { $set: normalized },
      { upsert: true }
    );
  }
  await recordRateHistoryEvent({
    targetType: "COUNTRY",
    targetId: normalized.countryCode,
    previous: existing
      ? {
          ratePerKgINR: existing.ratePerKgINR,
          rateGroup: existing.rateGroup || toRateGroupId(existing.pricingGroup),
          enabled: existing.enabled,
          effectiveDate: existing.effectiveDate,
          minimumRecoveryINR: existing.minimumRecoveryINR ?? existing.minimumChargeINR ?? 0,
          roundingRule: existing.roundingRule || "NONE"
        }
      : null,
    next: {
      ratePerKgINR: normalized.ratePerKgINR,
      rateGroup: normalized.rateGroup,
      enabled: normalized.enabled,
      effectiveDate: normalized.effectiveDate,
      minimumRecoveryINR: normalized.minimumRecoveryINR,
      roundingRule: normalized.roundingRule
    },
    reason: payload.adminNotes || (existing ? "Updated country shipping rate" : "Created country shipping rate"),
    adminEmail
  });
  await writeAuditEvent("SHIPGLOBAL_UPSERT_COUNTRY_RATE", normalized.countryCode, normalized, adminEmail);
  return normalized;
}

async function listAllShippableCountries({ search = "", group = "ALL", status = "ALL" } = {}) {
  await ensureCountriesLoaded();
  const q = String(search || "").trim().toLowerCase();
  const g = String(group || "ALL").toUpperCase();
  const st = String(status || "ALL").toUpperCase();

  const merged = worldwide195.map((geo) => {
    const code = String(geo.code || "").toUpperCase();
    const configuredRow = memoryCountryPricing.get(code) || null;
    if (configuredRow) {
      return {
        ...configuredRow,
        rateGroup: configuredRow.rateGroup || toRateGroupId(configuredRow.pricingGroup),
        configured: true,
        sanctioned: SANCTIONED_COUNTRIES.has(code),
        warning: !configuredRow.enabled
          ? "Country rate rule is currently disabled for checkout."
          : configuredRow.adminNotes?.includes("verify")
          ? configuredRow.adminNotes
          : null
      };
    }
    const isSanctioned = SANCTIONED_COUNTRIES.has(code);
    return {
      countryCode: code,
      countryName: geo.name,
      pricingGroup: "CUSTOM",
      rateGroup: "SPECIAL",
      ratePerKgINR: null,
      currency: "INR",
      effectiveDate: null,
      enabled: false,
      configured: false,
      sanctioned: isSanctioned,
      minimumChargeINR: 0,
      minimumRecoveryINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null },
      rateSource: "Unconfigured",
      lastVerifiedDate: null,
      lastVerifiedApiQuoteINR: null,
      lastVerifiedApiService: null,
      referenceNoteINR: null,
      adminNotes: "",
      warning: isSanctioned
        ? "Restricted export destination — cannot be enabled."
        : code === "IN"
        ? "Domestic India — handled by domestic checkout workflow."
        : "Unconfigured country: configure an explicit INR/kg rate or assign to Economy/Standard/Premium/Special before enabling checkout."
    };
  });

  // Ensure any custom DB country codes not in worldwide195 are also included
  for (const row of memoryCountryPricing.values()) {
    if (!merged.some((m) => m.countryCode === row.countryCode)) {
      merged.push({ ...row, rateGroup: row.rateGroup || toRateGroupId(row.pricingGroup), configured: true, sanctioned: false, warning: null });
    }
  }

  return merged
    .filter((row) => {
      if (st === "CONFIGURED" && !row.configured) return false;
      if (st === "UNCONFIGURED" && row.configured) return false;
      if (st === "ENABLED" && !row.enabled) return false;
      if (g !== "ALL" && row.pricingGroup !== g && row.rateGroup !== g) return false;
      if (q) {
        const hay = `${row.countryCode} ${row.countryName} ${row.rateGroup} ${row.pricingGroup}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.configured) - Number(a.configured) || a.countryName.localeCompare(b.countryName));
}

async function updateRateGroupDefaults({ groupId, defaultRatePerKgINR, propagateToCountries = false, adminEmail = "Admin" } = {}) {
  const cleanRateGroup = toRateGroupId(groupId);
  if (!["ECONOMY", "STANDARD", "PREMIUM", "SPECIAL"].includes(cleanRateGroup)) {
    throw new Error(`Invalid rate group "${groupId}".`);
  }
  const rateNum = defaultRatePerKgINR === null || defaultRatePerKgINR === "" ? null : Number(defaultRatePerKgINR);
  if (cleanRateGroup !== "SPECIAL" && (!Number.isFinite(rateNum) || rateNum < 0)) {
    throw new Error(`Default INR/kg rate for ${cleanRateGroup} must be a valid non-negative number.`);
  }
  const cfg = await getControlConfig();
  const prev = cfg.rateGroups?.[cleanRateGroup] || RATE_GROUPS[cleanRateGroup];
  cfg.rateGroups[cleanRateGroup] = {
    ...prev,
    defaultRatePerKgINR: rateNum !== null ? Number(rateNum.toFixed(2)) : prev.defaultRatePerKgINR
  };
  cfg.updatedAt = new Date().toISOString();
  cfg.updatedBy = adminEmail;
  await persistControlConfig(cfg);
  await recordRateHistoryEvent({
    targetType: "RATE_GROUP",
    targetId: cleanRateGroup,
    previous: { defaultRatePerKgINR: prev?.defaultRatePerKgINR ?? null },
    next: { defaultRatePerKgINR: cfg.rateGroups[cleanRateGroup].defaultRatePerKgINR },
    reason: propagateToCountries ? "Updated group baseline and propagated to linked countries" : "Updated rate group default",
    adminEmail
  });

  if (propagateToCountries && rateNum !== null) {
    await ensureCountriesLoaded();
    for (const row of memoryCountryPricing.values()) {
      const rowRg = row.rateGroup || toRateGroupId(row.pricingGroup);
      if (rowRg === cleanRateGroup) {
        await upsertCountryPricing({ ...row, ratePerKgINR: rateNum }, adminEmail);
      }
    }
  }
  await writeAuditEvent("SHIPGLOBAL_UPDATE_RATE_GROUP", cleanRateGroup, cfg.rateGroups[cleanRateGroup], adminEmail);
  return cfg;
}

async function updateWeightCategoryConfig(updates = {}, adminEmail = "Admin") {
  const cfg = await getControlConfig();
  const prev = JSON.parse(JSON.stringify(cfg.weightCategories || WEIGHT_GROUPS));
  const next = { ...prev };
  for (const key of ["GROUP_A", "GROUP_B", "GROUP_C"]) {
    if (updates[key] && typeof updates[key] === "object") {
      next[key] = {
        ...next[key],
        ...(updates[key].name ? { name: String(updates[key].name).trim().slice(0, 80) } : {}),
        ...(updates[key].shortLabel ? { shortLabel: String(updates[key].shortLabel).trim().slice(0, 40), badgeLabel: String(updates[key].shortLabel).trim().slice(0, 40) } : {}),
        ...(updates[key].ruleLabel ? { ruleLabel: String(updates[key].ruleLabel).trim().slice(0, 140) } : {})
      };
    }
  }
  cfg.weightCategories = next;
  cfg.updatedAt = new Date().toISOString();
  cfg.updatedBy = adminEmail;
  const saved = await persistControlConfig(cfg);
  await writeAuditEvent("SHIPGLOBAL_UPDATE_WEIGHT_CATEGORIES", "weightCategories", next, adminEmail);
  return saved;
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
  const explicitlyUnassigned = prod.weightGroup === null && Boolean(prod.weightGroupUpdatedAt);
  const weightGroup = explicitGroup || (explicitlyUnassigned ? null : inferredGroup) || null;
  const groupMatchesWeight = hasWeight && weightGroup ? doesWeightMatchGroup(packedWeightKg, weightGroup) : true;

  let weightVerificationStatus = "VERIFIED";
  if (!hasWeight && !explicitGroup) weightVerificationStatus = "MISSING";
  else if (!hasWeight || !hasDimensions) weightVerificationStatus = "NEEDS_VERIFICATION";
  else if (explicitGroup && !groupMatchesWeight) weightVerificationStatus = "MISMATCH";

  const warnings = [];
  if (!hasWeight) warnings.push("Missing packed weight");
  if (!hasDimensions) warnings.push("Missing package dimensions (L×B×H)");
  if (hasWeight && explicitGroup && !groupMatchesWeight) {
    warnings.push(`Assigned to ${WEIGHT_GROUPS[explicitGroup].shortLabel} but packed weight is ${packedWeightKg} kg`);
  }

  const divisor = Number(sc.volumetricDivisor || memoryControlConfig.packagingRules?.volumetricDivisor || 5000);
  const volumetricWeightKg = hasDimensions ? Number(((lengthCm * breadthCm * heightCm) / divisor).toFixed(3)) : 0;
  const isCategoryC = weightGroup === "GROUP_C";
  const chargeableWeightKg = hasWeight
    ? isCategoryC
      ? Number(Math.max(packedWeightKg, volumetricWeightKg).toFixed(3))
      : volumetricWeightKg > Number(memoryControlConfig.packagingRules?.volumetricThresholdKg ?? 5)
      ? Number(Math.max(packedWeightKg, volumetricWeightKg).toFixed(3))
      : Number(packedWeightKg.toFixed(3))
    : null;

  return {
    productId: prod.id,
    title: prod.title || prod.productName || prod.id,
    sku: prod.sku || "",
    modelNumber: prod.modelNumber || "",
    category: prod.categoryName || prod.category || "General",
    categorySlug: prod.category || "",
    status: prod.status || "ACTIVE",
    actualWeightKg: hasWeight ? Number(actualWeightKg.toFixed(3)) : null,
    packedWeightKg: hasWeight ? Number(packedWeightKg.toFixed(3)) : null,
    lengthCm: hasDimensions ? Number(lengthCm.toFixed(2)) : null,
    breadthCm: hasDimensions ? Number(breadthCm.toFixed(2)) : null,
    heightCm: hasDimensions ? Number(heightCm.toFixed(2)) : null,
    weightUnit,
    dimensionUnit: dimUnit,
    volumetricWeightKg: hasDimensions ? volumetricWeightKg : null,
    chargeableWeightKg,
    hasWeight,
    hasDimensions,
    isMetadataComplete: hasWeight && hasDimensions,
    weightGroup,
    weightGroupLabel: weightGroup ? WEIGHT_GROUPS[weightGroup].name : "Unassigned",
    weightCategoryBadge: weightGroup ? WEIGHT_GROUPS[weightGroup].badgeLabel : "Not Assigned",
    weightVerificationStatus,
    groupMatchesWeight,
    warnings
  };
}

async function listProductsWithShippingAudit({ search = "", category = "ALL", group = "ALL", incompleteOnly = false, assignedStatus = "ALL", page, limit } = {}) {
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
  const assignFilter = String(assignedStatus || "ALL").trim().toUpperCase();

  const audited = products
    .filter((p) => p && !p.isDeleted && p.status !== "ARCHIVED")
    .map(extractUnitShippingAudit);

  const summary = {
    totalProducts: audited.length,
    assigned: audited.filter((p) => Boolean(p.weightGroup)).length,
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
    if (assignFilter === "ASSIGNED" && !item.weightGroup) return false;
    if (assignFilter === "UNASSIGNED" && item.weightGroup) return false;
    if (grp === "UNASSIGNED" && item.weightGroup) return false;
    if (grp !== "ALL" && grp !== "UNASSIGNED" && item.weightGroup !== grp) return false;
    if (incompleteOnly && item.isMetadataComplete) return false;
    if (q) {
      const hay = `${item.title} ${item.sku} ${item.modelNumber} ${item.productId} ${item.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (limit !== undefined && Number(limit) > 0) {
    const perPage = Math.max(1, Math.min(200, Number(limit) || 25));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const curPage = Math.max(1, Math.min(totalPages, Number(page) || 1));
    const pagedProducts = filtered.slice((curPage - 1) * perPage, curPage * perPage);
    return {
      summary,
      products: pagedProducts,
      pagination: { page: curPage, limit: perPage, total, totalPages }
    };
  }

  return { summary, products: filtered };
}

async function assignProductsToWeightGroup({ productIds = [], weightGroup, allowInlineCategoryOverride = false, adminEmail = "Admin" } = {}) {
  const cleanGroup = weightGroup === null || weightGroup === "" || weightGroup === "UNASSIGNED" ? null : String(weightGroup).trim().toUpperCase();
  if (cleanGroup !== null && !WEIGHT_GROUPS[cleanGroup]) {
    const err = new Error(`Invalid weight group "${weightGroup}". Expected GROUP_A, GROUP_B, GROUP_C, or UNASSIGNED.`);
    err.httpStatus = 400;
    throw err;
  }
  if (!Array.isArray(productIds) || productIds.length === 0) {
    const err = new Error("Select at least one product to assign.");
    err.httpStatus = 400;
    throw err;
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
    if (cleanGroup && audit.hasWeight && !doesWeightMatchGroup(audit.packedWeightKg, cleanGroup) && !allowInlineCategoryOverride) {
      rejected.push({
        productId: pid,
        title: audit.title,
        reason: `Packed weight (${audit.packedWeightKg} kg) falls outside ${WEIGHT_GROUPS[cleanGroup].name}. Edit weight in Product Shipping Config first.`
      });
      continue;
    }

    const nextVerification =
      cleanGroup === null
        ? audit.hasWeight
          ? "NEEDS_VERIFICATION"
          : "MISSING"
        : !audit.hasWeight || !audit.hasDimensions
        ? "NEEDS_VERIFICATION"
        : !doesWeightMatchGroup(audit.packedWeightKg, cleanGroup)
        ? "MISMATCH"
        : "VERIFIED";

    const updates = {
      weightGroup: cleanGroup,
      weightVerificationStatus: nextVerification,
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
          ? "Assigned to category, but packed weight is missing. Configure weight in Product Weight Assignment."
          : "Assigned to category, but package dimensions (L×B×H) are missing."
      });
    } else if (cleanGroup && audit.hasWeight && !doesWeightMatchGroup(audit.packedWeightKg, cleanGroup)) {
      warnings.push({
        productId: prod.id,
        title: audit.title,
        warning: `Assigned to ${WEIGHT_GROUPS[cleanGroup].badgeLabel}, while current packed weight is ${audit.packedWeightKg} kg.`
      });
    }
    assigned.push({
      productId: prod.id,
      title: audit.title,
      weightGroup: cleanGroup,
      weightCategoryBadge: cleanGroup ? WEIGHT_GROUPS[cleanGroup].badgeLabel : "Not Assigned",
      weightVerificationStatus: nextVerification
    });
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

function computeCombinedPackageMetrics(items = [], packagingRulesInput = null, overrideDimensions = null, productsMap = null) {
  const rules = packagingRulesInput || memoryControlConfig.packagingRules || buildDefaultControlConfig().packagingRules;
  const divisor = Math.max(100, Number(rules.volumetricDivisor || 5000));
  const thresholdKg = Number(rules.volumetricThresholdKg ?? 5);
  const ruleMode = rules.volumetricRuleMode || "THRESHOLD_5KG";

  let totalActualWeightKg = 0;
  let totalPackedWeightKg = 0;
  let consolidatedPackedWeightKg = 0;
  let separateBillableWeightKg = 0;
  let separateVolumetricWeightKg = 0;
  let separatePackageCount = 0;
  let maxLen = 0;
  let maxBrd = 0;
  let sumHeight = 0;
  let consolidatedUnits = 0;
  let totalItemCount = 0;
  const incompleteProducts = [];
  const missingDimensionProducts = [];
  const weightGroups = new Set();
  const itemBreakdown = [];

  for (const rawItem of items || []) {
    if (!rawItem || (!rawItem.productId && !rawItem.id)) continue;
    const pid = String(rawItem.productId || rawItem.id);
    const prod =
      (productsMap && (productsMap.get(pid) || productsMap.get(pid.toLowerCase()))) ||
      store.getProductById(pid, true) ||
      {};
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

    const sc = prod.shippingConfig || {};
    const requiresSeparate = Boolean(sc.shipSeparately || sc.requiresSeparatePackage || rawItem.shipSeparately || rawItem._previewSeparatePackage);
    const unitVolKg = Number(((uLen * uBrd * uHgt) / divisor).toFixed(3));

    if (requiresSeparate) {
      separatePackageCount += qty;
      separateVolumetricWeightKg += unitVolKg * qty;
      const unitBasePacked = unitPackedKg || 0;
      let unitBillable = unitBasePacked;
      if (effGroup === "GROUP_C" || ruleMode === "ALWAYS_MAX") {
        unitBillable = Math.max(unitBasePacked, unitVolKg);
      } else if (ruleMode === "THRESHOLD_5KG" && unitVolKg > thresholdKg) {
        unitBillable = Math.max(unitBasePacked, unitVolKg);
      }
      separateBillableWeightKg += unitBillable * qty;
    } else {
      consolidatedUnits += qty;
      consolidatedPackedWeightKg += (unitPackedKg || 0) * qty;
      maxLen = Math.max(maxLen, uLen);
      maxBrd = Math.max(maxBrd, uBrd);
      sumHeight += uHgt * qty;
    }

    totalItemCount += qty;

    itemBreakdown.push({
      productId: pid,
      title: audit.title || pid,
      sku: audit.sku || "",
      quantity: qty,
      unitPackedWeightKg: unitPackedKg || null,
      unitActualWeightKg: unitActualKg || null,
      unitVolumetricWeightKg: unitVolKg,
      weightGroup: effGroup,
      hasExplicitDimensions: audit.hasDimensions,
      requiresSeparatePackage: requiresSeparate,
      unitDimensionsCm: { length: uLen, breadth: uBrd, height: uHgt }
    });
  }

  let lengthCm = overrideDimensions?.lengthCm > 0 ? Number(overrideDimensions.lengthCm) : maxLen || Number(rules.defaultLengthCm || 35);
  let breadthCm = overrideDimensions?.breadthCm > 0 ? Number(overrideDimensions.breadthCm) : maxBrd || Number(rules.defaultBreadthCm || 30);
  let heightCm = overrideDimensions?.heightCm > 0 ? Number(overrideDimensions.heightCm) : sumHeight || Number(rules.defaultHeightCm || 5);

  lengthCm = Number(lengthCm.toFixed(2));
  breadthCm = Number(breadthCm.toFixed(2));
  heightCm = Number(heightCm.toFixed(2));

  const consolidatedVolKg = consolidatedUnits > 0 ? Number(((lengthCm * breadthCm * heightCm) / divisor).toFixed(3)) : 0;
  const volumetricWeightKg = Number((consolidatedVolKg + separateVolumetricWeightKg).toFixed(3));
  const deadWeightKg = Number(totalPackedWeightKg.toFixed(3));
  const consolidatedDeadKg = Number(consolidatedPackedWeightKg.toFixed(3));

  let consolidatedBillableKg = consolidatedDeadKg;
  let weightRuleApplied = "DEAD_WEIGHT";
  if (consolidatedUnits > 0) {
    if (weightGroups.has("GROUP_C") || ruleMode === "ALWAYS_MAX") {
      consolidatedBillableKg = Math.max(consolidatedDeadKg, consolidatedVolKg);
      weightRuleApplied = weightGroups.has("GROUP_C")
        ? consolidatedVolKg > consolidatedDeadKg
          ? "CATEGORY_C_VOLUMETRIC_HIGHER_APPLIED"
          : "CATEGORY_C_ACTUAL_PACKED_APPLIED"
        : consolidatedVolKg > consolidatedDeadKg
        ? "VOLUMETRIC_HIGHER_APPLIED"
        : "DEAD_WEIGHT_HIGHER_APPLIED";
    } else if (ruleMode === "THRESHOLD_5KG") {
      if (consolidatedVolKg > thresholdKg) {
        consolidatedBillableKg = Math.max(consolidatedDeadKg, consolidatedVolKg);
        weightRuleApplied =
          consolidatedBillableKg === consolidatedVolKg && consolidatedVolKg > consolidatedDeadKg
            ? "VOLUMETRIC_EXCEEDS_5KG_HIGHER_APPLIED"
            : "DEAD_WEIGHT_EXCEEDS_VOLUMETRIC_ABOVE_5KG";
      } else {
        consolidatedBillableKg = consolidatedDeadKg;
        weightRuleApplied = "DEAD_WEIGHT_UP_TO_5KG_THRESHOLD";
      }
    } else if (ruleMode === "DEAD_WEIGHT_ONLY") {
      consolidatedBillableKg = consolidatedDeadKg;
      weightRuleApplied = "DEAD_WEIGHT_ONLY";
    }
  } else if (separatePackageCount > 0) {
    weightRuleApplied = "SEPARATE_PACKAGES_CALCULATED";
  }

  const billableWeightKg = Number((consolidatedBillableKg + separateBillableWeightKg).toFixed(3));
  const packageCount = (consolidatedUnits > 0 ? 1 : 0) + separatePackageCount;

  return {
    itemCount: totalItemCount,
    packageCount,
    separatePackageCount,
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
  requirePostcode = false,
  productsMap = null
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
  const metrics = computeCombinedPackageMetrics(items, rules, overrideDimensions, productsMap);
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

  const effectiveCategoryKey = metrics.weightGroups.includes("GROUP_C")
    ? "GROUP_C"
    : metrics.weightGroups.includes("GROUP_B")
    ? "GROUP_B"
    : metrics.weightGroups[0] || classifyWeightGroup(metrics.billableWeightKg) || null;
  const catOverrideRate =
    effectiveCategoryKey &&
    effectiveRow.categoryRates &&
    effectiveRow.categoryRates[effectiveCategoryKey] !== null &&
    effectiveRow.categoryRates[effectiveCategoryKey] !== undefined
      ? Number(effectiveRow.categoryRates[effectiveCategoryKey])
      : null;

  const ratePerKgINR = catOverrideRate !== null && Number.isFinite(catOverrideRate) ? catOverrideRate : Number(effectiveRow.ratePerKgINR || 0);
  const weightCostINR = Number((ratePerKgINR * metrics.billableWeightKg).toFixed(2));
  const minChargeINR = Number(effectiveRow.minimumRecoveryINR ?? effectiveRow.minimumChargeINR ?? 0);
  const handlingINR = Number(effectiveRow.additionalHandlingChargeINR || 0);
  const rawTotalINR = Math.max(weightCostINR, minChargeINR) + handlingINR;
  const roundingRule = effectiveRow.roundingRule || "NONE";
  const finalShippingINR = applyRoundingRule(rawTotalINR, roundingRule);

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
    rateGroup: effectiveRow.rateGroup || toRateGroupId(effectiveRow.pricingGroup),
    rateSource: rateSourceUsed,
    ratePerKgINR,
    categoryRateApplied: catOverrideRate !== null ? effectiveCategoryKey : null,
    weightCostINR,
    minimumChargeINR: minChargeINR,
    minimumRecoveryINR: minChargeINR,
    additionalHandlingChargeINR: handlingINR,
    roundingRule,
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

const DUTIES_DISCLAIMER_INTERNATIONAL =
  "Import duties, customs clearance fees, and local VAT/GST (where applicable) are not included unless stated under an explicit DDP arrangement and remain payable by the recipient upon destination clearance.";

function resolveCountryAndCurrency(countryCode = "IN", explicitCurrency = null) {
  const cleanCode = String(countryCode || "IN").trim().toUpperCase();
  const cEntry = countriesData.find((c) => c.code === cleanCode);
  const wEntry = worldwide195.find((c) => c.code === cleanCode);
  const fallbackCurrency = String(explicitCurrency || cEntry?.currency || wEntry?.currency || "USD").trim().toUpperCase();
  const fxRate = currencyService.getRateForCurrency(fallbackCurrency);
  const currencyMeta = currencyService.getCurrencyMeta(fallbackCurrency);
  const countryName = cEntry?.name || wEntry?.name || cleanCode;

  return {
    countryCode: cleanCode,
    countryName,
    flag: cEntry?.flag || wEntry?.flag || "🌐",
    currency: fallbackCurrency,
    symbol: currencyMeta.symbol || wEntry?.symbol || cEntry?.symbol || fallbackCurrency,
    locale: currencyMeta.locale || cEntry?.locale || "en-US",
    decimals: currencyMeta.decimals ?? 2,
    fxRate,
    fxAvailable: fxRate !== null
  };
}

function buildPublicProductCountryPricing(product, resolvedGeo, preloaded = null) {
  const cfg = preloaded?.config || memoryControlConfig || buildDefaultControlConfig();
  const rules = cfg.packagingRules || buildDefaultControlConfig().packagingRules;
  const fx = preloaded?.fx || currencyService.getExchangeRates();
  const ratesMap = preloaded?.rates || fx.rates || {};
  const cleanCode = resolvedGeo.countryCode;
  const targetCurrency = resolvedGeo.currency;

  const basePriceINR = Number(product?.basePrice || 0);
  const salePriceINR = Number(product?.salePrice || product?.basePrice || 0);
  const regularPriceINR = Number(product?.regularPrice || product?.originalPrice || product?.basePrice || 0);

  const fxRate = targetCurrency === "INR" ? 1 : (typeof ratesMap[targetCurrency] === "number" && ratesMap[targetCurrency] > 0 ? ratesMap[targetCurrency] : null);
  const convertSafe = (amtINR) => {
    if (fxRate === null) return null;
    if (targetCurrency === "INR") return Number(amtINR.toFixed(2));
    return currencyService.convertPrice(amtINR, targetCurrency);
  };

  // Explicit Mode 2 market override takes highest precedence when configured with matching currency
  const marketOverride = product?.marketPrices?.[cleanCode];
  if (
    marketOverride &&
    typeof marketOverride === "object" &&
    Number(marketOverride.price) > 0 &&
    (!marketOverride.currency || String(marketOverride.currency).toUpperCase() === targetCurrency)
  ) {
    const decimals = resolvedGeo.decimals ?? 2;
    const saleDisplay = Number(Number(marketOverride.price).toFixed(decimals));
    const regDisplay = Number(marketOverride.regularPrice) > saleDisplay ? Number(Number(marketOverride.regularPrice).toFixed(decimals)) : null;
    const equivINR = targetCurrency === "INR" ? saleDisplay : fxRate ? Math.round(saleDisplay / fxRate) : salePriceINR;
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: cleanCode === "IN" ? "DOMESTIC" : "SHIPPING_INCLUDED",
      pricingMode: "MARKET_OVERRIDE",
      shippingIncluded: cleanCode !== "IN",
      quoteRequired: false,
      deliveryBadge: cleanCode === "IN" ? "Domestic Standard" : "Free International Shipping",
      deliverySubLabel: cleanCode === "IN" ? "" : "Shipping Included",
      unitPriceINR: equivINR,
      regularUnitPriceINR: regDisplay && fxRate ? Math.round(regDisplay / fxRate) : regularPriceINR,
      displayAmount: saleDisplay,
      regularDisplayAmount: regDisplay,
      formattedPrice: currencyService.formatPrice(saleDisplay, targetCurrency),
      formattedRegularPrice: regDisplay ? currencyService.formatPrice(regDisplay, targetCurrency) : null,
      fxAvailable: true,
      exchangeRate: fxRate || 1,
      exchangeRateStatus: fx.rateStatus || "CACHED",
      exchangeRateTimestamp: fx.lastFetchedAt || fx.providerLastUpdatedAt || null,
      dutiesNotice: cleanCode === "IN" ? "" : DUTIES_DISCLAIMER_INTERNATIONAL,
      _internalRecoveryINR: 0
    };
  }

  // Domestic India preserves base INR pricing & existing domestic workflow unless USE_IN_COUNTRY_RATE is enabled
  if (cleanCode === "IN" && rules.domesticRuleMode !== "USE_IN_COUNTRY_RATE") {
    const disp = convertSafe(salePriceINR);
    const regDisp = regularPriceINR > salePriceINR ? convertSafe(regularPriceINR) : null;
    return {
      countryCode: "IN",
      countryName: "India",
      currency: "INR",
      locale: "en-IN",
      symbol: "₹",
      priceStatus: "DOMESTIC",
      pricingMode: "DOMESTIC_BASE",
      shippingIncluded: false,
      quoteRequired: false,
      deliveryBadge: "Domestic Standard",
      deliverySubLabel: "",
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: disp,
      regularDisplayAmount: regDisp,
      formattedPrice: disp !== null ? currencyService.formatPrice(disp, "INR") : "₹0",
      formattedRegularPrice: regDisp !== null ? currencyService.formatPrice(regDisp, "INR") : null,
      fxAvailable: true,
      exchangeRate: 1,
      exchangeRateStatus: "BASE_INR",
      exchangeRateTimestamp: null,
      dutiesNotice: "",
      _internalRecoveryINR: 0
    };
  }

  if (SANCTIONED_COUNTRIES.has(cleanCode)) {
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: "SANCTIONED",
      pricingMode: "BLOCKED",
      shippingIncluded: false,
      quoteRequired: true,
      deliveryBadge: "Shipping Unavailable",
      deliverySubLabel: "Restricted Destination",
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: null,
      regularDisplayAmount: null,
      formattedPrice: "Restricted Destination",
      formattedRegularPrice: null,
      fxAvailable: fxRate !== null,
      exchangeRate: fxRate,
      exchangeRateStatus: fx.rateStatus || "UNAVAILABLE",
      exchangeRateTimestamp: fx.lastFetchedAt || null,
      dutiesNotice: "",
      _internalRecoveryINR: 0
    };
  }

  if (fxRate === null) {
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: "FX_UNAVAILABLE",
      pricingMode: "FX_UNAVAILABLE",
      shippingIncluded: false,
      quoteRequired: true,
      deliveryBadge: "Shipping Quote Required",
      deliverySubLabel: "Exchange rate unavailable",
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: null,
      regularDisplayAmount: null,
      formattedPrice: "Quote Required",
      formattedRegularPrice: null,
      fxAvailable: false,
      exchangeRate: null,
      exchangeRateStatus: "UNAVAILABLE",
      exchangeRateTimestamp: fx.lastFetchedAt || null,
      dutiesNotice: DUTIES_DISCLAIMER_INTERNATIONAL,
      _internalRecoveryINR: 0
    };
  }

  const countryRow = memoryCountryPricing.get(cleanCode);
  let effectiveRow = countryRow && countryRow.enabled ? countryRow : null;
  if (!effectiveRow && rules.fallbackUnconfiguredCountryMode === "ADMIN_FALLBACK" && Number(rules.fallbackUnconfiguredCountryRateINR) > 0) {
    effectiveRow = {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      pricingGroup: "CUSTOM",
      rateGroup: "SPECIAL",
      ratePerKgINR: Number(rules.fallbackUnconfiguredCountryRateINR),
      minimumRecoveryINR: 0,
      minimumChargeINR: 0,
      additionalHandlingChargeINR: 0,
      roundingRule: "NONE",
      categoryRates: { GROUP_A: null, GROUP_B: null, GROUP_C: null }
    };
  }

  // Unconfigured destination: never invent a flat ₹1,000 tariff or promise free shipping!
  if (!effectiveRow) {
    const baseDisp = convertSafe(salePriceINR);
    const baseRegDisp = regularPriceINR > salePriceINR ? convertSafe(regularPriceINR) : null;
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: "COUNTRY_UNCONFIGURED",
      pricingMode: "UNCONFIGURED_COUNTRY",
      shippingIncluded: false,
      quoteRequired: true,
      deliveryBadge: "Shipping Quote Required",
      deliverySubLabel: `Rate not configured for ${resolvedGeo.countryName}`,
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: baseDisp,
      regularDisplayAmount: baseRegDisp,
      formattedPrice: baseDisp !== null ? currencyService.formatPrice(baseDisp, targetCurrency) : "Quote",
      formattedRegularPrice: baseRegDisp !== null ? currencyService.formatPrice(baseRegDisp, targetCurrency) : null,
      fxAvailable: true,
      exchangeRate: fxRate,
      exchangeRateStatus: fx.rateStatus || "CACHED",
      exchangeRateTimestamp: fx.lastFetchedAt || fx.providerLastUpdatedAt || null,
      dutiesNotice: DUTIES_DISCLAIMER_INTERNATIONAL,
      _internalRecoveryINR: 0
    };
  }

  const audit = extractUnitShippingAudit(product);
  // Missing / unassigned weight: NEVER invent 1 kg weight or promise Free International Shipping!
  if (!audit.hasWeight) {
    const baseDisp = convertSafe(salePriceINR);
    const baseRegDisp = regularPriceINR > salePriceINR ? convertSafe(regularPriceINR) : null;
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: "WEIGHT_NOT_ASSIGNED",
      pricingMode: "QUOTE_REQUIRED",
      shippingIncluded: false,
      quoteRequired: true,
      deliveryBadge: "Shipping Quote Required",
      deliverySubLabel: "Weight verification pending",
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: baseDisp,
      regularDisplayAmount: baseRegDisp,
      formattedPrice: baseDisp !== null ? currencyService.formatPrice(baseDisp, targetCurrency) : "Quote",
      formattedRegularPrice: baseRegDisp !== null ? currencyService.formatPrice(baseRegDisp, targetCurrency) : null,
      fxAvailable: true,
      exchangeRate: fxRate,
      exchangeRateStatus: fx.rateStatus || "CACHED",
      exchangeRateTimestamp: fx.lastFetchedAt || fx.providerLastUpdatedAt || null,
      dutiesNotice: DUTIES_DISCLAIMER_INTERNATIONAL,
      _internalRecoveryINR: 0
    };
  }

  if (rules.requireExplicitProductDimensions && !audit.hasDimensions) {
    const baseDisp = convertSafe(salePriceINR);
    return {
      countryCode: cleanCode,
      countryName: resolvedGeo.countryName,
      currency: targetCurrency,
      locale: resolvedGeo.locale,
      symbol: resolvedGeo.symbol,
      priceStatus: "DIMENSIONS_MISSING",
      pricingMode: "QUOTE_REQUIRED",
      shippingIncluded: false,
      quoteRequired: true,
      deliveryBadge: "Shipping Quote Required",
      deliverySubLabel: "Package dimensions pending",
      unitPriceINR: salePriceINR,
      regularUnitPriceINR: regularPriceINR,
      displayAmount: baseDisp,
      regularDisplayAmount: null,
      formattedPrice: baseDisp !== null ? currencyService.formatPrice(baseDisp, targetCurrency) : "Quote",
      formattedRegularPrice: null,
      fxAvailable: true,
      exchangeRate: fxRate,
      exchangeRateStatus: fx.rateStatus || "CACHED",
      exchangeRateTimestamp: fx.lastFetchedAt || fx.providerLastUpdatedAt || null,
      dutiesNotice: DUTIES_DISCLAIMER_INTERNATIONAL,
      _internalRecoveryINR: 0
    };
  }

  // Verified packed weight + configured country rate: compute exact single-unit recovery
  const divisor = Math.max(100, Number(rules.volumetricDivisor || 5000));
  const thresholdKg = Number(rules.volumetricThresholdKg ?? 5);
  const ruleMode = rules.volumetricRuleMode || "THRESHOLD_5KG";
  const uLen = audit.lengthCm || Number(rules.defaultLengthCm || 35);
  const uBrd = audit.breadthCm || Number(rules.defaultBreadthCm || 30);
  const uHgt = audit.heightCm || Number(rules.defaultHeightCm || 5);
  const unitVolKg = Number(((uLen * uBrd * uHgt) / divisor).toFixed(3));
  const deadKg = Number(audit.packedWeightKg || 0);

  let unitBillableKg = deadKg;
  if (audit.weightGroup === "GROUP_C" || ruleMode === "ALWAYS_MAX") {
    unitBillableKg = Math.max(deadKg, unitVolKg);
  } else if (ruleMode === "THRESHOLD_5KG" && unitVolKg > thresholdKg) {
    unitBillableKg = Math.max(deadKg, unitVolKg);
  }
  unitBillableKg = Number(unitBillableKg.toFixed(3));

  const catOverride =
    audit.weightGroup &&
    effectiveRow.categoryRates &&
    effectiveRow.categoryRates[audit.weightGroup] !== null &&
    effectiveRow.categoryRates[audit.weightGroup] !== undefined
      ? Number(effectiveRow.categoryRates[audit.weightGroup])
      : null;
  const effRate = catOverride !== null && Number.isFinite(catOverride) ? catOverride : Number(effectiveRow.ratePerKgINR || 0);
  const weightCostINR = Number((effRate * unitBillableKg).toFixed(2));
  const minChargeINR = Number(effectiveRow.minimumRecoveryINR ?? effectiveRow.minimumChargeINR ?? 0);
  const handlingINR = Number(effectiveRow.additionalHandlingChargeINR || 0);
  const unitRecoveryINR = applyRoundingRule(Math.max(weightCostINR, minChargeINR) + handlingINR, effectiveRow.roundingRule || "NONE");

  const unitPriceINR = salePriceINR > 0 ? Number((salePriceINR + unitRecoveryINR).toFixed(2)) : 0;
  const regularUnitPriceINR = regularPriceINR > salePriceINR ? Number((regularPriceINR + unitRecoveryINR).toFixed(2)) : unitPriceINR;
  const disp = unitPriceINR > 0 ? convertSafe(unitPriceINR) : 0;
  const regDisp = regularUnitPriceINR > unitPriceINR ? convertSafe(regularUnitPriceINR) : null;

  return {
    countryCode: cleanCode,
    countryName: resolvedGeo.countryName,
    currency: targetCurrency,
    locale: resolvedGeo.locale,
    symbol: resolvedGeo.symbol,
    priceStatus: unitPriceINR > 0 ? "SHIPPING_INCLUDED" : "CONTACT_FOR_PRICE",
    pricingMode: "COUNTRY_SHIPPING_INCLUDED",
    shippingIncluded: unitPriceINR > 0,
    quoteRequired: unitPriceINR <= 0,
    deliveryBadge: unitPriceINR > 0 ? (rules.checkoutDeliveryLabel === "FREE" ? "Free International Shipping" : rules.checkoutDeliveryLabel || "Free International Shipping") : "Quote Required",
    deliverySubLabel: unitPriceINR > 0 ? (rules.checkoutDeliverySubLabel || "Shipping Included") : "",
    basePriceINR,
    unitPriceINR,
    regularUnitPriceINR,
    displayAmount: disp,
    regularDisplayAmount: regDisp,
    formattedPrice: unitPriceINR > 0 && disp !== null ? currencyService.formatPrice(disp, targetCurrency) : "Contact for Price",
    formattedRegularPrice: regDisp !== null ? currencyService.formatPrice(regDisp, targetCurrency) : null,
    fxAvailable: true,
    exchangeRate: fxRate,
    exchangeRateStatus: fx.rateStatus || "CACHED",
    exchangeRateTimestamp: fx.lastFetchedAt || fx.providerLastUpdatedAt || null,
    dutiesNotice: DUTIES_DISCLAIMER_INTERNATIONAL,
    _internalRecoveryINR: unitRecoveryINR
  };
}

function sanitizePublicCountryPricing(cp) {
  if (!cp) return undefined;
  const { _internalRecoveryINR, basePriceINR, ...safePublic } = cp;
  return safePublic;
}

async function enrichProductsWithCountryPricing(products = [], countryCode = "IN", currencyCode = null) {
  if (!Array.isArray(products) || products.length === 0) return [];
  await getControlConfig();
  await ensureCountriesLoaded();
  await currencyService.syncLiveRates().catch(() => {});

  const resolvedGeo = resolveCountryAndCurrency(countryCode, currencyCode);
  const fx = currencyService.getExchangeRates();
  const preloaded = { config: memoryControlConfig, fx, rates: fx.rates || {} };

  return products.map((prod) => {
    if (!prod || typeof prod !== "object") return prod;
    const rawCp = buildPublicProductCountryPricing(prod, resolvedGeo, preloaded);
    return {
      ...prod,
      countryPricing: sanitizePublicCountryPricing(rawCp)
    };
  });
}

async function getInternationalPricingOverviewAdmin() {
  const [config, countries, prodAudit] = await Promise.all([
    getControlConfig(),
    listCountryPricing(),
    listProductsWithShippingAudit()
  ]);
  await currencyService.syncLiveRates().catch(() => {});
  const fx = currencyService.getExchangeRates();
  const fxRates = fx.rates || {};
  const todayStr = new Date().toISOString().slice(0, 10);

  const summary = prodAudit.summary || {};
  const warnings = [];
  const countriesOverview = countries.map((c) => {
    const geo = resolveCountryAndCurrency(c.countryCode);
    const isExpired =
      (c.expiresAt && String(c.expiresAt).slice(0, 10) < todayStr) ||
      (c.effectiveDate && String(c.effectiveDate).slice(0, 10) > todayStr && !c.enabled);
    if (!c.enabled) {
      warnings.push({
        type: "COUNTRY_DISABLED",
        severity: "medium",
        target: c.countryCode,
        message: `${c.countryName} (${c.countryCode}) rate rule is disabled — storefront shows Shipping Quote Required.`
      });
    }
    if (isExpired) {
      warnings.push({
        type: "EXPIRED_PRICING_CONFIG",
        severity: "high",
        target: c.countryCode,
        message: `Pricing rule for ${c.countryName} (${c.countryCode}) is expired or inactive for today (${todayStr}).`
      });
    }
    if (geo.fxRate === null) {
      warnings.push({
        type: "UNAVAILABLE_FX_DATA",
        severity: "high",
        target: geo.currency,
        message: `Exchange rate unavailable for ${c.countryName} currency (${geo.currency}).`
      });
    }
    return {
      countryCode: c.countryCode,
      countryName: c.countryName,
      currency: geo.currency,
      fxRate: geo.fxRate,
      fxStatus: fx.rateStatus,
      rateGroup: c.rateGroup || toRateGroupId(c.pricingGroup),
      pricingGroup: c.pricingGroup,
      ratePerKgINR: c.ratePerKgINR,
      minimumRecoveryINR: c.minimumRecoveryINR ?? c.minimumChargeINR ?? 0,
      additionalHandlingChargeINR: c.additionalHandlingChargeINR ?? 0,
      roundingRule: c.roundingRule || "NONE",
      configuredProducts: summary.assigned || 0,
      unassignedProducts: summary.unassigned || 0,
      missingWeightProducts: summary.missingWeight || 0,
      groupA: summary.groupA || 0,
      groupB: summary.groupB || 0,
      groupC: summary.groupC || 0,
      pricingStatus: !c.enabled ? "DISABLED" : isExpired ? "EXPIRED" : "ACTIVE",
      effectiveDate: c.effectiveDate,
      lastVerifiedDate: c.lastVerifiedDate,
      lastUpdated: c.updatedAt
    };
  });

  if (summary.missingWeight > 0) {
    warnings.push({
      type: "MISSING_PRODUCT_WEIGHT",
      severity: "high",
      target: "CATALOGUE",
      message: `${summary.missingWeight} product(s) have missing packed weight and are flagged as Shipping Quote Required on international checkout.`
    });
  }
  if (summary.missingDimensions > 0) {
    warnings.push({
      type: "INVALID_DIMENSIONS",
      severity: "medium",
      target: "CATALOGUE",
      message: `${summary.missingDimensions} product(s) lack verified L×B×H package dimensions.`
    });
  }
  if (fx.isCachedFallback && fx.lastError) {
    warnings.push({
      type: "UNAVAILABLE_FX_DATA",
      severity: "medium",
      target: "FX",
      message: `Live FX sync warning: ${fx.lastError} (using last stored snapshot).`
    });
  }

  let orders = store.getOrders() || [];
  const db = await getDbSafe();
  if (db) {
    try {
      const dbOrders = await db.collection("orders").find({}).sort({ createdAt: -1 }).limit(100).toArray();
      if (Array.isArray(dbOrders) && dbOrders.length > 0) orders = dbOrders;
    } catch {}
  }

  const financialRecords = orders
    .filter((o) => o && (o.shippingAddress?.countryCode || o.customer?.countryCode || "IN") !== "IN")
    .slice(0, 60)
    .map((o) => {
      const p = o.pricing || {};
      const sg = o.shipglobal || {};
      const pm = o.packageMetrics || {};
      const baseSubINR = Number(p.baseSubtotalINR ?? p.subtotalINR ?? 0);
      const recoveryINR = Number(p.shippingRecoveryIncludedINR ?? (p.shippingIncludedInSubtotal ? p.shippingINR : 0) ?? sg.shippingAmountINR ?? 0);
      const actualCostRaw = sg.actualCostINR ?? sg.carrierCostINR ?? sg.providerQuoteINR ?? sg.quotedRateINR ?? null;
      const actualCostINR = actualCostRaw !== null && actualCostRaw !== undefined ? Number(actualCostRaw) : null;
      const varianceINR = actualCostINR !== null && Number.isFinite(actualCostINR) ? Number((recoveryINR - actualCostINR).toFixed(2)) : null;

      if (varianceINR !== null && varianceINR < 0) {
        warnings.push({
          type: "CARRIER_COST_EXCEEDS_RECOVERY",
          severity: "high",
          target: o.orderNumber,
          message: `Order #${o.orderNumber} (${sg.countryIsoCode2 || o.shippingAddress?.countryCode}): Carrier cost ₹${actualCostINR} exceeds recovery ₹${recoveryINR} by ₹${Math.abs(varianceINR)}.`
        });
      }

      return {
        orderNumber: o.orderNumber,
        createdAt: o.createdAt,
        customerEmail: o.customer?.email || "",
        countryCode: sg.countryIsoCode2 || o.shippingAddress?.countryCode || "—",
        countryName: o.shippingAddress?.country || "",
        currency: p.displayCurrency || p.currency || "USD",
        exchangeRateUsed: p.exchangeRateUsed || fxRates[p.displayCurrency || p.currency] || null,
        exchangeRateTimestamp: p.exchangeRateTimestamp || p.calculatedAt || o.createdAt,
        customerPriceINR: Number(p.grandTotalINR || 0),
        baseSubtotalINR: baseSubINR,
        shippingRecoveryIncludedINR: recoveryINR,
        actualShipGlobalCostINR: actualCostINR,
        recoveryVarianceINR: varianceINR,
        weightGroups: pm.weightGroups || sg.weightGroups || [],
        shipmentWeightKg: Number(pm.totalWeightKg ?? sg.packageWeightKg ?? 0)
      };
    });

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    fxStatus: {
      source: fx.source,
      rateStatus: fx.rateStatus,
      isCachedFallback: fx.isCachedFallback,
      lastFetchedAt: fx.lastFetchedAt,
      lastError: fx.lastError
    },
    productAuditSummary: summary,
    countriesOverview,
    financialRecords,
    warnings: warnings.slice(0, 50)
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
  memoryRateHistory = [];
  memoryAuditLogs = [];
}

module.exports = {
  OFFICIAL_RESEARCH_METADATA,
  REFERENCE_HANDWRITTEN_NOTES,
  WEIGHT_GROUPS,
  RATE_GROUPS,
  API_KEYS,
  API_LABELS,
  PRICING_GROUPS,
  getControlConfig,
  getControlConfigSync,
  persistControlConfig,
  writeAuditEvent,
  getActiveEnvironmentSync,
  setActiveEnvironment,
  setMasterEnabled,
  setApiSwitch,
  updatePackagingRules,
  updateRateGroupDefaults,
  updateWeightCategoryConfig,
  getEffectiveApiAvailability,
  assertApiAllowed,
  recordApiOperationLog,
  getApiLogs,
  getRateHistory,
  getAuditEvents,
  getApiHealthMatrix,
  listCountryPricing,
  listAllShippableCountries,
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
  resolveCountryAndCurrency,
  buildPublicProductCountryPricing,
  sanitizePublicCountryPricing,
  enrichProductsWithCountryPricing,
  getInternationalPricingOverviewAdmin,
  resetInMemoryStateForTests
};
