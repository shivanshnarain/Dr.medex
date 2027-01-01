/**
 * DR.MEDEX Global — ShipGlobal Global Rate Research, Exact Cost Engine,
 * Best Service Selection & Order Profitability Report
 *
 * Strictly separates:
 * - Researched live ShipGlobal carrier quotes (`shipglobal_global_rate_research`)
 *   scoped by environment (`production` vs `sandbox`) and dimension scenario
 *   (`35x30x5` = 1.05 kg volumetric vs `35x30x10` = 2.10 kg volumetric).
 * - Manually approved Admin business shipping rates (`shipglobal_country_pricing`),
 *   which are NEVER overwritten by unverified or automated API refreshes.
 * - Owner handwritten historical references (never overwritten).
 *
 * Security & Integrity:
 * - Never invents rates, postcodes, or API successes.
 * - Never stores credentials or Basic Auth headers in research snapshots or logs.
 * - Respects Admin `rateCalculator` / `masterEnabled` API switches.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const envConfig = require("../config/env");
const { getClient } = require("./mongoService");
const store = require("./store");
const shipglobalService = require("./shipglobalService");
const shipglobalControlService = require("./shipglobalControlService");
const worldwideCountries = require("../data/worldwide195Countries");
const { getRepresentativePostcodeInfo } = require("../data/representativePostcodes195");

const RESEARCH_COLLECTION = "shipglobal_global_rate_research";
const SNAPSHOT_FILE_PATH = path.resolve(__dirname, "../data/shipglobalGlobalRatesSnapshot.json");

const PRIMARY_SCENARIO = Object.freeze({
  id: "35x30x5",
  label: "Primary Benchmark (1 kg, 35 × 30 × 5 cm)",
  weightKg: 1,
  lengthCm: 35,
  breadthCm: 30,
  heightCm: 5,
  expectedVolumetricKg: 1.05
});

const SENSITIVITY_SCENARIO = Object.freeze({
  id: "35x30x10",
  label: "Sensitivity Test (1 kg, 35 × 30 × 10 cm)",
  weightKg: 1,
  lengthCm: 35,
  breadthCm: 30,
  heightCm: 10,
  expectedVolumetricKg: 2.1
});

const DEFAULT_COST_FORMULA_CONFIG = Object.freeze({
  gstPercent: 18,
  dispatchBufferINR: 100,
  gstAppliesToBaseFreight: true,
  gstAppliesToAdditionalCharges: true,
  flagGstVerificationNeeded: false,
  staleQuoteDays: 14,
  minMarginPercent: 15,
  profitabilitySafetyBufferINR: 100,
  estimatedDomesticPaymentFeePercent: 2.0,
  estimatedInternationalPaymentFeePercent: 3.5,
  estimatedFxSpreadPercent: 1.25
});

/**
 * Historical handwritten owner reference rates — NEVER overwritten.
 */
const HANDWRITTEN_REFERENCE_RATES = Object.freeze([
  { countryCode: "US", countryName: "USA", ownerReferenceINR: 2308, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "FR", countryName: "France", ownerReferenceINR: 1892, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "GB", countryName: "UK", ownerReferenceINR: 1259, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "CA", countryName: "Canada", ownerReferenceINR: 1670, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "AE", countryName: "UAE", ownerReferenceINR: 971, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "DE", countryName: "Germany", ownerReferenceINR: 1641, isSpecialHighCost: false, groupNote: "6-market benchmark" },
  { countryCode: "SA", countryName: "Saudi Arabia", ownerReferenceINR: 4103, isSpecialHighCost: true, groupNote: "High-cost DAP exception" }
]);

const HANDWRITTEN_SIX_COUNTRY_AVERAGE_INR = Number(
  (
    HANDWRITTEN_REFERENCE_RATES.filter((r) => !r.isSpecialHighCost).reduce((sum, r) => sum + r.ownerReferenceINR, 0) /
    HANDWRITTEN_REFERENCE_RATES.filter((r) => !r.isSpecialHighCost).length
  ).toFixed(2)
);

const SANCTIONED_DESTINATION_CODES = new Set(["KP", "IR", "SY", "CU"]);

// Environment-isolated in-memory caches: Map<`${env}:${iso2}`, record>
const memoryResearchByKey = new Map();
let memoryFormulaConfig = { ...DEFAULT_COST_FORMULA_CONFIG };
let loadedFromDiskOnce = false;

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

function makeResearchKey(environment, countryCode) {
  const env = String(environment || "production").trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
  const iso = String(countryCode || "").trim().toUpperCase();
  return `${env}:${iso}`;
}

function normalizeFormulaConfig(input = {}) {
  const num = (v, def, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, Number(n.toFixed(2))));
  };
  return {
    gstPercent: num(input.gstPercent, DEFAULT_COST_FORMULA_CONFIG.gstPercent, 0, 50),
    dispatchBufferINR: num(input.dispatchBufferINR, DEFAULT_COST_FORMULA_CONFIG.dispatchBufferINR, 0, 10000),
    gstAppliesToBaseFreight:
      input.gstAppliesToBaseFreight !== undefined
        ? Boolean(input.gstAppliesToBaseFreight)
        : DEFAULT_COST_FORMULA_CONFIG.gstAppliesToBaseFreight,
    gstAppliesToAdditionalCharges:
      input.gstAppliesToAdditionalCharges !== undefined
        ? Boolean(input.gstAppliesToAdditionalCharges)
        : DEFAULT_COST_FORMULA_CONFIG.gstAppliesToAdditionalCharges,
    flagGstVerificationNeeded: Boolean(input.flagGstVerificationNeeded),
    staleQuoteDays: Math.round(num(input.staleQuoteDays, DEFAULT_COST_FORMULA_CONFIG.staleQuoteDays, 1, 180)),
    minMarginPercent: num(input.minMarginPercent, DEFAULT_COST_FORMULA_CONFIG.minMarginPercent, -100, 90),
    profitabilitySafetyBufferINR: num(
      input.profitabilitySafetyBufferINR,
      DEFAULT_COST_FORMULA_CONFIG.profitabilitySafetyBufferINR,
      0,
      50000
    ),
    estimatedDomesticPaymentFeePercent: num(
      input.estimatedDomesticPaymentFeePercent,
      DEFAULT_COST_FORMULA_CONFIG.estimatedDomesticPaymentFeePercent,
      0,
      15
    ),
    estimatedInternationalPaymentFeePercent: num(
      input.estimatedInternationalPaymentFeePercent,
      DEFAULT_COST_FORMULA_CONFIG.estimatedInternationalPaymentFeePercent,
      0,
      15
    ),
    estimatedFxSpreadPercent: num(
      input.estimatedFxSpreadPercent,
      DEFAULT_COST_FORMULA_CONFIG.estimatedFxSpreadPercent,
      0,
      10
    )
  };
}

async function getFormulaConfig() {
  const ctrl = await shipglobalControlService.getControlConfig().catch(() => null);
  if (ctrl && ctrl.costFormulaConfig) {
    memoryFormulaConfig = normalizeFormulaConfig(ctrl.costFormulaConfig);
  }
  return { ...memoryFormulaConfig };
}

async function updateFormulaConfig(updates = {}, adminEmail = "Admin") {
  const merged = normalizeFormulaConfig({ ...memoryFormulaConfig, ...(updates || {}) });
  memoryFormulaConfig = merged;
  const ctrl = await shipglobalControlService.getControlConfig().catch(() => null);
  if (ctrl) {
    ctrl.costFormulaConfig = merged;
    ctrl.updatedAt = new Date().toISOString();
    ctrl.updatedBy = adminEmail;
    await shipglobalControlService.persistControlConfig(ctrl);
    await shipglobalControlService.writeAuditEvent("COST_FORMULA_UPDATED", "GLOBAL_FORMULA", merged, adminEmail);
  }
  return { ...memoryFormulaConfig };
}

/**
 * Exact Section 3 shipping cost breakdown.
 * Base Freight + Additional Courier Charges = Subtotal
 * GST = TaxableBase * gstPercent% (configurable per component)
 * Final Estimated Shipping Cost = Subtotal + GST + Dispatch Buffer
 */
