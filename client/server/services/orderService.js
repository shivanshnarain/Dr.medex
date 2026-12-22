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

const inFlightShipmentOps = new Set();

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
    parseNumericMetric(prod.specifications?.Weight) ||
    parseNumericMetric(prod.technicalSpecifications?.Weight) ||
    1;

  let lengthCm = parseNumericMetric(prod.lengthCm) || 35;
  let breadthCm = parseNumericMetric(prod.widthCm || prod.breadthCm) || 28;
  let heightCm = parseNumericMetric(prod.heightCm) || 22;
  let volumeCm3 = null;
  if (prod.lengthCm && (prod.widthCm || prod.breadthCm) && prod.heightCm) {
    volumeCm3 = lengthCm * breadthCm * heightCm;
  } else if (typeof prod.dimensions === "string" || typeof prod.packageDimensions === "string") {
    const dimStr = String(prod.packageDimensions || prod.dimensions);
    const nums = dimStr.match(/\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      lengthCm = Number(nums[0]) || 35;
      breadthCm = Number(nums[1]) || 28;
      heightCm = Number(nums[2]) || 22;
      volumeCm3 = lengthCm * breadthCm * heightCm;
    }
  }
  if (!volumeCm3 || !Number.isFinite(volumeCm3) || volumeCm3 <= 0) {
    volumeCm3 = 40 * 30 * 25; // Conservative 30,000 cm³ standard medical parcel default
  }
  return { weightKg, lengthCm, breadthCm, heightCm, volumeCm3 };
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
    await db.collection(ORDERS_COLLECTION).createIndex(
      { "shipglobal.trackingNumber": 1 },
      { unique: true, partialFilterExpression: { "shipglobal.trackingNumber": { $type: "string" } } }
    );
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
function validateAndCalculateOrder(payload, shippingConfigOverride = null) {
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
      hsn: String(prod.hsn || prod.hsnCode || "90189099").trim(),
      taxRate: Number(prod.taxRate ?? 0),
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

  // 4. Calculate shipping from verified server-side ShipGlobal quote (if selected) or trusted admin configuration
  const usdRate = currencyService.getRateForCurrency("USD") || 0.01156;
  const activeShippingConfig = shippingConfigOverride || cachedDeliveryConfig;
  const shippingCalc = calculateDeliveryCharge(activeShippingConfig, itemMetrics);
  const totalWeightForRateKg = Number(
    itemMetrics.reduce((acc, m) => acc + (m.weightKg || 1) * (m.quantity || 1), 0).toFixed(3)
  );
  const requestedShipGlobalService = String(
    payload.selectedShipGlobalService || payload.shippingMethod?.shipglobalService || ""
  ).trim();
  const verifiedShipGlobalRateINR =
    !shippingConfigOverride && requestedShipGlobalService && shipCountryCode && payload.shippingAddress?.postalCode
      ? shipglobalService.getCachedServiceRateINR({
          countryIsoCode2: shipCountryCode,
          postcode: payload.shippingAddress.postalCode,
          packageWeightKg: totalWeightForRateKg > 0 ? totalWeightForRateKg : 0.5,
          service: requestedShipGlobalService
        })
      : null;

  const shippingINR = shippingConfigOverride
    ? shippingCalc.shippingINR
    : verifiedShipGlobalRateINR !== null && Number.isFinite(verifiedShipGlobalRateINR)
      ? Math.max(0, Number(verifiedShipGlobalRateINR.toFixed(2)))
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

  const totalWeightKg = Number(
    itemMetrics.reduce((acc, m) => acc + (m.weightKg || 1) * (m.quantity || 1), 0).toFixed(3)
  );
  const maxLengthCm = Math.max(10, ...itemMetrics.map((m) => m.lengthCm || 35));
  const maxBreadthCm = Math.max(10, ...itemMetrics.map((m) => m.breadthCm || 28));
  const sumHeightCm = Math.max(10, Math.round(itemMetrics.reduce((acc, m) => acc + (m.heightCm || 20) * Math.min(2, m.quantity || 1), 0)));

  return {
    items: validatedItems,
    packageMetrics: {
      totalWeightKg: totalWeightKg > 0 ? totalWeightKg : 0.5,
      lengthCm: maxLengthCm,
      breadthCm: maxBreadthCm,
      heightCm: sumHeightCm
    },
    pricing: {
      baseSubtotalINR: totalBaseINR,
      discountINR,
      shippingINR,
      shippingChargeType: verifiedShipGlobalRateINR !== null && !shippingConfigOverride ? "SHIPGLOBAL_LIVE" : shippingCalc.chargeType,
      shippingExplanation:
        verifiedShipGlobalRateINR !== null && !shippingConfigOverride
          ? `ShipGlobal (${requestedShipGlobalService})`
          : (shippingCalc.explanation || ""),
      taxINR,
      grandTotalINR,
      subtotal: subtotalPayment,
      discount: discountPayment,
      shipping: shippingPayment,
      tax: taxPayment,
      grandTotal: grandTotalPayment,
      grandTotalDisplay,
      currency: paymentCurrency,
      displayCurrency: requestedCurrency,
      appliedCoupon: appliedCoupon ? appliedCoupon.code : null,
      exchangeRateUsed: currencyService.getRateForCurrency(paymentCurrency),
      exchangeRateSource: fxSnapshot.source,
      exchangeRateStatus: fxSnapshot.rateStatus,
      providerLastUpdatedAt: fxSnapshot.providerLastUpdatedAt,
      calculatedAt: new Date().toISOString()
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
  const { items, pricing, packageMetrics } = validateAndCalculateOrder(payload, shippingConfig);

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

  const selectedShipGlobal = payload.selectedShipGlobalService || payload.shippingMethod?.shipglobalService || null;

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
    packageMetrics,
    pricing,
    shippingMethod: payload.shippingMethod || {
      id: selectedShipGlobal ? "shipglobal-selected" : "dhl-air-express",
      name: selectedShipGlobal || "DHL Express Medical Air Cargo",
      carrier: selectedShipGlobal ? `ShipGlobal (${selectedShipGlobal})` : "DHL Express",
      shipglobalService: selectedShipGlobal || null,
      estimatedDays: "3–6 Business Days",
      trackingNumber: `DHL-${Math.floor(100000000 + Math.random() * 900000000)}`,
      trackingUrl: "https://www.dhl.com/en/express/tracking.html"
    },
    shipglobal: {
      provider: "SHIPGLOBAL",
      environment: process.env.SHIPGLOBAL_ENV || "sandbox",
      shipmentId: null,
      trackingNumber: null,
      selectedService: selectedShipGlobal || null,
      shippingCost: payload.selectedShipGlobalCost !== undefined ? Number(payload.selectedShipGlobalCost) : null,
      shippingCostCurrency: selectedShipGlobal ? pricing.displayCurrency : null,
      shipmentStatus: "UNCREATED",
      labelUrl: null,
      labelData: null,
      trackingHistory: [],
      cancellationStatus: "NONE",
      cancelledAt: null,
      cancellationResponse: null,
      lastTrackingUpdate: null,
      lastError: null,
      lastErrorCode: null,
      apiTimestamps: {
        rateCalculatedAt: selectedShipGlobal ? now : null,
        createdAt: null,
        labelRequestedAt: null,
        lastTrackedAt: null,
        cancelledAt: null
      },
      auditTrail: []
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
  const { items, pricing, packageMetrics } = validateAndCalculateOrder(payload, shippingConfig);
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

      const updatedShipGlobalService =
        payload.selectedShipGlobalService || payload.shippingMethod?.shipglobalService || existing.shipglobal?.selectedService || null;
      const updatedShipGlobal = {
        ...(existing.shipglobal || {}),
        selectedService: updatedShipGlobalService,
        shippingCost: pricing.shippingINR > 0 ? pricing.shipping : (existing.shipglobal?.shippingCost ?? null)
      };

      const updatePatch = {
        customer: updatedCustomer,
        shippingAddress: updatedShipping,
        billingAddress: payload.billingSameAsShipping !== false ? { ...updatedShipping } : (payload.billingAddress || existing.billingAddress),
        deliveryInstructions: payload.deliveryInstructions !== undefined ? payload.deliveryInstructions : existing.deliveryInstructions,
        items,
        pricing,
        shipglobal: updatedShipGlobal,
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
        prod.stockStatus = prod.stock <= 0 ? "OUT_OF_STOCK" : (prod.stock <= (prod.lowStockThreshold || 3) ? "LOW_STOCK" : "IN_STOCK");
        prod.updatedAt = now;
      }

      // Concurrency-safe atomic deduction in MongoDB collection approved_products (clamped >= 0)
      try {
        const client = await getClient();
        if (client) {
          const db = client.db(process.env.MONGODB_DB || "drmedex");
          const updateRes = await db.collection("approved_products").updateOne(
            { id: it.productId, stock: { $gte: qty } },
            { $inc: { stock: -qty, stockQuantity: -qty }, $set: { updatedAt: now } }
          );
          if (updateRes.matchedCount === 0) {
            await db.collection("approved_products").updateOne(
              { id: it.productId },
              { $set: { stock: 0, stockQuantity: 0, stockStatus: "OUT_OF_STOCK", updatedAt: now } }
            );
          }
        }
      } catch (mongoStockErr) {
        console.warn("[OrderService] MongoDB stock deduction warning:", mongoStockErr.message);
      }
    }
    order.stockDeducted = true;
    order.stockDeductedAt = now;
  }

  // 4. Initialize notification tracking
  if (!order.notifications) {
    order.notifications = {};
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
async function getAllOrdersAdmin({ search = "", status = "", paymentStatus = "", page = 1, limit = 20, includeArchived = false } = {}) {
  await ensureIndexes();
  let orders = [];

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const query = {};

    if (!includeArchived) {
      query.isArchived = { $ne: true };
    }

    if (status && status !== "ALL") {
      query.$or = [{ orderStatus: status }, { status: status }];
    }

    if (paymentStatus && paymentStatus !== "ALL") {
      query["payment.status"] = paymentStatus;
    }

    if (search && search.trim()) {
      const qClean = search.trim();
      const regex = new RegExp(qClean, "i");
      query.$or = [
        { orderNumber: regex },
        { "customer.fullName": regex },
        { "customer.email": regex },
        { "customer.phone": regex },
        { "shippingAddress.city": regex }
      ];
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

  const allList = Array.from(map.values()).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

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
  const validStatuses = ["PLACED", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"];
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
async function updatePaymentStatusAdmin(orderNumber, newPaymentStatus, adminUser = "Admin", note = "") {
  await ensureIndexes();
  const validPaymentStatuses = ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUND_PENDING", "PARTIALLY_REFUNDED", "REFUNDED"];
  const cleanStatus = (newPaymentStatus || "").toUpperCase();
  if (!validPaymentStatuses.includes(cleanStatus)) {
    throw new Error(`Invalid payment status "${newPaymentStatus}". Valid options: ${validPaymentStatuses.join(", ")}`);
  }

  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order #${orderNumber} not found.`);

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

function calculatePackageMetricsForItems(items = []) {
  const metrics = [];
  for (const item of items) {
    const prodId = item.productId || item.id;
    let prod = store.getProductById(prodId, true);
    if (!prod) {
      prod = store.getProducts(true).find(
        (p) => String(p.id) === String(prodId) || String(p._id) === String(prodId) || String(p.slug) === String(prodId)
      );
    }
    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    metrics.push({ ...extractProductMetrics(prod || {}), quantity: qty });
  }
  const totalWeightKg = Number(
    metrics.reduce((acc, m) => acc + (m.weightKg || 1) * (m.quantity || 1), 0).toFixed(3)
  );
  const lengthCm = Math.max(10, ...metrics.map((m) => m.lengthCm || 35));
  const breadthCm = Math.max(10, ...metrics.map((m) => m.breadthCm || 28));
  const heightCm = Math.max(10, Math.round(metrics.reduce((acc, m) => acc + (m.heightCm || 20) * Math.min(2, m.quantity || 1), 0)));
  return {
    totalWeightKg: totalWeightKg > 0 ? totalWeightKg : 0.5,
    lengthCm,
    breadthCm,
    heightCm
  };
}

function buildDefaultShipGlobalState(existing = {}) {
  return {
    provider: "SHIPGLOBAL",
    environment: process.env.SHIPGLOBAL_ENV || "sandbox",
    shipmentId: null,
    trackingNumber: null,
    selectedService: null,
    shippingCost: null,
    shippingCostCurrency: null,
    shipmentStatus: "UNCREATED",
    labelUrl: null,
    labelData: null,
    trackingHistory: [],
    cancellationStatus: "NONE",
    cancelledAt: null,
    cancellationResponse: null,
    lastTrackingUpdate: null,
    lastError: null,
    lastErrorCode: null,
    apiTimestamps: {
      rateCalculatedAt: null,
      createdAt: null,
      labelRequestedAt: null,
      lastTrackedAt: null,
      cancelledAt: null
    },
    auditTrail: [],
    ...(existing && typeof existing === "object" ? existing : {})
  };
}

async function persistShipGlobalOrderPatch(orderNumber, patchSet, memoryUpdater) {
  const now = new Date().toISOString();
  const safeSet = { ...patchSet, updatedAt: now };

  const memOrder = store.getOrders().find((o) => o.orderNumber === orderNumber || o.id === orderNumber);
  if (memOrder) {
    memoryUpdater(memOrder, now);
    memOrder.updatedAt = now;
  }

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(ORDERS_COLLECTION).updateOne(
      { orderNumber },
      { $set: safeSet }
    );
  } catch (err) {
    console.warn("[OrderService] Failed updating ShipGlobal fields in MongoDB:", err.message);
  }

  return getOrder(orderNumber);
}

async function saveSelectedShipGlobalService(orderNumber, { service, shippingCost, currency } = {}) {
  const order = await getOrder(orderNumber);
  if (!order) throw new Error(`Order not found: ${orderNumber}`);
  const cleanService = service ? String(service).trim() : null;
  const now = new Date().toISOString();

  const sg = buildDefaultShipGlobalState(order.shipglobal);
  sg.selectedService = cleanService;
  if (shippingCost !== undefined && Number.isFinite(Number(shippingCost))) {
    sg.shippingCost = Number(shippingCost);
    sg.shippingCostCurrency = currency ? String(currency).toUpperCase() : (order.pricing?.displayCurrency || "INR");
  }
  sg.apiTimestamps = { ...(sg.apiTimestamps || {}), rateCalculatedAt: now };
  sg.auditTrail = [
    ...(Array.isArray(sg.auditTrail) ? sg.auditTrail : []),
    { action: "SERVICE_SELECTED", at: now, actor: "CUSTOMER_CHECKOUT", service: cleanService }
  ];

  const nextShippingMethod = {
    ...(order.shippingMethod || {}),
    id: cleanService ? "shipglobal-selected" : (order.shippingMethod?.id || "dhl-air-express"),
    name: cleanService || order.shippingMethod?.name || "DHL Express Medical Air Cargo",
    carrier: cleanService ? `ShipGlobal (${cleanService})` : (order.shippingMethod?.carrier || "DHL Express"),
    shipglobalService: cleanService
  };

  return persistShipGlobalOrderPatch(
    order.orderNumber,
    { shipglobal: sg, shippingMethod: nextShippingMethod },
    (mem) => {
      mem.shipglobal = sg;
      mem.shippingMethod = nextShippingMethod;
    }
  );
}

async function createShipGlobalShipment(orderNumber, options = {}) {
  const lockKey = `create:${String(orderNumber).trim().toUpperCase()}`;
  if (inFlightShipmentOps.has(lockKey)) {
    throw new shipglobalService.ShipGlobalError("Shipment creation already in progress for this order.", {
      httpStatus: 409,
      errorCode: "SHIPMENT_IN_PROGRESS"
    });
  }
  inFlightShipmentOps.add(lockKey);

  try {
    const order = await getOrder(orderNumber);
    if (!order) {
      throw new shipglobalService.ShipGlobalError(`Order not found: ${orderNumber}`, {
        httpStatus: 404,
        errorCode: "ORDER_NOT_FOUND"
      });
    }

    // Never create a shipment for an unpaid order unless explicitly permitted (paid orders only)
    if (order.payment?.status !== "PAID") {
      throw new shipglobalService.ShipGlobalError(
        `Cannot create ShipGlobal shipment for unpaid order (Payment Status: ${order.payment?.status || "PENDING"}).`,
        { httpStatus: 400, errorCode: "ORDER_UNPAID" }
      );
    }

    const currentSg = buildDefaultShipGlobalState(order.shipglobal);
    if (currentSg.trackingNumber && currentSg.cancellationStatus !== "CANCELLED") {
      throw new shipglobalService.ShipGlobalError(
        `Duplicate shipment blocked: active tracking #${currentSg.trackingNumber} already exists for order ${order.orderNumber}.`,
        { httpStatus: 409, errorCode: "DUPLICATE_SHIPMENT" }
      );
    }

    const now = new Date().toISOString();
    try {
      const apiRes = await shipglobalService.addOrder(
        order,
        {
          service: options.service,
          packageWeightKg: options.packageWeightKg,
          packageLengthCm: options.packageLengthCm,
          packageBreadthCm: options.packageBreadthCm,
          packageHeightCm: options.packageHeightCm,
          currencyCode: options.currencyCode,
          csb5Status: options.csb5Status,
          csbv5LimitConfirmation: options.csbv5LimitConfirmation,
          iossNumber: options.iossNumber
        },
        {
          fetchFn: options.fetchFn,
          credentialsOverride: options.credentialsOverride
        }
      );

      const nextSg = {
        ...currentSg,
        environment: shipglobalService.getConfig(options.credentialsOverride || {}).environment,
        shipmentId: apiRes.shipmentId,
        trackingNumber: apiRes.trackingNumber,
        selectedService: apiRes.service,
        shipmentStatus: apiRes.status || "CREATED",
        cancellationStatus: "NONE",
        lastError: null,
        lastErrorCode: null,
        apiTimestamps: {
          ...(currentSg.apiTimestamps || {}),
          createdAt: now
        },
        auditTrail: [
          ...(Array.isArray(currentSg.auditTrail) ? currentSg.auditTrail : []),
          {
            action: "SHIPMENT_CREATED",
            at: now,
            actor: options.adminEmail || "ADMIN",
            trackingNumber: apiRes.trackingNumber,
            shipmentId: apiRes.shipmentId,
            service: apiRes.service
          }
        ]
      };

      const nextShippingMethod = {
        ...(order.shippingMethod || {}),
        name: apiRes.service,
        carrier: `ShipGlobal (${apiRes.service})`,
        shipglobalService: apiRes.service,
        trackingNumber: apiRes.trackingNumber,
        trackingUrl: `/track-order?orderId=${encodeURIComponent(order.orderNumber)}`
      };

      const updatedOrder = await persistShipGlobalOrderPatch(
        order.orderNumber,
        { shipglobal: nextSg, shippingMethod: nextShippingMethod },
        (mem) => {
          mem.shipglobal = nextSg;
          mem.shippingMethod = nextShippingMethod;
        }
      );

      return { success: true, shipment: apiRes, order: updatedOrder };
    } catch (err) {
      const nextSg = {
        ...currentSg,
        lastError: err.message,
        lastErrorCode: err.errorCode || "CREATE_SHIPMENT_FAILED",
        auditTrail: [
          ...(Array.isArray(currentSg.auditTrail) ? currentSg.auditTrail : []),
          {
            action: "SHIPMENT_CREATE_FAILED",
            at: now,
            actor: options.adminEmail || "ADMIN",
            errorCode: err.errorCode || "CREATE_SHIPMENT_FAILED",
            error: err.message
          }
        ]
      };
      await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
        mem.shipglobal = nextSg;
      });
      throw err;
    }
  } finally {
    inFlightShipmentOps.delete(lockKey);
  }
}

async function fetchShipGlobalLabel(orderNumber, options = {}) {
  const lockKey = `label:${String(orderNumber).trim().toUpperCase()}`;
  if (inFlightShipmentOps.has(lockKey)) {
    throw new shipglobalService.ShipGlobalError("Label retrieval already in progress for this order.", {
      httpStatus: 409,
      errorCode: "LABEL_IN_PROGRESS"
    });
  }
  inFlightShipmentOps.add(lockKey);

  try {
    const order = await getOrder(orderNumber);
    if (!order) {
      throw new shipglobalService.ShipGlobalError(`Order not found: ${orderNumber}`, {
        httpStatus: 404,
        errorCode: "ORDER_NOT_FOUND"
      });
    }

    const currentSg = buildDefaultShipGlobalState(order.shipglobal);
    const tracking = String(options.trackingNumber || currentSg.trackingNumber || "").trim();
    if (!tracking) {
      throw new shipglobalService.ShipGlobalError("Order has no ShipGlobal tracking number. Create shipment first.", {
        httpStatus: 400,
        errorCode: "MISSING_TRACKING_NUMBER"
      });
    }

    if (!options.forceRefresh && (currentSg.labelUrl || currentSg.labelData)) {
      return {
        success: true,
        cached: true,
        label: {
          tracking,
          available: true,
          labelUrl: currentSg.labelUrl,
          labelBase64: currentSg.labelData
        },
        order
      };
    }

    const now = new Date().toISOString();
    try {
      const apiRes = await shipglobalService.getLabel(tracking, {
        fetchFn: options.fetchFn,
        credentialsOverride: options.credentialsOverride
      });

      const nextSg = {
        ...currentSg,
        labelUrl: apiRes.labelUrl || currentSg.labelUrl || null,
        labelData: apiRes.labelBase64 || currentSg.labelData || null,
        lastError: apiRes.available ? null : "Label not available yet from ShipGlobal.",
        lastErrorCode: apiRes.available ? null : "LABEL_UNAVAILABLE",
        apiTimestamps: {
          ...(currentSg.apiTimestamps || {}),
          labelRequestedAt: now
        },
        auditTrail: [
          ...(Array.isArray(currentSg.auditTrail) ? currentSg.auditTrail : []),
          {
            action: "LABEL_FETCHED",
            at: now,
            actor: options.adminEmail || "ADMIN",
            trackingNumber: tracking,
            available: apiRes.available
          }
        ]
      };

      const updatedOrder = await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
        mem.shipglobal = nextSg;
      });

      return { success: true, cached: false, label: apiRes, order: updatedOrder };
    } catch (err) {
      const nextSg = {
        ...currentSg,
        lastError: err.message,
        lastErrorCode: err.errorCode || "LABEL_FETCH_FAILED"
      };
      await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
        mem.shipglobal = nextSg;
      });
      throw err;
    }
  } finally {
    inFlightShipmentOps.delete(lockKey);
  }
}

