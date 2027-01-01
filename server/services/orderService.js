/**
 * DR.MEDEX Global — Order & Address Service
 * Handles server-side order calculation, inventory validation,
 * payment confirmation, and MongoDB Atlas persistence.
 */

const { getClient } = require("./mongoService");
const store = require("./store");
const currencyService = require("./currencyService");
const { isPayPalSupportedCurrency } = require("./paypalService");
const notificationService = require("./notificationService");
const emailService = require("./emailService");
const shiprocketService = require("./shiprocketService");
const shipglobalService = require("./shipglobalService");
const shipglobalControlService = require("./shipglobalControlService");
const shipglobalLifecycleService = require("./shipglobalLifecycleService");

const ORDERS_COLLECTION = "orders";
const ADDRESSES_COLLECTION = "customer_addresses";
const SETTINGS_COLLECTION = "site_settings";
const DELIVERY_CONFIG_KEY = "delivery_charge_config";
const PAYMENT_SESSION_TTL_MS = 15 * 60 * 1000; // 15-minute payment session lifetime

const DEFAULT_DELIVERY_CHARGE_CONFIG = {
  enabled: false,
  chargeType: "FREE", // FREE | FIXED | WEIGHT_BASED | DIMENSION_BASED
  fixedAmountINR: 0,
  weightBaseChargeINR: 0,
  weightThresholdKg: 5,
  weightAdditionalPerUnitINR: 0,
  weightUnitKg: 1,
  dimensionBaseChargeINR: 0,
  dimensionDivisor: 5000,
  dimensionRatePerUnitINR: 0,
  explanation: "",
  updatedAt: null,
  updatedBy: null
};

let cachedDeliveryConfig = { ...DEFAULT_DELIVERY_CHARGE_CONFIG };
let cachedDeliveryConfigTime = 0;

function sanitizeDeliveryConfig(raw = {}) {
  const validTypes = new Set(["FREE", "FIXED", "WEIGHT_BASED", "DIMENSION_BASED"]);
  const typeUpper = String(raw.chargeType || "FREE").toUpperCase();
  const nonNeg = (v, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    enabled: Boolean(raw.enabled),
    chargeType: validTypes.has(typeUpper) ? typeUpper : "FREE",
    fixedAmountINR: nonNeg(raw.fixedAmountINR, 0),
    weightBaseChargeINR: nonNeg(raw.weightBaseChargeINR, 0),
    weightThresholdKg: Math.max(0, nonNeg(raw.weightThresholdKg, 5)),
    weightAdditionalPerUnitINR: nonNeg(raw.weightAdditionalPerUnitINR, 0),
    weightUnitKg: Math.max(0.1, nonNeg(raw.weightUnitKg, 1)),
    dimensionBaseChargeINR: nonNeg(raw.dimensionBaseChargeINR, 0),
    dimensionDivisor: Math.max(100, nonNeg(raw.dimensionDivisor, 5000)),
    dimensionRatePerUnitINR: nonNeg(raw.dimensionRatePerUnitINR, 0),
    explanation: typeof raw.explanation === "string" ? raw.explanation.trim().slice(0, 400) : "",
    updatedAt: raw.updatedAt || null,
    updatedBy: raw.updatedBy || null
  };
}

async function getDeliveryChargeConfig(forceRefresh = false) {
  if (!forceRefresh && cachedDeliveryConfigTime > 0 && Date.now() - cachedDeliveryConfigTime < 30000) {
    return { ...cachedDeliveryConfig };
  }
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: DELIVERY_CONFIG_KEY });
    if (doc && doc.config) {
      cachedDeliveryConfig = sanitizeDeliveryConfig(doc.config);
      cachedDeliveryConfigTime = Date.now();
      return { ...cachedDeliveryConfig };
    }
  } catch (err) {
    // Fallback cleanly to cached/default config when offline
  }
  cachedDeliveryConfigTime = Date.now();
  return { ...cachedDeliveryConfig };
}

async function updateDeliveryChargeConfig(updates = {}, adminEmail = "Admin") {
  const current = await getDeliveryChargeConfig(true);
  const next = sanitizeDeliveryConfig({
    ...current,
    ...updates,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  });
  cachedDeliveryConfig = next;
  cachedDeliveryConfigTime = Date.now();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: DELIVERY_CONFIG_KEY },
      { $set: { key: DELIVERY_CONFIG_KEY, config: next, updatedAt: next.updatedAt } },
      { upsert: true }
    );
  } catch (err) {
    console.warn("[OrderService] Failed persisting delivery charge config to MongoDB:", err.message);
  }
  return { ...next };
}

function parseNumericMetric(val) {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  if (typeof val === "string") {
    const m = val.match(/(\d+(?:\.\d+)?)/);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

function extractProductMetrics(prod = {}) {
  const weightKg =
    parseNumericMetric(prod.weightKg) ||
    parseNumericMetric(prod.packageWeightKg) ||
    parseNumericMetric(prod.weight) ||
    1;

  let volumeCm3 = null;
  if (prod.lengthCm && prod.widthCm && prod.heightCm) {
    const l = parseNumericMetric(prod.lengthCm);
    const w = parseNumericMetric(prod.widthCm);
    const h = parseNumericMetric(prod.heightCm);
    if (l && w && h) volumeCm3 = l * w * h;
  } else if (typeof prod.dimensions === "string" || typeof prod.packageDimensions === "string") {
    const dimStr = String(prod.packageDimensions || prod.dimensions);
    const nums = dimStr.match(/\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      volumeCm3 = Number(nums[0]) * Number(nums[1]) * Number(nums[2]);
    }
  }
  if (!volumeCm3 || !Number.isFinite(volumeCm3) || volumeCm3 <= 0) {
    volumeCm3 = 40 * 30 * 25; // Conservative 30,000 cm³ standard medical parcel default
  }
  return { weightKg, volumeCm3 };
}

function classifyShippingType(countryCode) {
  return String(countryCode || "").trim().toUpperCase() === "IN" ? "DOMESTIC" : "INTERNATIONAL";
}

function calculatePackageMetricsForItems(items = []) {
  const combined = shipglobalControlService.computeCombinedPackageMetrics(items);
  return {
    actualWeightKg: combined.actualWeightKg || 0.5,
    totalWeightKg: combined.billableWeightKg || combined.packedWeightKg || 0.5,
    packedWeightKg: combined.packedWeightKg || 0,
    volumetricWeightKg: combined.volumetricWeightKg || 0,
    weightRuleApplied: combined.weightRuleApplied,
    dimensionsCm: combined.dimensionsCm,
    lengthCm: combined.dimensionsCm.length,
    breadthCm: combined.dimensionsCm.breadth,
    heightCm: combined.dimensionsCm.height,
    weightGroups: combined.weightGroups,
    itemCount: combined.itemCount,
    incompleteProducts: combined.incompleteProducts
  };
}

function calculateDeliveryCharge(configInput, itemMetrics = []) {
  const cfg = sanitizeDeliveryConfig(configInput || DEFAULT_DELIVERY_CHARGE_CONFIG);
  if (!cfg.enabled || cfg.chargeType === "FREE") {
    return {
      shippingINR: 0,
      chargeType: "FREE",
      explanation: cfg.explanation || ""
    };
  }

  let shippingINR = 0;
  if (cfg.chargeType === "FIXED") {
    shippingINR = cfg.fixedAmountINR;
  } else if (cfg.chargeType === "WEIGHT_BASED") {
    const totalWeightKg = itemMetrics.reduce(
      (sum, m) => sum + (m.weightKg || 1) * (m.quantity || 1),
      0
    );
    const extraKg = Math.max(0, totalWeightKg - cfg.weightThresholdKg);
    const extraUnits = extraKg > 0 ? Math.ceil(extraKg / (cfg.weightUnitKg || 1)) : 0;
    shippingINR = cfg.weightBaseChargeINR + extraUnits * cfg.weightAdditionalPerUnitINR;
  } else if (cfg.chargeType === "DIMENSION_BASED") {
    const totalVolUnits = itemMetrics.reduce(
      (sum, m) => sum + ((m.volumeCm3 || 30000) / (cfg.dimensionDivisor || 5000)) * (m.quantity || 1),
      0
    );
    shippingINR = cfg.dimensionBaseChargeINR + Math.ceil(totalVolUnits) * cfg.dimensionRatePerUnitINR;
  }

  return {
    shippingINR: Math.max(0, Number(shippingINR.toFixed(2))),
    chargeType: cfg.chargeType,
    explanation: cfg.explanation || ""
  };
}

let indexesEnsured = false;

async function ensureIndexes() {
  if (indexesEnsured) return;
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).createIndex({ orderNumber: 1 }, { unique: true });
    await db.collection(ORDERS_COLLECTION).createIndex({ checkoutSessionId: 1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ customerId: 1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ "customer.email": 1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ "payment.paypalOrderId": 1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ "payment.razorpayOrderId": 1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ orderStatus: 1, "payment.status": 1, createdAt: -1 });
    await db.collection(ORDERS_COLLECTION).createIndex({ createdAt: -1 });
    await db.collection(ADDRESSES_COLLECTION).createIndex({ userId: 1 });
    indexesEnsured = true;
  } catch (err) {
    // Indexes might already exist or running in offline mode
    console.warn("[OrderService] Warning ensuring MongoDB indexes:", err.message);
  }
}

/**
 * Validate order payload using trusted server-side data
 */