function computeServiceCostBreakdown(serviceQuote = {}, costConfigInput = null) {
  const cfg = normalizeFormulaConfig(costConfigInput || memoryFormulaConfig);
  const rawBase = Number(serviceQuote.logisticFee ?? serviceQuote.baseFreightINR ?? serviceQuote.amount ?? 0);
  const baseFreightINR = Number.isFinite(rawBase) && rawBase >= 0 ? Number(rawBase.toFixed(2)) : 0;

  let additionalChargesINR = 0;
  if (
    serviceQuote.additionalCharges !== undefined &&
    serviceQuote.additionalCharges !== null &&
    Number.isFinite(Number(serviceQuote.additionalCharges))
  ) {
    additionalChargesINR = Number(Math.max(0, Number(serviceQuote.additionalCharges)).toFixed(2));
  } else if (
    serviceQuote.subtotalFee !== undefined &&
    serviceQuote.subtotalFee !== null &&
    Number.isFinite(Number(serviceQuote.subtotalFee))
  ) {
    additionalChargesINR = Number(Math.max(0, Number(serviceQuote.subtotalFee) - baseFreightINR).toFixed(2));
  }

  const subtotalINR = Number((baseFreightINR + additionalChargesINR).toFixed(2));
  const taxableBaseINR = Number(
    (
      (cfg.gstAppliesToBaseFreight ? baseFreightINR : 0) +
      (cfg.gstAppliesToAdditionalCharges ? additionalChargesINR : 0)
    ).toFixed(2)
  );
  const gstINR = Number(((taxableBaseINR * cfg.gstPercent) / 100).toFixed(2));
  const dispatchBufferINR = Number(cfg.dispatchBufferINR);
  const finalCostINR = Number((subtotalINR + gstINR + dispatchBufferINR).toFixed(2));
  const finalCostRoundedINR = Math.round(finalCostINR);

  return {
    baseFreightINR,
    additionalChargesINR,
    subtotalINR,
    taxableBaseINR,
    gstPercent: cfg.gstPercent,
    gstINR,
    dispatchBufferINR,
    finalCostINR,
    finalCostRoundedINR,
    dispatchBufferNote: `Includes ₹${dispatchBufferINR} internal dispatch/remote-area buffer (not a ShipGlobal carrier fee).`,
    gstAppliesToBaseFreight: cfg.gstAppliesToBaseFreight,
    gstAppliesToAdditionalCharges: cfg.gstAppliesToAdditionalCharges
  };
}

function parseTransitDays(estimatedDaysRaw) {
  const raw = String(estimatedDaysRaw || "").trim();
  if (!raw) {
    return { rawText: null, transitMinDays: null, transitMaxDays: null, avgTransitDays: null };
  }
  const rangeMatch = raw.match(/(\d+)\s*[-–to]+\s*(\d+)/i);
  if (rangeMatch) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
      return {
        rawText: raw,
        transitMinDays: min,
        transitMaxDays: max,
        avgTransitDays: Number(((min + max) / 2).toFixed(1))
      };
    }
  }
  const singleMatch = raw.match(/(\d+)/);
  if (singleMatch) {
    const val = Number(singleMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { rawText: raw, transitMinDays: val, transitMaxDays: val, avgTransitDays: val };
    }
  }
  return { rawText: raw, transitMinDays: null, transitMaxDays: null, avgTransitDays: null };
}

/**
 * Classifies DDP vs DAP and service restrictions using actual ShipGlobal API fields.
 * Never equates DAP ("Duties will be charged" / "Duties may apply") with DDP.
 */
function classifyServiceTerms(serviceQuote = {}) {
  const title = String(serviceQuote.service || serviceQuote.title || "").trim();
  const titleLower = title.toLowerCase();
  const notes = String(serviceQuote.notes || "").trim();
  const notesLower = notes.toLowerCase();

  let ddpDapStatus = "UNVERIFIED";
  let dutiesIncluded = false;
  let ddpDapLabel = "Unverified Duties";

  if (
    /duties?\s+(will|may|might)\s+be\s+charged|duties?\s+may\s+apply|duties?\s+payable|\bdap\b|\bddu\b|recipient\s+pays/i.test(
      notesLower
    )
  ) {
    ddpDapStatus = "DAP";
    dutiesIncluded = false;
    ddpDapLabel = "DAP (Recipient Pays Duties)";
  } else if (/\bddp\b|duties?\s+included|duty\s+paid/i.test(`${notesLower} ${titleLower}`)) {
    ddpDapStatus = "DDP";
    dutiesIncluded = true;
    ddpDapLabel = "DDP (Clearance Included)";
  } else if (/^(fedex|ups|dhl|aramex)\b/i.test(titleLower) || /\bworldwide\b/i.test(titleLower)) {
    ddpDapStatus = "DAP";
    dutiesIncluded = false;
    ddpDapLabel = "DAP (Recipient Pays Duties)";
  } else if (
    /^shipglobal\s+(direct|direct commercial|first class|premium|usps special|ca post special|ca ecommerce special|au post special|economy|express)/i.test(
      titleLower
    )
  ) {
    ddpDapStatus = "DDP";
    dutiesIncluded = true;
    ddpDapLabel = "DDP (ShipGlobal Prepaid Lane)";
  }

  const restrictions = [];
  if (/eatables|cosmetic|wooden|not allowed|prohibited/i.test(notesLower)) {
    restrictions.push(notes || "Cargo restriction noted by carrier");
  }
  const hasCancellationLock = /cancellation not allowed/i.test(notesLower);
  if (hasCancellationLock) {
    restrictions.push(notes);
  }

  return {
    ddpDapStatus,
    dutiesIncluded,
    ddpDapLabel,
    hasRestrictions: restrictions.length > 0,
    hasCancellationLock,
    restrictionSummary: restrictions.join("; ") || null,
    rawNotes: notes || null
  };
}

/**
 * Evaluates all courier quotes for a destination & selects:
 * - BEST_VALUE (default recommended: balanced cost + transit + DDP priority)
 * - ECONOMY (lowest valid cost with acceptable conditions; keeps DDP/DAP separate)
 * - PREMIUM (fastest verified service with justified speed improvement)
 */
