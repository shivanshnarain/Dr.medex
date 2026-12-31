/**
 * DR.MEDEX Global — Server-Side Payment Provider Eligibility Service
 *
 * Evaluates Razorpay and PayPal eligibility dynamically using:
 * 1. Merchant account country (India merchant entity)
 * 2. Merchant account gateway configuration & activated capabilities
 * 3. Customer shipping & billing country
 * 4. Domestic vs. International transaction classification
 * 5. Supported transaction / settlement currencies
 * 6. Regulatory & provider sanctions/restrictions
 */

const razorpayService = require("./razorpayService");
const paypalService = require("./paypalService");

// Comprehensive OFAC / sanctioned / unsupported jurisdictions
const SANCTIONED_COUNTRIES = new Set([
  "CU", // Cuba
  "IR", // Iran
  "KP", // North Korea
  "SY", // Syria
  "RU", // Russia
  "BY", // Belarus
  "SD", // Sudan
  "SS", // South Sudan
  "AF"  // Afghanistan
]);

// Additional territories where PayPal cross-border checkout is unavailable
const PAYPAL_UNSUPPORTED_COUNTRIES = new Set([
  ...SANCTIONED_COUNTRIES,
  "AQ", // Antarctica
  "BV", // Bouvet Island
  "TF", // French Southern Territories
  "HM", // Heard Island
  "CF", // Central African Republic
  "LY", // Libya
  "SO"  // Somalia
]);

// Currencies accepted by Razorpay when International Payments is enabled
const RAZORPAY_INTL_CURRENCIES = new Set([
  "INR", "USD", "EUR", "GBP", "SGD", "AED", "AUD", "CAD", "MYR", "JPY"
]);

function getMerchantConfig(overrides = {}) {
  const merchantCountry = String(
    overrides.merchantCountry || process.env.MERCHANT_COUNTRY || "IN"
  ).trim().toUpperCase();

  const rzpPublic = overrides.razorpayConfig || razorpayService.getPublicConfig();
  const ppPublic = overrides.paypalConfig || paypalService.getPublicConfig();

  const razorpayInternationalEnabled =
    overrides.razorpayInternationalEnabled !== undefined
      ? Boolean(overrides.razorpayInternationalEnabled)
      : String(process.env.RAZORPAY_INTERNATIONAL_ENABLED || "").trim().toLowerCase() === "true";

  return {
    merchantCountry,
    razorpayConfigured: Boolean(rzpPublic?.configured),
    razorpayMode: rzpPublic?.mode || "test",
    razorpayBaseCurrency: String(rzpPublic?.currency || "INR").toUpperCase(),
    razorpayInternationalEnabled,
    paypalConfigured: Boolean(ppPublic?.configured),
    paypalMode: ppPublic?.mode || "sandbox"
  };
}

function isCodTestModeEnabled() {
  return String(process.env.COD_TEST_MODE_ENABLED || "").trim().toLowerCase() === "true";
}