function validateAndCalculateOrder(payload, shippingConfigOverride = null, shippingOverrideINR = null, shippingPricingSnapshot = null) {
  if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error("Order must contain at least one item.");
  }

  // 1. Resolve requested currency strictly from payload or destination country
  const countriesList = require("../data/countries");
  const shipCountryCode = String(payload.shippingAddress?.countryCode || payload.countryCode || "").trim().toUpperCase();
  const matchedCountry = countriesList.find((c) => c.code === shipCountryCode);
  let requestedCurrency = (payload.currency || matchedCountry?.currency || "INR").toUpperCase();
  let paymentCurrency = requestedCurrency;
  let currencyConversionRate = 1;

  // If customer is using a currency not supported directly by PayPal, default charge currency to USD
  if (!isPayPalSupportedCurrency(requestedCurrency)) {
    paymentCurrency = "USD";
  }

  // 2. Fetch current catalogue products and calculate trusted item totals in base INR
  let totalBaseINR = 0;
  const validatedItems = [];
  const itemMetrics = [];

  for (const item of payload.items) {
    const prodId = item.productId || item.id;
    let prod = store.getProductById(prodId, false);
    if (!prod) {
      prod = store.getProducts(true).find(
        (p) => String(p.id) === String(prodId) || String(p._id) === String(prodId) || String(p.slug) === String(prodId)
      );
    }
    if (!prod) {
      throw new Error(`Product not found in active catalogue: ${prodId}`);
    }

    const rawQty = parseInt(item.quantity, 10) || 1;
    if (rawQty > 50) {
      throw new Error(`Maximum allowed order quantity per item is 50. Requested: ${rawQty} for "${prod.title || prod.productName}"`);
    }
    const qty = Math.min(50, Math.max(1, rawQty));
    const availableStock = prod.stock !== undefined ? prod.stock : (prod.stockQuantity !== undefined ? prod.stockQuantity : 100);
    if (availableStock < qty) {
      throw new Error(`Insufficient inventory for "${prod.title || prod.productName}". Requested: ${qty}, In Stock: ${availableStock}`);
    }

    // Base price is always master INR price unless explicit market override exists (Mode 2)
    let unitPriceINR = Number(prod.basePrice || prod.regularPriceINR || 1000);
    const marketOverride = prod.marketPrices && shipCountryCode ? prod.marketPrices[shipCountryCode] : null;
    const hasMarketOverride =
      marketOverride &&
      typeof marketOverride === "object" &&
      Number(marketOverride.price) > 0 &&
      (!marketOverride.currency || String(marketOverride.currency).toUpperCase() === requestedCurrency);

    let unitPriceDisplay;
    let unitPricePayment;
    if (hasMarketOverride) {
      const displayDecimals = currencyService.getCurrencyDecimals(requestedCurrency);
      unitPriceDisplay = Number(Number(marketOverride.price).toFixed(displayDecimals));
      const reqRate = currencyService.getRateForCurrency(requestedCurrency) || 1;
      unitPriceINR = requestedCurrency === "INR" ? unitPriceDisplay : Math.round(unitPriceDisplay / reqRate);
      const paymentConverted = currencyService.convertPrice(unitPriceINR, paymentCurrency);
      unitPricePayment =
        paymentCurrency === requestedCurrency
          ? unitPriceDisplay
          : (paymentConverted !== null ? paymentConverted : currencyService.convertPrice(unitPriceINR, "USD"));
    } else {
      const displayConverted = currencyService.convertPrice(unitPriceINR, requestedCurrency);
      const paymentConverted = currencyService.convertPrice(unitPriceINR, paymentCurrency);
      unitPricePayment = paymentConverted !== null ? paymentConverted : currencyService.convertPrice(unitPriceINR, "USD");
      unitPriceDisplay = displayConverted !== null ? displayConverted : unitPricePayment;
    }

    const itemTotalINR = unitPriceINR * qty;
    totalBaseINR += itemTotalINR;

    validatedItems.push({
      productId: prod.id,
      title: prod.title || prod.productName,
      sku: prod.sku || `MED-${prod.id.slice(-6).toUpperCase()}`,
      quantity: qty,
      basePriceINR: unitPriceINR,
      unitPrice: unitPricePayment,
      unitPriceDisplay,
      currency: paymentCurrency,
      displayCurrency: requestedCurrency,
      pricingMode: hasMarketOverride ? "MARKET_OVERRIDE" : "FX_CONVERTED",
      image: (prod.images && prod.images[0]) || item.image || ""
    });
    itemMetrics.push({ ...extractProductMetrics(prod), quantity: qty });
  }

  // 3. Validate and apply coupon if present
  let discountINR = 0;
  let appliedCoupon = null;
  if (payload.couponCode) {
    const coupons = store.getCoupons();
    const cleanCode = String(payload.couponCode).trim().toUpperCase();
    const foundCoupon = coupons.find(c => c.code.toUpperCase() === cleanCode);
    if (foundCoupon) {
      appliedCoupon = foundCoupon;
      const usdRate = currencyService.getRateForCurrency("USD") || 0.01156;
      const minRequiredINR = (foundCoupon.minOrderUSD || 0) / usdRate;
      if (totalBaseINR >= minRequiredINR) {
        const rawDiscount = (totalBaseINR * (foundCoupon.discountPercent || 0)) / 100;
        const maxDiscountINR = (foundCoupon.maxDiscountUSD || 999999) / usdRate;
        discountINR = Math.min(rawDiscount, maxDiscountINR);
      }
    }
  }

  // 4. Calculate shipping from trusted admin configuration or verified ShipGlobal live quote
  const usdRate = currencyService.getRateForCurrency("USD") || 0.01156;
  const activeShippingConfig = shippingConfigOverride || cachedDeliveryConfig;
  const shippingCalc = calculateDeliveryCharge(activeShippingConfig, itemMetrics);
  const hasTrustedSgOverride = shippingOverrideINR !== null && Number.isFinite(Number(shippingOverrideINR)) && Number(shippingOverrideINR) >= 0;
  const shippingINR = hasTrustedSgOverride
    ? Number(Number(shippingOverrideINR).toFixed(2))
    : shippingConfigOverride
      ? shippingCalc.shippingINR
      : activeShippingConfig?.enabled
        ? shippingCalc.shippingINR
        : payload.shippingMethod?.costUSD
          ? (payload.shippingMethod.costUSD / usdRate)
          : 0;

  // 5. Tax & Grand total in INR
  const taxINR = 0; // Applicable statutory tax/GST included in catalog pricing
  const grandTotalINR = Math.max(0, totalBaseINR - discountINR + shippingINR + taxINR);

  // 6. Final amounts in payment currency & display currency
  const hasMarketOverrides = validatedItems.some((it) => it.pricingMode === "MARKET_OVERRIDE");
  const exactDecimals = currencyService.getCurrencyDecimals(paymentCurrency);
  const subtotalPayment =
    hasMarketOverrides && paymentCurrency === requestedCurrency
      ? Number(validatedItems.reduce((acc, it) => acc + it.unitPrice * it.quantity, 0).toFixed(exactDecimals))
      : (currencyService.convertPrice(totalBaseINR, paymentCurrency) ?? 0);
  const discountPayment = currencyService.convertPrice(discountINR, paymentCurrency) ?? 0;
  const shippingPayment = currencyService.convertPrice(shippingINR, paymentCurrency) ?? 0;
  const taxPayment = currencyService.convertPrice(taxINR, paymentCurrency) ?? 0;
  const grandTotalPayment =
    hasMarketOverrides && paymentCurrency === requestedCurrency
      ? Number(Math.max(0, subtotalPayment - discountPayment + shippingPayment + taxPayment).toFixed(exactDecimals))
      : (currencyService.convertPrice(grandTotalINR, paymentCurrency) ?? 0);

  const convertedDisplay = currencyService.convertPrice(grandTotalINR, requestedCurrency);
  const grandTotalDisplay =
    paymentCurrency === requestedCurrency
      ? grandTotalPayment
      : (convertedDisplay !== null ? convertedDisplay : grandTotalPayment);
  const fxSnapshot = currencyService.getExchangeRates();

  const isBusinessShippingIncluded = Boolean(
    shippingPricingSnapshot && !shippingPricingSnapshot.useExistingDomesticWorkflow && shippingINR > 0
  );
  const includedSubtotalINR = Number((totalBaseINR + (isBusinessShippingIncluded ? shippingINR : 0)).toFixed(2));
  const includedSubtotalPayment = Number((subtotalPayment + (isBusinessShippingIncluded ? shippingPayment : 0)).toFixed(exactDecimals));
  const convertedIncludedDisplay = currencyService.convertPrice(includedSubtotalINR, requestedCurrency);
  const includedSubtotalDisplay =
    paymentCurrency === requestedCurrency
      ? includedSubtotalPayment
      : (convertedIncludedDisplay !== null ? convertedIncludedDisplay : includedSubtotalPayment);

  // Allocate combined shipment recovery across items proportionally by packed weight (no double recovery)
  const itemWeightTotals = itemMetrics.map((m) => Math.max(0.01, Number(m.weightKg || 1) * Number(m.quantity || 1)));
  const totalAllocatedWeight = itemWeightTotals.reduce((a, b) => a + b, 0) || validatedItems.length;
  let remainingRecoveryINR = isBusinessShippingIncluded ? shippingINR : 0;

  for (let idx = 0; idx < validatedItems.length; idx++) {
    const it = validatedItems[idx];
    const lineBaseINR = Number((it.basePriceINR * it.quantity).toFixed(2));
    let allocatedINR = 0;
    if (isBusinessShippingIncluded) {
      if (idx === validatedItems.length - 1) {
        allocatedINR = Number(Math.max(0, remainingRecoveryINR).toFixed(2));
      } else {
        allocatedINR = Number(((shippingINR * itemWeightTotals[idx]) / totalAllocatedWeight).toFixed(2));
        remainingRecoveryINR = Number((remainingRecoveryINR - allocatedINR).toFixed(2));
      }
    }
    const includedLineINR = Number((lineBaseINR + allocatedINR).toFixed(2));
    const includedUnitINR = Number((includedLineINR / Math.max(1, it.quantity)).toFixed(2));
    const lineDisplay = currencyService.convertPrice(includedLineINR, requestedCurrency);
    const unitDisplay = currencyService.convertPrice(includedUnitINR, requestedCurrency);

    it.allocatedShippingINR = allocatedINR;
    it.includedUnitPriceINR = includedUnitINR;
    it.includedLineTotalINR = includedLineINR;
    it.includedUnitPriceDisplay = unitDisplay !== null ? unitDisplay : it.unitPriceDisplay;
    it.includedLineTotalDisplay = lineDisplay !== null ? lineDisplay : Number((it.unitPriceDisplay * it.quantity).toFixed(exactDecimals));
  }

  const exchangeRateTimestamp = fxSnapshot.lastFetchedAt || fxSnapshot.providerLastUpdatedAt || new Date().toISOString();
  const isInternationalOrder = Boolean(shipCountryCode && shipCountryCode !== "IN");
  const dutiesNotice = isInternationalOrder ? shipglobalControlService.DUTIES_DISCLAIMER_INTERNATIONAL : "";

  return {
    items: validatedItems,
    pricing: {
      baseSubtotalINR: totalBaseINR,
      includedSubtotalINR,
      shippingRecoveryIncludedINR: isBusinessShippingIncluded ? shippingINR : 0,
      discountINR,
      shippingINR,
      shippingChargeType: isBusinessShippingIncluded
        ? "BUSINESS_COUNTRY_RATE"
        : hasTrustedSgOverride
        ? "SHIPGLOBAL_LIVE"
        : shippingCalc.chargeType,
      shippingIncludedInSubtotal: isBusinessShippingIncluded,
      deliveryDisplayLabel: isBusinessShippingIncluded ? (shippingPricingSnapshot?.deliveryLabel || "FREE") : (shippingINR > 0 ? null : "FREE"),
      deliveryDisplaySubLabel: isBusinessShippingIncluded ? (shippingPricingSnapshot?.deliverySubLabel || "Shipping Included") : null,
      shippingPricingSnapshot: shippingPricingSnapshot || null,
      shippingExplanation: hasTrustedSgOverride ? "" : (shippingCalc.explanation || ""),
      taxINR,
      grandTotalINR,
      subtotal: subtotalPayment,
      includedSubtotal: includedSubtotalPayment,
      includedSubtotalDisplay,
      discount: discountPayment,
      shipping: shippingPayment,
      tax: taxPayment,
      grandTotal: grandTotalPayment,
      grandTotalDisplay,
      currency: paymentCurrency,
      displayCurrency: requestedCurrency,
      appliedCoupon: appliedCoupon ? appliedCoupon.code : null,
      exchangeRateUsed: currencyService.getRateForCurrency(paymentCurrency),
      exchangeRateDisplay: currencyService.getRateForCurrency(requestedCurrency),
      exchangeRateTimestamp,
      exchangeRateSource: fxSnapshot.source,
      exchangeRateStatus: fxSnapshot.rateStatus,
      providerLastUpdatedAt: fxSnapshot.providerLastUpdatedAt,
      dutiesNotice,
      calculatedAt: new Date().toISOString()
    }
  };
}

/**
 * Validate and resolve trusted shipping rate server-side (Business Country Pricing Engine or explicit ShipGlobal rate).
 */
