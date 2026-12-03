/**
 * DR.MEDEX Global — Complete 3-Step Checkout & Payment Eligibility Verification Suite
 *
 * Tests:
 * 1. Server-side 8-factor payment eligibility (Domestic India, Intl PayPal-only, Intl both, Intl Razorpay-only, Sanctioned/neither)
 * 2. Express API GET /api/payment/eligibility
 * 3. Server checkout session creation & idempotent reuse (POST /api/checkout/session, GET /api/checkout/session/:orderNumber)
 * 4. 15-minute payment expiry enforcement (410 SESSION_EXPIRED on Razorpay & PayPal order creation + refreshExpired regeneration)
 * 5. Frontend 3-Step Architecture & Component Contract Assertions (CART -> CHECKOUT -> PAYMENT)
 */

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
require("dotenv").config();

const app = require("../index");
const store = require("../services/store");
const orderService = require("../services/orderService");
const paymentEligibilityService = require("../services/paymentEligibilityService");

let passed = 0;
let total = 0;

function pass(name) {
  total += 1;
  passed += 1;
  console.log(`✅ [PASS ${total}] ${name}`);
}

async function run() {
  console.log("=================================================================");
  console.log("DR.MEDEX — 3-STEP CHECKOUT & PAYMENT ELIGIBILITY VERIFICATION");
  console.log("=================================================================\n");

  // -------------------------------------------------------------------
  // PART 1: Server-Side Payment Eligibility Scenarios
  // -------------------------------------------------------------------
  const inDomestic = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "IN",
    billingCountryCode: "IN",
    requestedCurrency: "INR",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" },
      razorpayInternationalEnabled: false
    }
  });
  assert.strictEqual(inDomestic.transactionType, "DOMESTIC");
  assert.deepStrictEqual(inDomestic.eligibleProviders, ["RAZORPAY"]);
  assert.strictEqual(inDomestic.providers.RAZORPAY.currency, "INR");
  assert.strictEqual(inDomestic.providers.PAYPAL.eligible, false);
  pass("Case 1: Domestic India (IN) enables ONLY Razorpay (INR) and blocks PayPal per RBI rules");

  const intlPayPalOnly = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "US",
    billingCountryCode: "US",
    requestedCurrency: "USD",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" },
      razorpayInternationalEnabled: false
    }
  });
  assert.strictEqual(intlPayPalOnly.transactionType, "INTERNATIONAL");
  assert.deepStrictEqual(intlPayPalOnly.eligibleProviders, ["PAYPAL"]);
  assert.strictEqual(intlPayPalOnly.providers.PAYPAL.currency, "USD");
  assert.strictEqual(intlPayPalOnly.providers.RAZORPAY.eligible, false);
  pass("Case 2: International US (no Razorpay intl capability) enables ONLY PayPal (USD)");

  const intlUK = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "GB",
    billingCountryCode: "GB",
    requestedCurrency: "GBP",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" },
      razorpayInternationalEnabled: true
    }
  });
  assert.strictEqual(intlUK.transactionType, "INTERNATIONAL");
  assert.deepStrictEqual(intlUK.eligibleProviders, ["PAYPAL"]);
  assert.strictEqual(intlUK.providers.RAZORPAY.eligible, false);
  assert.strictEqual(intlUK.providers.PAYPAL.currency, "GBP");
  pass("Case 3: International UK hides Razorpay even if intl flag set and enables ONLY eligible PayPal (GBP)");

  const intlUAEBlockedPP = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "AE",
    billingCountryCode: "AE",
    requestedCurrency: "AED",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: false, mode: "sandbox" },
      razorpayInternationalEnabled: true
    }
  });
  assert.deepStrictEqual(intlUAEBlockedPP.eligibleProviders, []);
  assert.strictEqual(intlUAEBlockedPP.providers.RAZORPAY.eligible, false);
  assert.strictEqual(intlUAEBlockedPP.providers.PAYPAL.eligible, false);
  assert.ok(intlUAEBlockedPP.unavailableReason && intlUAEBlockedPP.unavailableReason.length > 10);
  pass("Case 4: International UAE with PayPal unconfigured hides Razorpay and returns unavailableReason");

  const sanctioned = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "IR",
    billingCountryCode: "IR",
    requestedCurrency: "USD",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" },
      razorpayInternationalEnabled: true
    }
  });
  assert.deepStrictEqual(sanctioned.eligibleProviders, []);
  assert.ok(sanctioned.unavailableReason && sanctioned.unavailableReason.length > 10);
  pass("Case 5: Sanctioned destination (IR) disables both gateways and returns clear unavailableReason");

  const unsupportedCurrencyFallback = paymentEligibilityService.evaluateEligibility({
    shippingCountryCode: "ZA",
    billingCountryCode: "ZA",
    requestedCurrency: "ZAR",
    merchantOverrides: {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" },
      razorpayInternationalEnabled: false
    }
  });
  assert.deepStrictEqual(unsupportedCurrencyFallback.eligibleProviders, ["PAYPAL"]);
  assert.strictEqual(unsupportedCurrencyFallback.providers.PAYPAL.currency, "USD");
  pass("Unsupported PayPal currency (ZAR) safely resolves settlement currency to USD");

  // -------------------------------------------------------------------
  // PART 2: Live Ephemeral Server API + 15-Min Session Lifecycle
  // -------------------------------------------------------------------
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://localhost:${server.address().port}`;

  try {
    // Give store a moment if async hydration runs on boot
    let products = store.getProducts();
    if (!products || products.length === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      products = store.getProducts();
    }
    assert.ok(products.length > 0, "Product catalog must be loaded");
    const sampleProduct =
      products.find((p) => p.basePrice > 0 && Number(p.stock ?? p.stockQuantity ?? 0) >= 5) || products[0];

    // Endpoint 1: GET /api/payment/eligibility
    const eligInRes = await fetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=IN&billingCountryCode=IN&currency=INR`);
    assert.strictEqual(eligInRes.status, 200);
    const eligInJson = await eligInRes.json();
    assert.strictEqual(eligInJson.success, true);
    assert.ok(eligInJson.eligibleProviders.includes("RAZORPAY"));
    assert.strictEqual(eligInJson.providers.PAYPAL.eligible, false);
    pass("GET /api/payment/eligibility enforces Domestic India rules");

    const eligSanctionedRes = await fetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=KP&billingCountryCode=KP&currency=USD`);
    assert.strictEqual(eligSanctionedRes.status, 200);
    const eligSanctionedJson = await eligSanctionedRes.json();
    assert.deepStrictEqual(eligSanctionedJson.eligibleProviders, []);
    assert.ok(eligSanctionedJson.unavailableReason);
    pass("GET /api/payment/eligibility returns empty providers + notice for restricted regions");

    // Endpoint 2: POST /api/checkout/session (creates 15-min pending session with server-calculated totals)
    const sessionPayload = {
      customer: {
        fullName: "Dr. Ananya Sharma",
        email: "ananya.checkout.test@drmedex.com",
        phone: "+91 9811122334"
      },
      shippingAddress: {
        fullName: "Dr. Ananya Sharma",
        phone: "+91 9811122334",
        country: "India",
        countryCode: "IN",
        state: "Delhi",
        city: "New Delhi",
        postalCode: "110029",
        addressLine1: "Ansari Nagar East",
        addressLine2: "AIIMS Campus"
      },
      items: [{ productId: sampleProduct.id, quantity: 1 }],
      currency: "INR"
    };

    const createSessRes = await fetch(`${baseUrl}/api/checkout/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sessionPayload)
    });
    assert.strictEqual(createSessRes.status, 200);
    const createSessJson = await createSessRes.json();
    assert.strictEqual(createSessJson.success, true);
    const firstOrder = createSessJson.order;
    assert.ok(firstOrder.orderNumber.startsWith("MED-"));
    assert.ok(firstOrder.checkoutSessionId);
    assert.ok(firstOrder.paymentExpiresAt);
    const remainingSec = Math.floor((new Date(createSessJson.paymentExpiresAt).getTime() - new Date(createSessJson.serverNow).getTime()) / 1000);
    assert.ok(remainingSec > 800 && remainingSec <= 900, `Expected remaining ~900s, got ${remainingSec}`);
    assert.deepStrictEqual(createSessJson.eligibility.eligibleProviders, ["RAZORPAY"]);
    pass("POST /api/checkout/session creates server-calculated order with 15:00 expiry & eligibility");

    // Endpoint 3: Idempotent reuse (re-submitting orderNumber / checkoutSessionId must reuse order & NOT reset expiry)
    const reuseRes = await fetch(`${baseUrl}/api/checkout/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...sessionPayload,
        orderNumber: firstOrder.orderNumber,
        checkoutSessionId: firstOrder.checkoutSessionId
      })
    });
    assert.strictEqual(reuseRes.status, 200);
    const reuseJson = await reuseRes.json();
    assert.strictEqual(reuseJson.order.orderNumber, firstOrder.orderNumber);
    assert.strictEqual(reuseJson.order.paymentExpiresAt, firstOrder.paymentExpiresAt);
    pass("POST /api/checkout/session reuses active pending order without resetting 15:00 timer");

    // Endpoint 4: GET /api/checkout/session/:orderNumber
    const getSessRes = await fetch(`${baseUrl}/api/checkout/session/${firstOrder.orderNumber}`);
    assert.strictEqual(getSessRes.status, 200);
    const getSessJson = await getSessRes.json();
    assert.strictEqual(getSessJson.order.orderNumber, firstOrder.orderNumber);
    assert.strictEqual(getSessJson.expired, false);
    pass("GET /api/checkout/session/:orderNumber returns live expiration state & eligibility");

    // Endpoint 5: Eligibility guard blocks ineligible provider (PayPal for IN order)
    const blockedPpRes = await fetch(`${baseUrl}/api/payment/paypal/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderNumber: firstOrder.orderNumber,
        shippingAddress: sessionPayload.shippingAddress,
        customer: sessionPayload.customer,
        items: sessionPayload.items,
        displayCurrency: "INR"
      })
    });
    assert.strictEqual(blockedPpRes.status, 400);
    const blockedPpJson = await blockedPpRes.json();
    assert.strictEqual(blockedPpJson.success, false);
    pass("POST /api/payment/paypal/create-order blocks ineligible Domestic India request on server");

    // Endpoint 6: Force expiration -> verify HTTP 410 on Razorpay create-order + session endpoint
    await orderService.markOrderAsExpired(firstOrder.orderNumber, "TEST_TIMEOUT_EXPIRED");
    const expiredOrderCheck = await orderService.getOrder(firstOrder.orderNumber);
    assert.strictEqual(orderService.isOrderSessionExpired(expiredOrderCheck), true);

    const expiredRzpRes = await fetch(`${baseUrl}/api/payment/razorpay/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderNumber: firstOrder.orderNumber,
        shippingAddress: sessionPayload.shippingAddress,
        customer: sessionPayload.customer,
        items: sessionPayload.items
      })
    });
    assert.strictEqual(expiredRzpRes.status, 410);
    const expiredRzpJson = await expiredRzpRes.json();
    assert.strictEqual(expiredRzpJson.success, false);
    pass("Expired session returns HTTP 410 and blocks Razorpay payment initiation");

    // Endpoint 7: Refreshing expired session creates a clean fresh session with new expiry
    const refreshedRes = await fetch(`${baseUrl}/api/checkout/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...sessionPayload,
        orderNumber: firstOrder.orderNumber,
        refreshExpired: true
      })
    });
    assert.strictEqual(refreshedRes.status, 200);
    const refreshedJson = await refreshedRes.json();
    assert.notStrictEqual(refreshedJson.order.orderNumber, firstOrder.orderNumber);
    const refreshedRemaining = Math.floor((new Date(refreshedJson.paymentExpiresAt).getTime() - new Date(refreshedJson.serverNow).getTime()) / 1000);
    assert.ok(refreshedRemaining > 800);
    pass("Expired session refresh creates new valid 15:00 checkout session cleanly");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // -------------------------------------------------------------------
  // PART 3: UI & Route Contract Verification (3-Step Architecture)
  // -------------------------------------------------------------------
  const checkoutSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CheckoutPage.tsx"), "utf8");
  const cartSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CartPage.tsx"), "utf8");
  const addressSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/components/AmazonCascadingAddressForm.tsx"), "utf8");
  const gallerySrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/ProductDetailPage.tsx"), "utf8");
  const stripTags = (s) => s.replace(/&amp;/g, "&").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const checkoutText = stripTags(checkoutSrc);
  const cartText = stripTags(cartSrc);
  const addressText = stripTags(addressSrc);

  assert.ok(gallerySrc.includes("handleGalleryTouchStart") && gallerySrc.includes("snap-x snap-mandatory"), "Product gallery swipe support");
  assert.ok(checkoutSrc.includes("CART") && checkoutSrc.includes("CHECKOUT") && checkoutSrc.includes("PAYMENT"));
  assert.ok(!checkoutSrc.includes("Step 1 of 4") && !checkoutSrc.includes("4 Steps"));
  assert.ok(checkoutText.includes("My Cart") && cartText.includes("My Cart"));
  assert.ok(!checkoutSrc.includes("Shopping Cart —"), "Removed dynamic item count heading");
  assert.ok(!checkoutSrc.includes("promo code"), "Removed promo UI from cart");
  assert.ok(!checkoutSrc.includes("Calculated at payment"), "Removed placeholder tax line from cart");
  assert.ok(checkoutText.includes("TOTAL AMOUNT") && checkoutText.includes("CHECKOUT"));
  assert.ok(cartText.includes("TOTAL AMOUNT") && cartText.includes("CHECKOUT"));
  pass("Step 1 (CART) My Cart non-card UI & fixed bottom bar verified across CheckoutPage and CartPage");

  assert.ok(checkoutText.includes("CUSTOMER INFORMATION"));
  assert.ok(checkoutText.includes("Name *"));
  assert.ok(!checkoutText.includes("Customer Name"), "Must use 'Name *', never 'Customer Name'");
  assert.ok(checkoutText.includes("Email Address *"));
  assert.ok(checkoutText.includes("Phone Number") || checkoutText.includes("Phone Number *"));
  assert.ok(!checkoutText.includes("Save Changes"), "Contact fields must be directly editable without Save Changes button");
  assert.ok(addressText.includes("DELIVERY ADDRESS"));
  assert.ok(addressText.includes("Use My Current Location"));
  assert.ok(addressSrc.includes("animate-location-float"));
  assert.ok(addressText.includes("Country / Region"));
  assert.ok(addressText.includes("State / Province / Region"));
  assert.ok(addressText.includes("City / Locality"));
  assert.ok(addressText.includes("Postal Code"));
  assert.ok(addressText.includes("Full Delivery Address"));
  assert.ok(addressText.includes("Apartment / Suite / Department"));
  assert.ok(addressText.includes("VAT / GST / Tax ID"));
  assert.ok(addressText.includes("Delivery Instructions"));
  pass("Step 2 (CHECKOUT) non-card Contact + Delivery Address exact fields & labels verified");

  assert.ok(checkoutText.includes("Deliver To"));
  assert.ok(checkoutText.includes("Pay Online"));
  assert.ok(checkoutText.includes("Using UPI, Credit Card, Debit Card & More!"));
  assert.ok(checkoutText.includes("UPI") && checkoutText.includes("Debit Card") && checkoutText.includes("Net Banking"));
  assert.ok(checkoutText.includes("Order Summary"));
  assert.ok(checkoutText.includes("Delivery Charge") && checkoutText.includes("FREE"));
  assert.ok(checkoutText.includes("Pay Now"));
  assert.ok(checkoutText.includes("Payment Methods"));
  assert.ok(checkoutText.includes("Remaining Time:"));
  assert.ok(checkoutText.includes("Amount") && !checkoutText.includes("Order Amount"));
  assert.ok(checkoutText.includes("Pay with Razorpay") && checkoutText.includes("Pay with PayPal"));
  assert.ok(checkoutSrc.includes("PhonePe") && checkoutSrc.includes("Google Pay") && checkoutSrc.includes("Paytm"));
  pass("Step 3 (PAYMENT + minimal Payment Methods 15:00 timer) UI contract verified");

  console.log("\n=================================================================");
  console.log(`ALL VERIFICATION CHECKS PASSED (${passed}/${total} - 100%)`);
  console.log("=================================================================");
  process.exit(0);
}

run().catch((err) => {
  console.error("\n❌ VERIFICATION FAILED:", err);
  process.exit(1);
});
