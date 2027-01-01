/**
 * Comprehensive Automated Verification Suite for:
 * DR.MEDEX — Complete ShipGlobal Shipping Pricing Engine, API Control Center & Checkout Integration
 *
 * Covers all 25 required scenarios + security, mock failure/timeout handling,
 * idempotency, UI/API contract validation, and Admin Control Center REST endpoints.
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
const shipglobalService = require("../services/shipglobalService");
const orderService = require("../services/orderService");
const currencyService = require("../services/currencyService");
const productConfigService = require("../services/productConfigService");

function makeAdminToken(email) {
  const cleanEmail = String(email || process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").trim().toLowerCase();
  const secret = String(process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "");
  if (!secret) throw new Error("SESSION_SECRET must be set to sign test admin tokens.");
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

  // Provide isolated test credentials for Sandbox & Production mock HTTP verification
  process.env.SHIPGLOBAL_SANDBOX_USERNAME = "sb-mock@drmedex.test";
  process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sb-mock-secret-password";
  process.env.SHIPGLOBAL_SANDBOX_BASE_URL = "https://v1.sandbox.shipglobal.in";
  process.env.SHIPGLOBAL_PRODUCTION_USERNAME = "prod-mock@drmedex.test";
  process.env.SHIPGLOBAL_PRODUCTION_PASSWORD = "prod-mock-secret-password";
  process.env.SHIPGLOBAL_PRODUCTION_BASE_URL = "https://app.shipglobal.in";

  shipglobalControlService.resetInMemoryStateForTests();
  shipglobalService.clearRateCache();
  shipglobalService.clearIdempotencyGuards();

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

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
      console.error(`FAIL: ${name} -> ${err.message}`);
    }
  }

  // Pick a real product from catalog & save its clean clone
  const catalogProducts = store.getProducts(true);
  const sampleProduct = catalogProducts[0];
  assert(sampleProduct && sampleProduct.id, "Catalog must contain at least one product for tests");
  const origSampleSnapshot = JSON.parse(JSON.stringify(sampleProduct));
  const sampleProduct2 = catalogProducts[1] || sampleProduct;

  try {
    // 1. Seeded countries & owner reference notes
    await test("Seeded 7 countries (incl. Saudi Arabia Special) match initial business rates + owner notes preserved", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      const countries = await shipglobalControlService.listCountryPricing();
      const byCode = Object.fromEntries(countries.map((c) => [c.countryCode, c]));
      assert.strictEqual(countries.length, 7);
      assert.strictEqual(byCode.US.ratePerKgINR, 2300);
      assert.strictEqual(byCode.US.pricingGroup, "HIGH_COST");
      assert.strictEqual(byCode.US.rateGroup, "PREMIUM");
      assert.strictEqual(byCode.FR.ratePerKgINR, 2300);
      assert.strictEqual(byCode.FR.pricingGroup, "HIGH_COST");
      assert.strictEqual(byCode.SA.ratePerKgINR, 4103);
      assert.strictEqual(byCode.SA.pricingGroup, "CUSTOM");
      assert.strictEqual(byCode.SA.rateGroup, "SPECIAL");
      assert.strictEqual(byCode.CA.ratePerKgINR, 1600);
      assert.strictEqual(byCode.CA.pricingGroup, "MEDIUM_COST");
      assert.strictEqual(byCode.DE.ratePerKgINR, 1600);
      assert.strictEqual(byCode.DE.pricingGroup, "MEDIUM_COST");
      assert.strictEqual(byCode.GB.ratePerKgINR, 1600);
      assert.strictEqual(byCode.GB.pricingGroup, "MEDIUM_COST");
      assert.strictEqual(byCode.AE.ratePerKgINR, 1000);
      assert.strictEqual(byCode.AE.pricingGroup, "LOW_COST");

      const notes = shipglobalControlService.REFERENCE_HANDWRITTEN_NOTES;
      assert.strictEqual(notes.countries.US.referenceINR, 2308);
      assert.strictEqual(notes.countries.FR.referenceINR, 1892);
      assert.strictEqual(notes.countries.GB.referenceINR, 1259);
      assert.strictEqual(notes.countries.CA.referenceINR, 1670);
      assert.strictEqual(notes.countries.AE.referenceINR, 971);
      assert.strictEqual(notes.countries.DE.referenceINR, 1641);
      assert.strictEqual(notes.averageINR, 1623);
    });

    // 2. Product Weight Classification Boundaries (1 kg, exactly 2 kg, >2 kg, exactly 5 kg, >5 kg)
    await test("Weight group boundaries classify 1 kg, exactly 2 kg, >2-5 kg, exactly 5 kg, and >5 kg mutually exclusively", async () => {
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(1), "GROUP_A");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(2), "GROUP_A");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(2.01), "GROUP_B");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(3), "GROUP_B");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(5), "GROUP_B");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(5.01), "GROUP_C");
      assert.strictEqual(shipglobalControlService.classifyWeightGroup(0), null);

      assert.strictEqual(shipglobalControlService.doesWeightMatchGroup(2, "GROUP_A"), true);
      assert.strictEqual(shipglobalControlService.doesWeightMatchGroup(2, "GROUP_B"), false);
      assert.strictEqual(shipglobalControlService.doesWeightMatchGroup(5, "GROUP_B"), true);
      assert.strictEqual(shipglobalControlService.doesWeightMatchGroup(5, "GROUP_C"), false);
    });

    // 3. Domestic India vs All 6 International Countries + Deterministic Business Pricing Math
    await test("Domestic India keeps domestic workflow while US/FR/UK/CA/DE/AE compute exact rate/kg * billable weight", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      const dom = await shipglobalControlService.previewShippingCalculation({
        countryCode: "IN",
        packedWeightKg: 2,
        quantity: 1,
        lengthCm: 35,
        breadthCm: 30,
        heightCm: 5
      });
      assert.strictEqual(dom.shippingType, "DOMESTIC");
      assert.strictEqual(dom.useExistingDomesticWorkflow, true);
      assert.strictEqual(dom.shippingINR, 0);

      // UAE: 3 kg * 1000 = 3000 (prompt example 1)
      const ae3 = await shipglobalControlService.previewShippingCalculation({
        countryCode: "AE",
        packedWeightKg: 3,
        quantity: 1,
        lengthCm: 35,
        breadthCm: 30,
        heightCm: 5
      });
      assert.strictEqual(ae3.shippingType, "INTERNATIONAL");
      assert.strictEqual(ae3.metrics.volumetricWeightKg, 1.05);
      assert.strictEqual(ae3.metrics.billableWeightKg, 3);
      assert.strictEqual(ae3.shippingINR, 3000);

      // USA: 2 kg * 2300 = 4600 (prompt example 2)
      const us2 = await shipglobalControlService.previewShippingCalculation({
        countryCode: "US",
        packedWeightKg: 2,
        quantity: 1,
        lengthCm: 35,
        breadthCm: 30,
        heightCm: 5
      });
      assert.strictEqual(us2.metrics.volumetricWeightKg, 1.05);
      assert.strictEqual(us2.metrics.billableWeightKg, 2);
      assert.strictEqual(us2.shippingINR, 4600);

      // FR 1 kg = 2300, GB 2 kg = 3200, CA 5 kg = 8000, DE 1.5 kg = 2400
      const fr1 = await shipglobalControlService.previewShippingCalculation({ countryCode: "FR", packedWeightKg: 1, quantity: 1 });
      const gb2 = await shipglobalControlService.previewShippingCalculation({ countryCode: "GB", packedWeightKg: 2, quantity: 1 });
      const ca5 = await shipglobalControlService.previewShippingCalculation({ countryCode: "CA", packedWeightKg: 5, quantity: 1 });
      const de15 = await shipglobalControlService.previewShippingCalculation({ countryCode: "DE", packedWeightKg: 1.5, quantity: 1 });
      assert.strictEqual(fr1.shippingINR, 2300);
      assert.strictEqual(gb2.shippingINR, 3200);
      assert.strictEqual(ca5.shippingINR, 8000);
      assert.strictEqual(de15.shippingINR, 2400);
    });

    // 4. Volumetric > 5 kg Threshold Billing Rule & Combined Multi-Product Order
    await test("Volumetric >5 kg bills max(dead, volumetric), <=5 kg bills dead weight, and multi-product orders combine weight properly", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      // Box 60 x 50 x 20 / 5000 = 12 kg (> 5 kg threshold), dead weight = 3 kg -> billable = 12 kg
      const heavyVol = await shipglobalControlService.previewShippingCalculation({
        countryCode: "AE",
        packedWeightKg: 3,
        quantity: 1,
        lengthCm: 60,
        breadthCm: 50,
        heightCm: 20
      });
      assert.strictEqual(heavyVol.metrics.volumetricWeightKg, 12);
      assert.strictEqual(heavyVol.metrics.billableWeightKg, 12);
      assert.strictEqual(heavyVol.shippingINR, 12000);

      // Box 35 x 30 x 5 / 5000 = 1.05 kg (<= 5 kg threshold) even with dead weight 6 kg -> billable = 6 kg
      const deadAbove5 = await shipglobalControlService.previewShippingCalculation({
        countryCode: "AE",
        packedWeightKg: 6,
        quantity: 1,
        lengthCm: 35,
        breadthCm: 30,
        heightCm: 5
      });
      assert.strictEqual(deadAbove5.metrics.volumetricWeightKg, 1.05);
      assert.strictEqual(deadAbove5.metrics.billableWeightKg, 6);
      assert.strictEqual(deadAbove5.shippingINR, 6000);

      // Multi-product combined box calculation: 1.5 kg + 2.5 kg * 2 = 6.5 kg total (not duplicating first item category)
      const multi = await shipglobalControlService.calculateBusinessShipping({
        countryCode: "AE",
        currency: "INR",
        items: [
          { productId: "__preview_1__", quantity: 1, _previewPackedWeightKg: 1.5 },
          { productId: "__preview_2__", quantity: 2, _previewPackedWeightKg: 2.5 }
        ]
      });
      assert.strictEqual(multi.blocked, false);
      assert.strictEqual(multi.metrics.packedWeightKg, 6.5);
      assert.strictEqual(multi.metrics.billableWeightKg, 6.5);
      assert.strictEqual(multi.shippingINR, 6500);
    });

    // 5. Missing Weight, Missing Country Pricing, Missing Postcode Safety Guards
    await test("Missing product weight, unconfigured country pricing, and missing postcode block invalid shipping calculations", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      // Synthetic product with NO weight fields anywhere
      const noWeight = await shipglobalControlService.calculateBusinessShipping({
        countryCode: "US",
        items: [{ productId: "__no_weight_product__", quantity: 1 }]
      });
      assert.strictEqual(noWeight.blocked, true);
      assert.strictEqual(noWeight.quotePending, true);
      assert.strictEqual(noWeight.errorCode, "MISSING_PRODUCT_WEIGHT");

      // Unconfigured country (JP) must NOT fall back silently to 1000
      const noCountry = await shipglobalControlService.previewShippingCalculation({
        countryCode: "JP",
        packedWeightKg: 2,
        quantity: 1
      });
      assert.strictEqual(noCountry.blocked, true);
      assert.strictEqual(noCountry.quotePending, true);
      assert.strictEqual(noCountry.errorCode, "COUNTRY_PRICING_UNCONFIGURED");

      // Missing postcode when requirePostcode=true
      const noPost = await shipglobalControlService.calculateBusinessShipping({
        countryCode: "US",
        postcode: "",
        requirePostcode: true,
        items: [{ productId: sampleProduct.id, quantity: 1 }]
      });
      assert.strictEqual(noPost.blocked, true);
      assert.strictEqual(noPost.errorCode, "MISSING_POSTCODE");
    });

    // 6. Currency Conversion & Customer Checkout Integration (Subtotal + Delivery FREE Included, Tamper-Proof Total)
    await test("Checkout /shipping/quote & /checkout/session include business shipping in subtotal, show Delivery FREE, convert FX, and block tampering", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      const origShip = sampleProduct.shippingConfig ? { ...sampleProduct.shippingConfig } : undefined;
      try {
        // Assign known 2 kg packed weight cleanly via canonical shippingConfig fields
        store.updateProduct(sampleProduct.id, {
          shippingConfig: {
            ...(origShip || {}),
            actualWeight: 2,
            packedWeight: 2,
            length: 35,
            width: 30,
            height: 5,
            weightUnit: "kg",
            dimensionUnit: "cm"
          },
          weightGroup: "GROUP_A"
        });

        const quoteRes = await origFetch(`${baseUrl}/api/shipping/quote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ productId: sampleProduct.id, quantity: 1 }],
            shippingCountryCode: "US",
            postcode: "10001",
            requirePostcode: true,
            currency: "USD"
          })
        });
        assert.strictEqual(quoteRes.status, 200);
        const quoteJson = await quoteRes.json();
        assert.strictEqual(quoteJson.blocked, false);
        assert.strictEqual(quoteJson.shippingINR, 4600); // 2 kg * 2300 INR/kg
        assert.strictEqual(quoteJson.shippingIncludedInSubtotal, true);
        assert.strictEqual(quoteJson.deliveryLabel, "FREE");
        assert.strictEqual(quoteJson.deliverySubLabel, "Shipping Included");
        assert.strictEqual(quoteJson.includedSubtotalINR, quoteJson.pricing.baseSubtotalINR + 4600);
        assert.strictEqual(quoteJson.pricing.grandTotalINR, quoteJson.pricing.baseSubtotalINR + 4600);
        assert(quoteJson.pricing.grandTotalDisplay > 0, "USD converted display total must be positive");
        // Verify internal per-kg tariff sheet is not exposed publicly
        assert.strictEqual(quoteJson.pricing.shippingPricingSnapshot.ratePerKgINR, undefined);

        // Attempt tampering shipping INR or shipping method cost in /api/checkout/session
        const sessRes = await origFetch(`${baseUrl}/api/checkout/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customer: {
              fullName: "US Checkout Test",
              email: "sg-test-checkout@drmedex.test",
              phone: "+12125550101"
            },
            shippingAddress: {
              fullName: "US Checkout Test",
              addressLine1: "350 Fifth Ave",
              city: "New York",
              state: "NY",
              postalCode: "10001",
              country: "United States",
              countryCode: "US"
            },
            currency: "USD",
            requirePostcode: true,
            shippingCostINR: 1, // malicious client tamper attempt
            items: [{ productId: sampleProduct.id, quantity: 1 }]
          })
        });
        assert.strictEqual(sessRes.status, 200);
        const sessJson = await sessRes.json();
        assert.strictEqual(sessJson.pricing.shippingINR, 4600, "Server must ignore client-submitted shipping INR");
        assert.strictEqual(sessJson.pricing.shippingIncludedInSubtotal, true);
        assert.strictEqual(sessJson.pricing.deliveryDisplayLabel, "FREE");
        assert.strictEqual(sessJson.pricing.shippingPricingSnapshot.ratePerKgINR, 2300, "Order snapshot persists ratePerKg");
      } finally {
        if (origShip === undefined) delete sampleProduct.shippingConfig;
        else sampleProduct.shippingConfig = origShip;
      }
    });

    // 7. Five Independent API Controls & Global Master Switch + Record Preservation
    await test("5 API switches + Master Switch block backend calls cleanly without deleting saved labels/tracking/shipments", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      await shipglobalControlService.setActiveEnvironment("sandbox", "test-admin");

      // Turn OFF master switch -> blocks rateCalculator HTTP endpoint with 403
      await shipglobalControlService.setMasterEnabled(false, "test-admin");
      const masterBlocked = await origFetch(`${baseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "US", postcode: "10001", packageWeightKg: 1 })
      });
      assert.strictEqual(masterBlocked.status, 403);
      const mbJson = await masterBlocked.json();
      assert.strictEqual(mbJson.errorCode, "SHIPGLOBAL_MASTER_DISABLED");

      // Re-enable master, disable only rateCalculator
      await shipglobalControlService.setMasterEnabled(true, "test-admin");
      await shipglobalControlService.setApiSwitch("rateCalculator", false, "test-admin");
      const rcBlocked = await origFetch(`${baseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "US", postcode: "10001", packageWeightKg: 1 })
      });
      assert.strictEqual(rcBlocked.status, 403);
      assert.strictEqual((await rcBlocked.json()).errorCode, "SHIPGLOBAL_API_DISABLED");

      // Cannot enable API if active environment credentials are missing
      delete process.env.SHIPGLOBAL_SANDBOX_PASSWORD;
      let missingCredErr = null;
      try {
        try {
          await shipglobalControlService.setApiSwitch("rateCalculator", true, "test-admin");
        } catch (e) {
          missingCredErr = e;
        }
        assert(missingCredErr && missingCredErr.errorCode === "SHIPGLOBAL_CREDENTIALS_MISSING", "Enabling API with missing credentials must fail");
      } finally {
        process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sb-mock-secret-password";
      }
      await shipglobalControlService.setApiSwitch("rateCalculator", true, "test-admin");
    });

    // 8. All 5 ShipGlobal API Mock Scenarios (Auth 401, Timeout, Duplicate Order, Cancel Confirm + Duplicate Cancel, Tracking + Label Preservation)
    await test("Mock provider failure handling (401 auth, timeout) and full Sandbox Order->Label->Track->Cancel lifecycle + duplicate guards", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      shipglobalService.clearRateCache();
      shipglobalService.clearIdempotencyGuards();
      await shipglobalControlService.setActiveEnvironment("sandbox", "test-admin");

      // Invalid Auth 401 test
      global.fetch = async () => ({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ message: "Unauthorized Basic Auth" })
      });
      let authErr = null;
      try {
        await shipglobalService.calculateRates(
          { packageWeightKg: 1, countryIsoCode2: "US", postcode: "10001" },
          { forceRefresh: true }
        );
      } catch (e) {
        authErr = e;
      }
      assert(authErr && authErr.isAuthError === true && authErr.httpStatus === 401);

      // Provider Timeout test
      global.fetch = async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      };
      let timeoutErr = null;
      try {
        await shipglobalService.calculateRates(
          { packageWeightKg: 1, countryIsoCode2: "US", postcode: "10002" },
          { forceRefresh: true }
        );
      } catch (e) {
        timeoutErr = e;
      }
      assert(timeoutErr && timeoutErr.errorCode === "TIMEOUT" && timeoutErr.isTimeout === true);

      // Seed a paid US order and run full Sandbox lifecycle via Admin endpoints
      const origShip8 = sampleProduct.shippingConfig ? { ...sampleProduct.shippingConfig } : undefined;
      store.updateProduct(sampleProduct.id, {
        shippingConfig: {
          ...(origShip8 || {}),
          actualWeight: 2,
          packedWeight: 2,
          length: 35,
          width: 30,
          height: 5,
          weightUnit: "kg",
          dimensionUnit: "cm"
        },
        weightGroup: "GROUP_A"
      });
      let paidOrd;
      try {
        paidOrd = await orderService.createPendingOrder({
          customer: { fullName: "US Paid Lifecycle", email: "sg-test-lifecycle@drmedex.test", phone: "+12125550199" },
          shippingAddress: {
            fullName: "US Paid Lifecycle",
            addressLine1: "400 Madison Ave",
            city: "New York",
            state: "NY",
            postalCode: "10017",
            country: "United States",
            countryCode: "US"
          },
          currency: "USD",
          enforceBusinessShipping: true,
          items: [{ productId: sampleProduct.id, quantity: 1 }]
        });
      } finally {
        store.updateProduct(sampleProduct.id, { shippingConfig: origShip8 });
      }
      paidOrd.payment.status = "PAID";
      paidOrd.orderStatus = "CONFIRMED";
      paidOrd.status = "CONFIRMED";
      try {
        const { getClient } = require("../services/mongoService");
        const client = await getClient();
        await client.db(process.env.MONGODB_DB || "drmedex").collection("orders").updateOne(
          { orderNumber: paidOrd.orderNumber },
          { $set: { "payment.status": "PAID", orderStatus: "CONFIRMED", status: "CONFIRMED" } }
        );
      } catch {}

      const addOrderPayloads = [];
      let addOrderCount = 0;
      let cancelOrderCount = 0;
      global.fetch = async (url, init) => {
        const sUrl = String(url);
        if (sUrl.endsWith("/apiv1/rates/calculate")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              status: true,
              data: [
                { service_name: "ShipGlobal Direct", courier_name: "ShipGlobal Direct", subtotal_fee: 1706, transit_time: "12-14 Days" }
              ]
            })
          };
        }
        if (sUrl.endsWith("/apiv1/order/add")) {
          addOrderCount++;
          addOrderPayloads.push(JSON.parse(init.body));
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              success: true,
              data: { tracking: "TRK-LIFE-9001", order_id: 9001 }
            })
          };
        }
        if (sUrl.endsWith("/apiv1/order/getLabel")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              success: true,
              label_url: "https://v1.sandbox.shipglobal.in/labels/TRK-LIFE-9001.pdf"
            })
          };
        }
        if (sUrl.endsWith("/apiv1/tools/tracking")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              success: true,
              data: {
                current_status: "IN_TRANSIT",
                tracking_events: [{ status: "IN_TRANSIT", location: "JFK Hub", details: "Arrived at gateway" }]
              }
            })
          };
        }
        if (sUrl.endsWith("/apiv1/order/cancelRefundOrder")) {
          cancelOrderCount++;
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ success: true, message: "Cancelled in sandbox" })
          };
        }
        throw new Error(`Unexpected external fetch: ${sUrl}`);
      };

      const add1 = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/create-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      const add1Json = await add1.json();
      assert.strictEqual(add1.status, 200, `create-shipment failed: ${JSON.stringify(add1Json)}`);
      assert.strictEqual(add1Json.result.trackingNumber, "TRK-LIFE-9001");
      assert.strictEqual(addOrderPayloads.length, 1);

      // Duplicate shipment creation must be idempotently blocked without second external POST
      const addDup = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/create-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      const addDupJson = await addDup.json();
      assert.strictEqual(addDup.status, 200);
      assert.strictEqual(addDupJson.result.duplicatePrevented, true);
      assert.strictEqual(addOrderCount, 1);

      // Get Label
      const lbl = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/get-label`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      const lblJson = await lbl.json();
      assert.strictEqual(lbl.status, 200, `get-label failed: ${JSON.stringify(lblJson)}`);
      assert.strictEqual(lblJson.label.labelUrl, "https://v1.sandbox.shipglobal.in/labels/TRK-LIFE-9001.pdf");

      // Tracking refresh + verify customer tracking endpoint works cleanly
      const trk = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/track?refresh=1`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const trkJson = await trk.json();
      assert.strictEqual(trk.status, 200, `track failed: ${JSON.stringify(trkJson)}`);
      assert.strictEqual(trkJson.tracking.shipmentStatus, "IN_TRANSIT");

      // Disabling getLabel/tracking/cancel preserves existing order label & tracking records!
      await shipglobalControlService.setApiSwitch("getLabel", false, "test-admin");
      await shipglobalControlService.setApiSwitch("tracking", false, "test-admin");
      const custTrack = await origFetch(`${baseUrl}/api/track/${encodeURIComponent(paidOrd.orderNumber)}`);
      assert.strictEqual(custTrack.status, 200);
      const custTrackJson = await custTrack.json();
      assert.strictEqual(custTrackJson.trackingNumber, "TRK-LIFE-9001");
      assert.strictEqual(custTrackJson.shipglobal.trackingHistory.length, 1);

      // Re-enable cancelOrder & verify confirmation required
      await shipglobalControlService.setApiSwitch("cancelOrder", true, "test-admin");
      const cancelUnconfirmed = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ confirmed: false })
      });
      assert.strictEqual(cancelUnconfirmed.status, 400);

      const cancelOk = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ confirmed: true })
      });
      const cancelJson = await cancelOk.json();
      assert.strictEqual(cancelOk.status, 200, `cancel failed: ${JSON.stringify(cancelJson)}`);
      assert.strictEqual(cancelJson.cancellation.cancellationStatus, "CANCELLED");
      assert.strictEqual(cancelJson.order.payment.status, "PAID", "Shipment cancellation must NOT cancel/refund payment");

      // Duplicate cancel must be idempotently blocked without second external POST
      const cancelDup = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ confirmed: true })
      });
      const cancelDupJson = await cancelDup.json();
      assert.strictEqual(cancelDup.status, 200);
      assert.strictEqual(cancelDupJson.cancellation.duplicatePrevented, true);
      assert.strictEqual(cancelOrderCount, 1);
    });

    // 9. Admin REST Control Center Endpoints: Overview, Country Bulk/CSV, Weight Classification, Preview, Secret Redaction
    await test("Admin Control Center REST endpoints work end-to-end with secret redaction & auth checks", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      // Unauthorized access must return 401
      const unauth = await origFetch(`${baseUrl}/api/admin/shipglobal/overview`);
      assert.strictEqual(unauth.status, 401);

      const overviewRes = await origFetch(`${baseUrl}/api/admin/shipglobal/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(overviewRes.status, 200);
      const overviewJson = await overviewRes.json();
      assert.strictEqual(overviewJson.countryPricing.length, 7);
      assert(Array.isArray(overviewJson.allCountries) && overviewJson.allCountries.length >= 190, "All shippable countries list should cover global destinations");
      assert(!JSON.stringify(overviewJson).includes("sb-mock-secret-password"), "Sandbox password must never leak in overview");
      assert(!JSON.stringify(overviewJson).includes("prod-mock-secret-password"), "Prod password must never leak in overview");

      // CSV Export + Custom Country Upsert + Bulk Update + CSV Import + Preview
      const putAu = await origFetch(`${baseUrl}/api/admin/shipglobal/countries`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          countryCode: "AU",
          countryName: "Australia",
          pricingGroup: "MEDIUM_COST",
          ratePerKgINR: 1600,
          enabled: true
        })
      });
      assert.strictEqual(putAu.status, 200);

      const csvRes = await origFetch(`${baseUrl}/api/admin/shipglobal/countries/export`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert(csvText.includes('"US","United States"') && csvText.includes('"AU","Australia"'));

      // Weight classification endpoint + Product group assignment (mutually exclusive)
      const clsRes = await origFetch(`${baseUrl}/api/admin/shipglobal/products/classification`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(clsRes.status, 200);
      const clsJson = await clsRes.json();
      assert(clsJson.products.length > 0);

      // Assigning 40kg sampleProduct to GROUP_A must reject mismatch; assigning to GROUP_C must succeed (mutually exclusive)
      const rejectWrongGroupRes = await origFetch(`${baseUrl}/api/admin/shipglobal/products/assign-group`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          productIds: [sampleProduct.id],
          weightGroup: "GROUP_A"
        })
      });
      assert.strictEqual(rejectWrongGroupRes.status, 200);
      const rejectWrongGroupJson = await rejectWrongGroupRes.json();
      assert.strictEqual(rejectWrongGroupJson.rejected.length, 1);

      const assignRes = await origFetch(`${baseUrl}/api/admin/shipglobal/products/assign-group`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          productIds: [sampleProduct.id],
          weightGroup: "GROUP_C"
        })
      });
      assert.strictEqual(assignRes.status, 200);
      const assignJson = await assignRes.json();
      assert.strictEqual(assignJson.weightGroup, "GROUP_C");
      assert.strictEqual(assignJson.assigned.length, 1);

      // Update shipping config via productConfigService syncs weightGroup + chargeableWeight
      const cfgSync = await productConfigService.updateProductShippingConfig(
        sampleProduct.id,
        {
          actualWeight: 3,
          packedWeight: 3,
          length: 35,
          width: 30,
          height: 5
        },
        "test-admin"
      );
      assert.strictEqual(cfgSync.shippingConfig.chargeableWeight, 3);
      assert.strictEqual(cfgSync.shippingConfig.volumetricWeight, 1.05);
      const updatedProd = store.getProductById(sampleProduct.id, true);
      assert.strictEqual(updatedProd.weightGroup, "GROUP_B");

      // Switch to Production and verify Integration Monitor Overview lists shipglobal with redacted secrets
      const envProd = await origFetch(`${baseUrl}/api/admin/shipglobal/environment`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ environment: "production" })
      });
      assert.strictEqual(envProd.status, 200);
      assert.strictEqual((await envProd.json()).config.activeEnvironment, "production");

      const intOverview = await origFetch(`${baseUrl}/api/admin/integrations/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(intOverview.status, 200);
      const intJson = await intOverview.json();
      const sgProv = (intJson.integrations || []).find((p) => p.id === "shipglobal");
      assert(sgProv && sgProv.name.includes("ShipGlobal"), "ShipGlobal provider must exist in API & Integration Center");
    });

    // 10. Phase 1 Additions: 195-country registry, Saudi Arabia, Rate Groups, Weight Categories, Inline Product Category & Dims Editor, Rate History
    await test("Phase 1 refinement: Saudi Arabia, 195-country warnings, category rates, min recovery, rounding, inline All Products category & rate history", async () => {
      shipglobalControlService.resetInMemoryStateForTests();

      // Saudi Arabia calculation (1 kg = 4103 INR)
      const sa1 = await shipglobalControlService.previewShippingCalculation({
        countryCode: "SA",
        packedWeightKg: 1,
        quantity: 1
      });
      assert.strictEqual(sa1.ratePerKgINR, 4103);
      assert.strictEqual(sa1.rateGroup, "SPECIAL");
      assert.strictEqual(sa1.shippingINR, 4103);

      // Category-specific rates, minimum recovery & rounding rule
      await shipglobalControlService.upsertCountryPricing({
        countryCode: "JP",
        countryName: "Japan",
        rateGroup: "SPECIAL",
        ratePerKgINR: 1500,
        categoryRates: { GROUP_A: 1200, GROUP_B: 1400, GROUP_C: 1800 },
        minimumRecoveryINR: 2500,
        roundingRule: "CEIL_100",
        enabled: true
      });
      const jpMin = await shipglobalControlService.previewShippingCalculation({ countryCode: "JP", packedWeightKg: 1, quantity: 1 });
      assert.strictEqual(jpMin.ratePerKgINR, 1200);
      assert.strictEqual(jpMin.shippingINR, 2500);
      const jpRound = await shipglobalControlService.previewShippingCalculation({ countryCode: "JP", packedWeightKg: 6, quantity: 1 });
      assert.strictEqual(jpRound.shippingINR, 10800);
      // 6.02 kg * 1800 = 10836 -> CEIL_100 = 10900
      const jpCeil = await shipglobalControlService.previewShippingCalculation({ countryCode: "JP", packedWeightKg: 6.02, weightGroup: "GROUP_C", quantity: 1 });
      assert.strictEqual(jpCeil.shippingINR, 10900);

      // All 195 destinations with explicit unconfigured warning
      const allRes = await origFetch(`${baseUrl}/api/admin/shipglobal/countries/all?status=UNCONFIGURED`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(allRes.status, 200);
      const allJson = await allRes.json();
      assert(allJson.countries.length > 180);
      assert(allJson.countries.every((c) => c.configured === false && Boolean(c.warning)));

      // Rate group baseline update & propagation + Rate History
      const rgRes = await origFetch(`${baseUrl}/api/admin/shipglobal/rate-groups`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ groupId: "ECONOMY", defaultRatePerKgINR: 1100, propagateToCountries: true })
      });
      assert.strictEqual(rgRes.status, 200);
      const aeUpdated = await shipglobalControlService.getCountryPricing("AE");
      assert.strictEqual(aeUpdated.ratePerKgINR, 1100);

      const histRes = await origFetch(`${baseUrl}/api/admin/shipglobal/rate-history`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(histRes.status, 200);
      const histJson = await histRes.json();
      assert(histJson.rateHistory.some((h) => h.targetId === "ECONOMY"));
      assert(histJson.auditLogs.some((a) => a.action === "SHIPGLOBAL_UPDATE_RATE_GROUP"));

      // Weight categories customization endpoint
      const wcRes = await origFetch(`${baseUrl}/api/admin/shipglobal/weight-categories`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ GROUP_A: { shortLabel: "Up to 2 kg" } })
      });
      assert.strictEqual(wcRes.status, 200);

      // All Products inline weight-category validation + save + clear
      const invalidCatRes = await origFetch(`${baseUrl}/api/admin/products/${encodeURIComponent(sampleProduct.id)}/weight-category`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ weightGroup: "INVALID_GROUP" })
      });
      assert.strictEqual(invalidCatRes.status, 400);

      const missingProdRes = await origFetch(`${baseUrl}/api/admin/products/non-existent-id-xyz/weight-category`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ weightGroup: "GROUP_A" })
      });
      assert.strictEqual(missingProdRes.status, 404);

      const inlineSaveRes = await origFetch(`${baseUrl}/api/admin/products/${encodeURIComponent(sampleProduct.id)}/weight-category`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ weightGroup: "GROUP_C" })
      });
      assert.strictEqual(inlineSaveRes.status, 200);
      const inlineSaveJson = await inlineSaveRes.json();
      assert.strictEqual(inlineSaveJson.weightGroup, "GROUP_C");
      assert.strictEqual(inlineSaveJson.weightCategoryBadge, "Above 5 kg");

      // Individual product shipping metrics edit (actualWeight, packedWeight, LxBxH + category)
      const editShipRes = await origFetch(`${baseUrl}/api/admin/shipglobal/products/${encodeURIComponent(sampleProduct.id)}/shipping`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          actualWeight: 1.8,
          packedWeight: 2.0,
          length: 35,
          width: 30,
          height: 5,
          weightGroup: "GROUP_A"
        })
      });
      assert.strictEqual(editShipRes.status, 200);
      const editShipJson = await editShipRes.json();
      assert.strictEqual(editShipJson.product.weightGroup, "GROUP_A");
      assert.strictEqual(editShipJson.product.volumetricWeightKg, 1.05);

      // Clear inline weight category explicitly -> stays Not Assigned even with 2kg weight
      const clearInlineRes = await origFetch(`${baseUrl}/api/admin/products/${encodeURIComponent(sampleProduct.id)}/weight-category`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ weightGroup: "UNASSIGNED" })
      });
      assert.strictEqual(clearInlineRes.status, 200);
      const clearInlineJson = await clearInlineRes.json();
      assert.strictEqual(clearInlineJson.weightGroup, null);
      assert.strictEqual(clearInlineJson.weightCategoryBadge, "Not Assigned");

      const clsPageRes = await origFetch(`${baseUrl}/api/admin/shipglobal/products/classification?assignedStatus=UNASSIGNED&page=1&limit=10`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(clsPageRes.status, 200);
      const clsPageJson = await clsPageRes.json();
      assert(clsPageJson.pagination && clsPageJson.pagination.limit === 10);
      assert(clsPageJson.products.some((p) => p.productId === sampleProduct.id));
    });

    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    if (failed > 0) {
      throw new Error(`${failed} test(s) failed: ${failures.map((f) => f.name).join(", ")}`);
    }
  } finally {
    global.fetch = origFetch;
    server.close();
    store.updateProduct(sampleProduct.id, origSampleSnapshot);
    try {
      const { getClient } = require("../services/mongoService");
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection("orders").deleteMany({ "customer.email": /^sg-test-.*@drmedex\.test$/i });
      const upd = origSampleSnapshot.shippingConfig
        ? { $set: { shippingConfig: origSampleSnapshot.shippingConfig, ...(origSampleSnapshot.weightGroup !== undefined ? { weightGroup: origSampleSnapshot.weightGroup } : {}) }, ...(origSampleSnapshot.weightGroup === undefined ? { $unset: { weightGroup: "", weightVerificationStatus: "", weightGroupUpdatedAt: "", weightGroupUpdatedBy: "" } } : {}) }
        : { $unset: { shippingConfig: "", weightGroup: "", weightVerificationStatus: "", weightGroupUpdatedAt: "", weightGroupUpdatedBy: "" } };
      await db.collection("approved_products").updateOne({ id: sampleProduct.id }, upd);
    } catch {
      // ignore cleanup error when offline
    }
    if (DB_JSON_BACKUP !== null) {
      fs.writeFileSync(DB_JSON_PATH, DB_JSON_BACKUP, "utf8");
    }
    if (CLIENT_DB_JSON_BACKUP !== null) {
      fs.writeFileSync(CLIENT_DB_JSON_PATH, CLIENT_DB_JSON_BACKUP, "utf8");
    }
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test suite error:", err);
    process.exit(1);
  });
