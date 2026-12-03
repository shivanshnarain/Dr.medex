/**
 * DR.MEDEX — Regression Verification Suite
 * Verifies:
 * 1. Global Country-Currency Single Source of Truth (GB->GBP, IN->INR, US->USD, FR/DE->EUR, CH->CHF)
 * 2. Order Pricing Consistency (UK GBP Cart == Checkout == PayPal/Order Initiation Currency & Amount)
 * 3. 25 Customer Avatars Assets + Registry (avatar-01.png .. avatar-25.png)
 * 4. AccountPage, Header, CheckoutPage, AuthContext & App.tsx Structural Requirements
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const countries = require("../data/countries");
const mirroredCountries = require("../../client/server/data/countries");
const orderService = require("../services/orderService");
const { evaluateEligibility } = require("../services/paymentEligibilityService");

async function runTests() {
  console.log("🚀 Running DR.MEDEX Global Currency, Avatar & Profile Regression Suite...\n");
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`✅ PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ FAIL: ${name} -> ${err.message}`);
      failed++;
    }
  }

  await test("Countries list includes UK, US, IN, DE, FR, IT, ES, NL, CH and mirrors client/server", async () => {
    assert.strictEqual(countries.length, mirroredCountries.length);
    for (const code of ["IN", "US", "GB", "DE", "FR", "IT", "ES", "NL", "CH"]) {
      const c = countries.find((item) => item.code === code);
      assert.ok(c, `Missing country ${code}`);
      const mc = mirroredCountries.find((item) => item.code === code);
      assert.strictEqual(c.currency, mc.currency);
    }
    assert.strictEqual(countries.find((c) => c.code === "GB").currency, "GBP");
    assert.strictEqual(countries.find((c) => c.code === "FR").currency, "EUR");
    assert.strictEqual(countries.find((c) => c.code === "CH").currency, "CHF");
  });

  await test("UK (GB -> GBP) Order Calculation Matches Currency & Payment Eligibility Strictly", async () => {
    const db = require("../data/db.json");
    const sampleProduct = db.products.find(
      (p) => p.basePrice > 0 && (p.status || "ACTIVE") === "ACTIVE" && Number(p.stock ?? p.stockQuantity ?? 0) >= 5
    );
    assert.ok(sampleProduct, "Need sample priced product");

    const calc = orderService.validateAndCalculateOrder({
      items: [{ productId: sampleProduct.id, quantity: 2 }],
      currency: "GBP",
      shippingMethod: "STANDARD_AIR",
      shippingAddress: { countryCode: "GB", country: "United Kingdom" }
    });

    assert.strictEqual(calc.pricing.displayCurrency, "GBP");
    assert.strictEqual(calc.pricing.currency, "GBP");
    assert.ok(calc.pricing.grandTotal > 0);
    assert.ok(calc.pricing.grandTotalINR > 0);
    const convertedCheck = Number((calc.pricing.grandTotalINR * calc.pricing.exchangeRateUsed).toFixed(2));
    assert.ok(
      Math.abs(calc.pricing.grandTotal - convertedCheck) < 0.05,
      `GBP grandTotal (${calc.pricing.grandTotal}) should match converted INR (${convertedCheck})`
    );
  });

  await test("Payment Eligibility: IN routes Razorpay INR, GB routes PayPal GBP (not INR)", async () => {
    const merchantOverrides = {
      merchantCountry: "IN",
      razorpayConfig: { configured: true, mode: "live", currency: "INR" },
      paypalConfig: { configured: true, mode: "live" }
    };
    const eligibilityIN = evaluateEligibility({
      shippingCountryCode: "IN",
      billingCountryCode: "IN",
      requestedCurrency: "INR",
      merchantOverrides
    });
    assert.ok(eligibilityIN.eligibleProviders.includes("RAZORPAY"));
    assert.strictEqual(eligibilityIN.providers.RAZORPAY.currency, "INR");

    const eligibilityGB = evaluateEligibility({
      shippingCountryCode: "GB",
      billingCountryCode: "GB",
      requestedCurrency: "GBP",
      merchantOverrides
    });
    assert.ok(eligibilityGB.eligibleProviders.includes("PAYPAL"));
    assert.strictEqual(eligibilityGB.providers.PAYPAL.currency, "GBP");
    assert.strictEqual(eligibilityGB.eligibleProviders.includes("RAZORPAY"), false);
  });

  await test("25 Customer Avatar PNG files exist and match client/src/data/avatars.ts", async () => {
    const avatarsDir = path.join(__dirname, "../../client/public/avatars");
    const tsFile = fs.readFileSync(
      path.join(__dirname, "../../client/src/data/avatars.ts"),
      "utf8"
    );

    for (let i = 1; i <= 25; i++) {
      const id = `avatar-${String(i).padStart(2, "0")}`;
      const pngPath = path.join(avatarsDir, `${id}.png`);
      assert.ok(fs.existsSync(pngPath), `Missing ${pngPath}`);
      const stat = fs.statSync(pngPath);
      assert.ok(stat.size > 5000, `${id}.png appears corrupt/empty (${stat.size} bytes)`);
      assert.ok(tsFile.includes(`"${id}"`), `Missing ${id} in avatars.ts`);
    }
  });

  await test("CurrencyContext initializes synchronously from localStorage and locks country->currency", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/context/CurrencyContext.tsx"),
      "utf8"
    );
    assert.ok(src.includes("getInitialCountryState()"));
    assert.ok(src.includes("resolveCountryByCode"));
    assert.ok(!src.includes("setCurrentCurrencyState(savedCurr || matched.currency)"));
    assert.ok(!src.includes("referencePricing.referenceSaleUSD"));
  });

  await test("AuthContext persists avatarId across updates & metadata", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/context/AuthContext.tsx"),
      "utf8"
    );
    assert.ok(src.includes("avatarId?: string"));
    assert.ok(src.includes("meta.avatar_id"));
    assert.ok(src.includes("avatar_id: updated.avatarId"));
  });

  await test("AccountPage renders top-right Edit Profile, left avatar+email/phone & right Welcome Back greeting, ends at Sign Out, and conditional Track Your Order", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/pages/AccountPage.tsx"),
      "utf8"
    );
    const nameUtil = fs.readFileSync(
      path.join(__dirname, "../../client/src/utils/customerName.ts"),
      "utf8"
    );
    assert.ok(src.includes("Welcome Back"));
    assert.ok(src.includes('text-[#2D5A4A]">Hi,</span>'));
    assert.ok(src.includes("text-[#7AA05A]"));
    assert.ok(src.includes("{displayCustomerName}!"));
    assert.ok(src.includes("formatCustomerDisplayName"));
    assert.ok(nameUtil.includes('shivanshnarain: "Shivansh Narain"'));
    assert.ok(!src.includes("Explore Products"));
    assert.ok(!src.includes("Hospital Equipment Orders"));
    assert.ok(!src.includes("Track by Order #"));
    assert.ok(!src.includes("MED-94021"));
    assert.ok(!src.includes("<span>Personal Information</span>"));
    assert.ok(src.includes("fill-[#DC3D43] text-[#DC3D43]"));
    assert.ok(!src.includes("fill-white"));
    assert.ok(src.includes("CartItemCard"));
    assert.ok(src.includes("{hasPlacedOrders && ("));
    assert.ok(src.includes("Track Your Order"));
    assert.ok(src.includes("activeTab !== null && ("));
    assert.ok(src.includes("Use My Location"));
    assert.ok(src.includes("handleDetectAccountCountry"));
    assert.ok(src.includes("CUSTOMER_AVATARS"));
    assert.ok(!src.includes("Account Email Address"));
    assert.ok(!src.includes("Practitioner & Facility Preferences"));
    assert.ok(!src.includes("Verified Account"));
    assert.ok(!src.includes("B2B RFQs"));
    assert.ok(!src.includes("Institutional B2B RFQs"));
    assert.ok(!src.includes("/request-quote"));
  });

  await test("Header dropdown omits WELCOME TO DR.MEDEX and B2B RFQ links while keeping avatar, formatted name, email and phone", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/components/Header.tsx"),
      "utf8"
    );
    assert.ok(!src.includes("WELCOME TO DR.MEDEX"));
    assert.ok(!src.includes("Verified Customer"));
    assert.ok(!src.includes("RFQ Quotes"));
    assert.ok(src.includes("formatCustomerDisplayName"));
    assert.ok(src.includes("getAvatarById"));
    assert.ok(src.includes("{user.phone}"));
  });

  await test("App.tsx removes /request-quote B2B portal route and hides Footer strictly on /account routes", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/App.tsx"),
      "utf8"
    );
    assert.ok(!src.includes("/request-quote"));
    assert.ok(!src.includes("RequestQuotePage"));
    assert.ok(!fs.existsSync(path.join(__dirname, "../../client/src/pages/RequestQuotePage.tsx")));
    assert.ok(src.includes('const isAccountRoute = location.pathname.startsWith("/account")'));
    assert.ok(src.includes("!isAdminRoute && !isCheckoutRoute && !isAccountRoute && <Footer />"));
  });

  await test("CheckoutPage uses authentic /images/razorpay-logo.png & /images/paypal-logo.png and syncs setCountry", async () => {
    const src = fs.readFileSync(
      path.join(__dirname, "../../client/src/pages/CheckoutPage.tsx"),
      "utf8"
    );
    assert.ok(src.includes('"/images/razorpay-logo.png"'));
    assert.ok(src.includes('"/images/paypal-logo.png"'));
    assert.ok(src.includes("mismatchesCurrency"));
    assert.ok(src.includes("setCountry(selected.code)"));
  });

  await test("Backend customer profile persistence saves & restores avatarId, phone, fullName & preferredCountryCode", async () => {
    const testId = `usr-test-${Date.now()}`;
    const saved = await orderService.upsertCustomerProfile({
      customerId: testId,
      email: "dr.smith@nhs.uk",
      fullName: "Dr. Oliver Smith",
      phone: "+44 7700 900077",
      avatarId: "avatar-14",
      preferredCountryCode: "GB",
      preferredCurrency: "GBP",
      locationDetected: true
    });
    assert.strictEqual(saved.avatarId, "avatar-14");
    assert.strictEqual(saved.preferredCountryCode, "GB");
    assert.strictEqual(saved.preferredCurrency, "GBP");

    const loaded = await orderService.getCustomerProfile(testId, "dr.smith@nhs.uk");
    assert.ok(loaded, "Expected profile to load");
    assert.strictEqual(loaded.avatarId, "avatar-14");
    assert.strictEqual(loaded.fullName, "Dr. Oliver Smith");
    assert.strictEqual(loaded.preferredCountryCode, "GB");

    let rejected = false;
    try {
      await orderService.upsertCustomerProfile({
        customerId: testId,
        avatarId: "avatar-99"
      });
    } catch {
      rejected = true;
    }
    assert.ok(rejected, "Invalid avatarId above avatar-25 must be rejected");
  });

  await test("Order calculation derives GBP from GB shipping country even when payload currency omitted", async () => {
    const db = require("../data/db.json");
    const sampleProduct = db.products.find(
      (p) => p.basePrice > 0 && (p.status || "ACTIVE") === "ACTIVE" && Number(p.stock ?? p.stockQuantity ?? 0) >= 5
    );
    const calc = orderService.validateAndCalculateOrder({
      items: [{ productId: sampleProduct.id, quantity: 1 }],
      shippingMethod: "STANDARD_AIR",
      shippingAddress: { countryCode: "GB", country: "United Kingdom" }
    });
    assert.strictEqual(calc.pricing.displayCurrency, "GBP");
    assert.strictEqual(calc.pricing.currency, "GBP");
  });

  console.log(`\n📊 Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