async function resolveShipGlobalShippingForPayload(payload) {
  const sm = payload?.shippingMethod;
  const service = String(sm?.shipglobalService || (sm?.provider === "SHIPGLOBAL" ? sm?.name : "") || "").trim();
  const countryIsoCode2 = String(payload?.shippingAddress?.countryCode || payload?.customer?.countryCode || payload?.countryCode || "").trim().toUpperCase();
  const postcode = String(payload?.shippingAddress?.postalCode || payload?.shippingAddress?.postcode || "").trim();

  if (payload?.enforceBusinessShipping) {
    const biz = await shipglobalControlService.calculateBusinessShipping({
      items: payload.items || [],
      countryCode: countryIsoCode2,
      postcode,
      currency: payload.currency || "INR",
      requirePostcode: Boolean(payload.requirePostcode)
    });

    if (biz.blocked) {
      const err = new Error(biz.message || "Shipping calculation blocked.");
      err.code = biz.errorCode || "SHIPPING_CALCULATION_BLOCKED";
      err.quotePending = Boolean(biz.quotePending);
      err.incompleteProducts = biz.incompleteProducts || [];
      err.httpStatus = 400;
      throw err;
    }

    const now = new Date().toISOString();
    const pendingMeta = shipglobalLifecycleService.getStatusMeta("PENDING");
    const activeEnv = shipglobalService.getConfig().environment;
    if (biz.useExistingDomesticWorkflow) {
      const m = biz.metrics;
      return {
        shippingOverrideINR: null,
        shippingPricingSnapshot: biz,
        packageMetrics: {
          actualWeightKg: m.actualWeightKg || 0.5,
          totalWeightKg: m.billableWeightKg || m.packedWeightKg || 0.5,
          packedWeightKg: m.packedWeightKg || 0,
          volumetricWeightKg: m.volumetricWeightKg || 0,
          dimensionsCm: m.dimensionsCm,
          lengthCm: m.dimensionsCm.length,
          breadthCm: m.dimensionsCm.breadth,
          heightCm: m.dimensionsCm.height,
          weightGroups: m.weightGroups,
          weightRuleApplied: m.weightRuleApplied
        },
        shipglobalMeta: {
          environment: activeEnv,
          shippingType: "DOMESTIC",
          selectedService: service || null,
          carrier: sm?.carrier || null,
          shippingAmountINR: 0,
          actualWeightKg: m.actualWeightKg || 0,
          packageWeightKg: m.billableWeightKg || m.packedWeightKg || 0,
          volumetricWeightKg: m.volumetricWeightKg || 0,
          dimensionsCm: m.dimensionsCm,
          weightGroups: m.weightGroups,
          pricingGroup: "DOMESTIC_WORKFLOW",
          ratePerKgINR: 0,
          countryIsoCode2,
          postcode,
          shipmentStatus: "PENDING",
          shipmentStatusLabel: pendingMeta.label,
          customerStatusDescription: pendingMeta.customerDescription,
          labelStatus: "PENDING",
          cancellationStatus: null,
          cancellationResponse: null,
          trackingNumber: null,
          shipmentId: null,
          labelUrl: null,
          lastError: null,
          lifecycle: { shippingValidatedAt: now },
          statusHistory: [{ status: "PENDING", label: pendingMeta.label, rawProviderStatus: null, note: "Domestic shipping validated.", actor: "SYSTEM", timestamp: now }]
        },
        resolvedShippingMethod: null
      };
    }

    const m = biz.metrics;
    return {
      shippingOverrideINR: biz.shippingINR,
      shippingPricingSnapshot: biz,
      packageMetrics: {
        actualWeightKg: m.actualWeightKg,
        totalWeightKg: m.billableWeightKg,
        packedWeightKg: m.packedWeightKg,
        volumetricWeightKg: m.volumetricWeightKg,
        dimensionsCm: m.dimensionsCm,
        lengthCm: m.dimensionsCm.length,
        breadthCm: m.dimensionsCm.breadth,
        heightCm: m.dimensionsCm.height,
        weightGroups: m.weightGroups,
        weightRuleApplied: m.weightRuleApplied
      },
      shipglobalMeta: {
        environment: activeEnv,
        shippingType: biz.shippingType,
        selectedService: service || null,
        carrier: "ShipGlobal Managed",
        shippingAmountINR: biz.shippingINR,
        actualWeightKg: m.actualWeightKg,
        packageWeightKg: m.billableWeightKg,
        volumetricWeightKg: m.volumetricWeightKg,
        dimensionsCm: m.dimensionsCm,
        weightGroups: m.weightGroups,
        pricingGroup: biz.pricingGroup,
        ratePerKgINR: biz.ratePerKgINR,
        rateSource: biz.rateSource,
        countryIsoCode2,
        postcode,
        shipmentStatus: "PENDING",
        shipmentStatusLabel: pendingMeta.label,
        customerStatusDescription: pendingMeta.customerDescription,
        labelStatus: "PENDING",
        cancellationStatus: null,
        cancellationResponse: null,
        trackingNumber: null,
        shipmentId: null,
        labelUrl: null,
        lastError: null,
        lifecycle: { shippingValidatedAt: now },
        statusHistory: [{ status: "PENDING", label: pendingMeta.label, rawProviderStatus: null, note: "International country pricing snapshot locked.", actor: "SYSTEM", timestamp: now }]
      },
      resolvedShippingMethod: {
        id: "drmedex-business-shipping-included",
        provider: "BUSINESS_SHIPPING",
        name: "Shipping Included",
        carrier: "ShipGlobal Managed",
        shipglobalService: service || "",
        estimatedDays: "5–12 Business Days",
        trackingNumber: "",
        trackingUrl: ""
      }
    };
  }

  if (!service) return { shippingOverrideINR: null, shippingPricingSnapshot: null, shipglobalMeta: null, resolvedShippingMethod: null };

  if (!countryIsoCode2 || !postcode) {
    throw new Error("Destination country and postcode are required for the selected ShipGlobal shipping service.");
  }

  const metrics = calculatePackageMetricsForItems(payload.items || []);
  const packageWeightKg = metrics.totalWeightKg;
  const activeEnv = shipglobalService.getConfig().environment;

  let amountINR = shipglobalService.getCachedServiceRateINR({
    environment: activeEnv,
    countryIsoCode2,
    postcode,
    packageWeightKg,
    service
  });
  let matchedSvc = null;

  if (amountINR === null) {
    const sgRes = await shipglobalService.calculateRates({ packageWeightKg, countryIsoCode2, postcode });
    matchedSvc = (sgRes.services || []).find((s) => String(s.service).trim().toLowerCase() === service.toLowerCase());
    if (!matchedSvc) {
      throw new Error(`Selected ShipGlobal service "${service}" is unavailable for ${countryIsoCode2} (${postcode}).`);
    }
    let calcINR = matchedSvc.amount;
    if (matchedSvc.currency && matchedSvc.currency !== "INR") {
      const rate = currencyService.getRateForCurrency(matchedSvc.currency);
      calcINR = rate && rate > 0 ? matchedSvc.amount / rate : matchedSvc.amount;
    }
    amountINR = Number(calcINR.toFixed(2));
    shipglobalService.recordRatesQuote({
      environment: activeEnv,
      countryIsoCode2,
      postcode,
      packageWeightKg,
      services: [{ service: matchedSvc.service, amountINR }]
    });
  } else {
    const cached = shipglobalService.getCachedQuote({ environment: activeEnv, countryIsoCode2, postcode, packageWeightKg });
    matchedSvc = cached?.formattedServices?.find((s) => String(s.service).trim().toLowerCase() === service.toLowerCase()) || null;
  }

  const resolvedServiceName = matchedSvc?.service || service;
  const carrier = matchedSvc?.courierName || sm?.carrier || resolvedServiceName;
  const estimatedDays = matchedSvc?.estimatedDays || sm?.estimatedDays || "5–10 Business Days";
  const nowLegacy = new Date().toISOString();
  const pendingMeta = shipglobalLifecycleService.getStatusMeta("PENDING");

  return {
    shippingOverrideINR: amountINR,
    packageMetrics: metrics,
    shipglobalMeta: {
      environment: activeEnv,
      shippingType: classifyShippingType(countryIsoCode2),
      selectedService: resolvedServiceName,
      carrier,
      shippingAmountINR: amountINR,
      actualWeightKg: metrics.actualWeightKg,
      packageWeightKg,
      dimensionsCm: { length: metrics.lengthCm, width: metrics.breadthCm, height: metrics.heightCm },
      countryIsoCode2,
      postcode,
      shipmentStatus: "PENDING",
      shipmentStatusLabel: pendingMeta.label,
      customerStatusDescription: pendingMeta.customerDescription,
      labelStatus: "PENDING",
      cancellationStatus: null,
      cancellationResponse: null,
      trackingNumber: null,
      shipmentId: null,
      labelUrl: null,
      lastError: null,
      lifecycle: { shippingValidatedAt: nowLegacy },
      statusHistory: [{ status: "PENDING", label: pendingMeta.label, rawProviderStatus: null, note: "Carrier rate snapshot saved.", actor: "SYSTEM", timestamp: nowLegacy }]
    },
    resolvedShippingMethod: {
      id: sm?.id || `shipglobal-${resolvedServiceName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      provider: "SHIPGLOBAL",
      name: resolvedServiceName,
      carrier,
      shipglobalService: resolvedServiceName,
      estimatedDays,
      trackingNumber: "",
      trackingUrl: ""
    }
  };
}

/**
 * Generate unique order number (e.g. MED-54321)
 */
function generateOrderNumber() {
  const randomSuffix = Math.floor(10000 + Math.random() * 90000);
  return `MED-${randomSuffix}`;
}

/**
 * Create a PENDING order before initiating PayPal payment
 */
async function createPendingOrder(payload) {
  await ensureIndexes();
  await currencyService.syncLiveRates().catch(() => {});
  const shippingConfig = await getDeliveryChargeConfig();
  const sgResolved = await resolveShipGlobalShippingForPayload(payload);
  const { items, pricing } = validateAndCalculateOrder(
    payload,
    shippingConfig,
    sgResolved.shippingOverrideINR,
    sgResolved.shippingPricingSnapshot
  );

  const orderNumber = generateOrderNumber();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const paymentExpiresAt = new Date(nowMs + PAYMENT_SESSION_TTL_MS).toISOString();
  const checkoutSessionId = payload.checkoutSessionId ? String(payload.checkoutSessionId).trim() : `sess-${orderNumber}-${nowMs}`;

  const customer = {
    firstName: payload.customer?.firstName || "",
    lastName: payload.customer?.lastName || "",
    fullName: payload.customer?.fullName || `${payload.customer?.firstName || ""} ${payload.customer?.lastName || ""}`.trim() || "Customer",
    email: payload.customer?.email || "",
    phone: payload.customer?.phone || "",
    countryCode: payload.customer?.countryCode || "US",
    companyName: payload.customer?.companyName || payload.shippingAddress?.companyName || ""
  };

  const shippingAddress = {
    fullName: payload.shippingAddress?.fullName || customer.fullName,
    companyName: payload.shippingAddress?.companyName || customer.companyName,
    phone: payload.shippingAddress?.phone || customer.phone,
    addressLine1: payload.shippingAddress?.addressLine1 || "",
    addressLine2: payload.shippingAddress?.addressLine2 || "",
    city: payload.shippingAddress?.city || "",
    state: payload.shippingAddress?.state || "",
    postalCode: payload.shippingAddress?.postalCode || "",
    country: payload.shippingAddress?.country || "United States",
    countryCode: payload.shippingAddress?.countryCode || "US"
  };

  const billingAddress = payload.billingSameAsShipping !== false
    ? { ...shippingAddress }
    : {
        fullName: payload.billingAddress?.fullName || customer.fullName,
        companyName: payload.billingAddress?.companyName || customer.companyName,
        phone: payload.billingAddress?.phone || customer.phone,
        addressLine1: payload.billingAddress?.addressLine1 || "",
        addressLine2: payload.billingAddress?.addressLine2 || "",
        city: payload.billingAddress?.city || "",
        state: payload.billingAddress?.state || "",
        postalCode: payload.billingAddress?.postalCode || "",
        country: payload.billingAddress?.country || shippingAddress.country,
        countryCode: payload.billingAddress?.countryCode || shippingAddress.countryCode
      };

  const isRazorpayProvider = payload.paymentProvider === "RAZORPAY" ||
                             payload.provider === "RAZORPAY" ||
                             payload.paymentMethod === "Razorpay Secure (Cards, UPI, NetBanking)" ||
                             payload.shippingAddress?.countryCode === "IN";
  const defaultProvider = isRazorpayProvider ? "RAZORPAY" : "PAYPAL";
  const defaultMethod = isRazorpayProvider ? "Razorpay Secure (Cards, UPI, NetBanking)" : "PayPal International";

  const orderRecord = {
    id: orderNumber,
    orderNumber,
    checkoutSessionId,
    paymentExpiresAt,
    customerId: payload.customerId || null,
    customer,
    shippingAddress,
    billingAddress,
    deliveryInstructions: payload.deliveryInstructions || "",
    items,
    pricing,
    packageMetrics: sgResolved.packageMetrics || undefined,
    shipglobal: sgResolved.shipglobalMeta || undefined,
    shippingMethod: sgResolved.resolvedShippingMethod || payload.shippingMethod || {
      id: "dhl-air-express",
      name: "DHL Express Medical Air Cargo",
      carrier: "DHL Express",
      estimatedDays: "3–6 Business Days",
      trackingNumber: `DHL-${Math.floor(100000000 + Math.random() * 900000000)}`,
      trackingUrl: "https://www.dhl.com/en/express/tracking.html"
    },
    payment: {
      provider: payload.paymentProvider || payload.provider || defaultProvider,
      method: payload.paymentMethod || defaultMethod,
      status: "PENDING",
      paypalOrderId: null,
      paypalCaptureId: null,
      razorpayOrderId: payload.razorpayOrderId || null,
      razorpayPaymentId: null,
      razorpaySignature: null,
      amount: pricing.grandTotal,
      currency: pricing.currency,
      createdAt: now
    },
    orderStatus: "PENDING",
    status: "PENDING",
    fulfillmentStatus: "UNFULFILLED",
    createdAt: now,
    updatedAt: now,
    trackingTimeline: [
      { stage: "ORDER_PLACED", title: "Order Initialized", timestamp: now, completed: true, details: isRazorpayProvider ? "Checkout details submitted. Awaiting Razorpay payment." : "Checkout details submitted. Awaiting PayPal payment." },
      { stage: "PAYMENT_CONFIRMED", title: "Payment Confirmed", timestamp: null, completed: false, details: isRazorpayProvider ? "Verified payment via Razorpay Gateway." : "Verified payment via PayPal Gateway." },
      { stage: "PROCESSING", title: "Calibration & Processing", timestamp: null, completed: false, details: "Equipment pending biomedical inspection." },
      { stage: "QC_INSPECTED", title: "9-Stage Quality Passed", timestamp: null, completed: false, details: "Burn-in testing and electrical leakage audit." },
      { stage: "PACKED", title: "Export Crate Packed", timestamp: null, completed: false, details: "High-density foam protective crating." },
      { stage: "SHIPPED", title: "Shipped / In Transit", timestamp: null, completed: false, details: "AWB will be assigned upon carrier dispatch." },
      { stage: "DELIVERED", title: "Delivered", timestamp: null, completed: false, details: "Final receipt sign-off." }
    ]
  };

  // Persist to MongoDB
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      { $set: orderRecord },
      { upsert: true }
    );
  } catch (mongoErr) {
    console.warn("[OrderService] Could not write pending order to MongoDB:", mongoErr.message);
  }

  // Also keep in store memory
  store.getOrders().unshift(orderRecord);

  // Trigger order placed push notification asynchronously
  notificationService.sendOrderNotification(orderRecord, "placed").catch(() => {});

  // Note: Official verified invoice and customer confirmation emails are dispatched
  // strictly after verified payment capture completion in markOrderAsPaid()

  return orderRecord;
}

/**
 * Check whether an order's 15-minute payment session has expired
 */
function isOrderSessionExpired(order) {
  if (!order) return false;
  if (order.payment?.status === "PAID" || order.payment?.status === "PARTIALLY_REFUNDED" || order.payment?.status === "REFUNDED") {
    return false;
  }
  if (order.payment?.status === "EXPIRED") return true;
  if (!order.paymentExpiresAt) return false;
  const expiryMs = new Date(order.paymentExpiresAt).getTime();
  return Number.isFinite(expiryMs) && Date.now() >= expiryMs;
}

/**
 * Retrieve active pending order by checkoutSessionId
 */
async function getOrderBySessionId(checkoutSessionId) {
  if (!checkoutSessionId) return null;
  const cleanSessionId = String(checkoutSessionId).trim();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(ORDERS_COLLECTION).findOne(
      { checkoutSessionId: cleanSessionId },
      { sort: { createdAt: -1 } }
    );
    if (doc) return doc;
  } catch (err) {}

  return store.getOrders().find((o) => o.checkoutSessionId === cleanSessionId) || null;
}

/**
 * Mark an unpaid order as EXPIRED / CANCELLED when its 15-minute session elapses
 */
async function markOrderAsExpired(orderNumber, reason = "Payment session expired after 15 minutes") {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber, "payment.status": { $nin: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] } },
      {
        $set: {
          "payment.status": "EXPIRED",
          "payment.failureReason": reason,
          orderStatus: "CANCELLED",
          status: "CANCELLED",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment && order.payment.status !== "PAID") {
    order.payment.status = "EXPIRED";
    order.payment.failureReason = reason;
    order.orderStatus = "CANCELLED";
    order.status = "CANCELLED";
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Create or retrieve a non-expired PENDING order for an active checkout session.
 * Prevents duplicate pending orders when users retry or return to payment methods,
 * and enforces server-side 15-minute session expiry without resetting timer prematurely.
 */
async function createOrRetrieveCheckoutSession(payload) {
  await ensureIndexes();
  await currencyService.syncLiveRates().catch(() => {});

  // Validate stock & calculate trusted server-side pricing
  const shippingConfig = await getDeliveryChargeConfig();
  const sgResolved = await resolveShipGlobalShippingForPayload(payload);
  const { items, pricing } = validateAndCalculateOrder(
    payload,
    shippingConfig,
    sgResolved.shippingOverrideINR,
    sgResolved.shippingPricingSnapshot
  );
  const cleanSessionId = payload.checkoutSessionId ? String(payload.checkoutSessionId).trim() : null;
  const refreshExpired = Boolean(payload.refreshExpired);

  let existing = null;
  if (payload.orderNumber) {
    existing = await getOrder(payload.orderNumber);
  }
  if (!existing && cleanSessionId) {
    existing = await getOrderBySessionId(cleanSessionId);
  }

  if (existing && existing.payment?.status === "EXPIRED" && !refreshExpired) {
    const expiredErr = new Error("Your previous payment session has expired. Please refresh your payment session to continue.");
    expiredErr.code = "PAYMENT_SESSION_EXPIRED";
    expiredErr.orderNumber = existing.orderNumber;
    throw expiredErr;
  }

  // Only reuse if existing order is still PENDING and has not been cancelled/paid
  if (existing && existing.payment?.status === "PENDING" && existing.orderStatus === "PENDING") {
    if (!isOrderSessionExpired(existing)) {
      const now = new Date().toISOString();
      const amountChanged =
        Math.abs(Number(existing.pricing?.grandTotalINR || 0) - Number(pricing.grandTotalINR || 0)) > 0.01 ||
        String(existing.pricing?.currency || "") !== String(pricing.currency || "");

      const updatedCustomer = {
        ...existing.customer,
        firstName: payload.customer?.firstName ?? existing.customer?.firstName ?? "",
        lastName: payload.customer?.lastName ?? existing.customer?.lastName ?? "",
        fullName: payload.customer?.fullName || existing.customer?.fullName || "Customer",
        email: payload.customer?.email || existing.customer?.email || "",
        phone: payload.customer?.phone || existing.customer?.phone || "",
        countryCode: payload.shippingAddress?.countryCode || payload.customer?.countryCode || existing.customer?.countryCode || "IN"
      };

      const updatedShipping = {
        ...existing.shippingAddress,
        fullName: payload.shippingAddress?.fullName || updatedCustomer.fullName,
        phone: payload.shippingAddress?.phone || updatedCustomer.phone,
        addressLine1: payload.shippingAddress?.addressLine1 ?? existing.shippingAddress?.addressLine1 ?? "",
        addressLine2: payload.shippingAddress?.addressLine2 ?? existing.shippingAddress?.addressLine2 ?? "",
        city: payload.shippingAddress?.city ?? existing.shippingAddress?.city ?? "",
        state: payload.shippingAddress?.state ?? existing.shippingAddress?.state ?? "",
        postalCode: payload.shippingAddress?.postalCode ?? existing.shippingAddress?.postalCode ?? "",
        country: payload.shippingAddress?.country ?? existing.shippingAddress?.country ?? "",
        countryCode: payload.shippingAddress?.countryCode ?? existing.shippingAddress?.countryCode ?? "IN"
      };

      const updatedPayment = {
        ...existing.payment,
        amount: pricing.grandTotal,
        currency: pricing.currency,
        // If cart or currency changed, clear stale gateway order IDs so next gateway launch generates accurate amount
        ...(amountChanged ? { paypalOrderId: null, razorpayOrderId: null } : {})
      };

      const updatePatch = {
        customer: updatedCustomer,
        shippingAddress: updatedShipping,
        billingAddress: payload.billingSameAsShipping !== false ? { ...updatedShipping } : (payload.billingAddress || existing.billingAddress),
        deliveryInstructions: payload.deliveryInstructions !== undefined ? payload.deliveryInstructions : existing.deliveryInstructions,
        items,
        pricing,
        ...(sgResolved.resolvedShippingMethod ? { shippingMethod: sgResolved.resolvedShippingMethod } : {}),
        ...(sgResolved.shipglobalMeta ? { shipglobal: sgResolved.shipglobalMeta, packageMetrics: { totalWeightKg: sgResolved.shipglobalMeta.packageWeightKg } } : {}),
        payment: updatedPayment,
        updatedAt: now
      };

      try {
        const client = await getClient();
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        await db.collection(ORDERS_COLLECTION).updateOne(
          { orderNumber: existing.orderNumber, "payment.status": "PENDING" },
          { $set: updatePatch }
        );
      } catch (err) {}

      const updatedOrder = { ...existing, ...updatePatch };
      const storeIdx = store.getOrders().findIndex((o) => o.orderNumber === existing.orderNumber);
      if (storeIdx !== -1) store.getOrders()[storeIdx] = updatedOrder;

      return updatedOrder;
    }

    // Session expired
    if (!refreshExpired) {
      await markOrderAsExpired(existing.orderNumber);
      const expiredErr = new Error("Your previous payment session has expired. Please refresh your payment session to continue.");
      expiredErr.code = "PAYMENT_SESSION_EXPIRED";
      expiredErr.orderNumber = existing.orderNumber;
      throw expiredErr;
    }

    // Explicit refresh of expired session -> close old expired record and issue fresh order + 15m timer
    await markOrderAsExpired(existing.orderNumber, "Replaced by refreshed payment session");
  }

  return await createPendingOrder({
    ...payload,
    checkoutSessionId: refreshExpired
      ? `sess-refresh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      : cleanSessionId || undefined
  });
}

/**
 * Mark order as PAID upon verified PayPal capture (Strict Idempotency)
 */