async function refreshShipGlobalTracking(orderNumber, options = {}) {
  const order = await getOrder(orderNumber);
  if (!order) {
    throw new shipglobalService.ShipGlobalError(`Order not found: ${orderNumber}`, {
      httpStatus: 404,
      errorCode: "ORDER_NOT_FOUND"
    });
  }

  const currentSg = buildDefaultShipGlobalState(order.shipglobal);
  const tracking = String(options.trackingNumber || currentSg.trackingNumber || "").trim();
  if (!tracking) {
    throw new shipglobalService.ShipGlobalError("No ShipGlobal tracking number assigned to this order yet.", {
      httpStatus: 400,
      errorCode: "MISSING_TRACKING_NUMBER"
    });
  }

  const now = new Date().toISOString();
  try {
    const trackRes = await shipglobalService.trackShipment(tracking, {
      forceRefresh: options.forceRefresh !== false,
      fetchFn: options.fetchFn,
      credentialsOverride: options.credentialsOverride
    });

    const nextSg = {
      ...currentSg,
      shipmentStatus: trackRes.shipmentStatus || currentSg.shipmentStatus,
      trackingHistory: trackRes.events || [],
      lastTrackingUpdate: trackRes.lastTrackingUpdate || now,
      lastError: null,
      lastErrorCode: null,
      apiTimestamps: {
        ...(currentSg.apiTimestamps || {}),
        lastTrackedAt: now
      }
    };

    const updatedOrder = await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
      mem.shipglobal = nextSg;
    });

    return { success: true, tracking: trackRes, order: updatedOrder };
  } catch (err) {
    const nextSg = {
      ...currentSg,
      lastError: err.message,
      lastErrorCode: err.errorCode || "TRACKING_FAILED",
      apiTimestamps: {
        ...(currentSg.apiTimestamps || {}),
        lastTrackedAt: now
      }
    };
    await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
      mem.shipglobal = nextSg;
    });
    throw err;
  }
}