function evaluateAndClassifyServices(rawServices = [], costConfigInput = null) {
  const cfg = normalizeFormulaConfig(costConfigInput || memoryFormulaConfig);
  const evaluated = (Array.isArray(rawServices) ? rawServices : [])
    .filter((s) => s && typeof s === "object" && (s.service || s.title))
    .map((s) => {
      const serviceName = String(s.service || s.title).trim();
      const breakdown = computeServiceCostBreakdown(s, cfg);
      const transit = parseTransitDays(s.estimatedDays || s.transit_time);
      const terms = classifyServiceTerms({ service: serviceName, notes: s.notes });
      const hasClearFees =
        Number.isFinite(breakdown.baseFreightINR) &&
        breakdown.baseFreightINR > 0 &&
        Number.isFinite(breakdown.finalCostINR) &&
        breakdown.finalCostINR > 0;
      const hasValidDeliveryEstimate = transit.avgTransitDays !== null && transit.avgTransitDays > 0;
      const eligibleForAutoRecommend = hasClearFees && hasValidDeliveryEstimate && terms.ddpDapStatus !== "UNVERIFIED";

      return {
        service: serviceName,
        courierName: String(s.courierName || serviceName).trim(),
        ...breakdown,
        estimatedDays: transit.rawText,
        transitMinDays: transit.transitMinDays,
        transitMaxDays: transit.transitMaxDays,
        avgTransitDays: transit.avgTransitDays,
        ddpDapStatus: terms.ddpDapStatus,
        dutiesIncluded: terms.dutiesIncluded,
        ddpDapLabel: terms.ddpDapLabel,
        hasRestrictions: terms.hasRestrictions,
        hasCancellationLock: terms.hasCancellationLock,
        restrictionSummary: terms.restrictionSummary,
        notes: terms.rawNotes,
        hasClearFees,
        hasValidDeliveryEstimate,
        eligibleForAutoRecommend,
        classifications: [],
        score: null
      };
    });

  const eligible = evaluated.filter((e) => e.eligibleForAutoRecommend);
  if (eligible.length === 0) {
    return {
      services: evaluated,
      bestValueService: null,
      economyService: null,
      premiumService: null,
      dapOnlyMarket: false,
      requiresManualReview: evaluated.length > 0,
      selectionWarning:
        evaluated.length > 0
          ? "Available courier quotes lack verified delivery estimates, clear fees, or known DDP/DAP status."
          : "No courier quotes returned."
    };
  }

  const ddpEligible = eligible.filter((e) => e.ddpDapStatus === "DDP");
  const primaryPool = ddpEligible.length > 0 ? ddpEligible : eligible;
  const dapOnlyMarket = ddpEligible.length === 0;

  const minCost = Math.min(...primaryPool.map((e) => e.finalCostINR));
  const minTransit = Math.min(...primaryPool.map((e) => e.avgTransitDays));

  for (const item of primaryPool) {
    const costRatio = item.finalCostINR / Math.max(1, minCost);
    const transitRatio = item.avgTransitDays / Math.max(1, minTransit);
    const restrictionPenalty =
      (item.hasRestrictions && !item.hasCancellationLock ? 0.08 : 0) + (item.hasCancellationLock ? 0.02 : 0);
    item.score = Number((costRatio * 0.65 + transitRatio * 0.35 + restrictionPenalty).toFixed(4));
  }

  const rankedBestValue = [...primaryPool].sort(
    (a, b) => a.score - b.score || a.finalCostINR - b.finalCostINR || a.avgTransitDays - b.avgTransitDays
  );
  const bestValue = rankedBestValue[0];
  bestValue.classifications.push("BEST_VALUE");

  // Economy: lowest cost in DDP pool first; if no DDP exists, lowest eligible DAP explicitly marked
  const economyPool = [...primaryPool].sort((a, b) => a.finalCostINR - b.finalCostINR || a.avgTransitDays - b.avgTransitDays);
  const economy = economyPool[0];
  if (!economy.classifications.includes("ECONOMY")) economy.classifications.push("ECONOMY");

  // Also check if a DAP option is cheaper than DDP Economy so Admin never misses a DAP/DDP trade-off note
  const cheapestOverall = [...eligible].sort((a, b) => a.finalCostINR - b.finalCostINR)[0];
  const dapCheaperNote =
    ddpEligible.length > 0 && cheapestOverall && cheapestOverall.ddpDapStatus === "DAP" && cheapestOverall.finalCostINR < bestValue.finalCostINR
      ? `Note: ${cheapestOverall.service} is ₹${cheapestOverall.finalCostINR} (cheaper), but marked DAP — excluded from Best Value to protect customers from unexpected destination duties.`
      : null;

  // Premium: fastest verified delivery across all eligible services (must be faster than Best Value or express courier)
  const fastestPool = [...eligible].sort(
    (a, b) => a.avgTransitDays - b.avgTransitDays || a.finalCostINR - b.finalCostINR
  );
  const fastest = fastestPool.find((c) => c.avgTransitDays < bestValue.avgTransitDays) || fastestPool[0];
  if (fastest && !fastest.classifications.includes("PREMIUM")) {
    fastest.classifications.push("PREMIUM");
  }

  const speedGain = fastest && bestValue ? Number((bestValue.avgTransitDays - fastest.avgTransitDays).toFixed(1)) : 0;
  const premiumDelta = fastest && bestValue ? Number((fastest.finalCostINR - bestValue.finalCostINR).toFixed(2)) : 0;

  return {
    services: evaluated,
    bestValueService: {
      ...bestValue,
      selectionReason: dapOnlyMarket
        ? `Only DAP services available here (${bestValue.service}, ${bestValue.estimatedDays || "transit n/a"}). Recipient may owe customs duties.`
        : `Selected for balanced final cost (₹${bestValue.finalCostRoundedINR}), delivery speed (${bestValue.estimatedDays}), and DDP customs handling.`
    },
    economyService: {
      ...economy,
      selectionReason: `Lowest eligible ${economy.ddpDapStatus} total cost (₹${economy.finalCostRoundedINR}, ${economy.estimatedDays}).`
    },
    premiumService: fastest
      ? {
          ...fastest,
          speedGainDays: speedGain,
          premiumDeltaINR: premiumDelta,
          selectionReason:
            fastest.service === bestValue.service
              ? `Best Value service is already among the fastest verified options (${fastest.estimatedDays}).`
              : `${speedGain > 0 ? `${speedGain} days faster` : "Priority express"} (${fastest.estimatedDays}, +₹${Math.round(premiumDelta)} vs Best Value; ${fastest.ddpDapLabel}).`
        }
      : null,
    dapOnlyMarket,
    dapCheaperNote,
    requiresManualReview: false,
    selectionWarning: dapOnlyMarket
      ? "No DDP courier returned for this destination; recommended option is DAP (recipient pays destination duties)."
      : null
  };
}

function suggestRateGroupFromCost(finalCostINR, dapOnlyMarket = false) {
  const cost = Number(finalCostINR);
  if (!Number.isFinite(cost) || cost <= 0) return "SPECIAL";
  if (cost > 2800 || (dapOnlyMarket && cost > 2200)) return "SPECIAL";
  if (cost <= 1300) return "ECONOMY";
  if (cost <= 1950) return "STANDARD";
  return "PREMIUM";
}