async function markOrderAsPaid({ orderNumber, paypalOrderId, paypalCaptureId, paymentDetails }) {
  await ensureIndexes();
  const now = new Date().toISOString();

  let order = null;

  // 1. Try fetching from MongoDB first
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    order = await db.collection(ORDERS_COLLECTION).findOne({ orderNumber });
  } catch (err) {
    console.warn("[OrderService] MongoDB lookup failed:", err.message);
  }

  // Fallback to store
  if (!order) {
    order = store.getOrderById(orderNumber);
  }

  if (!order) {
    throw new Error(`Order #${orderNumber} not found.`);
  }

  if (isCodTestOrder(order)) {
    throw new Error(`COD test Order #${orderNumber} cannot be marked as PAID.`);
  }

  // Idempotency: If already paid, return safely without double deduction or double notification
  if (order.payment && order.payment.status === "PAID") {
    return order;
  }

  const activeDbName = (process.env.MONGODB_DB || "drmedex").trim().replace(/^["']|["']$/g, "");
  const isSandboxMode = process.env.PAYPAL_MODE === "sandbox" || order.payment?.mode === "sandbox" || activeDbName.includes("test");
  if (isSandboxMode) {
    order.isTest = true;
    if (order.payment) order.payment.mode = "sandbox";
  }

  // 2. Update order status and payment record
  const isRazorpay = (paymentDetails?.provider === "RAZORPAY") ||
                     (order.payment?.provider === "RAZORPAY") ||
                     Boolean(paymentDetails?.razorpayPaymentId) ||
                     Boolean(order.payment?.razorpayOrderId);
  const provider = isRazorpay ? "RAZORPAY" : (paymentDetails?.provider || order.payment?.provider || "PAYPAL");
  const method = isRazorpay ? (paymentDetails?.method || "Razorpay Secure (Cards, UPI, NetBanking)") : (paymentDetails?.method || order.payment?.method || "PayPal International");
  const razorpayOrderId = paymentDetails?.razorpayOrderId || order.payment?.razorpayOrderId || null;
  const razorpayPaymentId = paymentDetails?.razorpayPaymentId || order.payment?.razorpayPaymentId || (isRazorpay ? (paypalCaptureId || paypalOrderId) : null);
  const razorpaySignature = paymentDetails?.razorpaySignature || order.payment?.razorpaySignature || null;
  const transactionId = isRazorpay
    ? (razorpayPaymentId || razorpayOrderId || order.orderNumber)
    : (paypalCaptureId || paypalOrderId || order.orderNumber);

  order.payment = {
    ...order.payment,
    provider,
    method,
    status: "PAID",
    paypalOrderId: isRazorpay ? (order.payment?.paypalOrderId || null) : (paypalOrderId || order.payment?.paypalOrderId || null),
    paypalCaptureId: isRazorpay ? (order.payment?.paypalCaptureId || null) : (paypalCaptureId || null),
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    transactionId,
    paidAt: now,
    details: paymentDetails || null
  };
  order.orderStatus = "PROCESSING";
  order.status = "PROCESSING";
  order.fulfillmentStatus = "CONFIRMED";
  order.updatedAt = now;

  // Update tracking timeline
  if (Array.isArray(order.trackingTimeline)) {
    order.trackingTimeline.forEach(st => {
      if (st.stage === "ORDER_PLACED") {
        st.completed = true;
        st.timestamp = st.timestamp || now;
      }
      if (st.stage === "PAYMENT_CONFIRMED") {
        st.completed = true;
        st.timestamp = now;
        st.details = isRazorpay
          ? `Payment verified successfully via Razorpay (Payment ID: ${razorpayPaymentId || "N/A"}).`
          : `Payment verified successfully via PayPal (Capture ID: ${paypalCaptureId || "N/A"}).`;
      }
    });
  }

  // 3. Atomically deduct inventory for each purchased item (both store and MongoDB Atlas)
  // Safety Guard: Sandbox payments MUST NEVER deduct real production stock from live database
  if (process.env.NODE_ENV === "production" && isSandboxMode && activeDbName === "drmedex") {
    console.warn(`[OrderService] Safety Guard: Skipped production inventory deduction for Sandbox order #${orderNumber}.`);
    order.stockDeducted = false;
  } else if (Array.isArray(order.items) && !order.stockDeducted) {
    for (const it of order.items) {
      const prod = store.getProductById(it.productId, false);
      const qty = parseInt(it.quantity, 10) || 1;
      if (prod) {
        const currentStock = prod.stock !== undefined ? prod.stock : (prod.stockQuantity !== undefined ? prod.stockQuantity : 100);
        prod.stock = Math.max(0, currentStock - qty);
        prod.stockQuantity = prod.stock;
        prod.soldQuantity = (Number(prod.soldQuantity || 0) || 0) + qty;
        prod.availableQuantity = Math.max(0, prod.stock - (Number(prod.reservedStock || 0) || 0));
        prod.stockStatus = prod.stock <= 0 ? "OUT_OF_STOCK" : (prod.stock <= (prod.lowStockThreshold || prod.reorderThreshold || 3) ? "LOW_STOCK" : "IN_STOCK");
        prod.updatedAt = now;
      }

      // Concurrency-safe atomic deduction in MongoDB collection approved_products (clamped >= 0)
      try {
        const client = await getClient();
        if (client) {
          const db = client.db(process.env.MONGODB_DB || "drmedex");
          const updateRes = await db.collection("approved_products").updateOne(
            { id: it.productId, stock: { $gte: qty } },
            {
              $inc: { stock: -qty, stockQuantity: -qty, availableQuantity: -qty, soldQuantity: qty },
              $set: { updatedAt: now }
            }
          );
          if (updateRes.matchedCount === 0) {
            await db.collection("approved_products").updateOne(
              { id: it.productId },
              {
                $inc: { soldQuantity: qty },
                $set: { stock: 0, stockQuantity: 0, availableQuantity: 0, stockStatus: "OUT_OF_STOCK", updatedAt: now }
              }
            );
          }
          await db.collection("inventory_movements").insertOne({
            id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            productId: it.productId,
            sku: it.sku || "",
            type: "ORDER_DEDUCTION",
            delta: -qty,
            orderNumber,
            reason: `Order #${orderNumber} confirmed`,
            actor: "ORDER_LIFECYCLE",
            createdAt: now
          }).catch(() => {});
        }
      } catch (mongoStockErr) {
        console.warn("[OrderService] MongoDB stock deduction warning:", mongoStockErr.message);
      }
    }
    order.stockDeducted = true;
    order.stockDeductedAt = now;
  }

  // 4. Initialize notification tracking & normalized ShipGlobal lifecycle state
  if (!order.notifications) {
    order.notifications = {};
  }
  const shipCountryCode = String(order.shippingAddress?.countryCode || order.customer?.countryCode || "IN").toUpperCase();
  if (!order.shipglobal && shipCountryCode !== "IN") {
    order.shipglobal = {
      environment: shipglobalService.getConfig().environment,
      shippingType: "INTERNATIONAL",
      countryIsoCode2: shipCountryCode,
      postcode: String(order.shippingAddress?.postalCode || "").trim(),
      labelStatus: "PENDING"
    };
  }
  if (order.shipglobal) {
    if (!order.shipglobal.lifecycle) order.shipglobal.lifecycle = {};
    order.shipglobal.lifecycle.orderPlacedAt = order.shipglobal.lifecycle.orderPlacedAt || order.createdAt || now;
    order.shipglobal.lifecycle.paymentVerifiedAt = now;
    if (!order.shipglobal.trackingNumber) {
      shipglobalLifecycleService.applyShipmentStatusTransition(order, "AWAITING_SHIPMENT_CREATION", {
        rawProviderStatus: "PAYMENT_VERIFIED",
        note: `Payment verified via ${provider}; queued for ShipGlobal booking.`,
        actor: "PAYMENT_GATEWAY",
        timestamp: now
      });
    }
  }

  // 5. Persist to MongoDB
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      { $set: order },
      { upsert: true }
    );
  } catch (mongoErr) {
    console.error("[OrderService] Failed to persist paid order to MongoDB:", mongoErr.message);
  }

  // Update memory store
  const storeIdx = store.getOrders().findIndex(o => o.orderNumber === orderNumber);
  if (storeIdx !== -1) {
    store.getOrders()[storeIdx] = order;
  } else {
    store.getOrders().unshift(order);
  }

  // Trigger payment confirmed push notification asynchronously
  notificationService.sendOrderNotification(order, "confirmed").catch(() => {});

  // Automatically initialize ShipGlobal shipment on real paid international orders (never on unpaid/COD test orders)
  const shouldAutoBook =
    !order.isTest &&
    !isCodTestOrder(order) &&
    order.payment?.status === "PAID" &&
    process.env.NODE_ENV !== "test" &&
    (order.shipglobal?.shippingType === "INTERNATIONAL" ||
      order.shippingMethod?.provider === "SHIPGLOBAL" ||
      Boolean(order.shipglobal?.selectedService)) &&
    !order.shipglobal?.trackingNumber;

  if (shouldAutoBook) {
    createShipGlobalShipmentAdmin(orderNumber, "AUTO_PAYMENT_GATEWAY").catch((sgErr) => {
      console.warn(`[OrderService] Deferred ShipGlobal auto-creation for #${orderNumber}:`, sgErr.message);
    });
  }

  // Send verified customer tax invoice email automatically (exactly once)
  if (!order.notifications.customerInvoiceSent) {
    emailService.sendOrderInvoiceEmail(order).then(() => {
      order.notifications.customerInvoiceSent = true;
      order.notifications.customerInvoiceSentAt = new Date().toISOString();
    }).catch(err => {
      console.warn("[OrderService] Paid auto-invoice dispatch warning:", err.message);
    });
  }

  // Send new paid order admin notification email automatically (exactly once)
  if (!order.notifications.adminNotificationSent) {
    emailService.sendAdminNewPaidOrderNotification(order).then(() => {
      order.notifications.adminNotificationSent = true;
      order.notifications.adminNotificationSentAt = new Date().toISOString();
    }).catch(err => {
      console.warn("[OrderService] Admin paid order notification warning:", err.message);
    });
  }

  return order;
}

/**
 * Attach PayPal Order ID to a pending order immediately upon creation
 */