function isCodTestEmailAllowed(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return false;
  const adminEmail = String(process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").trim().toLowerCase();
  if (adminEmail && cleanEmail === adminEmail) return true;
  const extra = String(process.env.COD_TEST_ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(cleanEmail);
}

/**
 * Evaluate payment provider eligibility for an order / checkout session
 *
 * @param {Object} params
 * @param {string} params.shippingCountryCode - ISO-2 destination country
 * @param {string} [params.billingCountryCode] - ISO-2 billing country
 * @param {string} [params.requestedCurrency="INR"] - Display / requested currency
 * @param {boolean} [params.codTestAuthorized=false] - True only when COD_TEST_MODE_ENABLED=true and caller is authorized Admin/test account
 * @param {Object} [params.merchantOverrides] - Optional config overrides for automated testing
 */
function evaluateEligibility({
  shippingCountryCode,
  billingCountryCode,
  requestedCurrency = "INR",
  codTestAuthorized = false,
  merchantOverrides = {}
} = {}) {
  const config = getMerchantConfig(merchantOverrides);
  const shipCountry = String(shippingCountryCode || "").trim().toUpperCase();
  const billCountry = String(billingCountryCode || shipCountry || "").trim().toUpperCase();
  const reqCurrency = String(requestedCurrency || "INR").trim().toUpperCase();

  if (!shipCountry) {
    return {
      merchantCountry: config.merchantCountry,
      shippingCountryCode: "",
      billingCountryCode: "",
      transactionType: "UNKNOWN",
      eligibleProviders: [],
      providers: {
        RAZORPAY: { eligible: false, reason: "Destination country is required to determine payment eligibility.", currency: null },
        PAYPAL: { eligible: false, reason: "Destination country is required to determine payment eligibility.", currency: null },
        COD_TEST: { eligible: false, reason: "Destination country is required.", currency: null, mode: "disabled" }
      },
      unavailableReason: "Please select a valid delivery country to view available payment methods."
    };
  }

  const isSanctionedDestination = SANCTIONED_COUNTRIES.has(shipCountry) || SANCTIONED_COUNTRIES.has(billCountry);
  const isDomesticMerchant =
    config.merchantCountry === "IN" &&
    shipCountry === "IN" &&
    (!billCountry || billCountry === "IN");
  const transactionType = isDomesticMerchant ? "DOMESTIC" : "INTERNATIONAL";

  // --- Evaluate Razorpay Eligibility ---
  let rzpEligible = false;
  let rzpReason = "";
  let rzpCurrency = "INR";

  if (!config.razorpayConfigured) {
    rzpEligible = false;
    rzpReason = "Razorpay gateway credentials are not configured on this server.";
  } else if (isSanctionedDestination) {
    rzpEligible = false;
    rzpReason = `Cross-border card & payment processing is restricted for ${shipCountry} under applicable trade/financial compliance rules.`;
  } else if (isDomesticMerchant) {
    // Indian merchant + Indian customer -> Razorpay domestic INR supported
    rzpEligible = true;
    rzpCurrency = config.razorpayBaseCurrency || "INR";
    rzpReason = "Eligible for domestic INR payments (UPI, Cards, Net Banking).";
  } else {
    // Strict country routing: Razorpay must NEVER be displayed or routed for international destinations
    rzpEligible = false;
    rzpReason = "Razorpay is only available for domestic Indian (INR) orders. International orders require an eligible international payment gateway.";
  }

  // --- Evaluate PayPal Eligibility ---
  let ppEligible = false;
  let ppReason = "";
  let ppCurrency = null;

  if (!config.paypalConfigured) {
    ppEligible = false;
    ppReason = "PayPal gateway is not configured or active for this environment.";
  } else if (config.merchantCountry === "IN" && (shipCountry === "IN" || billCountry === "IN")) {
    // RBI & PayPal India compliance: Indian merchant accounts cannot accept domestic INR / IN-to-IN PayPal payments
    ppEligible = false;
    ppReason = "PayPal is unavailable for domestic Indian transactions under Indian payment gateway regulations. Please pay using Razorpay.";
  } else if (PAYPAL_UNSUPPORTED_COUNTRIES.has(shipCountry) || PAYPAL_UNSUPPORTED_COUNTRIES.has(billCountry)) {
    ppEligible = false;
    ppReason = `PayPal services are restricted or unavailable for transactions involving ${shipCountry}.`;
  } else {
    const resolvedPayPalCurrency = paypalService.isPayPalSupportedCurrency(reqCurrency)
      ? reqCurrency
      : "USD";
    ppEligible = true;
    ppCurrency = resolvedPayPalCurrency;
    ppReason = `Eligible for international PayPal Express checkout (${resolvedPayPalCurrency}).`;
  }

  const codTestEnabled =
    merchantOverrides.codTestModeEnabled !== undefined
      ? Boolean(merchantOverrides.codTestModeEnabled)
      : isCodTestModeEnabled();
  const codTestEligible = Boolean(codTestEnabled && codTestAuthorized && !isSanctionedDestination);
  const codTestReason = codTestEligible
    ? "Temporary COD Testing Only mode enabled for authorized Admin/test account."
    : isSanctionedDestination
    ? `COD Testing Only is unavailable for restricted destination ${shipCountry}.`
    : "COD Testing Only is disabled or requires authorized Admin/test access.";

  const eligibleProviders = [];
  if (rzpEligible) eligibleProviders.push("RAZORPAY");
  if (ppEligible) eligibleProviders.push("PAYPAL");
  if (codTestEligible) eligibleProviders.push("COD_TEST");

  let unavailableReason = null;
  if (eligibleProviders.length === 0) {
    if (isSanctionedDestination) {
      unavailableReason = `Online payments are currently unavailable for shipments to ${shipCountry} due to international payment network restrictions.`;
    } else {
      unavailableReason = "No eligible online payment gateway is available for this destination and currency combination. Please contact support for proforma invoice / wire transfer assistance.";
    }
  }

  return {
    merchantCountry: config.merchantCountry,
    shippingCountryCode: shipCountry,
    billingCountryCode: billCountry,
    transactionType,
    eligibleProviders,
    providers: {
      RAZORPAY: {
        eligible: rzpEligible,
        currency: rzpEligible ? rzpCurrency : null,
        mode: config.razorpayMode,
        reason: rzpReason
      },
      PAYPAL: {
        eligible: ppEligible,
        currency: ppEligible ? ppCurrency : null,
        mode: config.paypalMode,
        reason: ppReason
      },
      COD_TEST: {
        eligible: codTestEligible,
        currency: codTestEligible ? reqCurrency : null,
        mode: codTestEligible ? "test" : "disabled",
        label: "Cash on Delivery (Testing Only)",
        reason: codTestReason
      }
    },
    unavailableReason
  };
}

module.exports = {
  evaluateEligibility,
  isCodTestModeEnabled,
  isCodTestEmailAllowed,
  SANCTIONED_COUNTRIES,
  PAYPAL_UNSUPPORTED_COUNTRIES
};