function loadSnapshotFromDiskOnce() {
  if (loadedFromDiskOnce) return;
  loadedFromDiskOnce = true;
  if (!fs.existsSync(SNAPSHOT_FILE_PATH)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE_PATH, "utf8"));
    const records = Array.isArray(raw?.records) ? raw.records : [];
    for (const rec of records) {
      if (!rec || !rec.countryCode) continue;
      const env = rec.environment === "sandbox" ? "sandbox" : "production";
      memoryResearchByKey.set(makeResearchKey(env, rec.countryCode), { ...rec, environment: env });
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function saveSnapshotToDisk() {
  if (process.env.NODE_ENV === "test") return;
  try {
    const all = Array.from(memoryResearchByKey.values())
      .sort((a, b) => `${a.environment}:${a.countryCode}`.localeCompare(`${b.environment}:${b.countryCode}`))
      .map(({ evaluatedServices: _omitEval, ...rest }) => rest);
    const lines = [
      "{",
      `  "generatedAt": ${JSON.stringify(new Date().toISOString())},`,
      `  "count": ${all.length},`,
      `  "note": "Sanitized ShipGlobal API rate research snapshot (zero credentials stored).",`,
      '  "records": ['
    ];
    for (let i = 0; i < all.length; i++) {
      lines.push(`    ${JSON.stringify(all[i])}${i < all.length - 1 ? "," : ""}`);
    }
    lines.push("  ]");
    lines.push("}");
    fs.writeFileSync(SNAPSHOT_FILE_PATH, lines.join("\n") + "\n", "utf8");
  } catch {
    // ignore read-only filesystem on serverless
  }
}

async function ensureResearchLoaded(environment = "production") {
  loadSnapshotFromDiskOnce();
  const db = await getDbSafe();
  if (db) {
    try {
      const env = environment === "sandbox" ? "sandbox" : "production";
      const rows = await db.collection(RESEARCH_COLLECTION).find({ environment: env }).toArray();
      for (const row of rows) {
        if (row && row.countryCode) {
          memoryResearchByKey.set(makeResearchKey(env, row.countryCode), { ...row, environment: env });
        }
      }
    } catch {
      // fall back to disk/memory
    }
  }
}

async function persistResearchRecord(record) {
  const key = makeResearchKey(record.environment, record.countryCode);
  memoryResearchByKey.set(key, record);
  const db = await getDbSafe();
  if (db) {
    try {
      await db
        .collection(RESEARCH_COLLECTION)
        .updateOne(
          { environment: record.environment, countryCode: record.countryCode },
          { $set: record },
          { upsert: true }
        );
    } catch {
      // keep memory + disk fallback
    }
  }
}

/**
 * Queries ShipGlobal Rate Calculator for one destination under BOTH:
 * - Primary 35x30x5 cm (1 kg dead weight -> 1.05 kg volumetric)
 * - Sensitivity 35x30x10 cm (1 kg dead weight -> 2.10 kg volumetric)
 * Keeps environments and dimension scenarios strictly isolated.
 */
async function researchSingleDestination({
  countryCode,
  environment = "production",
  postcodeOverride = "",
  weightKg = PRIMARY_SCENARIO.weightKg,
  includeSensitivity = true,
  forceRefresh = false,
  fetchImpl = null,
  costConfig = null
} = {}) {
  const iso2 = String(countryCode || "").trim().toUpperCase();
  const env = String(environment || "production").trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
  const countryMeta = worldwideCountries.find((c) => c.code === iso2);
  const countryName = countryMeta?.name || iso2;
  const rep = getRepresentativePostcodeInfo(iso2, countryName);
  const usedPostcode = String(postcodeOverride || rep.postcode || "").trim();
  const formulaCfg = normalizeFormulaConfig(costConfig || (await getFormulaConfig()));
  const nowIso = new Date().toISOString();

  if (iso2 === "IN") {
    const rec = {
      countryCode: "IN",
      countryName: "India",
      environment: env,
      verificationStatus: "DOMESTIC",
      sanctionedByPolicy: false,
      testWeightKg: weightKg,
      dimensionsText: `${PRIMARY_SCENARIO.lengthCm} × ${PRIMARY_SCENARIO.breadthCm} × ${PRIMARY_SCENARIO.heightCm} cm`,
      volumetricWeightKg: PRIMARY_SCENARIO.expectedVolumetricKg,
      billableWeightKg: weightKg,
      billedWeightGrams: null,
      postcodeUsed: usedPostcode,
      postcodeNote: rep.note,
      servicesCount: 0,
      evaluatedServices: [],
      bestValueService: null,
      economyService: null,
      premiumService: null,
      dapOnlyMarket: false,
      suggestedRateGroup: "DOMESTIC",
      sensitivityScenario: null,
      rawSummary: { domesticOrigin: true },
      errorMessage: null,
      errorCode: null,
      lastCheckedAt: nowIso
    };
    await persistResearchRecord(rec);
    return rec;
  }

  if (!usedPostcode && rep.postalSystem === "UNVERIFIED") {
    const rec = {
      countryCode: iso2,
      countryName,
      environment: env,
      verificationStatus: "UNVERIFIED",
      sanctionedByPolicy: SANCTIONED_DESTINATION_CODES.has(iso2),
      testWeightKg: weightKg,
      dimensionsText: `${PRIMARY_SCENARIO.lengthCm} × ${PRIMARY_SCENARIO.breadthCm} × ${PRIMARY_SCENARIO.heightCm} cm`,
      volumetricWeightKg: PRIMARY_SCENARIO.expectedVolumetricKg,
      billableWeightKg: null,
      billedWeightGrams: null,
      postcodeUsed: "",
      postcodeNote: "Missing verified representative postcode — requires manual Admin lookup",
      servicesCount: 0,
      evaluatedServices: [],
      bestValueService: null,
      economyService: null,
      premiumService: null,
      dapOnlyMarket: false,
      suggestedRateGroup: "SPECIAL",
      sensitivityScenario: null,
      rawSummary: null,
      errorMessage: "No verified postcode available for automated lookup.",
      errorCode: "UNVERIFIED_POSTCODE",
      lastCheckedAt: nowIso
    };
    await persistResearchRecord(rec);
    return rec;
  }

  const runScenario = async (scenario) => {
    const res = await shipglobalService.calculateRates(
      {
        packageWeightKg: weightKg || scenario.weightKg,
        packageLengthCm: scenario.lengthCm,
        packageBreadthCm: scenario.breadthCm,
        packageHeightCm: scenario.heightCm,
        countryIsoCode2: iso2,
        postcode: usedPostcode
      },
      {
        configOverrides: { environment: env },
        fetchImpl: fetchImpl || undefined,
        timeoutMs: 12000,
        maxRetries: 1,
        allowEmptyPostcode: rep.postalSystem === "NO_NATIONAL_POSTAL_CODE"
      }
    );
    const volKg = Number(((scenario.lengthCm * scenario.breadthCm * scenario.heightCm) / 5000).toFixed(2));
    const billedKg = res.billedWeight ? Number((Number(res.billedWeight) / 1000).toFixed(3)) : null;
    const evaluation = evaluateAndClassifyServices(res.services || [], formulaCfg);
    return {
      scenarioId: scenario.id,
      dimensionsText: `${scenario.lengthCm} × ${scenario.breadthCm} × ${scenario.heightCm} cm`,
      deadWeightKg: weightKg || scenario.weightKg,
      volumetricWeightKg: volKg,
      billedWeightGrams: res.billedWeight || null,
      billableWeightKg: billedKg ?? Math.max(weightKg || scenario.weightKg, volKg),
      providerCurrency: res.providerCurrency || "INR",
      servicesCount: (res.services || []).length,
      evaluation,
      rawServices: (res.services || []).map((s) => ({
        title: s.service,
        courierName: s.courierName,
        logisticFee: s.logisticFee,
        subtotalFee: s.subtotalFee,
        additionalCharges: s.additionalCharges,
        estimatedDays: s.estimatedDays,
        notes: s.notes || ""
      }))
    };
  };

  try {
    if (forceRefresh) {
      shipglobalService.clearRateCache();
    }
    const primary = await runScenario(PRIMARY_SCENARIO);
    let sensitivity = null;
    if (includeSensitivity) {
      try {
        const sens = await runScenario(SENSITIVITY_SCENARIO);
        sensitivity = {
          scenarioId: sens.scenarioId,
          dimensionsText: sens.dimensionsText,
          deadWeightKg: sens.deadWeightKg,
          volumetricWeightKg: sens.volumetricWeightKg,
          billedWeightGrams: sens.billedWeightGrams,
          billableWeightKg: sens.billableWeightKg,
          servicesCount: sens.servicesCount,
          bestValueService: sens.evaluation.bestValueService
            ? {
                service: sens.evaluation.bestValueService.service,
                baseFreightINR: sens.evaluation.bestValueService.baseFreightINR,
                additionalChargesINR: sens.evaluation.bestValueService.additionalChargesINR,
                subtotalINR: sens.evaluation.bestValueService.subtotalINR,
                gstINR: sens.evaluation.bestValueService.gstINR,
                dispatchBufferINR: sens.evaluation.bestValueService.dispatchBufferINR,
                finalCostINR: sens.evaluation.bestValueService.finalCostINR,
                finalCostRoundedINR: sens.evaluation.bestValueService.finalCostRoundedINR,
                estimatedDays: sens.evaluation.bestValueService.estimatedDays,
                ddpDapStatus: sens.evaluation.bestValueService.ddpDapStatus
              }
            : null,
          economyService: sens.evaluation.economyService
            ? {
                service: sens.evaluation.economyService.service,
                finalCostRoundedINR: sens.evaluation.economyService.finalCostRoundedINR
              }
            : null
        };
      } catch (sensErr) {
        sensitivity = {
          scenarioId: SENSITIVITY_SCENARIO.id,
          dimensionsText: `${SENSITIVITY_SCENARIO.lengthCm} × ${SENSITIVITY_SCENARIO.breadthCm} × ${SENSITIVITY_SCENARIO.heightCm} cm`,
          volumetricWeightKg: SENSITIVITY_SCENARIO.expectedVolumetricKg,
          errorMessage: sensErr?.message || "Sensitivity query failed"
        };
      }
    }

    const best = primary.evaluation.bestValueService;
    const verificationStatus =
      primary.servicesCount > 0 && best
        ? "VERIFIED"
        : primary.servicesCount > 0
          ? "UNVERIFIED"
          : "FAILED";

    const rec = {
      countryCode: iso2,
      countryName,
      environment: env,
      verificationStatus,
      sanctionedByPolicy: SANCTIONED_DESTINATION_CODES.has(iso2),
      testWeightKg: primary.deadWeightKg,
      dimensionsText: primary.dimensionsText,
      volumetricWeightKg: primary.volumetricWeightKg,
      billableWeightKg: primary.billableWeightKg,
      billedWeightGrams: primary.billedWeightGrams,
      postcodeUsed: usedPostcode,
      postcodeNote: rep.note,
      servicesCount: primary.servicesCount,
      evaluatedServices: primary.evaluation.services,
      bestValueService: best,
      economyService: primary.evaluation.economyService,
      premiumService: primary.evaluation.premiumService,
      dapOnlyMarket: primary.evaluation.dapOnlyMarket,
      dapCheaperNote: primary.evaluation.dapCheaperNote || null,
      selectionWarning: primary.evaluation.selectionWarning || null,
      suggestedRateGroup: best ? suggestRateGroupFromCost(best.finalCostRoundedINR, primary.evaluation.dapOnlyMarket) : "SPECIAL",
      sensitivityScenario: sensitivity,
      rawSummary: {
        providerCurrency: primary.providerCurrency,
        services: primary.rawServices
      },
      errorMessage:
        primary.servicesCount === 0
          ? "ShipGlobal returned 0 courier services for this destination/postcode."
          : primary.evaluation.selectionWarning || null,
      errorCode: primary.servicesCount === 0 ? "NO_SERVICES_AVAILABLE" : null,
      lastCheckedAt: nowIso
    };
    await persistResearchRecord(rec);
    return rec;
  } catch (err) {
    const isDisabledOrUnconfigured =
      err?.errorCode === "SHIPGLOBAL_API_DISABLED" ||
      err?.errorCode === "SHIPGLOBAL_MASTER_DISABLED" ||
      err?.errorCode === "SHIPGLOBAL_NOT_CONFIGURED";
    const rec = {
      countryCode: iso2,
      countryName,
      environment: env,
      verificationStatus: isDisabledOrUnconfigured ? "UNVERIFIED" : "FAILED",
      sanctionedByPolicy: SANCTIONED_DESTINATION_CODES.has(iso2),
      testWeightKg: weightKg,
      dimensionsText: `${PRIMARY_SCENARIO.lengthCm} × ${PRIMARY_SCENARIO.breadthCm} × ${PRIMARY_SCENARIO.heightCm} cm`,
      volumetricWeightKg: PRIMARY_SCENARIO.expectedVolumetricKg,
      billableWeightKg: null,
      billedWeightGrams: null,
      postcodeUsed: usedPostcode,
      postcodeNote: rep.note,
      servicesCount: 0,
      evaluatedServices: [],
      bestValueService: null,
      economyService: null,
      premiumService: null,
      dapOnlyMarket: false,
      suggestedRateGroup: "SPECIAL",
      sensitivityScenario: null,
      rawSummary: null,
      errorMessage: err?.message || "ShipGlobal rate query failed",
      errorCode: err?.errorCode || "RATE_QUERY_FAILED",
      httpStatus: err?.httpStatus || 502,
      lastCheckedAt: nowIso
    };
    await persistResearchRecord(rec);
    return rec;
  }
}

async function researchGlobalRatesBatch({
  countryCodes = null,
  environment = "production",
  includeSensitivity = true,
  concurrency = 4,
  delayMs = 80,
  forceRefresh = false,
  fetchImpl = null,
  adminEmail = "Admin"
} = {}) {
  await ensureResearchLoaded(environment);
  const formulaCfg = await getFormulaConfig();
  const targetList = Array.isArray(countryCodes) && countryCodes.length > 0
    ? countryCodes.map((c) => String(c || "").trim().toUpperCase()).filter(Boolean)
    : worldwideCountries.map((c) => c.code);

  const workerCount = Math.max(1, Math.min(8, Number(concurrency) || 4));
  let idx = 0;
  const results = [];

  async function runWorker() {
    while (idx < targetList.length) {
      const currentIndex = idx++;
      const code = targetList[currentIndex];
      const rec = await researchSingleDestination({
        countryCode: code,
        environment,
        includeSensitivity,
        forceRefresh,
        fetchImpl,
        costConfig: formulaCfg
      });
      results.push(rec);
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  saveSnapshotToDisk();

  const counts = {
    total: results.length,
    verified: results.filter((r) => r.verificationStatus === "VERIFIED").length,
    unverified: results.filter((r) => r.verificationStatus === "UNVERIFIED").length,
    failed: results.filter((r) => r.verificationStatus === "FAILED").length,
    domestic: results.filter((r) => r.verificationStatus === "DOMESTIC").length
  };

  await shipglobalControlService.writeAuditEvent(
    "GLOBAL_RATE_RESEARCH_BATCH",
    environment.toUpperCase(),
    counts,
    adminEmail
  );

  return { success: true, environment, counts, results };
}

function isQuoteStale(lastCheckedAt, staleDays = 14) {
  if (!lastCheckedAt) return true;
  const ts = new Date(lastCheckedAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts > staleDays * 24 * 60 * 60 * 1000;
}

/**
 * Combines 195 countries, latest environment-specific API research,
 * and manually controlled business rates (`shipglobal_country_pricing`)
 * while protecting manual overrides from being silently replaced.
 */
async function getGlobalRatesTable({
  environment = "production",
  search = "",
  rateGroup = "ALL",
  verification = "ALL",
  ddpFilter = "ALL",
  staleOnly = false
} = {}) {
  const env = String(environment || "production").trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
  await ensureResearchLoaded(env);
  const [formulaCfg, businessCountries] = await Promise.all([
    getFormulaConfig(),
    shipglobalControlService.listCountryPricing()
  ]);

  const bizMap = new Map(businessCountries.map((c) => [c.countryCode, c]));
  const rows = worldwideCountries.map((w) => {
    const code = w.code;
    const rec = memoryResearchByKey.get(makeResearchKey(env, code)) || null;
    const biz = bizMap.get(code) || null;
    const rep = getRepresentativePostcodeInfo(code, w.name);

    // Recompute breakdown dynamically with current Admin GST & dispatch buffer settings
    let evaluatedServices = [];
    let liveEval = null;
    if (rec && Array.isArray(rec.rawSummary?.services) && rec.rawSummary.services.length > 0) {
      liveEval = evaluateAndClassifyServices(
        rec.rawSummary.services.map((s) => ({
          service: s.title || s.service,
          courierName: s.courierName,
          logisticFee: s.logisticFee,
          subtotalFee: s.subtotalFee,
          additionalCharges: s.additionalCharges,
          estimatedDays: s.estimatedDays,
          notes: s.notes
        })),
        formulaCfg
      );
      evaluatedServices = liveEval.services;
    } else if (rec && Array.isArray(rec.evaluatedServices)) {
      evaluatedServices = rec.evaluatedServices;
    }

    const best = liveEval?.bestValueService || rec?.bestValueService || null;
    const econ = liveEval?.economyService || rec?.economyService || null;
    const prem = liveEval?.premiumService || rec?.premiumService || null;

    // Also recompute 35x30x10 sensitivity dynamically if raw values exist on snapshot
    let sensitivity = rec?.sensitivityScenario || null;
    if (sensitivity && sensitivity.bestValueService && Number.isFinite(Number(sensitivity.bestValueService.baseFreightINR))) {
      const sBreak = computeServiceCostBreakdown(
        {
          logisticFee: sensitivity.bestValueService.baseFreightINR,
          additionalCharges: sensitivity.bestValueService.additionalChargesINR,
          subtotalFee: sensitivity.bestValueService.subtotalINR
        },
        formulaCfg
      );
      sensitivity = {
        ...sensitivity,
        bestValueService: {
          ...sensitivity.bestValueService,
          ...sBreak
        }
      };
    }

    const verificationStatus = rec?.verificationStatus || (code === "IN" ? "DOMESTIC" : "UNVERIFIED");
    const lastCheckedAt = rec?.lastCheckedAt || null;
    const stale = verificationStatus === "VERIFIED" ? isQuoteStale(lastCheckedAt, formulaCfg.staleQuoteDays) : false;

    const effectiveRateGroup = biz?.rateGroup || (best ? suggestRateGroupFromCost(best.finalCostRoundedINR, liveEval?.dapOnlyMarket ?? rec?.dapOnlyMarket) : "SPECIAL");
    const manualLocked = Boolean(
      biz && (biz.manualOverrideLocked || biz.rateSource === "Manual" || biz.rateSource === "Verified research")
    );

    return {
      countryCode: code,
      countryName: w.name,
      flag: w.flag,
      currency: w.currency,
      environment: env,
      testWeightKg: rec?.testWeightKg ?? 1,
      dimensionsText: rec?.dimensionsText ?? `${PRIMARY_SCENARIO.lengthCm} × ${PRIMARY_SCENARIO.breadthCm} × ${PRIMARY_SCENARIO.heightCm} cm`,
      volumetricWeightKg: rec?.volumetricWeightKg ?? PRIMARY_SCENARIO.expectedVolumetricKg,
      billableWeightKg: rec?.billableWeightKg ?? null,
      billedWeightGrams: rec?.billedWeightGrams ?? null,
      postcodeUsed: rec?.postcodeUsed || rep.postcode || "",
      postcodeNote: rec?.postcodeNote || rep.note,
      baseFreightINR: best?.baseFreightINR ?? null,
      additionalChargesINR: best?.additionalChargesINR ?? null,
      subtotalINR: best?.subtotalINR ?? null,
      gstPercent: formulaCfg.gstPercent,
      gstINR: best?.gstINR ?? null,
      dispatchBufferINR: best ? formulaCfg.dispatchBufferINR : null,
      finalCostINR: best?.finalCostINR ?? null,
      finalCostRoundedINR: best?.finalCostRoundedINR ?? null,
      bestValueService: best,
      bestValueServiceName: best?.service || null,
      economyService: econ,
      premiumService: prem,
      deliveryEstimate: best?.estimatedDays || null,
      ddpDapStatus: best?.ddpDapStatus || (rec?.dapOnlyMarket ? "DAP" : "NONE"),
      ddpDapLabel: best?.ddpDapLabel || "Not Quoted",
      dapOnlyMarket: Boolean(liveEval?.dapOnlyMarket ?? rec?.dapOnlyMarket),
      dapCheaperNote: liveEval?.dapCheaperNote || rec?.dapCheaperNote || null,
      servicesCount: rec?.servicesCount ?? 0,
      evaluatedServices,
      sensitivityScenario: sensitivity,
      rateGroup: effectiveRateGroup,
      businessRatePerKgINR: biz?.ratePerKgINR ?? null,
      businessEnabled: biz ? Boolean(biz.enabled) : false,
      businessRateSource: biz?.rateSource || null,
      manualOverrideLocked: manualLocked,
      sanctionedByPolicy: SANCTIONED_DESTINATION_CODES.has(code),
      verificationStatus,
      isStale: stale,
      errorMessage: rec?.errorMessage || null,
      errorCode: rec?.errorCode || null,
      lastCheckedAt
    };
  });

  const q = String(search || "").trim().toLowerCase();
  const rgFilter = String(rateGroup || "ALL").trim().toUpperCase();
  const verFilter = String(verification || "ALL").trim().toUpperCase();
  const ddpF = String(ddpFilter || "ALL").trim().toUpperCase();

  const filtered = rows.filter((row) => {
    if (q && !row.countryName.toLowerCase().includes(q) && !row.countryCode.toLowerCase().includes(q)) return false;
    if (rgFilter !== "ALL" && row.rateGroup !== rgFilter) return false;
    if (verFilter !== "ALL" && row.verificationStatus !== verFilter) return false;
    if (ddpF !== "ALL" && row.ddpDapStatus !== ddpF) return false;
    if (staleOnly && !row.isStale) return false;
    return true;
  });

  const summary = {
    totalDestinations: rows.length,
    verifiedCount: rows.filter((r) => r.verificationStatus === "VERIFIED").length,
    failedCount: rows.filter((r) => r.verificationStatus === "FAILED").length,
    unverifiedCount: rows.filter((r) => r.verificationStatus === "UNVERIFIED").length,
    domesticCount: rows.filter((r) => r.verificationStatus === "DOMESTIC").length,
    ddpAvailableCount: rows.filter((r) => r.ddpDapStatus === "DDP").length,
    dapOnlyCount: rows.filter((r) => r.verificationStatus === "VERIFIED" && r.ddpDapStatus === "DAP").length,
    staleCount: rows.filter((r) => r.isStale).length,
    manualLockedCount: rows.filter((r) => r.manualOverrideLocked).length
  };

  return {
    success: true,
    environment: env,
    formulaConfig: formulaCfg,
    primaryScenario: PRIMARY_SCENARIO,
    sensitivityScenario: SENSITIVITY_SCENARIO,
    summary,
    rows: filtered
  };
}

function buildHandwrittenComparison(rows = []) {
  const byCode = new Map(rows.map((r) => [r.countryCode, r]));
  const comparisons = HANDWRITTEN_REFERENCE_RATES.map((ref) => {
    const live = byCode.get(ref.countryCode) || null;
    const apiRate = live?.finalCostRoundedINR ?? null;
    const diffINR = apiRate !== null ? Number((apiRate - ref.ownerReferenceINR).toFixed(2)) : null;
    const diffPercent =
      apiRate !== null && ref.ownerReferenceINR > 0
        ? Number((((apiRate - ref.ownerReferenceINR) / ref.ownerReferenceINR) * 100).toFixed(2))
        : null;
    return {
      countryCode: ref.countryCode,
      countryName: ref.countryName,
      isSpecialHighCost: ref.isSpecialHighCost,
      groupNote: ref.groupNote,
      ownerReferenceINR: ref.ownerReferenceINR,
      newlyCalculatedApiRateINR: apiRate,
      bestValueService: live?.bestValueServiceName || null,
      apiBaseFreightINR: live?.baseFreightINR ?? null,
      apiAdditionalChargesINR: live?.additionalChargesINR ?? null,
      apiSubtotalINR: live?.subtotalINR ?? null,
      apiGstINR: live?.gstINR ?? null,
      apiDispatchBufferINR: live?.dispatchBufferINR ?? null,
      ddpDapStatus: live?.ddpDapStatus || "UNVERIFIED",
      configuredBusinessRateINR: live?.businessRatePerKgINR ?? null,
      differenceINR: diffINR,
      differencePercent: diffPercent,
      verificationStatus: live?.verificationStatus || "UNVERIFIED",
      lastCheckedAt: live?.lastCheckedAt || null
    };
  });

  const liveSix = comparisons.filter((c) => !c.isSpecialHighCost && c.newlyCalculatedApiRateINR !== null);
  const liveSixAverageINR =
    liveSix.length === 6
      ? Number((liveSix.reduce((s, c) => s + c.newlyCalculatedApiRateINR, 0) / 6).toFixed(2))
      : null;

  return {
    sixCountryAverageReferenceINR: HANDWRITTEN_SIX_COUNTRY_AVERAGE_INR,
    liveSixCountryAverageINR: liveSixAverageINR,
    comparisons
  };
}

/**
 * Applies verified API recommended costs ONLY to requested countries,
 * protecting manually approved rates unless `overwriteManualLocked: true`.
 */
async function applyRecommendedRates({
  countryCodes = [],
  environment = "production",
  overwriteManualLocked = false,
  adminEmail = "Admin"
} = {}) {
  const table = await getGlobalRatesTable({ environment });
  const rowMap = new Map(table.rows.map((r) => [r.countryCode, r]));
  const updated = [];
  const skipped = [];

  for (const rawCode of countryCodes) {
    const code = String(rawCode || "").trim().toUpperCase();
    const row = rowMap.get(code);
    if (!row) {
      skipped.push({ countryCode: code, reason: "Unknown country code" });
      continue;
    }
    if (SANCTIONED_DESTINATION_CODES.has(code)) {
      skipped.push({ countryCode: code, reason: "Sanctioned / restricted destination cannot be enabled" });
      continue;
    }
    if (row.verificationStatus !== "VERIFIED" || !Number.isFinite(Number(row.finalCostRoundedINR))) {
      skipped.push({ countryCode: code, reason: "Cannot apply unverified or failed API quote" });
      continue;
    }
    if (row.manualOverrideLocked && !overwriteManualLocked) {
      skipped.push({ countryCode: code, reason: "Manually approved business rate is locked" });
      continue;
    }
    const existing = await shipglobalControlService.getCountryPricing(code);
    const saved = await shipglobalControlService.upsertCountryPricing(
      {
        countryCode: code,
        countryName: row.countryName,
        rateGroup: row.rateGroup || suggestRateGroupFromCost(row.finalCostRoundedINR, row.dapOnlyMarket),
        ratePerKgINR: row.finalCostRoundedINR,
        enabled: true,
        minimumRecoveryINR: existing?.minimumRecoveryINR ?? 0,
        additionalHandlingChargeINR: existing?.additionalHandlingChargeINR ?? 0,
        roundingRule: existing?.roundingRule ?? "NONE",
        rateSource: "ShipGlobal API",
        lastVerifiedDate: row.lastCheckedAt || new Date().toISOString(),
        manualOverrideLocked: false,
        notes: `Applied ${environment} Best Value quote (${row.bestValueServiceName}, ${row.ddpDapStatus})`
      },
      adminEmail
    );
    updated.push(saved);
  }

  return { success: true, updatedCount: updated.length, skippedCount: skipped.length, updated, skipped };
}

function escapeCsvCell(val) {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

async function exportGlobalRatesCsv(environment = "production") {
  const table = await getGlobalRatesTable({ environment });
  const header = [
    "countryCode",
    "countryName",
    "environment",
    "verificationStatus",
    "postcodeUsed",
    "testWeightKg",
    "dimensions",
    "volumetricWeightKg",
    "billableWeightKg",
    "baseFreightINR",
    "additionalChargesINR",
    "subtotalINR",
    "gstINR",
    "dispatchBufferINR",
    "finalCostRoundedINR",
    "bestValueService",
    "deliveryEstimate",
    "ddpDapStatus",
    "rateGroup",
    "businessRatePerKgINR",
    "manualOverrideLocked",
    "businessEnabled",
    "lastCheckedAt"
  ];
  const lines = [header.join(",")];
  for (const r of table.rows) {
    lines.push(
      [
        r.countryCode,
        r.countryName,
        r.environment,
        r.verificationStatus,
        r.postcodeUsed,
        r.testWeightKg,
        r.dimensionsText,
        r.volumetricWeightKg,
        r.billableWeightKg ?? "",
        r.baseFreightINR ?? "",
        r.additionalChargesINR ?? "",
        r.subtotalINR ?? "",
        r.gstINR ?? "",
        r.dispatchBufferINR ?? "",
        r.finalCostRoundedINR ?? "",
        r.bestValueServiceName ?? "",
        r.deliveryEstimate ?? "",
        r.ddpDapStatus,
        r.rateGroup,
        r.businessRatePerKgINR ?? "",
        r.manualOverrideLocked ? "true" : "false",
        r.businessEnabled ? "true" : "false",
        r.lastCheckedAt ?? ""
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/**
 * Imports Admin CSV business rates safely with strict validation and manual lock respect.
 */
async function importGlobalRatesCsv(csvText, adminEmail = "Admin", { overwriteManualLocked = false } = {}) {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) throw new Error("CSV must include a header row and at least one country row.");

  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  const codeIdx = headers.indexOf("countryCode");
  const rateIdx = headers.indexOf("businessRatePerKgINR");
  const altRateIdx = headers.indexOf("ratePerKgINR");
  const groupIdx = headers.indexOf("rateGroup");
  const enabledIdx = headers.indexOf("businessEnabled");
  const lockIdx = headers.indexOf("manualOverrideLocked");

  if (codeIdx === -1) throw new Error("CSV header missing 'countryCode' column.");
  if (rateIdx === -1 && altRateIdx === -1) {
    throw new Error("CSV header must include 'businessRatePerKgINR' or 'ratePerKgINR'.");
  }

  let importedCount = 0;
  const skipped = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const code = String(cols[codeIdx] || "").trim().toUpperCase();
    const rawRate = cols[rateIdx !== -1 ? rateIdx : altRateIdx];
    if (!code || !/^[A-Z]{2}$/.test(code)) continue;
    if (rawRate === undefined || rawRate === null || String(rawRate).trim() === "") continue;

    const rateNum = Number(rawRate);
    if (!Number.isFinite(rateNum) || rateNum <= 0) {
      skipped.push({ countryCode: code, reason: `Invalid positive rate: ${rawRate}` });
      continue;
    }

    const existing = await shipglobalControlService.getCountryPricing(code);
    const isLocked = Boolean(
      existing && (existing.manualOverrideLocked || existing.rateSource === "Manual")
    );
    if (isLocked && !overwriteManualLocked) {
      skipped.push({ countryCode: code, reason: "Existing manually approved rate is locked" });
      continue;
    }

    const wCountry = worldwideCountries.find((c) => c.code === code);
    const groupVal = groupIdx !== -1 && cols[groupIdx] ? String(cols[groupIdx]).trim().toUpperCase() : existing?.rateGroup || "STANDARD";
    const enabledVal = enabledIdx !== -1 && cols[enabledIdx] !== "" ? String(cols[enabledIdx]).toLowerCase() === "true" : true;
    const lockVal = lockIdx !== -1 && cols[lockIdx] !== "" ? String(cols[lockIdx]).toLowerCase() === "true" : true;

    await shipglobalControlService.upsertCountryPricing(
      {
        countryCode: code,
        countryName: wCountry?.name || existing?.countryName || code,
        rateGroup: ["ECONOMY", "STANDARD", "PREMIUM", "SPECIAL"].includes(groupVal) ? groupVal : "STANDARD",
        ratePerKgINR: rateNum,
        enabled: enabledVal,
        manualOverrideLocked: lockVal,
        rateSource: "Manual",
        notes: existing?.notes || "Imported via Global Shipping Rates CSV"
      },
      adminEmail
    );
    importedCount++;
  }

  return { success: true, importedCount, skippedCount: skipped.length, skipped };
}

/**
 * Section 8 — Order Profitability & Margin Report
 * Never invents missing COGS; clearly tags actual booked courier cost vs estimated research benchmark.
 */
async function buildOrderProfitabilityReport({ environment = "production", countryCode = "ALL", limit = 60 } = {}) {
  const env = String(environment || "production").trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
  await ensureResearchLoaded(env);
  const formulaCfg = await getFormulaConfig();

  let orders = store.getOrders() || [];
  let products = store.getProducts() || [];
  const db = await getDbSafe();
  if (db) {
    try {
      const [dbOrders, dbProducts] = await Promise.all([
        db.collection("orders").find({}).sort({ createdAt: -1 }).limit(120).toArray(),
        db.collection("approved_products").find({}).toArray()
      ]);
      if (Array.isArray(dbOrders) && dbOrders.length > 0) orders = dbOrders;
      if (Array.isArray(dbProducts) && dbProducts.length > 0) products = dbProducts;
    } catch {
      // fall back to store
    }
  }

  const productMap = new Map(products.map((p) => [String(p.id || p._id || ""), p]));
  const filterCode = String(countryCode || "ALL").trim().toUpperCase();

  const rows = orders
    .filter((o) => o && o.orderNumber)
    .filter((o) => {
      if (filterCode === "ALL") return true;
      const cc = String(o.shippingAddress?.countryCode || o.customer?.countryCode || "IN").toUpperCase();
      return cc === filterCode;
    })
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 60)))
    .map((o) => {
      const cc = String(o.shippingAddress?.countryCode || o.customer?.countryCode || "IN").toUpperCase();
      const isInternational = cc !== "IN";
      const p = o.pricing || {};
      const sg = o.shipglobal || {};
      const pm = o.packageMetrics || {};
      const pay = o.payment || {};

      const sellingPriceINR = Number(p.grandTotalINR ?? p.totalINR ?? 0);
      const recoveryIncludedINR = Number(
        p.shippingRecoveryIncludedINR ?? (p.shippingIncludedInSubtotal ? p.shippingINR : 0) ?? sg.shippingAmountINR ?? 0
      );
      const separateShippingINR = Number(!p.shippingIncludedInSubtotal ? (p.shippingINR ?? 0) : 0);
      const estimatedShippingRecoveryINR = Number((recoveryIncludedINR + separateShippingINR).toFixed(2));

      // Compute Base Product Cost (COGS) ONLY where genuine cost data exists on item/product
      let baseProductCostINR = 0;
      let hasCompleteCogs = Array.isArray(o.items) && o.items.length > 0;
      for (const item of o.items || []) {
        const prod = productMap.get(String(item.productId || "")) || {};
        const unitCost = item.costPriceINR ?? item.baseCostINR ?? prod.costPriceINR ?? prod.baseCostINR ?? null;
        if (unitCost === null || unitCost === undefined || !Number.isFinite(Number(unitCost))) {
          hasCompleteCogs = false;
        } else {
          baseProductCostINR += Number(unitCost) * Math.max(1, parseInt(item.quantity, 10) || 1);
        }
      }
      baseProductCostINR = hasCompleteCogs ? Number(baseProductCostINR.toFixed(2)) : null;

      // Courier Cost: Actual booked provider cost + GST/charges vs Research Estimate
      const bookedCarrierRaw = sg.actualCostINR ?? sg.carrierCostINR ?? sg.providerQuoteINR ?? sg.quotedRateINR ?? null;
      const researched = memoryResearchByKey.get(makeResearchKey(env, cc)) || null;
      const chargeWtKg = Number(pm.chargeableWeightKg ?? pm.totalWeightKg ?? sg.packageWeightKg ?? 1);

      let courierCostSource = "UNAVAILABLE";
      let baseCourierSubtotalINR = null;
      let gstAndCourierChargesINR = null;
      let actualCourierTotalCostINR = null;

      if (bookedCarrierRaw !== null && bookedCarrierRaw !== undefined && Number.isFinite(Number(bookedCarrierRaw))) {
        courierCostSource = "ACTUAL_BOOKED";
        baseCourierSubtotalINR = Number(Number(bookedCarrierRaw).toFixed(2));
        const gstPart = Number(((baseCourierSubtotalINR * formulaCfg.gstPercent) / 100).toFixed(2));
        gstAndCourierChargesINR = gstPart;
        actualCourierTotalCostINR = Number((baseCourierSubtotalINR + gstPart + formulaCfg.dispatchBufferINR).toFixed(2));
      } else if (isInternational && researched?.bestValueService) {
        courierCostSource = "ESTIMATED_FROM_RESEARCH";
        const b = computeServiceCostBreakdown(researched.bestValueService, formulaCfg);
        const weightMultiplier = Math.max(1, chargeWtKg / Math.max(1, researched.billableWeightKg || 1));
        baseCourierSubtotalINR = Number((b.subtotalINR * weightMultiplier).toFixed(2));
        gstAndCourierChargesINR = Number((b.gstINR * weightMultiplier + b.dispatchBufferINR).toFixed(2));
        actualCourierTotalCostINR = Number((baseCourierSubtotalINR + gstAndCourierChargesINR).toFixed(2));
      }

      // Payment processing fees
      const recordedFeeINR = Number(pay.gatewayFeeINR ?? pay.processingFeeINR ?? NaN);
      const feeEstimated = !Number.isFinite(recordedFeeINR);
      const feePct = isInternational
        ? formulaCfg.estimatedInternationalPaymentFeePercent
        : formulaCfg.estimatedDomesticPaymentFeePercent;
      const paymentProcessingFeesINR = pay.method === "COD_TEST"
        ? 0
        : feeEstimated
          ? Number(((sellingPriceINR * feePct) / 100).toFixed(2))
          : Number(recordedFeeINR.toFixed(2));

      // Currency conversion spread
      const recordedFxDiff = Number(p.currencyConversionDiffINR ?? NaN);
      const fxSpreadEstimated = isInternational && !Number.isFinite(recordedFxDiff);
      const currencyConversionDiffINR = !isInternational
        ? 0
        : fxSpreadEstimated
          ? Number(((sellingPriceINR * formulaCfg.estimatedFxSpreadPercent) / 100).toFixed(2))
          : Number(recordedFxDiff.toFixed(2));

      const shippingSurplusOrShortfallINR =
        actualCourierTotalCostINR !== null
          ? Number((estimatedShippingRecoveryINR - actualCourierTotalCostINR).toFixed(2))
          : null;

      // Estimated order margin: exact profit if COGS exists, otherwise net contribution after shipping/fees/FX
      const nonProductDeductions =
        (actualCourierTotalCostINR ?? 0) + paymentProcessingFeesINR + currencyConversionDiffINR;
      const netRevenueAfterShippingFeesINR = Number((sellingPriceINR - nonProductDeductions).toFixed(2));
      const estimatedOrderMarginINR =
        baseProductCostINR !== null
          ? Number((netRevenueAfterShippingFeesINR - baseProductCostINR).toFixed(2))
          : null;
      const marginBasis =
        estimatedOrderMarginINR !== null ? "NET_MARGIN_WITH_COGS" : "CONTRIBUTION_EXCLUDING_UNRECORDED_COGS";
      const marginPercent =
        sellingPriceINR > 0
          ? Number(
              (
                ((estimatedOrderMarginINR !== null ? estimatedOrderMarginINR : netRevenueAfterShippingFeesINR) /
                  sellingPriceINR) *
                100
              ).toFixed(2)
            )
          : 0;

      const warnings = [];
      if (shippingSurplusOrShortfallINR !== null && shippingSurplusOrShortfallINR < 0) {
        warnings.push("SHIPPING_SHORTFALL");
      }
      if (
        shippingSurplusOrShortfallINR !== null &&
        shippingSurplusOrShortfallINR < formulaCfg.profitabilitySafetyBufferINR &&
        shippingSurplusOrShortfallINR >= 0
      ) {
        warnings.push("LOW_SHIPPING_BUFFER");
      }
      if (estimatedOrderMarginINR !== null && marginPercent < formulaCfg.minMarginPercent) {
        warnings.push("BELOW_MIN_MARGIN");
      }
      if (baseProductCostINR === null) warnings.push("MISSING_PRODUCT_COGS");
      if (courierCostSource === "ESTIMATED_FROM_RESEARCH") warnings.push("UNBOOKED_ESTIMATE");

      return {
        orderNumber: o.orderNumber,
        createdAt: o.createdAt,
        countryCode: cc,
        countryName: o.shippingAddress?.country || cc,
        currency: p.displayCurrency || p.currency || "INR",
        isInternational,
        isCodTestOrder: Boolean(o.isTestOrder || pay.method === "COD_TEST"),
        sellingPriceINR,
        baseProductCostINR,
        estimatedShippingRecoveryINR,
        baseCourierSubtotalINR,
        gstAndCourierChargesINR,
        actualCourierTotalCostINR,
        courierCostSource,
        paymentProcessingFeesINR,
        paymentFeeSource: pay.method === "COD_TEST" ? "NONE_TEST" : feeEstimated ? "ESTIMATED" : "ACTUAL",
        currencyConversionDiffINR,
        shippingSurplusOrShortfallINR,
        netRevenueAfterShippingFeesINR,
        estimatedOrderMarginINR,
        marginPercent,
        marginBasis,
        warnings
      };
    });

  const totals = {
    orderCount: rows.length,
    internationalCount: rows.filter((r) => r.isInternational).length,
    totalSellingPriceINR: Number(rows.reduce((s, r) => s + r.sellingPriceINR, 0).toFixed(2)),
    totalEstimatedRecoveryINR: Number(rows.reduce((s, r) => s + r.estimatedShippingRecoveryINR, 0).toFixed(2)),
    totalCourierCostINR: Number(rows.reduce((s, r) => s + (r.actualCourierTotalCostINR || 0), 0).toFixed(2)),
    totalShippingSurplusINR: Number(rows.reduce((s, r) => s + (r.shippingSurplusOrShortfallINR || 0), 0).toFixed(2)),
    shortfallOrdersCount: rows.filter((r) => (r.shippingSurplusOrShortfallINR ?? 0) < 0).length,
    belowMarginOrdersCount: rows.filter((r) => r.warnings.includes("BELOW_MIN_MARGIN")).length,
    missingCogsOrdersCount: rows.filter((r) => r.warnings.includes("MISSING_PRODUCT_COGS")).length
  };

  return {
    success: true,
    environment: env,
    formulaConfig: formulaCfg,
    totals,
    rows
  };
}

function resetInMemoryStateForTests() {
  memoryResearchByKey.clear();
  memoryFormulaConfig = { ...DEFAULT_COST_FORMULA_CONFIG };
  loadedFromDiskOnce = true; // isolate unit tests from persisted disk snapshot unless explicitly loaded
}

module.exports = {
  RESEARCH_COLLECTION,
  SNAPSHOT_FILE_PATH,
  PRIMARY_SCENARIO,
  SENSITIVITY_SCENARIO,
  DEFAULT_COST_FORMULA_CONFIG,
  HANDWRITTEN_REFERENCE_RATES,
  HANDWRITTEN_SIX_COUNTRY_AVERAGE_INR,
  SANCTIONED_DESTINATION_CODES,
  getFormulaConfig,
  updateFormulaConfig,
  computeServiceCostBreakdown,
  parseTransitDays,
  classifyServiceTerms,
  evaluateAndClassifyServices,
  suggestRateGroupFromCost,
  researchSingleDestination,
  researchGlobalRatesBatch,
  getGlobalRatesTable,
  buildHandwrittenComparison,
  applyRecommendedRates,
  exportGlobalRatesCsv,
  importGlobalRatesCsv,
  buildOrderProfitabilityReport,
  resetInMemoryStateForTests,
  loadSnapshotFromDiskOnce,
  saveSnapshotToDisk
};