async function attachPayPalOrderId(orderNumber, paypalOrderId) {
  if (!orderNumber || !paypalOrderId) return;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      {
        $set: {
          "payment.paypalOrderId": paypalOrderId,
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.paypalOrderId = paypalOrderId;
    order.updatedAt = now;
  }
}

/**
 * Attach Razorpay Order ID to a pending order immediately upon creation
 */
async function attachRazorpayOrderId(orderNumber, razorpayOrderId) {
  if (!orderNumber || !razorpayOrderId) return;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      {
        $set: {
          "payment.razorpayOrderId": razorpayOrderId,
          "payment.provider": "RAZORPAY",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.razorpayOrderId = razorpayOrderId;
    order.payment.provider = "RAZORPAY";
    order.updatedAt = now;
  }
}

/**
 * Look up order by Razorpay Order ID or Razorpay Payment ID
 */
async function getOrderByRazorpayOrderId(razorpayOrderId) {
  if (!razorpayOrderId) return null;
  try {
    const client = await getClient();
    if (client) {
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      const order = await db.collection(ORDERS_COLLECTION).findOne({
        $or: [
          { "payment.razorpayOrderId": razorpayOrderId },
          { "payment.razorpayPaymentId": razorpayOrderId }
        ]
      });
      if (order) return order;
    }
  } catch (err) {}

  return store.getOrders().find(o =>
    o.payment?.razorpayOrderId === razorpayOrderId ||
    o.payment?.razorpayPaymentId === razorpayOrderId
  ) || null;
}

/**
 * Mark order as FAILED (never overwrites an already-PAID order)
 */
async function markOrderAsFailed(orderNumber, reason = "Payment cancelled or failed") {
  if (!orderNumber) return;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber, "payment.status": { $ne: "PAID" } },
      {
        $set: {
          "payment.status": "FAILED",
          "payment.failureReason": reason,
          orderStatus: "CANCELLED",
          status: "CANCELLED",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment && order.payment.status !== "PAID") {
    order.payment.status = "FAILED";
    order.payment.failureReason = reason;
    order.orderStatus = "CANCELLED";
    order.status = "CANCELLED";
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Mark unpaid order as CANCELLED when buyer cancels checkout on PayPal
 */
async function markOrderAsCancelled(orderNumber, reason = "Payment cancelled by customer") {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber, "payment.status": { $ne: "PAID" } },
      {
        $set: {
          "payment.status": "CANCELLED",
          "payment.failureReason": reason,
          orderStatus: "CANCELLED",
          status: "CANCELLED",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment && order.payment.status !== "PAID") {
    order.payment.status = "CANCELLED";
    order.payment.failureReason = reason;
    order.orderStatus = "CANCELLED";
    order.status = "CANCELLED";
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Mark order as PENDING verification (e.g., PayPal capture returned PENDING eCheck/review)
 * Does NOT mark the order as PAID or CANCELLED.
 */
async function markOrderAsPendingReview(orderNumber, { paypalOrderId, paypalCaptureId, reason, paymentDetails } = {}) {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  const pendingReason = reason || "PayPal payment pending settlement";
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber, "payment.status": { $ne: "PAID" } },
      {
        $set: {
          "payment.status": "PENDING",
          "payment.paypalOrderId": paypalOrderId || null,
          "payment.paypalCaptureId": paypalCaptureId || null,
          "payment.pendingReason": pendingReason,
          "payment.details": paymentDetails || null,
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment && order.payment.status !== "PAID") {
    order.payment.status = "PENDING";
    if (paypalOrderId) order.payment.paypalOrderId = paypalOrderId;
    if (paypalCaptureId) order.payment.paypalCaptureId = paypalCaptureId;
    order.payment.pendingReason = pendingReason;
    order.payment.details = paymentDetails || order.payment.details;
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Mark order as REFUNDED or PARTIALLY_REFUNDED (via Webhook or Payment API)
 */
async function markOrderAsRefunded(orderNumber, { refundId, amount, currency, reason, details } = {}) {
  if (!orderNumber) return null;
  const now = new Date().toISOString();

  let order = await getOrder(orderNumber);
  if (!order) return null;

  const grandTotal = Number(order.pricing?.grandTotal || 0);
  const refundNum = Number(amount || 0);
  const cumulativeRefunded = Number(order.payment?.refundAmount || 0) + (refundNum || grandTotal);
  const isPartial = grandTotal > 0 && cumulativeRefunded < (grandTotal - 0.01);
  const newPaymentStatus = isPartial ? "PARTIALLY_REFUNDED" : "REFUNDED";
  const newOrderStatus = isPartial ? (order.orderStatus || "PROCESSING") : "REFUNDED";

  const refundEntry = {
    refundId: refundId || null,
    amount: refundNum || grandTotal,
    currency: currency || order.pricing?.currency || "USD",
    reason: reason || "PayPal Refund",
    timestamp: now,
    status: "COMPLETED",
    details: details || null
  };

  const existingRefunds = Array.isArray(order.payment?.refunds) ? order.payment.refunds : [];
  existingRefunds.push(refundEntry);

  const updateFields = {
    "payment.status": newPaymentStatus,
    "payment.refundStatus": newPaymentStatus,
    "payment.refundId": refundId || order.payment?.refundId || null,
    "payment.refundAmount": cumulativeRefunded,
    "payment.refundCurrency": currency || order.pricing?.currency || "USD",
    "payment.refundReason": reason || "PayPal Refund",
    "payment.refunds": existingRefunds,
    "payment.refundDetails": details || null,
    orderStatus: newOrderStatus,
    status: newOrderStatus,
    updatedAt: now
  };

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      { $set: updateFields }
    );
  } catch (err) {}

  order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.status = newPaymentStatus;
    order.payment.refundStatus = newPaymentStatus;
    order.payment.refundId = refundId || order.payment.refundId || null;
    order.payment.refundAmount = cumulativeRefunded;
    order.payment.refundCurrency = currency || order.pricing?.currency || "USD";
    order.payment.refundReason = reason || "PayPal Refund";
    order.payment.refunds = existingRefunds;
    order.orderStatus = newOrderStatus;
    order.status = newOrderStatus;
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Admin: Record processed refund with audit trail
 */
async function recordRefundAdmin(orderNumber, { refundId, amount, currency, reason, adminUser = "Admin", details } = {}) {
  const updatedOrder = await markOrderAsRefunded(orderNumber, { refundId, amount, currency, reason, details });
  if (!updatedOrder) {
    throw new Error(`Order #${orderNumber} not found.`);
  }

  const now = new Date().toISOString();
  if (!Array.isArray(updatedOrder.auditLogs)) updatedOrder.auditLogs = [];
  updatedOrder.auditLogs.unshift({
    action: "PAYMENT_REFUNDED",
    refundId,
    amount,
    currency,
    reason,
    adminUser,
    timestamp: now
  });

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      { $set: { auditLogs: updatedOrder.auditLogs, updatedAt: now } }
    );
  } catch (err) {}

  return updatedOrder;
}

/**
 * Mark order as REVERSED / DISPUTED via PayPal Webhook
 */
async function markOrderAsReversed(orderNumber, { reversalId, reason, details } = {}) {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      {
        $set: {
          "payment.status": "REVERSED",
          "payment.reversalId": reversalId || null,
          "payment.reversalReason": reason || "PayPal Webhook Reversal",
          "payment.reversalDetails": details || null,
          orderStatus: "DISPUTED",
          status: "DISPUTED",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.status = "REVERSED";
    order.payment.reversalId = reversalId || null;
    order.orderStatus = "DISPUTED";
    order.status = "DISPUTED";
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Mark order as DISPUTED via PayPal Webhook
 */
async function markOrderAsDisputed(orderNumber, { disputeId, reason, amount, details } = {}) {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      {
        $set: {
          "payment.disputeStatus": "UNDER_DISPUTE",
          "payment.disputeId": disputeId || null,
          "payment.disputeReason": reason || null,
          "payment.disputeAmount": amount || null,
          "payment.disputeDetails": details || null,
          orderStatus: "DISPUTED",
          status: "DISPUTED",
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.disputeStatus = "UNDER_DISPUTE";
    order.payment.disputeId = disputeId || null;
    order.orderStatus = "DISPUTED";
    order.status = "DISPUTED";
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Mark order dispute as RESOLVED via PayPal Webhook
 */
async function markOrderDisputeResolved(orderNumber, { disputeId, outcome, details } = {}) {
  if (!orderNumber) return null;
  const now = new Date().toISOString();
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      {
        $set: {
          "payment.disputeStatus": "RESOLVED",
          "payment.disputeOutcome": outcome || null,
          "payment.disputeResolvedAt": now,
          "payment.disputeDetails": details || null,
          updatedAt: now
        }
      }
    );
  } catch (err) {}

  const order = store.getOrderById(orderNumber);
  if (order && order.payment) {
    order.payment.disputeStatus = "RESOLVED";
    order.payment.disputeOutcome = outcome || null;
    order.updatedAt = now;
  }
  return order || null;
}

/**
 * Retrieve customer orders from MongoDB / store
 */
async function getCustomerOrders(customerId, email) {
  await ensureIndexes();
  let orders = [];

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const query = { $or: [] };
    if (customerId) query.$or.push({ customerId: String(customerId) });
    if (email) query.$or.push({ "customer.email": new RegExp(`^${email.trim()}$`, "i") });

    if (query.$or.length > 0) {
      orders = await db.collection(ORDERS_COLLECTION).find(query).sort({ createdAt: -1 }).toArray();
    }
  } catch (mongoErr) {
    console.warn("[OrderService] MongoDB query for customer orders failed, using store:", mongoErr.message);
  }

  if (orders.length === 0) {
    orders = store.getOrders().filter(o => {
      if (customerId && o.customerId === customerId) return true;
      if (email && o.customer?.email?.toLowerCase() === email.toLowerCase()) return true;
      return false;
    });
  }

  return orders;
}

/**
 * Retrieve single order by orderNumber or ID
 */
async function getOrder(orderId) {
  if (!orderId) return null;
  const clean = String(orderId).trim().toUpperCase();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(ORDERS_COLLECTION).findOne({
      $or: [
        { orderNumber: clean },
        { id: clean },
        { "payment.paypalOrderId": orderId },
        { "payment.razorpayOrderId": orderId },
        { checkoutSessionId: orderId }
      ]
    });
    if (doc) return doc;
  } catch (err) {}

  return store.getOrderById(clean);
}

/**
 * Address Management Service (MongoDB Atlas Collection: customer_addresses)
 */
function normalizeAddressSegment(val) {
  return String(val || "").toLowerCase().trim().replace(/\s+/g, " ");
}

function getAddressDedupeKey(addr = {}) {
  return [
    normalizeAddressSegment(addr.fullName),
    normalizeAddressSegment(addr.addressLine1),
    normalizeAddressSegment(addr.addressLine2),
    normalizeAddressSegment(addr.city),
    normalizeAddressSegment(addr.state),
    normalizeAddressSegment(addr.postalCode),
    normalizeAddressSegment(addr.countryCode || addr.country)
  ].join("|");
}

function deduplicateAddressList(list = []) {
  if (!Array.isArray(list)) return [];
  const seenKeys = new Map();
  const result = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const key = getAddressDedupeKey(raw);
    if (!key.replace(/\|/g, "")) continue;
    const existingIdx = seenKeys.get(key);
    if (existingIdx !== undefined) {
      const prev = result[existingIdx];
      const prevTs = new Date(prev.updatedAt || prev.createdAt || 0).getTime();
      const curTs = new Date(raw.updatedAt || raw.createdAt || 0).getTime();
      if (raw.isDefaultShipping || (!prev.isDefaultShipping && curTs > prevTs)) {
        result[existingIdx] = raw;
      }
    } else {
      seenKeys.set(key, result.length);
      result.push(raw);
    }
  }
  return result;
}

async function getCustomerAddresses(userId) {
  if (!userId) return [];
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(ADDRESSES_COLLECTION).findOne({ userId: String(userId) });
    return deduplicateAddressList(doc?.addresses || []);
  } catch (err) {
    console.warn("[AddressService] Error reading addresses:", err.message);
    return [];
  }
}

async function saveCustomerAddress(userId, addressData) {
  if (!userId || !addressData) throw new Error("userId and addressData required.");
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const col = db.collection(ADDRESSES_COLLECTION);

    const doc = await col.findOne({ userId: String(userId) });
    let addresses = deduplicateAddressList(doc?.addresses || []);

    const addressId = addressData.id || `addr-${Math.random().toString(36).substring(2, 10)}`;
    const now = new Date().toISOString();

    const normalizedAddress = {
      id: addressId,
      fullName: addressData.fullName || "",
      companyName: addressData.companyName || "",
      phone: addressData.phone || "",
      addressLine1: addressData.addressLine1 || "",
      addressLine2: addressData.addressLine2 || "",
      city: addressData.city || "",
      state: addressData.state || "",
      postalCode: addressData.postalCode || "",
      country: addressData.country || "United States",
      countryCode: addressData.countryCode || "US",
      isDefaultShipping: Boolean(addressData.isDefaultShipping),
      isDefaultBilling: Boolean(addressData.isDefaultBilling),
      updatedAt: now,
      createdAt: addressData.createdAt || now
    };

    // Prevent duplicate address records using both ID and normalized address fingerprint
    const incomingKey = getAddressDedupeKey(normalizedAddress);
    const existingIdx = addresses.findIndex(
      (a) => a.id === addressId || (incomingKey.replace(/\|/g, "") && getAddressDedupeKey(a) === incomingKey)
    );

    if (existingIdx !== -1) {
      normalizedAddress.id = addresses[existingIdx].id || addressId;
      normalizedAddress.createdAt = addresses[existingIdx].createdAt || now;
      if (!normalizedAddress.isDefaultShipping && addresses[existingIdx].isDefaultShipping) {
        normalizedAddress.isDefaultShipping = true;
      }
      if (!normalizedAddress.isDefaultBilling && addresses[existingIdx].isDefaultBilling) {
        normalizedAddress.isDefaultBilling = true;
      }
    }

    // If marked as default, unset other defaults
    if (normalizedAddress.isDefaultShipping) {
      addresses = addresses.map(a => ({ ...a, isDefaultShipping: false }));
    }
    if (normalizedAddress.isDefaultBilling) {
      addresses = addresses.map(a => ({ ...a, isDefaultBilling: false }));
    }

    if (existingIdx !== -1) {
      addresses[existingIdx] = normalizedAddress;
    } else {
      // If this is the first address, make it default shipping and billing
      if (addresses.length === 0) {
        normalizedAddress.isDefaultShipping = true;
        normalizedAddress.isDefaultBilling = true;
      }
      addresses.push(normalizedAddress);
    }

    await col.updateOne(
      { userId: String(userId) },
      { $set: { userId: String(userId), addresses, updatedAt: now } },
      { upsert: true }
    );

    return addresses;
  } catch (err) {
    console.error("[AddressService] Error saving address to MongoDB:", err.message);
    throw err;
  }
}

async function deleteCustomerAddress(userId, addressId) {
  if (!userId || !addressId) return [];
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const col = db.collection(ADDRESSES_COLLECTION);

    const doc = await col.findOne({ userId: String(userId) });
    if (!doc || !Array.isArray(doc.addresses)) return [];

    const updatedAddresses = doc.addresses.filter(a => a.id !== addressId);
    await col.updateOne(
      { userId: String(userId) },
      { $set: { addresses: updatedAddresses, updatedAt: new Date().toISOString() } }
    );

    return updatedAddresses;
  } catch (err) {
    console.error("[AddressService] Error deleting address from MongoDB:", err.message);
    throw err;
  }
}

/**
 * Admin: Get all orders with search, status filters, and pagination
 */
async function getAllOrdersAdmin({
  search = "",
  status = "",
  paymentStatus = "",
  dateFrom = "",
  dateTo = "",
  sortBy = "newest",
  page = 1,
  limit = 20,
  includeArchived = false
} = {}) {
  await ensureIndexes();
  let orders = [];

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const query = {};

    if (!includeArchived) {
      query.isArchived = { $ne: true };
    }

    const andClauses = [];
    if (status && status !== "ALL") {
      andClauses.push({ $or: [{ orderStatus: status }, { status: status }] });
    }

    if (paymentStatus && paymentStatus !== "ALL") {
      andClauses.push({ "payment.status": paymentStatus });
    }

    if (search && search.trim()) {
      const qClean = search.trim();
      const regex = new RegExp(qClean, "i");
      andClauses.push({
        $or: [
          { orderNumber: regex },
          { "customer.fullName": regex },
          { "customer.email": regex },
          { "customer.phone": regex },
          { "shippingAddress.city": regex }
        ]
      });
    }

    if (dateFrom || dateTo) {
      const dateFilter = {};
      if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(dateFrom).trim())) {
        dateFilter.$gte = `${String(dateFrom).trim()}T00:00:00.000Z`;
      }
      if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(String(dateTo).trim())) {
        dateFilter.$lte = `${String(dateTo).trim()}T23:59:59.999Z`;
      }
      if (Object.keys(dateFilter).length > 0) {
        andClauses.push({ createdAt: dateFilter });
      }
    }

    if (andClauses.length > 0) {
      query.$and = andClauses;
    }

    orders = await db.collection(ORDERS_COLLECTION).find(query).sort({ createdAt: -1 }).toArray();
  } catch (err) {
    console.warn("[OrderService] MongoDB query for admin orders failed, using store:", err.message);
  }

  // Combine with in-memory store
  const storeOrders = store.getOrders().filter(o => {
    if (!includeArchived && o.isArchived) return false;
    if (status && status !== "ALL" && o.orderStatus !== status && o.status !== status) return false;
    if (paymentStatus && paymentStatus !== "ALL" && o.payment?.status !== paymentStatus) return false;
    const dStr = String(o.createdAt || "").slice(0, 10);
    if (dateFrom && dStr && dStr < String(dateFrom).trim()) return false;
    if (dateTo && dStr && dStr > String(dateTo).trim()) return false;
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      const match = (o.orderNumber || "").toLowerCase().includes(q) ||
                    (o.customer?.fullName || "").toLowerCase().includes(q) ||
                    (o.customer?.email || "").toLowerCase().includes(q) ||
                    (o.customer?.phone || "").toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  const map = new Map();
  [...orders, ...storeOrders].forEach(o => {
    if (o && o.orderNumber) map.set(o.orderNumber, o);
  });

  const allList = Array.from(map.values()).sort((a, b) => {
    if (sortBy === "oldest") return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    if (sortBy === "highestTotal") return Number(b.pricing?.grandTotal || 0) - Number(a.pricing?.grandTotal || 0);
    if (sortBy === "lowestTotal") return Number(a.pricing?.grandTotal || 0) - Number(b.pricing?.grandTotal || 0);
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });

  const total = allList.length;
  const startIndex = (page - 1) * limit;
  const paginated = allList.slice(startIndex, startIndex + limit);

  return {
    orders: paginated,
    total,
    page,
    totalPages: Math.ceil(total / limit) || 1
  };
}

/**
 * Admin: Update order fulfillment status with audit logging
 */
async function updateOrderStatusAdmin(orderNumber, newStatus, adminUser = "Admin", note = "") {
  await ensureIndexes();
  const validStatuses = ["PLACED", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "TEST_ORDER"];
  const cleanStatus = (newStatus || "").toUpperCase();
  if (!validStatuses.includes(cleanStatus)) {
    throw new Error(`Invalid order status "${newStatus}". Valid options: ${validStatuses.join(", ")}`);
  }

  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);

  const oldStatus = order.orderStatus || order.status || "PLACED";
  const now = new Date().toISOString();

  order.orderStatus = cleanStatus;
  order.status = cleanStatus;
  order.updatedAt = now;

  // Append audit trail entry
  if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
  order.auditLogs.unshift({
    action: "STATUS_CHANGE",
    previousStatus: oldStatus,
    newStatus: cleanStatus,
    adminUser,
    note,
    timestamp: now
  });

  // Update timeline
  if (Array.isArray(order.trackingTimeline)) {
    const stageMap = {
      CONFIRMED: "PAYMENT_CONFIRMED",
      PROCESSING: "PROCESSING",
      SHIPPED: "SHIPPED",
      DELIVERED: "DELIVERED"
    };
    const targetStage = stageMap[cleanStatus];
    if (targetStage) {
      order.trackingTimeline.forEach(st => {
        if (st.stage === targetStage) {
          st.completed = true;
          st.timestamp = now;
        }
      });
    }
  }

  // Idempotent inventory restoration on cancellation (prevents double restoration)
  if (cleanStatus === "CANCELLED") {
    await restoreStockForOrder(order, note || "Order cancelled", adminUser);
  }

  // Persist to MongoDB
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber: order.orderNumber },
      { $set: order },
      { upsert: true }
    );
  } catch (err) {}

  // Update store
  const idx = store.getOrders().findIndex(o => o.orderNumber === order.orderNumber);
  if (idx !== -1) store.getOrders()[idx] = order;

  return order;
}

/**
 * Admin: Update payment status with audit logging
 */
async function updatePaymentStatusAdmin(orderNumber, newPaymentStatus, adminUser = "Admin", note = "", verificationProof = null) {
  await ensureIndexes();
  const validPaymentStatuses = ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUND_PENDING", "PARTIALLY_REFUNDED", "REFUNDED", "COD_TEST_PENDING"];
  const cleanStatus = (newPaymentStatus || "").toUpperCase();
  if (!validPaymentStatuses.includes(cleanStatus)) {
    throw new Error(`Invalid payment status "${newPaymentStatus}". Valid options: ${validPaymentStatuses.join(", ")}`);
  }

  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);

  if (isCodTestOrder(order) && cleanStatus === "PAID") {
    throw new Error(`COD test Order #${orderNumber} cannot be marked as PAID.`);
  }

  // Enforce payment verification rule: never mark an unverified order PAID without gateway verification/transaction ID
  if (cleanStatus === "PAID") {
    const p = order.payment || {};
    const hasVerifiedProof = Boolean(
      p.razorpayPaymentId ||
        p.paypalCaptureId ||
        p.transactionId ||
        p.gatewayTransactionId ||
        p.verificationStatus === "VERIFIED" ||
        (verificationProof && String(verificationProof).trim().length >= 4)
    );
    if (!hasVerifiedProof) {
      throw new Error(
        `Cannot mark Order #${orderNumber} as PAID without verified payment gateway proof or transaction reference.`
      );
    }
    if (verificationProof && !p.gatewayTransactionId) {
      order.payment = { ...p, gatewayTransactionId: String(verificationProof).trim() };
    }
  }

  const oldPaymentStatus = order.payment?.status || "PENDING";
  const now = new Date().toISOString();

  if (!order.payment) order.payment = {};
  order.payment.status = cleanStatus;
  order.payment.updatedAt = now;
  order.updatedAt = now;

  // Append audit trail entry
  if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
  order.auditLogs.unshift({
    action: "PAYMENT_STATUS_CHANGE",
    previousStatus: oldPaymentStatus,
    newStatus: cleanStatus,
    adminUser,
    note,
    timestamp: now
  });

  if (cleanStatus === "FAILED" || cleanStatus === "CANCELLED" || cleanStatus === "REFUNDED") {
    await restoreStockForOrder(order, `Payment status changed to ${cleanStatus}`, adminUser);
  }

  // Persist to MongoDB
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber: order.orderNumber },
      { $set: order },
      { upsert: true }
    );
  } catch (err) {}

  const idx = store.getOrders().findIndex(o => o.orderNumber === order.orderNumber);
  if (idx !== -1) store.getOrders()[idx] = order;

  return order;
}

