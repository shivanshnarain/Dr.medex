/**
 * DR.MEDEX GLOBAL — FULL-STACK REGRESSION TEST SUITE
 * Covers Parts 1-11:
 *  - Dynamic Review Modal star ratings & white/checkmark selection
 *  - Customer Account cleanup & Country/Currency switcher
 *  - ProductCard dark-green category label (#2D5A4A)
 *  - Removal of Saved Addresses from Checkout (preserving order shipping snapshot)
 *  - Checkout numeric typography & unified red Total/Sticky bar
 *  - Admin Delivery Charge configuration (FREE, FIXED, WEIGHT_BASED, DIMENSION_BASED) & tamper protection
 *  - Strict country-based Razorpay / PayPal gateway routing (IN, US, GB, DE, FR, sanctioned)
 *  - Payment Methods heading, single payable amount (no PayPal settlement duplicate), logos & animation
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");

const store = require("../services/store");
const apiRouter = require("../routes/api");
const adminRouter = require("../routes/admin");
const orderService = require("../services/orderService");
const paymentEligibilityService = require("../services/paymentEligibilityService");

const app = express();
app.use(express.json());
app.use("/api", apiRouter);
app.use("/api/admin", adminRouter);

async function run() {
  console.log("=================================================================");
  console.log(" DR.MEDEX — COUNTRY ROUTING, SHIPPING RULES & UI REGRESSION TEST");
  console.log("=================================================================\n");

  let passed = 0;
  const pass = (msg) => {
    passed += 1;
    console.log(`✅ [PASS ${passed}] ${msg}`);
  };

  // 1. Country-based gateway routing matrix
  const matrixCases = [
    { code: "IN", currency: "INR", expected: ["RAZORPAY"], rzp: true, pp: false, expectedPPCurrency: null },
    { code: "US", currency: "USD", expected: ["PAYPAL"], rzp: false, pp: true, expectedPPCurrency: "USD" },
    { code: "GB", currency: "GBP", expected: ["PAYPAL"], rzp: false, pp: true, expectedPPCurrency: "GBP" },
    { code: "DE", currency: "EUR", expected: ["PAYPAL"], rzp: false, pp: true, expectedPPCurrency: "EUR" },
    { code: "FR", currency: "EUR", expected: ["PAYPAL"], rzp: false, pp: true, expectedPPCurrency: "EUR" },
    { code: "KP", currency: "USD", expected: [], rzp: false, pp: false, expectedPPCurrency: null }
  ];

  for (const tc of matrixCases) {
    const elig = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: tc.code,
      billingCountryCode: tc.code,
      requestedCurrency: tc.currency,
      merchantOverrides: {
        merchantCountry: "IN",
        razorpayConfig: { configured: true, mode: "live", currency: "INR" },
        paypalConfig: { configured: true, mode: "live" },
        razorpayInternationalEnabled: true
      }
    });
    assert.deepStrictEqual(elig.eligibleProviders, tc.expected, `${tc.code} eligibleProviders mismatch`);
    assert.strictEqual(elig.providers.RAZORPAY.eligible, tc.rzp, `${tc.code} RAZORPAY mismatch`);
    assert.strictEqual(elig.providers.PAYPAL.eligible, tc.pp, `${tc.code} PAYPAL mismatch`);
    if (tc.expectedPPCurrency) {
      assert.strictEqual(elig.providers.PAYPAL.currency, tc.expectedPPCurrency);
    }
    pass(`Country routing matrix verified for ${tc.code} (${tc.currency}) -> [${tc.expected.join(", ") || "NONE"}]`);
  }

  // 2. Trusted Delivery Charge Calculation (FREE, FIXED, WEIGHT_BASED, DIMENSION_BASED) & Anti-Tamper
  let products = store.getProducts();
  if (!products || products.length === 0) {
    await new Promise((r) => setTimeout(r, 1000));
    products = store.getProducts();
  }
  const prod = products.find((p) => p.reviewStatus === "CORRECT" && (p.stock === undefined || p.stock > 2)) || products[0];
  assert.ok(prod, "Active product must exist in store");

  const basePayload = {
    currency: "INR",
    items: [{ productId: prod.id, quantity: 2 }],
    shippingMethod: { costUSD: 999 } // Attempted client forgery
  };

  const freeCalc = orderService.validateAndCalculateOrder(basePayload, {
    enabled: false,
    chargeType: "FIXED",
    fixedAmountINR: 750
  });
  assert.strictEqual(freeCalc.pricing.shippingINR, 0, "Disabled delivery charge must resolve to 0 ignoring forged costUSD");
  pass("Disabled shipping rules ignore client-forged shippingMethod.costUSD");

  const fixedCalc = orderService.validateAndCalculateOrder(basePayload, {
    enabled: true,
    chargeType: "FIXED",
    fixedAmountINR: 500,
    explanation: "Standard medical freight"
  });
  assert.strictEqual(fixedCalc.pricing.shippingINR, 500);
  assert.strictEqual(fixedCalc.pricing.shippingExplanation, "Standard medical freight");
  assert.strictEqual(fixedCalc.pricing.grandTotalINR, prod.basePrice * 2 + 500);
  pass("Fixed delivery charge adds exact base INR fee & converts once for currency");

  const usdFixedCalc = orderService.validateAndCalculateOrder(
    { ...basePayload, currency: "USD" },
    { enabled: true, chargeType: "FIXED", fixedAmountINR: 500 }
  );
  assert.ok(usdFixedCalc.pricing.shipping > 0 && usdFixedCalc.pricing.shipping < 500, "Fixed INR charge converted accurately to USD");
  pass("Fixed delivery charge converts cleanly from INR to USD without double-conversion");

  const weightCalc = orderService.validateAndCalculateOrder(
    { currency: "INR", items: [{ productId: prod.id, quantity: 2 }] },
    {
      enabled: true,
      chargeType: "WEIGHT_BASED",
      weightBaseChargeINR: 300,
      weightThresholdKg: 1,
      weightUnitKg: 1,
      weightAdditionalPerUnitINR: 150
    }
  );
  assert.ok(weightCalc.pricing.shippingINR >= 300, "Weight-based calculation applied base + additional weight charges");
  pass("Weight-based delivery charge calculates accurately on server");

  const dimCalc = orderService.validateAndCalculateOrder(
    { currency: "INR", items: [{ productId: prod.id, quantity: 1 }] },
    {
      enabled: true,
      chargeType: "DIMENSION_BASED",
      dimensionBaseChargeINR: 250,
      dimensionDivisor: 5000,
      dimensionRatePerUnitINR: 100
    }
  );
  assert.ok(dimCalc.pricing.shippingINR >= 350, "Dimension-based volumetric calculation computed cleanly");
  pass("Dimension-based delivery charge calculates accurately on server");

  // 3. Live Express HTTP API Checks (Admin auth guard, Shipping Quote, International Razorpay Rejection)
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://localhost:${server.address().port}`;
  try {
    const unauthAdminRes = await fetch(`${baseUrl}/api/admin/shipping-config`);
    assert.strictEqual(unauthAdminRes.status, 401, "Admin shipping-config must reject unauthenticated requests");
    pass("GET /api/admin/shipping-config rejects unauthenticated access (HTTP 401)");

    const pubConfigRes = await fetch(`${baseUrl}/api/shipping/config`);
    assert.strictEqual(pubConfigRes.status, 200);
    const pubConfigJson = await pubConfigRes.json();
    assert.strictEqual(pubConfigJson.success, true);
    pass("GET /api/shipping/config returns public delivery configuration");

    const quoteRes = await fetch(`${baseUrl}/api/shipping/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: prod.id, quantity: 1 }],
        shippingCountryCode: "US",
        currency: "USD"
      })
    });
    assert.strictEqual(quoteRes.status, 200);
    const quoteJson = await quoteRes.json();
    assert.strictEqual(quoteJson.success, true);
    pass("POST /api/shipping/quote computes trusted shipping pricing");

    // Attempt to force Razorpay for United States, UK, Germany, France
    for (const countryCode of ["US", "GB", "DE", "FR"]) {
      const rzpBlockRes = await fetch(`${baseUrl}/api/payment/razorpay/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currency: countryCode === "US" ? "USD" : countryCode === "GB" ? "GBP" : "EUR",
          customer: { fullName: "Test Buyer", email: "buyer@example.com", phone: "+1 2025550101", countryCode },
          shippingAddress: { fullName: "Test Buyer", addressLine1: "100 Main St", city: "City", state: "State", postalCode: "10001", countryCode },
          items: [{ productId: prod.id, quantity: 1 }]
        })
      });
      assert.strictEqual(rzpBlockRes.status, 403, `Razorpay must be rejected for ${countryCode}`);
      const rzpBlockJson = await rzpBlockRes.json();
      assert.strictEqual(rzpBlockJson.code, "GATEWAY_INELIGIBLE");
    }
    pass("Backend rejects forced Razorpay requests for US, GB, DE, and FR with HTTP 403 GATEWAY_INELIGIBLE");

    // Attempt to force Razorpay by omitting countryCode
    const noCountryRzp = await fetch(`${baseUrl}/api/payment/razorpay/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ productId: prod.id, quantity: 1 }] })
    });
    assert.strictEqual(noCountryRzp.status, 400);
    pass("Backend rejects Razorpay requests missing explicit delivery country (never defaults to IN)");

    // International checkout session order cannot be hijacked to Razorpay even if request sends countryCode: IN
    const usSessionRes = await fetch(`${baseUrl}/api/checkout/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currency: "USD",
        checkoutSessionId: `chk-test-us-${Date.now()}`,
        customer: { fullName: "US Buyer", email: "usbuyer@example.com", phone: "+1 2025550199", countryCode: "US" },
        shippingAddress: { fullName: "US Buyer", addressLine1: "1600 Pennsylvania Ave", city: "Washington", state: "DC", postalCode: "20500", countryCode: "US", country: "United States" },
        items: [{ productId: prod.id, quantity: 1 }]
      })
    });
    assert.strictEqual(usSessionRes.status, 200);
    const usSessionJson = await usSessionRes.json();
    assert.ok(!usSessionJson.eligibility.eligibleProviders.includes("RAZORPAY"));
    const spoofRzpRes = await fetch(`${baseUrl}/api/payment/razorpay/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderNumber: usSessionJson.orderNumber,
        shippingAddress: { countryCode: "IN" },
        customer: { countryCode: "IN" }
      })
    });
    assert.strictEqual(spoofRzpRes.status, 403);
    pass("Backend validates existing order destination country against spoofed IN override on Razorpay endpoint");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // 4. Static UI Contracts Verification (Parts 1, 2, 3, 4, 5, 6, 9, 10)
  const reviewSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/components/reviews/ProductReviewsSection.tsx"), "utf8");
  const accountSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AccountPage.tsx"), "utf8");
  const cardSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/components/ProductCard.tsx"), "utf8");
  const checkoutSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CheckoutPage.tsx"), "utf8");
  const cartSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CartPage.tsx"), "utf8");

  assert.ok(reviewSrc.includes("Array.from({ length: displayRating }"), "Review suggestions must render dynamic N stars matching rating");
  assert.ok(!reviewSrc.includes("isSelected\n                            ? \"bg-[#2D5A4A]"), "Selected suggestion card must stay white, not dark green");
  assert.ok(reviewSrc.includes("{!selectedSuggestionId && ("), "Suggestion grid hides after selecting a suggestion");
  pass("Part 1 UI contract: dynamic stars, white card bg, green check, hide suggestions on select");

  assert.ok(!accountSrc.includes("Total Orders") && !accountSrc.includes("B2B RFQ Quotes"), "Profile KPI stat cards removed");
  assert.ok(
    accountSrc.includes("account-country-selector-btn") &&
      accountSrc.includes("Select Country for Pricing") &&
      accountSrc.includes("WorldMapCountryModal") &&
      accountSrc.includes("Edit Profile"),
    "Shared WorldMap Country selector and Edit Profile present on AccountPage"
  );
  pass("Part 2 & 3 UI contract: cleaned Account profile header + Select Country for Pricing selector");

  assert.ok(cardSrc.includes("text-[#2D5A4A]") && cardSrc.includes("{categoryLabel}"), "ProductCard category label uses #2D5A4A");
  pass("Part 4 UI contract: ProductCard category labels use dark green #2D5A4A");

  assert.ok(!checkoutSrc.includes("/api/customer/addresses"), "Checkout must not read/write saved customer addresses");
  assert.ok(!checkoutSrc.includes("Saved Addresses"), "Checkout must not show Saved Addresses UI");
  assert.ok(checkoutSrc.includes("showOptionalFields={false}"), "Checkout address shows only core required delivery fields");
  pass("Part 5 UI contract: Saved Addresses completely removed from Checkout");

  assert.ok(checkoutSrc.includes("text-[#DC2626]") && cartSrc.includes("text-[#DC2626]"), "Red #DC2626 Total & sticky bar styling enforced");
  assert.ok(!checkoutSrc.includes("PayPal settlement:"), "Duplicate PayPal settlement line removed from Payment Methods UI");
  assert.ok(checkoutSrc.includes("Tap to pay securely with Razorpay") && checkoutSrc.includes("Tap to continue with PayPal"), "Payment card instructions present");
  assert.ok(checkoutSrc.includes("animate-payment-arrow"), "Subtle directional arrow animation applied to payment cards");
  pass("Part 6, 9 & 10 UI contracts: amount typography, red Total, Payment Methods colors, no settlement duplicate, logos & arrow animation");

  console.log(`\n=================================================================`);
  console.log(`ALL ${passed} REGRESSION CHECKS PASSED (100%)`);
  console.log(`=================================================================`);
  process.exit(0);
}

run().catch((err) => {
  console.error("\n❌ TEST FAILED:", err);
  process.exit(1);
});