async function cancelShipGlobalShipment(orderNumber, options = {}) {
  const lockKey = `cancel:${String(orderNumber).trim().toUpperCase()}`;
  if (inFlightShipmentOps.has(lockKey)) {
    throw new shipglobalService.ShipGlobalError("Cancellation already in progress for this shipment.", {
      httpStatus: 409,
      errorCode: "CANCELLATION_IN_PROGRESS"
    });
  }
  inFlightShipmentOps.add(lockKey);

  try {
    if (options.confirmed !== true) {
      throw new shipglobalService.ShipGlobalError("Explicit cancellation confirmation is required.", {
        httpStatus: 400,
        errorCode: "CONFIRMATION_REQUIRED"
      });
    }

    const order = await getOrder(orderNumber);
    if (!order) {
      throw new shipglobalService.ShipGlobalError(`Order not found: ${orderNumber}`, {
        httpStatus: 404,
        errorCode: "ORDER_NOT_FOUND"
      });
    }

    const currentSg = buildDefaultShipGlobalState(order.shipglobal);
    if (currentSg.cancellationStatus === "CANCELLED") {
      throw new shipglobalService.ShipGlobalError("Duplicate cancellation prevented: shipment is already cancelled in ShipGlobal.", {
        httpStatus: 409,
        errorCode: "DUPLICATE_CANCELLATION"
      });
    }

    const tracking = String(options.trackingNumber || currentSg.trackingNumber || "").trim();
    if (!tracking) {
      throw new shipglobalService.ShipGlobalError("No active ShipGlobal tracking number found for this order.", {
        httpStatus: 400,
        errorCode: "MISSING_TRACKING_NUMBER"
      });
    }

    const now = new Date().toISOString();
    try {
      const apiRes = await shipglobalService.cancelOrder(tracking, {
        fetchFn: options.fetchFn,
        credentialsOverride: options.credentialsOverride
      });

      // Strictly keep Razorpay/PayPal payment status untouched!
      const nextSg = {
        ...currentSg,
        shipmentStatus: "CANCELLED",
        cancellationStatus: "CANCELLED",
        cancelledAt: apiRes.cancelledAt || now,
        cancellationResponse: {
          message: apiRes.message,
          reason: options.reason || "Admin requested cancellation",
          raw: apiRes.raw || null
        },
        lastError: null,
        lastErrorCode: null,
        apiTimestamps: {
          ...(currentSg.apiTimestamps || {}),
          cancelledAt: apiRes.cancelledAt || now
        },
        auditTrail: [
          ...(Array.isArray(currentSg.auditTrail) ? currentSg.auditTrail : []),
          {
            action: "SHIPMENT_CANCELLED",
            at: apiRes.cancelledAt || now,
            actor: options.adminEmail || "ADMIN",
            trackingNumber: tracking,
            reason: options.reason || "",
            paymentRefundTriggered: false
          }
        ]
      };

      const updatedOrder = await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
        mem.shipglobal = nextSg;
      });

      return { success: true, cancellation: apiRes, order: updatedOrder };
    } catch (err) {
      const nextSg = {
        ...currentSg,
        cancellationStatus: "FAILED",
        lastError: err.message,
        lastErrorCode: err.errorCode || "CANCEL_FAILED",
        auditTrail: [
          ...(Array.isArray(currentSg.auditTrail) ? currentSg.auditTrail : []),
          {
            action: "SHIPMENT_CANCEL_FAILED",
            at: now,
            actor: options.adminEmail || "ADMIN",
            errorCode: err.errorCode || "CANCEL_FAILED",
            error: err.message
          }
        ]
      };
      await persistShipGlobalOrderPatch(order.orderNumber, { shipglobal: nextSg }, (mem) => {
        mem.shipglobal = nextSg;
      });
      throw err;
    }
  } finally {
    inFlightShipmentOps.delete(lockKey);
  }
}

module.exports = {
  PAYMENT_SESSION_TTL_MS,
  DEFAULT_DELIVERY_CHARGE_CONFIG,
  sanitizeDeliveryConfig,
  getDeliveryChargeConfig,
  updateDeliveryChargeConfig,
  calculateDeliveryCharge,
  validateAndCalculateOrder,
  createPendingOrder,
  createOrRetrieveCheckoutSession,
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
  resendInvoiceEmail,
  calculatePackageMetricsForItems,
  buildDefaultShipGlobalState,
  saveSelectedShipGlobalService,
  createShipGlobalShipment,
  fetchShipGlobalLabel,
  refreshShipGlobalTracking,
  cancelShipGlobalShipment
};