/**
 * Idempotently restore reserved/deducted stock when an order is validly cancelled or payment fails.
 */
async function restoreStockForOrder(order, reason = "Order cancelled / payment failed", adminUser = "Admin") {
  if (!order || !order.stockDeducted || order.stockRestored || !Array.isArray(order.items)) {
    return { restored: false, itemsRestored: 0 };
  }
  const now = new Date().toISOString();
  let itemsRestored = 0;

  for (const it of order.items) {
    if (!it || !it.productId) continue;
    const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
    const prod = store.getProductById(it.productId, true);
    if (prod) {
      const prevStock = Number(prod.stock !== undefined ? prod.stock : prod.stockQuantity || 0) || 0;
      const nextStock = Math.max(0, prevStock + qty);
      prod.stock = nextStock;
      prod.stockQuantity = nextStock;
      prod.soldQuantity = Math.max(0, (Number(prod.soldQuantity || 0) || 0) - qty);
      prod.availableQuantity = Math.max(0, nextStock - (Number(prod.reservedStock || 0) || 0));
      prod.stockStatus =
        prod.stockStatus === "MADE_TO_ORDER" || prod.stockStatus === "DISCONTINUED"
          ? prod.stockStatus
          : nextStock <= 0
          ? "OUT_OF_STOCK"
          : nextStock <= (prod.lowStockThreshold || prod.reorderThreshold || 5)
          ? "LOW_STOCK"
          : "IN_STOCK";
      prod.updatedAt = now;
    }

    try {
      const client = await getClient();
      if (client) {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        const doc = await db.collection("approved_products").findOne({ id: it.productId });
        const curQty = Math.max(0, Number(doc?.stock !== undefined ? doc.stock : doc?.stockQuantity || 0) || 0);
        const restoredQty = curQty + qty;
        const threshold = Math.max(0, Number(doc?.lowStockThreshold ?? doc?.reorderThreshold ?? 5) || 5);
        const nextStatus =
          doc?.stockStatus === "MADE_TO_ORDER" || doc?.stockStatus === "DISCONTINUED"
            ? doc.stockStatus
            : restoredQty <= 0
            ? "OUT_OF_STOCK"
            : restoredQty <= threshold
            ? "LOW_STOCK"
            : "IN_STOCK";
        await db.collection("approved_products").updateOne(
          { id: it.productId },
          {
            $set: {
              stock: restoredQty,
              stockQuantity: restoredQty,
              availableQuantity: Math.max(0, restoredQty - (Number(doc?.reservedStock || 0) || 0)),
              soldQuantity: Math.max(0, (Number(doc?.soldQuantity || 0) || 0) - qty),
              stockStatus: nextStatus,
              updatedAt: now
            }
          }
        );
        await db.collection("inventory_movements").insertOne({
          id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          productId: it.productId,
          sku: it.sku || "",
          type: "ORDER_CANCELLATION_RESTORE",
          delta: qty,
          orderNumber: order.orderNumber,
          reason,
          actor: adminUser,
          createdAt: now
        }).catch(() => {});
      }
    } catch (err) {
      console.warn("[OrderService] MongoDB stock restore warning:", err.message);
    }
    itemsRestored += qty;
  }

  order.stockRestored = true;
  order.stockRestoredAt = now;
  order.stockRestoredBy = adminUser;
  if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
  order.auditLogs.unshift({
    action: "STOCK_RESTORED",
    itemsRestored,
    reason,
    adminUser,
    timestamp: now
  });

  return { restored: true, itemsRestored };
}

/**
 * Admin: Cancel an order
 */
async function cancelOrderAdmin(orderNumber, reason = "Administrative cancellation", adminUser = "Admin") {
  return await updateOrderStatusAdmin(orderNumber, "CANCELLED", adminUser, reason);
}

/**
 * Admin: Soft delete / archive an order
 */
async function softDeleteOrderAdmin(orderNumber, adminUser = "Admin") {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);

  const now = new Date().toISOString();
  order.isArchived = true;
  order.archivedAt = now;
  order.archivedBy = adminUser;

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber: order.orderNumber },
      { $set: { isArchived: true, archivedAt: now, archivedBy: adminUser } }
    );
  } catch (err) {}

  const idx = store.getOrders().findIndex(o => o.orderNumber === order.orderNumber);
  if (idx !== -1) store.getOrders()[idx] = order;

  return { success: true, message: `Order #${orderNumber} archived successfully.` };
}

/**
 * Admin: Resend invoice email
 */
async function resendInvoiceEmail(orderNumber) {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);

  const result = await emailService.sendOrderInvoiceEmail(order);
  return { ...result, recipient: order.customer?.email || result?.recipient };
}

const CUSTOMER_PROFILES_COLLECTION = "customer_profiles";
const inMemoryCustomerProfiles = new Map();

function isValidAvatarId(avatarId) {
  return typeof avatarId === "string" && /^avatar-(0[1-9]|1[0-9]|2[0-5])$/.test(avatarId.trim());
}

async function getCustomerProfile(customerId, email) {
  const cleanId = customerId ? String(customerId).trim() : "";
  const cleanEmail = email ? String(email).trim().toLowerCase() : "";
  if (!cleanId && !cleanEmail) return null;

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const query = cleanId && cleanEmail
      ? { $or: [{ customerId: cleanId }, { email: cleanEmail }] }
      : cleanId
      ? { customerId: cleanId }
      : { email: cleanEmail };
    const doc = await db.collection(CUSTOMER_PROFILES_COLLECTION).findOne(query);
    if (doc) {
      return {
        customerId: doc.customerId || cleanId,
        email: doc.email || cleanEmail,
        fullName: doc.fullName || "",
        phone: doc.phone || "",
        avatarId: isValidAvatarId(doc.avatarId) ? doc.avatarId : "avatar-01",
        preferredCountryCode: doc.preferredCountryCode || "",
        preferredCurrency: doc.preferredCurrency || "",
        updatedAt: doc.updatedAt || null
      };
    }
  } catch (err) {
    // Graceful fallback to in-memory map when MongoDB is unavailable
  }

  return (
    inMemoryCustomerProfiles.get(cleanId) ||
    inMemoryCustomerProfiles.get(cleanEmail) ||
    null
  );
}

async function upsertCustomerProfile(updates = {}) {
  const cleanId = updates.customerId ? String(updates.customerId).trim() : "";
  const cleanEmail = updates.email ? String(updates.email).trim().toLowerCase() : "";
  if (!cleanId && !cleanEmail) {
    throw new Error("Customer identifier (customerId or email) is required.");
  }
  if (updates.avatarId !== undefined && updates.avatarId !== null && updates.avatarId !== "" && !isValidAvatarId(updates.avatarId)) {
    throw new Error("Invalid avatar selection. Choose between avatar-01 and avatar-25.");
  }

  const existing = (await getCustomerProfile(cleanId, cleanEmail)) || {};
  const now = new Date().toISOString();
  const profile = {
    customerId: cleanId || existing.customerId || `usr-${Buffer.from(cleanEmail).toString("hex").substring(0, 10)}`,
    email: cleanEmail || existing.email || "",
    fullName: updates.fullName !== undefined ? String(updates.fullName).trim().slice(0, 120) : (existing.fullName || ""),
    phone: updates.phone !== undefined ? String(updates.phone).trim().slice(0, 40) : (existing.phone || ""),
    avatarId: isValidAvatarId(updates.avatarId)
      ? updates.avatarId.trim()
      : (isValidAvatarId(existing.avatarId) ? existing.avatarId : "avatar-01"),
    preferredCountryCode: updates.preferredCountryCode !== undefined
      ? String(updates.preferredCountryCode).trim().toUpperCase().slice(0, 5)
      : (existing.preferredCountryCode || ""),
    preferredCurrency: updates.preferredCurrency !== undefined
      ? String(updates.preferredCurrency).trim().toUpperCase().slice(0, 5)
      : (existing.preferredCurrency || ""),
    locationDetected: updates.locationDetected !== undefined ? Boolean(updates.locationDetected) : Boolean(existing.locationDetected),
    updatedAt: now
  };

  if (profile.customerId) inMemoryCustomerProfiles.set(profile.customerId, profile);
  if (profile.email) inMemoryCustomerProfiles.set(profile.email, profile);

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const filter = profile.customerId ? { customerId: profile.customerId } : { email: profile.email };
    await db.collection(CUSTOMER_PROFILES_COLLECTION).updateOne(
      filter,
      { $set: profile },
      { upsert: true }
    );
  } catch (err) {
    // Graceful fallback when MongoDB is unavailable
  }

  return profile;
}

async function persistOrderUpdate(order) {
  const { _id, ...safeOrder } = order || {};
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber: safeOrder.orderNumber },
      { $set: safeOrder },
      { upsert: true }
    );
  } catch (err) {
    console.warn(`[OrderService] persistOrderUpdate MongoDB warning for ${safeOrder.orderNumber}:`, err.message);
  }
  const idx = store.getOrders().findIndex((o) => o.orderNumber === safeOrder.orderNumber);
  if (idx !== -1) store.getOrders()[idx] = safeOrder;
  return safeOrder;
}

function isCodTestOrder(order) {
  if (!order) return false;
  return Boolean(
    order.isTestOrder === true ||
      order.testMode === "COD_TEST" ||
      order.payment?.provider === "COD_TEST" ||
      order.payment?.status === "COD_TEST_PENDING"
  );
}

function isOrderEligibleForShipGlobal(order) {
  if (!order) return false;
  if (order.payment?.status === "PAID") return true;
  if (isCodTestOrder(order) && order.payment?.status === "COD_TEST_PENDING") return true;
  return false;
}

function getShipGlobalOptionsForOrder(order) {
  if (isCodTestOrder(order)) {
    return { configOverrides: { environment: "sandbox" } };
  }
  return {};
}

async function createShipGlobalShipmentAdmin(orderNumber, adminUser = "Admin", overrides = {}) {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);
  if (!isOrderEligibleForShipGlobal(order)) {
    const err = new Error(`Order #${orderNumber} is not eligible for ShipGlobal fulfillment (payment status: ${order.payment?.status || "PENDING"}).`);
    err.httpStatus = 400;
    err.errorCode = "SHIPGLOBAL_PAYMENT_REQUIRED";
    throw err;
  }
  const now = new Date().toISOString();
  const sgOptions = getShipGlobalOptionsForOrder(order);
  const targetEnv = sgOptions.configOverrides?.environment || shipglobalService.getConfig().environment;

  // Duplicate booking prevention + recovery reconciliation when prior outcome was uncertain
  if (order.shipglobal?.trackingNumber && !overrides.force) {
    shipglobalLifecycleService.applyShipmentStatusTransition(
      order,
      shipglobalLifecycleService.normalizeLegacyStatus(order.shipglobal.shipmentStatus, order) === "AWAITING_SHIPMENT_CREATION"
        ? "BOOKED"
        : order.shipglobal.shipmentStatus,
      { actor: adminUser, timestamp: now }
    );
    return {
      order,
      result: {
        trackingNumber: order.shipglobal.trackingNumber,
        shipmentId: order.shipglobal.shipmentId,
        duplicatePrevented: true
      }
    };
  }

  if (order.shipglobal?.creationUncertain && !overrides.force) {
    const existingRef = shipglobalService.hasCreatedOrderRef(order.orderNumber, targetEnv);
    order.shipglobal.lastReconcileCheckAt = now;
    if (existingRef && existingRef.trackingNumber) {
      order.shipglobal.trackingNumber = existingRef.trackingNumber;
      order.shipglobal.shipmentId = existingRef.shipmentId || order.shipglobal.shipmentId || null;
      order.shipglobal.creationUncertain = false;
      order.shipglobal.lastError = null;
      order.shipglobal.lastErrorCode = null;
      order.shipglobal.labelStatus = order.shipglobal.labelUrl ? "GENERATED" : "PENDING";
      shipglobalLifecycleService.applyShipmentStatusTransition(order, "BOOKED", {
        rawProviderStatus: "BOOKED_RECONCILED",
        note: `Reconciled uncertain timeout against existing ShipGlobal reference (${existingRef.trackingNumber}).`,
        actor: adminUser,
        timestamp: now,
        alwaysAppendHistory: true
      });
      await persistOrderUpdate(order);
      return { order, result: { ...existingRef, reconciledFromUncertain: true, duplicatePrevented: true } };
    }
  }

  const effectiveOverrides = { ...(overrides || {}) };
  try {
    const currentService = String(
      effectiveOverrides.service || order.shipglobal?.selectedService || order.shippingMethod?.shipglobalService || ""
    ).trim();
    if (!currentService) {
      const addr = order.shippingAddress || {};
      const weightKg = Number(
        effectiveOverrides.packageWeightKg ??
          order.shipglobal?.packageWeightKg ??
          order.packageMetrics?.totalWeightKg ??
          0
      );
      if (!weightKg || weightKg <= 0) {
        order.shipglobal = {
          ...(order.shipglobal || {}),
          needsAdminReview: true,
          lastError: "Product weight is missing; Admin must configure weight or pass packageWeightKg before booking.",
          lastErrorCode: "NEEDS_ADMIN_REVIEW",
          updatedAt: now
        };
        shipglobalLifecycleService.applyShipmentStatusTransition(order, "SHIPMENT_CREATION_FAILED", {
          rawProviderStatus: "MISSING_WEIGHT",
          note: order.shipglobal.lastError,
          actor: adminUser,
          timestamp: now,
          alwaysAppendHistory: true
        });
        await persistOrderUpdate(order);
        const err = new Error("Package weight is missing for this order. Marked as Shipment Creation Failed (Needs Admin Review).");
        err.httpStatus = 400;
        err.errorCode = "NEEDS_ADMIN_REVIEW";
        throw err;
      }
      const countryIsoCode2 = String(addr.countryCode || order.customer?.countryCode || "").trim().toUpperCase();
      const postcode = String(addr.postalCode || "").trim();
      if (!countryIsoCode2 || !postcode) {
        order.shipglobal = {
          ...(order.shipglobal || {}),
          needsAdminReview: true,
          lastError: "Destination country or postcode missing; Needs Admin Review.",
          lastErrorCode: "NEEDS_ADMIN_REVIEW",
          updatedAt: now
        };
        shipglobalLifecycleService.applyShipmentStatusTransition(order, "SHIPMENT_CREATION_FAILED", {
          rawProviderStatus: "MISSING_ADDRESS",
          note: order.shipglobal.lastError,
          actor: adminUser,
          timestamp: now,
          alwaysAppendHistory: true
        });
        await persistOrderUpdate(order);
        const err = new Error("Destination country and postcode are required to book a ShipGlobal shipment.");
        err.httpStatus = 400;
        err.errorCode = "NEEDS_ADMIN_REVIEW";
        throw err;
      }
      const ratesRes = await shipglobalService.calculateRates(
        { packageWeightKg: weightKg, countryIsoCode2, postcode },
        sgOptions
      );
      const bestSvc = (ratesRes.services || []).slice().sort((a, b) => Number(a.amount || 0) - Number(b.amount || 0))[0];
      if (!bestSvc?.service) {
        throw new Error("No ShipGlobal carrier services available for this destination; select or specify a service manually.");
      }
      effectiveOverrides.service = bestSvc.service;
      order.shipglobal = {
        ...(order.shipglobal || {}),
        carrier: bestSvc.courierName || bestSvc.service,
        selectedService: bestSvc.service
      };
    }

    order.shipglobal = {
      ...(order.shipglobal || {}),
      creationAttemptCount: Number(order.shipglobal?.creationAttemptCount || 0) + 1,
      lastAttemptAt: now
    };

    const sgRes = await shipglobalService.addOrder(order, effectiveOverrides, sgOptions);
    order.shipglobal = {
      ...(order.shipglobal || {}),
      environment: isCodTestOrder(order) ? "sandbox" : sgRes.environment,
      isTestShipment: isCodTestOrder(order),
      needsAdminReview: false,
      creationUncertain: false,
      selectedService: sgRes.service,
      shipmentId: sgRes.shipmentId,
      trackingNumber: sgRes.trackingNumber,
      estimatedDelivery: sgRes.estimatedDelivery || order.shipglobal?.estimatedDelivery || null,
      labelStatus: order.shipglobal?.labelUrl ? "GENERATED" : "PENDING",
      lastSuccessOperation: "addOrder",
      lastSuccessAt: now,
      lastError: null,
      lastErrorCode: null,
      updatedAt: now
    };
    shipglobalLifecycleService.applyShipmentStatusTransition(order, "BOOKED", {
      rawProviderStatus: "BOOKED",
      note: `Booked in ${order.shipglobal.environment} via ${sgRes.service} (Tracking: ${sgRes.trackingNumber || "pending"})`,
      actor: adminUser,
      timestamp: now,
      alwaysAppendHistory: true
    });
    if (sgRes.trackingNumber) {
      order.shippingMethod = {
        ...(order.shippingMethod || {}),
        shipglobalService: sgRes.service,
        trackingNumber: sgRes.trackingNumber
      };
    }
    order.updatedAt = now;
    if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
    order.auditLogs.unshift({
      action: effectiveOverrides.isRetry ? "SHIPGLOBAL_RETRY_SHIPMENT" : "SHIPGLOBAL_CREATE_SHIPMENT",
      adminUser,
      note: `Env: ${order.shipglobal.environment} | Service: ${sgRes.service} | Tracking: ${sgRes.trackingNumber || "pending"}`,
      timestamp: now
    });
    await persistOrderUpdate(order);
    return { order, result: sgRes };
  } catch (err) {
    const isUncertain = Boolean(
      err.isTimeout ||
        err.errorCode === "TIMEOUT" ||
        err.errorCode === "NETWORK_ERROR" ||
        err.errorCode === "EMPTY_API_RESPONSE" ||
        err.errorCode === "INVALID_API_RESPONSE" ||
        [502, 504].includes(Number(err.httpStatus))
    );
    order.shipglobal = {
      ...(order.shipglobal || {}),
      creationAttemptCount: Number(order.shipglobal?.creationAttemptCount || 0) + (order.shipglobal?.lastAttemptAt === now ? 0 : 1),
      lastAttemptAt: now,
      creationUncertain: isUncertain,
      lastError: err.message,
      lastErrorCode: err.errorCode || "SHIPGLOBAL_ERROR",
      updatedAt: now
    };
    if (!order.shipglobal?.trackingNumber) {
      shipglobalLifecycleService.applyShipmentStatusTransition(order, "SHIPMENT_CREATION_FAILED", {
        rawProviderStatus: err.errorCode || "SHIPGLOBAL_ERROR",
        note: isUncertain
          ? `Uncertain booking timeout/network error: ${err.message}. Check before retrying.`
          : err.message,
        actor: adminUser,
        timestamp: now,
        alwaysAppendHistory: true
      });
    }
    await persistOrderUpdate(order);
    throw err;
  }
}

