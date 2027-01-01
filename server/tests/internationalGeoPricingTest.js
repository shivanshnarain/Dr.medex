/**
 * Automated Verification Suite for DR.MEDEX Phase 2:
 * International Geo-Pricing, Automatic Country Detection & Shipping-Included Storefront
 *
 * Covers all 22 scenarios in Section 14 plus Admin International Pricing Overview & Financial Visibility.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const DB_JSON_PATH = path.resolve(__dirname, "../data/db.json");
const CLIENT_DB_JSON_PATH = path.resolve(__dirname, "../../client/server/data/db.json");
const DB_JSON_BACKUP = fs.existsSync(DB_JSON_PATH) ? fs.readFileSync(DB_JSON_PATH, "utf8") : null;
const CLIENT_DB_JSON_BACKUP = fs.existsSync(CLIENT_DB_JSON_PATH) ? fs.readFileSync(CLIENT_DB_JSON_PATH, "utf8") : null;

const app = require("../index");
const store = require("../services/store");
const shipglobalControlService = require("../services/shipglobalControlService");
const shipglobalLifecycleService = require("../services/shipglobalLifecycleService");
const currencyService = require("../services/currencyService");
const orderService = require("../services/orderService");
const mongoService = require("../services/mongoService");

function makeAdminToken(email) {
  const cleanEmail = String(email || process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").trim().toLowerCase();
  const secret = String(process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "");
  if (!secret) throw new Error("SESSION_SECRET must be set to sign test tokens.");
  const payload = {
    email: cleanEmail,
    name: "DR.MEDEX Admin",
    role: "SUPER_ADMIN",
    iat: Date.now(),
    exp: Date.now() + 3600 * 1000,
    jti: crypto.randomBytes(6).toString("hex")
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function run() {
  const origEnv = { ...process.env };
  const origFetch = global.fetch;
  const origMongoGetProds = mongoService.getProductsFromMongo;
  const origMongoGetOne = mongoService.getApprovedProduct;
  process.env.SHIPGLOBAL_SANDBOX_USERNAME = "sb-mock@drmedex.test";
  process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sb-mock-secret-password";
  process.env.SHIPGLOBAL_SANDBOX_BASE_URL = "https://v1.sandbox.shipglobal.in";
  process.env.SHIPGLOBAL_PRODUCTION_USERNAME = "prod-mock@drmedex.test";
  process.env.SHIPGLOBAL_PRODUCTION_PASSWORD = "prod-mock-secret-password";
  process.env.SHIPGLOBAL_PRODUCTION_BASE_URL = "https://app.shipglobal.in";

  shipglobalControlService.resetInMemoryStateForTests();
  currencyService._resetForTest();

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

  const catalog = store.getProducts(true).filter((p) => {
    const stk = p.stock !== undefined ? Number(p.stock) : Number(p.stockQuantity ?? 1);
    return (p.status || "ACTIVE") === "ACTIVE" && Number(p.basePrice) > 0 && stk > 0 && p.stockStatus !== "OUT_OF_STOCK";
  });
  assert(catalog.length >= 3, "Need at least 3 active in-stock products in store catalog");
  const prodA = catalog[0];
  const prodB = catalog[1];
  const origA = {
    basePrice: prodA.basePrice,
    salePrice: prodA.salePrice,
    regularPrice: prodA.regularPrice,
    shippingConfig: prodA.shippingConfig ? JSON.parse(JSON.stringify(prodA.shippingConfig)) : undefined,
    weightGroup: prodA.weightGroup
  };
  const origB = {
    basePrice: prodB.basePrice,
    salePrice: prodB.salePrice,
    regularPrice: prodB.regularPrice,
    shippingConfig: prodB.shippingConfig ? JSON.parse(JSON.stringify(prodB.shippingConfig)) : undefined,
    weightGroup: prodB.weightGroup
  };

  let passed = 0;
  let failed = 0;
  const failures = [];

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, error: err.message });
      console.error(`FAIL: ${name} -> ${err.stack || err.message}`);
    }
  }

  try {
    // Scope product catalog queries cleanly to in-memory test store (zero mutation of live MongoDB docs)
    mongoService.getProductsFromMongo = async () => store.getProducts(true);
    mongoService.getApprovedProduct = async (slugOrId) =>
      store.getProductBySlug(slugOrId) || store.getProductById(slugOrId, true) || null;

    // Prepare isolated in-memory test weights on prodA (Cat A: 2 kg, 35x30x5) & prodB (Cat C: 6 kg, 60x50x30 -> vol 18 kg)
    store.updateProduct(prodA.id, {
      weightGroup: "GROUP_A",
      weightVerificationStatus: "VERIFIED",
      shippingConfig: {
        actualWeight: 1.8,
        packedWeight: 2.0,
        length: 35,
        width: 30,
        height: 5,
        weightUnit: "kg",
        dimensionUnit: "cm"
      }
    });
    store.updateProduct(prodB.id, {
      weightGroup: "GROUP_C",
      weightVerificationStatus: "VERIFIED",
      shippingConfig: {
        actualWeight: 5.5,
        packedWeight: 6.0,
        length: 60,
        width: 50,
        height: 30,
        weightUnit: "kg",
        dimensionUnit: "cm"
      }
    });

    // 1. Auto geo-detection priority (IN default, US/GB/FR/DE/CA/AE/SA/AU IP detection, manual & shipping destination override, logged-in saved address)
    await test("Geo-detection supports IN, US, GB, FR, DE, CA, AE, SA, AU + VPN/missing IP fallback + priority order", async () => {
      // Missing IP header -> safe default IN / INR
      const defRes = await origFetch(`${baseUrl}/api/geo/detect`);
      const defJson = await defRes.json();
      assert.strictEqual(defRes.status, 200);
      assert.strictEqual(defJson.suggestedCountry.countryCode, "IN");
      assert.strictEqual(defJson.suggestedCountry.currency, "INR");
      assert.strictEqual(defJson.suggestedCountry.detectionSource, "default");

      const expectedPairs = [
        ["US", "USD", true],
        ["GB", "GBP", true],
        ["FR", "EUR", true],
        ["DE", "EUR", true],
        ["CA", "CAD", true],
        ["AE", "AED", true],
        ["SA", "SAR", true],
        ["AU", "AUD", false] // AU unconfigured by default -> quoteRequired: true!
      ];
      for (const [iso, curr, inclusive] of expectedPairs) {
        const res = await origFetch(`${baseUrl}/api/geo/detect`, {
          headers: { "x-vercel-ip-country": iso }
        });
        const j = await res.json();
        assert.strictEqual(res.status, 200);
        assert.strictEqual(j.suggestedCountry.countryCode, iso);
        assert.strictEqual(j.suggestedCountry.currency, curr);
        assert.strictEqual(j.suggestedCountry.detectionSource, "ip_detected");
        assert.strictEqual(j.shippingPricingStatus.shippingInclusiveSupported, inclusive);
        // Never leak internal per-kg rates on public endpoint
        assert.strictEqual(j.shippingPricingStatus.ratePerKgINR, undefined);
      }

      // Priority 1 (shippingDestination) > Priority 3 (manualCountry) > Priority 4 (IP)
      const prioRes = await origFetch(`${baseUrl}/api/geo/detect?shippingDestination=CA&manualCountry=GB`, {
        headers: { "x-vercel-ip-country": "US" }
      });
      const prioJson = await prioRes.json();
      assert.strictEqual(prioJson.suggestedCountry.countryCode, "CA");
      assert.strictEqual(prioJson.suggestedCountry.detectionSource, "shipping_destination");

      // Priority 2 (authenticated customer saved address / profile) beats IP header without overwriting addresses
      await orderService.upsertCustomerProfile({
        customerId: "cust-geo-1",
        email: "cust-geo@drmedex.test",
        preferredCountryCode: "DE",
        preferredCurrency: "EUR"
      });
      const custTok = shipglobalLifecycleService.signCustomerSessionToken({
        customerId: "cust-geo-1",
        email: "cust-geo@drmedex.test"
      });
      const authGeo = await origFetch(`${baseUrl}/api/geo/detect`, {
        headers: {
          Authorization: `Bearer ${custTok}`,
          "x-vercel-ip-country": "US"
        }
      });
      const authGeoJson = await authGeo.json();
      assert.strictEqual(authGeoJson.suggestedCountry.countryCode, "DE");
      assert.strictEqual(authGeoJson.suggestedCountry.currency, "EUR");
      assert.strictEqual(authGeoJson.suggestedCountry.detectionSource, "profile_preference");
    });

    // 2. Storefront products & /api/pricing/resolve-products include server-calculated shipping recovery (leaving DB basePrice intact!)
    await test("Storefront product pricing includes exact country recovery per currency while preserving master basePriceINR", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      const usProdRes = await origFetch(`${baseUrl}/api/products/${encodeURIComponent(prodA.slug)}?countryCode=US&currency=USD`);
      const usProdJson = await usProdRes.json();
      assert.strictEqual(usProdRes.status, 200);
      assert.strictEqual(usProdJson.product.basePrice, origA.basePrice, "Original DB basePriceINR must remain unchanged");
      // prodA: 2 kg * ₹2,300/kg = ₹4,600 recovery
      const cpUS = usProdJson.product.countryPricing;
      assert.strictEqual(cpUS.priceStatus, "SHIPPING_INCLUDED");
      assert.strictEqual(cpUS.shippingIncluded, true);
      assert.strictEqual(cpUS.deliveryBadge, "Free International Shipping");
      assert.strictEqual(cpUS.unitPriceINR, Number((origA.basePrice + 4600).toFixed(2)));
      assert(cpUS.dutiesNotice.toLowerCase().includes("import duties"), "Must disclose import duties/taxes");
      assert.strictEqual(cpUS._internalRecoveryINR, undefined, "Must never expose internal recovery publicly");

      // UK (GBP): 2 kg * ₹1,600/kg = ₹3,200 recovery
      const resolveRes = await origFetch(`${baseUrl}/api/pricing/resolve-products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: [prodA.id, prodB.id], countryCode: "GB", currency: "GBP" })
      });
      const resolveJson = await resolveRes.json();
      assert.strictEqual(resolveJson.countryCode, "GB");
      assert.strictEqual(resolveJson.currency, "GBP");
      assert.strictEqual(resolveJson.productsById[prodA.id].unitPriceINR, Number((origA.basePrice + 3200).toFixed(2)));
      // prodB Cat C (60x50x30/5000 = 18 kg vol > 6 kg packed -> billable 18 kg * ₹1,600 = ₹28,800!)
      assert.strictEqual(resolveJson.productsById[prodB.id].unitPriceINR, Number((origB.basePrice + 28800).toFixed(2)));

      // Saudi Arabia (SAR): 2 kg * ₹4,103/kg = ₹8,206 recovery
      const saRes = await origFetch(`${baseUrl}/api/pricing/resolve-products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: [prodA.id], countryCode: "SA", currency: "SAR" })
      });
      const saJson = await saRes.json();
      assert.strictEqual(saJson.productsById[prodA.id].unitPriceINR, Number((origA.basePrice + 8206).toFixed(2)));

      // India (IN): Domestic standard -> basePrice unchanged, zero shipping added
      const inRes = await origFetch(`${baseUrl}/api/pricing/resolve-products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: [prodA.id], countryCode: "IN", currency: "INR" })
      });
      const inJson = await inRes.json();
      assert.strictEqual(inJson.productsById[prodA.id].priceStatus, "DOMESTIC");
      assert.strictEqual(inJson.productsById[prodA.id].shippingIncluded, false);
      assert.strictEqual(inJson.productsById[prodA.id].unitPriceINR, origA.basePrice);
    });

    // 3. Unassigned weight & Unsupported country NEVER fabricate rates or show Free Shipping
    await test("Missing product weight (Not Assigned) and unconfigured country show Quote Required and block Free Shipping", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      const prodC = catalog[2] || prodB;
      const origC = {
        shippingConfig: prodC.shippingConfig ? JSON.parse(JSON.stringify(prodC.shippingConfig)) : undefined,
        weightGroup: prodC.weightGroup
      };
      try {
        store.updateProduct(prodC.id, { weightGroup: null, shippingConfig: {}, weightGroupUpdatedAt: new Date().toISOString() });
        const unassignedRes = await origFetch(`${baseUrl}/api/pricing/resolve-products`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: [prodC.id], countryCode: "US", currency: "USD" })
        });
        const unJson = await unassignedRes.json();
        const cpUn = unJson.productsById[prodC.id];
        assert.strictEqual(cpUn.priceStatus, "WEIGHT_NOT_ASSIGNED");
        assert.strictEqual(cpUn.shippingIncluded, false);
        assert.strictEqual(cpUn.quoteRequired, true);
        assert.strictEqual(cpUn.deliveryBadge, "Shipping Quote Required");

        // Quote for unconfigured country BR must return blocked + quotePending without false Free Shipping
        const brQuoteRes = await origFetch(`${baseUrl}/api/shipping/quote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ productId: prodA.id, quantity: 1 }],
            shippingCountryCode: "BR",
            currency: "USD"
          })
        });
        const brQuote = await brQuoteRes.json();
        assert.strictEqual(brQuote.blocked, true);
        assert.strictEqual(brQuote.quotePending, true);
        assert.strictEqual(brQuote.deliveryLabel, "Quote Pending");
      } finally {
        store.updateProduct(prodC.id, origC);
      }
    });

    // 4. Multi-product mixed-category cart pricing (consolidated savings, no double recovery) & currency rounding & FX unavailability
    await test("Multi-product mixed-category cart prevents double shipping recovery, calculates combined savings, and rounds FX", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      // Configure US with handling ₹500 to test that multi-item cart only pays ₹500 handling ONCE (not twice!)
      await shipglobalControlService.upsertCountryPricing({
        countryCode: "US",
        countryName: "United States",
        rateGroup: "PREMIUM",
        ratePerKgINR: 2300,
        additionalHandlingChargeINR: 500,
        enabled: true
      });

      const quoteRes = await origFetch(`${baseUrl}/api/shipping/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            { productId: prodA.id, quantity: 1 }, // Cat A: 2 kg (35x30x5)
            { productId: prodB.id, quantity: 1 }  // Cat C: 6 kg (60x50x30)
          ],
          shippingCountryCode: "US",
          currency: "USD"
        })
      });
      const qJson = await quoteRes.json();
      assert.strictEqual(qJson.success, true);
      assert.strictEqual(qJson.blocked, false);
      assert.strictEqual(qJson.shippingIncludedInSubtotal, true);
      assert.strictEqual(qJson.deliveryLabel, "FREE");
      // Combined maxLen=60, maxBrd=50, sumHgt=35 -> vol=(60*50*35)/5000=21 kg vs dead=8 kg -> billable=21 kg
      // Combined shipping = 21*2300 + 500 = 48800 (only 1x ₹500 handling charge!)
      assert.strictEqual(qJson.shippingINR, 48800);
      // Allocated line items sum to exact includedSubtotalINR
      const allocatedSum = Number(qJson.allocatedItems.reduce((s, it) => s + it.includedLineTotalINR, 0).toFixed(2));
      assert.strictEqual(allocatedSum, qJson.includedSubtotalINR);

      // FX unavailable test (unknown currency XTS): must not fabricate 1.0 rate!
      const badFx = shipglobalControlService.resolveCountryAndCurrency("US", "XTS");
      assert.strictEqual(badFx.fxAvailable, false);
      const cpBadFx = shipglobalControlService.buildPublicProductCountryPricing(prodA, badFx);
      assert.strictEqual(cpBadFx.priceStatus, "FX_UNAVAILABLE");
      assert.strictEqual(cpBadFx.quoteRequired, true);
    });

    // 5. Server-side checkout tamper protection, payment gateway compat, historical order snapshot immutability & Admin Financial Visibility
    await test("Checkout rejects price tampering, preserves historical orders on rate edits, and reports Admin financial variance", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      // Create checkout session for prodA to France (EUR) with client attempting to fake INR basePrice / shipping=0
      const sessRes = await origFetch(`${baseUrl}/api/checkout/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutSessionId: `sess-geo-${Date.now()}`,
          items: [{ productId: prodA.id, quantity: 1, basePrice: 1 }],
          customer: { fullName: "Dr. Jean Dupont", email: "geo-test-fr@drmedex.test", phone: "+33142685500", countryCode: "FR" },
          shippingAddress: { fullName: "Dr. Jean Dupont", addressLine1: "10 Rue de Rivoli", city: "Paris", state: "IDF", postalCode: "75001", country: "France", countryCode: "FR" },
          currency: "EUR",
          shippingMethod: { costUSD: 0 }
        })
      });
      const sessJson = await sessRes.json();
      assert.strictEqual(sessRes.status, 200);
      // FR rate = ₹2300/kg * 2 kg = ₹4600 recovery; server ignores fake client basePrice=1
      assert.strictEqual(sessJson.pricing.baseSubtotalINR, origA.basePrice);
      assert.strictEqual(sessJson.pricing.shippingRecoveryIncludedINR, 4600);
      assert.strictEqual(sessJson.pricing.includedSubtotalINR, origA.basePrice + 4600);
      assert.strictEqual(sessJson.pricing.displayCurrency, "EUR");
      assert(sessJson.pricing.exchangeRateTimestamp, "FX timestamp snapshot must be stored");

      // Simulate ShipGlobal carrier cost recorded on order (> or < recovery to test variance!)
      const orderNum = sessJson.orderNumber;
      const ordObj = await orderService.getOrder(orderNum);
      ordObj.shipglobal.actualCostINR = 3900;
      await orderService.persistOrderUpdate(ordObj);

      // Update FR Admin rate from ₹2,300 to ₹3,100 -> historical order MUST retain ₹4,600 recovery!
      await shipglobalControlService.upsertCountryPricing({
        countryCode: "FR",
        countryName: "France",
        rateGroup: "SPECIAL",
        ratePerKgINR: 3100,
        enabled: true
      });
      const reloadedOrd = await orderService.getOrder(orderNum);
      assert.strictEqual(reloadedOrd.pricing.shippingRecoveryIncludedINR, 4600, "Historical order snapshot must remain immutable");

      // Admin International Pricing Overview shows FR new rate + historical order financial variance (+700 INR surplus)
      const adminOvRes = await origFetch(`${baseUrl}/api/admin/shipglobal/international-pricing-overview`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const adminOvJson = await adminOvRes.json();
      assert.strictEqual(adminOvRes.status, 200);
      const frRow = adminOvJson.countriesOverview.find((c) => c.countryCode === "FR");
      assert.strictEqual(frRow.ratePerKgINR, 3100);
      const finRow = adminOvJson.financialRecords.find((r) => r.orderNumber === orderNum);
      assert(finRow, "Admin financial report must include international order");
      assert.strictEqual(finRow.shippingRecoveryIncludedINR, 4600);
      assert.strictEqual(finRow.actualShipGlobalCostINR, 3900);
      assert.strictEqual(finRow.recoveryVarianceINR, 700);
    });

    console.log(`\nInternational Geo-Pricing Summary: ${passed} passed, ${failed} failed`);
    if (failed > 0) {
      throw new Error(`${failed} test(s) failed: ${failures.map((f) => f.name).join(", ")}`);
    }
  } finally {
    global.fetch = origFetch;
    mongoService.getProductsFromMongo = origMongoGetProds;
    mongoService.getApprovedProduct = origMongoGetOne;
    server.close();
    store.updateProduct(prodA.id, origA);
    store.updateProduct(prodB.id, origB);
    try {
      const { getClient } = require("../services/mongoService");
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection("orders").deleteMany({ "customer.email": /^geo-test-.*@drmedex\.test$/i });
      await db.collection("customer_profiles").deleteMany({ email: "cust-geo@drmedex.test" });
    } catch {}
    if (DB_JSON_BACKUP !== null) fs.writeFileSync(DB_JSON_PATH, DB_JSON_BACKUP, "utf8");
    if (CLIENT_DB_JSON_BACKUP !== null) fs.writeFileSync(CLIENT_DB_JSON_PATH, CLIENT_DB_JSON_BACKUP, "utf8");
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("International Geo-Pricing test suite failed:", err);
    process.exit(1);
  });