async function retryShipGlobalShipmentAdmin(orderNumber, adminUser = "Admin", overrides = {}) {
  return createShipGlobalShipmentAdmin(orderNumber, adminUser, {
    ...(overrides || {}),
    isRetry: true
  });
}

async function getShipGlobalLabelAdmin(orderNumber, adminUser = "Admin") {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);
  if (!isOrderEligibleForShipGlobal(order)) {
    const err = new Error(`Order #${orderNumber} is not eligible for ShipGlobal label retrieval.`);
    err.httpStatus = 400;
    err.errorCode = "SHIPGLOBAL_PAYMENT_REQUIRED";
    throw err;
  }
  const tracking = order.shipglobal?.trackingNumber || order.shippingMethod?.trackingNumber;
  if (!tracking) throw new Error("No ShipGlobal tracking number is assigned to this order yet.");
  const now = new Date().toISOString();
  try {
    const labelRes = await shipglobalService.getLabel(tracking, getShipGlobalOptionsForOrder(order));
    if (!labelRes.available || (!labelRes.labelUrl && !labelRes.labelBase64)) {
      order.shipglobal = {
        ...(order.shipglobal || {}),
        labelStatus: "UNAVAILABLE",
        labelLastFetchedAt: now,
        labelError: "Carrier did not return a downloadable shipping label yet. Please retry shortly.",
        updatedAt: now
      };
      await persistOrderUpdate(order);
      const err = new Error(order.shipglobal.labelError);
      err.httpStatus = 502;
      err.errorCode = "LABEL_UNAVAILABLE";
      throw err;
    }

    order.shipglobal = {
      ...(order.shipglobal || {}),
      labelStatus: "GENERATED",
      labelUrl: labelRes.labelUrl || order.shipglobal?.labelUrl || null,
      labelLastFetchedAt: now,
      labelError: null,
      lastSuccessOperation: "getLabel",
      lastSuccessAt: now,
      lastError: null,
      updatedAt: now
    };
    const currentNorm = shipglobalLifecycleService.normalizeLegacyStatus(order.shipglobal.shipmentStatus, order);
    if (currentNorm === "BOOKED" || currentNorm === "AWAITING_SHIPMENT_CREATION") {
      shipglobalLifecycleService.applyShipmentStatusTransition(order, "LABEL_GENERATED", {
        rawProviderStatus: "LABEL_GENERATED",
        note: `Shipping label fetched for tracking ${tracking}.`,
        actor: adminUser,
        timestamp: now
      });
    }
    order.updatedAt = now;
    await persistOrderUpdate(order);
    return { order, label: labelRes };
  } catch (err) {
    order.shipglobal = {
      ...(order.shipglobal || {}),
      labelStatus: order.shipglobal?.labelUrl ? "REFRESH_FAILED" : "UNAVAILABLE",
      labelLastFetchedAt: now,
      labelError: err.message,
      lastError: err.message,
      lastErrorCode: err.errorCode || "LABEL_ERROR",
      updatedAt: now
    };
    await persistOrderUpdate(order);
    throw err;
  }
}

async function downloadShipGlobalLabelAdmin(orderNumber, adminUser = "Admin", { refresh = false } = {}) {
  let order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);
  if (!isOrderEligibleForShipGlobal(order)) {
    const err = new Error(`Order #${orderNumber} is not eligible for label download.`);
    err.httpStatus = 400;
    err.errorCode = "SHIPGLOBAL_PAYMENT_REQUIRED";
    throw err;
  }

  let labelUrl = order.shipglobal?.labelUrl || null;
  let labelBase64 = null;
  if (refresh || !labelUrl) {
    const fetched = await getShipGlobalLabelAdmin(orderNumber, adminUser);
    order = fetched.order;
    labelUrl = fetched.label?.labelUrl || order.shipglobal?.labelUrl || null;
    labelBase64 = fetched.label?.labelBase64 || null;
  }

  const tracking = order.shipglobal?.trackingNumber || order.shippingMethod?.trackingNumber || orderNumber;
  const filename = `drmedex-label-${order.orderNumber}-${tracking}.pdf`;

  if (labelBase64) {
    return {
      mode: "buffer",
      buffer: Buffer.from(labelBase64, "base64"),
      contentType: "application/pdf",
      filename,
      labelUrl
    };
  }

  if (labelUrl && /^https:\/\/[^/]*shipglobal[^/]*\//i.test(labelUrl)) {
    try {
      const resp = await fetch(labelUrl, { signal: AbortSignal.timeout(10000) });
      if (resp.ok) {
        const arrBuf = await resp.arrayBuffer();
        const ct = resp.headers.get("content-type") || "application/pdf";
        if (arrBuf.byteLength > 0 && /pdf|octet-stream/i.test(ct)) {
          return {
            mode: "buffer",
            buffer: Buffer.from(arrBuf),
            contentType: ct,
            filename,
            labelUrl
          };
        }
      } else if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
        // Expired URL detected — automatically fetch a fresh label once before falling back
        const refreshed = await getShipGlobalLabelAdmin(orderNumber, adminUser);
        labelUrl = refreshed.label?.labelUrl || labelUrl;
      }
    } catch {
      // Fallback safely to verified HTTPS URL
    }
  }

  return {
    mode: "redirect",
    labelUrl,
    filename,
    orderNumber: order.orderNumber,
    tracking
  };
}

async function refreshShipGlobalTracking(orderNumber, { forceRefresh = false, minIntervalMs = 0, actor = "SYSTEM" } = {}) {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);
  const tracking = order.shipglobal?.trackingNumber || order.shippingMethod?.trackingNumber;
  if (!tracking) throw new Error("No ShipGlobal tracking number is assigned to this order yet.");

  const currentNorm = shipglobalLifecycleService.normalizeLegacyStatus(order.shipglobal?.shipmentStatus, order);
  if (!forceRefresh && shipglobalLifecycleService.TERMINAL_SHIPMENT_STATUSES.has(currentNorm)) {
    return {
      order,
      tracking: {
        success: true,
        tracking,
        shipmentStatus: currentNorm,
        events: order.shipglobal?.trackingHistory || [],
        lastTrackingUpdate: order.shipglobal?.lastTrackingUpdate || null,
        skippedTerminal: true
      }
    };
  }

  if (!forceRefresh && minIntervalMs > 0 && order.shipglobal?.lastTrackingAttemptAt) {
    const elapsed = Date.now() - Date.parse(order.shipglobal.lastTrackingAttemptAt);
    if (Number.isFinite(elapsed) && elapsed < minIntervalMs) {
      return {
        order,
        tracking: {
          success: true,
          tracking,
          shipmentStatus: currentNorm,
          events: order.shipglobal?.trackingHistory || [],
          lastTrackingUpdate: order.shipglobal?.lastTrackingUpdate || null,
          skippedCooldown: true
        }
      };
    }
  }

  const now = new Date().toISOString();
  order.shipglobal = {
    ...(order.shipglobal || {}),
    lastTrackingAttemptAt: now,
    trackingCheckCount: Number(order.shipglobal?.trackingCheckCount || 0) + 1
  };

  try {
    const trackRes = await shipglobalService.trackShipment(tracking, { forceRefresh, ...getShipGlobalOptionsForOrder(order) });
    const rawProviderStatus = String(trackRes.shipmentStatus || "").trim();
    const mappedStatus = shipglobalLifecycleService.mapProviderStatusToNormalized(rawProviderStatus) || currentNorm;
    const events = Array.isArray(trackRes.events) ? trackRes.events : [];

    order.shipglobal = {
      ...(order.shipglobal || {}),
      rawProviderStatus,
      trackingHistory: events,
      latestTrackingEvent: events[0] || order.shipglobal?.latestTrackingEvent || null,
      estimatedDelivery: trackRes.estimatedDelivery || order.shipglobal?.estimatedDelivery || null,
      lastTrackingUpdate: trackRes.lastTrackingUpdate || now,
      lastSuccessfulTrackingAt: now,
      lastTrackingError: null,
      lastSuccessOperation: "tracking",
      lastSuccessAt: now,
      lastError: null,
      updatedAt: now
    };
    const transitionResult = shipglobalLifecycleService.applyShipmentStatusTransition(order, mappedStatus, {
      rawProviderStatus,
      note: events[0]?.details || `Provider tracking status: ${rawProviderStatus}`,
      actor,
      timestamp: now
    });
    if (mappedStatus === "DELIVERED" && transitionResult.transitioned) {
      order.orderStatus = "DELIVERED";
      order.status = "DELIVERED";
      order.fulfillmentStatus = "FULFILLED";
    }
    order.updatedAt = now;
    await persistOrderUpdate(order);
    return {
      order,
      tracking: {
        ...trackRes,
        rawProviderStatus,
        shipmentStatus: order.shipglobal.shipmentStatus,
        shipmentStatusLabel: order.shipglobal.shipmentStatusLabel
      }
    };
  } catch (err) {
    order.shipglobal = {
      ...(order.shipglobal || {}),
      lastFailedTrackingAt: now,
      lastTrackingError: err.message,
      lastError: err.message,
      lastErrorCode: err.errorCode || "TRACKING_ERROR",
      updatedAt: now
    };
    await persistOrderUpdate(order);
    throw err;
  }
}

async function runScheduledTrackingSync({ maxOrders = 25, minIntervalMs = 15 * 60 * 1000, force = false } = {}) {
  const avail = shipglobalControlService.getEffectiveApiAvailability("tracking");
  if (!avail.effectivelyAvailable) {
    return {
      success: true,
      skipped: true,
      reason: avail.blockReason || "ShipGlobal Tracking API is disabled or unconfigured.",
      checked: 0,
      updated: 0,
      failed: 0,
      skippedTerminal: 0,
      skippedCooldown: 0,
      details: []
    };
  }

  const { orders } = await getAllOrdersAdmin({ limit: 300, page: 1 });
  const summary = {
    success: true,
    skipped: false,
    environment: avail.environment,
    checked: 0,
    updated: 0,
    failed: 0,
    skippedTerminal: 0,
    skippedCooldown: 0,
    details: [],
    executedAt: new Date().toISOString()
  };

  for (const o of orders || []) {
    if (summary.checked >= maxOrders) break;
    const tracking = o.shipglobal?.trackingNumber || o.shippingMethod?.trackingNumber;
    if (!tracking) continue;

    // Sandbox test orders are only polled when active environment is sandbox
    if (isCodTestOrder(o) && avail.environment !== "sandbox") continue;

    const currentNorm = shipglobalLifecycleService.normalizeLegacyStatus(o.shipglobal?.shipmentStatus, o);
    if (shipglobalLifecycleService.TERMINAL_SHIPMENT_STATUSES.has(currentNorm)) {
      summary.skippedTerminal++;
      continue;
    }

    if (!force && o.shipglobal?.lastTrackingAttemptAt) {
      const elapsed = Date.now() - Date.parse(o.shipglobal.lastTrackingAttemptAt);
      if (Number.isFinite(elapsed) && elapsed < minIntervalMs) {
        summary.skippedCooldown++;
        continue;
      }
    }

    summary.checked++;
    try {
      const r = await refreshShipGlobalTracking(o.orderNumber, {
        forceRefresh: true,
        actor: "TRACKING_SCHEDULER"
      });
      summary.updated++;
      summary.details.push({
        orderNumber: o.orderNumber,
        tracking,
        status: r.order.shipglobal?.shipmentStatus,
        events: r.tracking?.events?.length || 0
      });
    } catch (err) {
      summary.failed++;
      summary.details.push({
        orderNumber: o.orderNumber,
        tracking,
        error: err.message
      });
    }
  }

  return summary;
}

async function cancelShipGlobalShipmentAdmin(orderNumber, adminUser = "Admin") {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);
  const tracking = order.shipglobal?.trackingNumber || order.shippingMethod?.trackingNumber;
  if (!tracking) throw new Error("No ShipGlobal tracking number is assigned to this order yet.");

  const currentNorm = shipglobalLifecycleService.normalizeLegacyStatus(order.shipglobal?.shipmentStatus, order);
  if (order.shipglobal?.cancellationStatus === "CANCELLED" || currentNorm === "CANCELLED") {
    return {
      order,
      cancellation: {
        success: true,
        tracking,
        cancellationStatus: "CANCELLED",
        duplicatePrevented: true,
        message: "Shipment cancellation was already processed for this tracking number."
      }
    };
  }

  const now = new Date().toISOString();
  order.shipglobal = {
    ...(order.shipglobal || {}),
    cancellationStatus: "CANCELLATION_REQUESTED",
    updatedAt: now
  };
  shipglobalLifecycleService.applyShipmentStatusTransition(order, "CANCELLATION_REQUESTED", {
    rawProviderStatus: "CANCELLATION_REQUESTED",
    note: `Shipment cancellation requested for tracking ${tracking}.`,
    actor: adminUser,
    timestamp: now
  });

  try {
    const cancelRes = await shipglobalService.cancelOrder(tracking, getShipGlobalOptionsForOrder(order));
    const finishedAt = new Date().toISOString();
    order.shipglobal = {
      ...(order.shipglobal || {}),
      cancellationStatus: "CANCELLED",
      cancellationResponse: cancelRes.message || "ShipGlobal shipment cancelled successfully.",
      cancelledAt: cancelRes.cancelledAt || finishedAt,
      lastSuccessOperation: "cancelOrder",
      lastSuccessAt: finishedAt,
      lastError: null,
      updatedAt: finishedAt
    };
    shipglobalLifecycleService.applyShipmentStatusTransition(order, "CANCELLED", {
      rawProviderStatus: "CANCELLED",
      note: order.shipglobal.cancellationResponse,
      actor: adminUser,
      timestamp: finishedAt,
      alwaysAppendHistory: true
    });
    // Strictly preserve order.payment status and refund state — never auto-refund
    order.updatedAt = finishedAt;
    if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
    order.auditLogs.unshift({
      action: "SHIPGLOBAL_CANCEL_SHIPMENT",
      adminUser,
      note: `Cancelled tracking ${tracking} (payment status ${order.payment?.status || "N/A"} preserved separately)`,
      timestamp: finishedAt
    });
    await persistOrderUpdate(order);
    return { order, cancellation: cancelRes };
  } catch (err) {
    const failAt = new Date().toISOString();
    order.shipglobal = {
      ...(order.shipglobal || {}),
      cancellationStatus: "CANCEL_REJECTED",
      cancellationResponse: err.message,
      lastError: err.message,
      lastErrorCode: err.errorCode || "CANCEL_REJECTED",
      updatedAt: failAt
    };
    shipglobalLifecycleService.applyShipmentStatusTransition(
      order,
      currentNorm === "CANCELLATION_REQUESTED" ? "BOOKED" : currentNorm,
      {
        rawProviderStatus: err.errorCode || "CANCEL_REJECTED",
        note: `Cancellation rejected: ${err.message}`,
        actor: adminUser,
        timestamp: failAt,
        forceTransition: true,
        alwaysAppendHistory: true
      }
    );
    await persistOrderUpdate(order);
    throw err;
  }
}

async function getShipmentsDashboardAdmin(filters = {}) {
  const { orders } = await getAllOrdersAdmin({ limit: 500, page: 1 });
  const list = Array.isArray(orders) ? orders : [];

  const metrics = {
    totalShipments: 0,
    domesticShipments: 0,
    internationalShipments: 0,
    pendingCreation: 0,
    pendingBookings: 0,
    failedBookings: 0,
    labelsPending: 0,
    booked: 0,
    labelGenerated: 0,
    inTransit: 0,
    outForDelivery: 0,
    delivered: 0,
    exceptions: 0,
    failedOrException: 0,
    cancelled: 0,
    awaitingTracking: 0
  };

  const IN_TRANSIT_SET = new Set(["LABEL_GENERATED", "READY_FOR_DISPATCH", "PICKED_UP", "IN_TRANSIT", "CUSTOMS_PROCESSING", "OUT_FOR_DELIVERY"]);
  const EXCEPTION_SET = new Set(["DELIVERY_EXCEPTION", "RETURN_TO_SENDER"]);

  const normalizedRows = list.map((o) => {
    const countryCode = String(o.shippingAddress?.countryCode || o.customer?.countryCode || "IN").toUpperCase();
    const shippingType = o.shipglobal?.shippingType || classifyShippingType(countryCode);
    const trackingNumber = o.shipglobal?.trackingNumber || o.shippingMethod?.trackingNumber || "";
    const rawCandidate =
      o.shipglobal?.cancellationStatus === "CANCELLED"
        ? "CANCELLED"
        : o.shipglobal?.shipmentStatus ||
          (o.orderStatus === "CANCELLED" ? "CANCELLED" : o.orderStatus === "DELIVERED" ? "DELIVERED" : "");
    const normalizedStatus = shipglobalLifecycleService.normalizeLegacyStatus(rawCandidate, o);
    const statusMeta = shipglobalLifecycleService.getStatusMeta(normalizedStatus);
    const labelUrl = o.shipglobal?.labelUrl || null;
    const labelStatus = o.shipglobal?.labelStatus || (labelUrl ? "GENERATED" : "PENDING");

    metrics.totalShipments++;
    if (shippingType === "DOMESTIC") metrics.domesticShipments++;
    else metrics.internationalShipments++;

    if (normalizedStatus === "CANCELLED" || normalizedStatus === "CANCELLATION_REQUESTED") {
      metrics.cancelled++;
    } else if (normalizedStatus === "DELIVERED") {
      metrics.delivered++;
    } else if (normalizedStatus === "SHIPMENT_CREATION_FAILED") {
      metrics.failedBookings++;
      metrics.failedOrException++;
    } else if (EXCEPTION_SET.has(normalizedStatus)) {
      metrics.exceptions++;
      metrics.failedOrException++;
    } else if (normalizedStatus === "OUT_FOR_DELIVERY") {
      metrics.outForDelivery++;
      metrics.inTransit++;
    } else if (IN_TRANSIT_SET.has(normalizedStatus)) {
      metrics.inTransit++;
    } else if (normalizedStatus === "BOOKED" || trackingNumber) {
      metrics.booked++;
    } else {
      metrics.pendingCreation++;
      metrics.pendingBookings++;
    }

    if (labelUrl || labelStatus === "GENERATED") {
      metrics.labelGenerated++;
    } else if (trackingNumber && normalizedStatus !== "CANCELLED") {
      metrics.labelsPending++;
    }

    if (trackingNumber && !o.shipglobal?.lastTrackingUpdate && !shipglobalLifecycleService.TERMINAL_SHIPMENT_STATUSES.has(normalizedStatus)) {
      metrics.awaitingTracking++;
    }

    return {
      orderNumber: o.orderNumber,
      customerName: o.customer?.fullName || o.shippingAddress?.fullName || "Customer",
      customerEmail: o.customer?.email || "",
      customerPhone: o.customer?.phone || o.shippingAddress?.phone || "",
      shippingType,
      country: o.shippingAddress?.country || countryCode,
      countryCode,
      city: o.shippingAddress?.city || "",
      postcode: o.shippingAddress?.postalCode || "",
      itemsSummary: (o.items || []).map((it) => `${it.title} × ${it.quantity}`).join(", "),
      itemProductIds: (o.items || []).map((it) => it.productId),
      totalQuantity: (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 1), 0),
      carrier: o.shipglobal?.carrier || o.shippingMethod?.carrier || "ShipGlobal Managed",
      service: o.shipglobal?.selectedService || o.shippingMethod?.shipglobalService || o.shippingMethod?.name || "Pending Admin Selection",
      pricingGroup: o.shipglobal?.pricingGroup || o.pricing?.shippingPricingSnapshot?.pricingGroup || "N/A",
      shippingAmountINR: o.shipglobal?.shippingAmountINR ?? o.pricing?.shippingINR ?? 0,
      currency: o.pricing?.displayCurrency || o.pricing?.currency || "INR",
      actualWeightKg: o.shipglobal?.actualWeightKg ?? o.packageMetrics?.actualWeightKg ?? o.packageMetrics?.totalWeightKg ?? 0,
      chargeableWeightKg: o.shipglobal?.packageWeightKg ?? o.packageMetrics?.totalWeightKg ?? 0,
      dimensionsCm: o.shipglobal?.dimensionsCm || o.packageMetrics?.dimensionsCm || null,
      weightGroups: o.shipglobal?.weightGroups || o.packageMetrics?.weightGroups || [],
      trackingNumber,
      shipmentStatus: normalizedStatus,
      shipmentStatusLabel: o.shipglobal?.shipmentStatusLabel || statusMeta.label,
      rawProviderStatus: o.shipglobal?.rawProviderStatus || null,
      estimatedDelivery: o.shipglobal?.estimatedDelivery || null,
      labelUrl,
      labelStatus,
      labelAvailable: Boolean(labelUrl),
      labelError: o.shipglobal?.labelError || null,
      creationUncertain: Boolean(o.shipglobal?.creationUncertain),
      creationAttemptCount: Number(o.shipglobal?.creationAttemptCount || 0),
      lastTrackingAttemptAt: o.shipglobal?.lastTrackingAttemptAt || null,
      lastSuccessfulTrackingAt: o.shipglobal?.lastSuccessfulTrackingAt || o.shipglobal?.lastTrackingUpdate || null,
      lastFailedTrackingAt: o.shipglobal?.lastFailedTrackingAt || null,
      lastTrackingError: o.shipglobal?.lastTrackingError || null,
      lastSuccessOperation: o.shipglobal?.lastSuccessOperation || null,
      lastSuccessAt: o.shipglobal?.lastSuccessAt || null,
      lastError: o.shipglobal?.lastError || null,
      paymentStatus: o.payment?.status || "PENDING",
      paymentMethod: o.payment?.method || o.payment?.provider || "Online",
      refundSeparation: shipglobalLifecycleService.getRefundSeparationSummary(o),
      lifecycle: o.shipglobal?.lifecycle || {},
      statusHistory: Array.isArray(o.shipglobal?.statusHistory) ? o.shipglobal.statusHistory : [],
      trackingHistory: Array.isArray(o.shipglobal?.trackingHistory) ? o.shipglobal.trackingHistory : [],
      isTestOrder: isCodTestOrder(o),
      environment: o.shipglobal?.environment || (isCodTestOrder(o) ? "sandbox" : "production"),
      createdAt: o.createdAt,
      rawOrder: o
    };
  });

  const q = String(filters.search || "").trim().toLowerCase();
  const fQueue = String(filters.queue || "ALL").toUpperCase();
  const fType = String(filters.shippingType || "ALL").toUpperCase();
  const fCountry = String(filters.country || "ALL").toUpperCase();
  const fStatus = String(filters.status || "ALL").toUpperCase();
  const fEnv = String(filters.environment || "ALL").toLowerCase();
  const fProduct = String(filters.productId || "ALL");
  const fGroup = String(filters.weightGroup || "ALL").toUpperCase();
  const dFrom = String(filters.dateFrom || "").trim();
  const dTo = String(filters.dateTo || "").trim();

  const filtered = normalizedRows.filter((row) => {
    if (fQueue === "PENDING_BOOKINGS" && row.shipmentStatus !== "PENDING" && row.shipmentStatus !== "AWAITING_SHIPMENT_CREATION") return false;
    if (fQueue === "FAILED_BOOKINGS" && row.shipmentStatus !== "SHIPMENT_CREATION_FAILED") return false;
    if (fQueue === "LABELS_PENDING" && !(row.trackingNumber && !row.labelAvailable && row.shipmentStatus !== "CANCELLED")) return false;
    if (fQueue === "IN_TRANSIT" && !IN_TRANSIT_SET.has(row.shipmentStatus) && row.shipmentStatus !== "BOOKED") return false;
    if (fQueue === "DELIVERED" && row.shipmentStatus !== "DELIVERED") return false;
    if (fQueue === "EXCEPTIONS" && !EXCEPTION_SET.has(row.shipmentStatus)) return false;
    if (fQueue === "CANCELLED" && row.shipmentStatus !== "CANCELLED" && row.shipmentStatus !== "CANCELLATION_REQUESTED") return false;
    if (fType !== "ALL" && row.shippingType !== fType) return false;
    if (fCountry !== "ALL" && row.countryCode !== fCountry) return false;
    if (fStatus !== "ALL" && row.shipmentStatus !== fStatus) return false;
    if (fEnv !== "all" && row.environment !== fEnv) return false;
    if (fProduct !== "ALL" && !row.itemProductIds.includes(fProduct)) return false;
    if (fGroup !== "ALL" && !(row.weightGroups || []).includes(fGroup)) return false;
    const rowDay = String(row.createdAt || "").slice(0, 10);
    if (dFrom && rowDay && rowDay < dFrom) return false;
    if (dTo && rowDay && rowDay > dTo) return false;
    if (q) {
      const hay = `${row.orderNumber} ${row.customerName} ${row.customerEmail} ${row.customerPhone} ${row.trackingNumber} ${row.carrier} ${row.service} ${row.itemsSummary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return { metrics, shipments: filtered, statuses: shipglobalLifecycleService.SHIPMENT_STATUSES };
}

async function resolveSavedCustomerDestinationCountry(customerId, email) {
  const cleanId = customerId ? String(customerId).trim() : "";
  const cleanEmail = email ? String(email).trim().toLowerCase() : "";
  if (cleanId) {
    const addrs = await getCustomerAddresses(cleanId);
    if (Array.isArray(addrs) && addrs.length > 0) {
      const primary = addrs.find((a) => a && a.isDefault && a.countryCode) || addrs.find((a) => a && a.countryCode);
      const code = String(primary?.countryCode || "").trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(code)) {
        return { countryCode: code, source: "saved_address", address: primary };
      }
    }
  }
  if (cleanId || cleanEmail) {
    const profile = await getCustomerProfile(cleanId, cleanEmail);
    const pCode = String(profile?.preferredCountryCode || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(pCode)) {
      return { countryCode: pCode, source: "profile_preference", address: null };
    }
  }
  return null;
}

module.exports = {
  PAYMENT_SESSION_TTL_MS,
  DEFAULT_DELIVERY_CHARGE_CONFIG,
  sanitizeDeliveryConfig,
  getDeliveryChargeConfig,
  updateDeliveryChargeConfig,
  classifyShippingType,
  calculateDeliveryCharge,
  calculatePackageMetricsForItems,
  resolveShipGlobalShippingForPayload,
  validateAndCalculateOrder,
  createPendingOrder,
  createOrRetrieveCheckoutSession,
  createShipGlobalShipmentAdmin,
  retryShipGlobalShipmentAdmin,
  getShipGlobalLabelAdmin,
  downloadShipGlobalLabelAdmin,
  refreshShipGlobalTracking,
  runScheduledTrackingSync,
  cancelShipGlobalShipmentAdmin,
  getShipmentsDashboardAdmin,
  isCodTestOrder,
  isOrderEligibleForShipGlobal,
  persistOrderUpdate,
  isOrderSessionExpired,
  markOrderAsExpired,
  getOrderBySessionId,
  attachPayPalOrderId,
  attachRazorpayOrderId,
  getOrderByRazorpayOrderId,
  markOrderAsPaid,
  markOrderAsFailed,
  markOrderAsCancelled,
  markOrderAsPendingReview,
  markOrderAsRefunded,
  markOrderAsReversed,
  markOrderAsDisputed,
  markOrderDisputeResolved,
  getCustomerOrders,
  getOrder,
  getCustomerAddresses,
  resolveSavedCustomerDestinationCountry,
  saveCustomerAddress,
  deleteCustomerAddress,
  isValidAvatarId,
  getCustomerProfile,
  upsertCustomerProfile,
  getAllOrdersAdmin,
  updateOrderStatusAdmin,
  updatePaymentStatusAdmin,
  recordRefundAdmin,
  cancelOrderAdmin,
  softDeleteOrderAdmin,
  resendInvoiceEmail
};

