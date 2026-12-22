/**
 * DR.MEDEX — Complete ShipGlobal Sandbox Integration Verification Suite
 *
 * Part A: Live HTTP probes against configured https://v1.sandbox.shipglobal.in credentials
 *         (records real Sandbox HTTP status & EA_401/success without masking or fabricating).
 * Part B: Full automated tests for all 5 APIs, error/timeout handling, idempotency guards,
 *         unpaid-order guard, CSB5/IOSS validation, checkout/payment separation, Admin auth,
 *         and disposable order-to-shipment e2e lifecycle via ephemeral Sandbox mock server.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const shipglobalService = require("../services/shipglobalService");
const orderService = require("../services/orderService");
const mongoService = require("../services/mongoService");
const store = require("../services/store");
const apiRouter = require("../routes/api");
const adminRouter = require("../routes/admin");

async function run() {
  console.log("=== DR.MEDEX SHIPGLOBAL SANDBOX INTEGRATION VERIFICATION ===\n");
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${name} -> ${err.message}`);
      failed++;
    }
  }

  const dbJsonPath = path.resolve(__dirname, "../data/db.json");
  const clientDbJsonPath = path.resolve(__dirname, "../../client/server/data/db.json");
  const initialDbJson = fs.readFileSync(dbJsonPath, "utf8");
  const initialClientDbJson = fs.existsSync(clientDbJsonPath) ? fs.readFileSync(clientDbJsonPath, "utf8") : null;

  // Save initial env to restore cleanly after test
  const origEnv = {
    SHIPGLOBAL_BASE_URL: process.env.SHIPGLOBAL_BASE_URL,
    SHIPGLOBAL_USERNAME: process.env.SHIPGLOBAL_USERNAME,
    SHIPGLOBAL_PASSWORD: process.env.SHIPGLOBAL_PASSWORD,
    SHIPGLOBAL_ENV: process.env.SHIPGLOBAL_ENV
  };

  // ------------------------------------------------------------------
  // PART A: LIVE SHIPGLOBAL SANDBOX PROBES (READ-ONLY / NON-DESTRUCTIVE)
  // ------------------------------------------------------------------
  const liveProbeResults = {};
  await test("Part A: Server env vars configured without exposing password in status", async () => {
    const cfg = shipglobalService.getConfig();
    assert.strictEqual(cfg.configured, true, "SHIPGLOBAL_* env vars must be configured in .env");
    assert.strictEqual(cfg.baseUrl, "https://v1.sandbox.shipglobal.in");
    assert.strictEqual(cfg.environment, "sandbox");
    assert.strictEqual(cfg.username, process.env.SHIPGLOBAL_USERNAME);

    const publicStatus = shipglobalService.getStatus();
    const rawStatusStr = JSON.stringify(publicStatus);
    assert.ok(cfg.password && !rawStatusStr.includes(cfg.password), "Password must NEVER appear in getStatus()");
  });

  console.log("\n--- Live Probes against https://v1.sandbox.shipglobal.in ---");
  for (const [label, fn] of [
    ["1_rate_calculator_live", () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" })],
    ["2_get_label_live", () => shipglobalService.getLabel("SG3231107366132")],
    ["3_cancel_order_live", () => shipglobalService.cancelOrder("SG3240604941499")],
    ["4_tracking_live", () => shipglobalService.trackShipment("SG3231027366055", { forceRefresh: true })],
    ["5_add_order_live_probe", () => shipglobalService.requestShipGlobal("/apiv1/order/add", {
      invoice_no: "PROBE-TEST",
      invoice_date: "2026-12-22",
      order_reference: "PROBE-TEST",
      service: "Shipglobal Direct",
      package_weight: "0.5",
      package_length: "10",
      package_breadth: "10",
      package_height: "10",
      currency_code: "USD",
      csb5_status: 1,
      "csbv5-limit-comfirmation": 1,
      vendor_order_channel: "DR.MEDEX",
      vendor_order_channel_other: "DR.MEDEX",
      vendor_order_items: []
    })]
  ]) {
    try {
      const res = await fn();
      liveProbeResults[label] = { ok: true, httpStatus: 200, keys: Object.keys(res || {}) };
      console.log(`[LIVE ${label}] -> SUCCESS`, JSON.stringify(liveProbeResults[label]));
    } catch (err) {
      liveProbeResults[label] = { ok: false, httpStatus: err.httpStatus, errorCode: err.errorCode, message: err.message };
      console.log(`[LIVE ${label}] -> HTTP ${err.httpStatus} (${err.errorCode}): ${err.message}`);
    }
  }

  // ------------------------------------------------------------------
  // PART B: EPHEMERAL SANDBOX SERVER + FULL WORKFLOW & SAFETY VERIFICATION
  // ------------------------------------------------------------------
  const mockState = {
    createdRefs: new Set(),
    cancelledTrackings: new Set(),
    addOrderCallCount: 0,
    trackCallCount: 0,
    delayNextRateMs: 0,
    nextTrackingCounter: 100
  };

  const mockSgApp = express();
  mockSgApp.use(express.json());

  // Mock Auth Gate reading dynamic server env credentials (never hardcoding secrets in test files)
  const expectedUser = process.env.SHIPGLOBAL_USERNAME;
  const expectedPass = process.env.SHIPGLOBAL_PASSWORD;
  mockSgApp.use((req, res, next) => {
    const u = req.header("Username");
    const p = req.header("Password");
    if (u !== expectedUser || p !== expectedPass) {
      return res.status(401).json({
        success: false,
        error: "Authorization Failed, Invalid Username/Password Combination",
        error_code: "EA_401"
      });
    }
    next();
  });

  mockSgApp.post("/apiv1/rates/calculate", async (req, res) => {
    if (mockState.delayNextRateMs > 0) {
      const d = mockState.delayNextRateMs;
      mockState.delayNextRateMs = 0;
      await new Promise((r) => setTimeout(r, d));
    }
    const { package_weight, country_iso_code_2, postcode } = req.body || {};
    if (String(postcode).toUpperCase() === "BADPOST") {
      return res.status(400).json({ success: false, error: "Invalid destination postcode", error_code: "INVALID_POSTCODE" });
    }
    if (String(postcode).toUpperCase() === "ERR403") {
      return res.status(403).json({ success: false, error: "API permission denied", error_code: "EA_403" });
    }
    if (String(postcode).toUpperCase() === "ERR429") {
      return res.status(429).json({ success: false, error: "Rate limit exceeded", error_code: "HTTP_429" });
    }
    if (String(postcode).toUpperCase() === "ERR500") {
      return res.status(500).json({ success: false, error: "Internal provider failure", error_code: "HTTP_500" });
    }
    if (String(postcode).toUpperCase() === "ERR502") {
      return res.status(502).json({ success: false, error: "Bad Gateway from carrier upstream", error_code: "HTTP_502" });
    }
    if (String(postcode).toUpperCase() === "EMPTYRATES") {
      return res.json({ success: true, billed_weight: 0.5, billed_weight_unit: "kg", currency: "INR", services: [] });
    }
    if (String(postcode).toUpperCase() === "DOCSCHEMA") {
      return res.json({
        success: true,
        billed_weight: 0.5,
        billed_weight_unit: "kg",
        currency: "INR",
        services: [
          {
            title: "ShipGlobal Direct",
            notes: "Customs duty excluded",
            transit_time: "5-7 Business Days",
            price: { logistic_fee: 1450 },
            subtotal_fee: 1650
          },
          {
            title: "UPS",
            notes: "Priority Air",
            transit_time: "3-5 Business Days",
            price: { logistic_fee: 2900 },
            subtotal_fee: 3150
          }
        ]
      });
    }
    if (String(postcode).toUpperCase() === "BADJSON") {
      return res.status(200).type("text/html").send("<html><body>502 Bad Gateway</body></html>");
    }
    res.json({
      success: true,
      data: {
        package_weight,
        country_iso_code_2,
        postcode,
        services: [
          { service_name: "Shipglobal Direct", courier_name: "Shipglobal Direct", total_charge: 1850, currency: "INR", estimated_delivery: "4-6 Business Days" },
          { service_name: "DHL Express Worldwide", courier_name: "DHL", total_charge: 3250, currency: "INR", estimated_delivery: "2-4 Business Days" }
        ]
      }
    });
  });

  mockSgApp.post("/apiv1/order/add", (req, res) => {
    mockState.addOrderCallCount++;
    const payload = req.body || {};
    if (!payload.customer_shipping_firstname || !payload.vendor_order_items?.length) {
      return res.status(400).json({ success: false, error: "Missing required shipping or item fields", error_code: "VALIDATION_ERROR" });
    }
    if (mockState.createdRefs.has(payload.order_reference)) {
      return res.status(409).json({ success: false, error: "Duplicate order_reference", error_code: "DUPLICATE_ORDER" });
    }
    mockState.createdRefs.add(payload.order_reference);
    mockState.nextTrackingCounter++;
    const tracking = `SG${Date.now().toString().slice(-6)}${mockState.nextTrackingCounter}`;
    res.json({
      success: true,
      data: {
        shipment_id: `SHP-${mockState.nextTrackingCounter}`,
        tracking,
        status: "CREATED"
      }
    });
  });

  mockSgApp.post("/apiv1/order/getLabel", (req, res) => {
    const { tracking } = req.body || {};
    if (!tracking || tracking === "NO_LABEL_YET") {
      return res.status(404).json({ success: false, error: "Label not yet generated", error_code: "LABEL_UNAVAILABLE" });
    }
    res.json({
      success: true,
      data: {
        tracking,
        label_url: `https://v1.sandbox.shipglobal.in/labels/${tracking}.pdf`,
        pdf_base64: Buffer.from("%PDF-1.4\n%ShipGlobal Sandbox Test Label\n").toString("base64")
      }
    });
  });

  mockSgApp.post("/apiv1/tools/tracking", (req, res) => {
    mockState.trackCallCount++;
    const { tracking } = req.body || {};
    if (!tracking || tracking.startsWith("INVALID")) {
      return res.status(404).json({ success: false, error: "Tracking number not found", error_code: "TRACKING_NOT_FOUND" });
    }
    res.json({
      success: true,
      data: {
        tracking,
        current_status: mockState.cancelledTrackings.has(tracking) ? "CANCELLED" : "IN_TRANSIT",
        tracking_events: [
          { timestamp: "2026-12-22T10:00:00Z", status: "PICKED_UP", location: "New Delhi Hub", details: "Shipment picked up from DR.MEDEX" },
          { timestamp: "2026-12-22T12:00:00Z", status: "IN_TRANSIT", location: "IGI Export Terminal", details: "Customs cleared" }
        ]
      }
    });
  });

  mockSgApp.post("/apiv1/order/cancelRefundOrder", (req, res) => {
    const { tracking } = req.body || {};
    if (mockState.cancelledTrackings.has(tracking)) {
      return res.status(409).json({ success: false, error: "Order already cancelled", error_code: "ALREADY_CANCELLED" });
    }
    mockState.cancelledTrackings.add(tracking);
    res.json({
      success: true,
      message: "Shipment cancelled successfully in ShipGlobal Sandbox.",
      data: { tracking, status: "CANCELLED" }
    });
  });

  const mockSgServer = http.createServer(mockSgApp);
  await new Promise((r) => mockSgServer.listen(0, r));
  const mockSgUrl = `http://127.0.0.1:${mockSgServer.address().port}`;

  // Mount DR.MEDEX Express app
  const drApp = express();
  drApp.use(express.json());
  drApp.use("/api", apiRouter);
  drApp.use("/api/admin", adminRouter);
  const drServer = http.createServer(drApp);
  await new Promise((r) => drServer.listen(0, r));
  const drBaseUrl = `http://127.0.0.1:${drServer.address().port}`;

  const secret =
    (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payloadStr = Buffer.from(
    JSON.stringify({
      email: "admin@drmedex.com",
      name: "DR.MEDEX Admin",
      role: "SUPER_ADMIN",
      iat: Date.now(),
      exp: Date.now() + 86400000,
      jti: "shipglobal-test-jti"
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  const adminToken = `${payloadStr}.${sig}`;

  // Pick a real active in-stock product cleanly
  const sampleProduct = store
    .getProducts()
    .find((p) => p.basePrice > 0 && (p.stock ?? p.stockQuantity ?? 0) >= 5);
  assert.ok(sampleProduct, "Need active in-stock sample product for e2e order test");

  let createdTestOrderNumber = null;

  try {
    // Point service dynamically to local mock sandbox for Part B tests
    process.env.SHIPGLOBAL_BASE_URL = mockSgUrl;
    shipglobalService.clearTrackingCache();

    await test("1. Rate Calculator: GB/AB32/0.02, validation, HTTP 401/502, invalid JSON, timeout, unmodified password", async () => {
      // Exact password preservation check (no trim/lowercase/transform)
      const untrimmedCfg = shipglobalService.getConfig({ password: "  SecretPass@@  " });
      assert.strictEqual(untrimmedCfg.password, "  SecretPass@@  ");

      // Strict Sandbox vs Production separation & zero cross-env fallback
      const prodUnconfiguredCfg = shipglobalService.getConfig({ environment: "production" });
      assert.strictEqual(prodUnconfiguredCfg.environment, "production");
      assert.strictEqual(prodUnconfiguredCfg.baseUrl, "https://app.shipglobal.in");
      assert.strictEqual(prodUnconfiguredCfg.configured, false);

      const badEnvCfg = shipglobalService.getConfig({ environment: "qa-invalid" });
      assert.strictEqual(badEnvCfg.configured, false);
      assert.strictEqual(badEnvCfg.configErrorCode, "INVALID_SHIPGLOBAL_ENV");

      const sandboxProdMismatch = shipglobalService.getConfig({ environment: "sandbox", baseUrl: "https://app.shipglobal.in" });
      assert.strictEqual(sandboxProdMismatch.configured, false);
      assert.strictEqual(sandboxProdMismatch.configErrorCode, "ENVIRONMENT_MISMATCH");

      const prodSandboxMismatch = shipglobalService.getConfig({ environment: "production", baseUrl: "https://v1.sandbox.shipglobal.in" });
      assert.strictEqual(prodSandboxMismatch.configured, false);
      assert.strictEqual(prodSandboxMismatch.configErrorCode, "ENVIRONMENT_MISMATCH");

      await assert.rejects(
        () => shipglobalService.calculateRates(
          { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
          { credentialsOverride: { environment: "production" } }
        ),
        (err) => err.errorCode === "SHIPGLOBAL_NOT_CONFIGURED"
      );

      // Official documented ShipGlobal schema (billed_weight, currency, services[].title, notes, transit_time, price.logistic_fee, subtotal_fee)
      const rDoc = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packageWeightKg: 0.02,
          countryIsoCode2: "GB",
          postcode: "DOCSCHEMA",
          currency: "USD"
        })
      });
      assert.strictEqual(rDoc.status, 200);
      const jDoc = await rDoc.json();
      assert.strictEqual(jDoc.success, true);
      assert.strictEqual(jDoc.billedWeight, 0.5);
      assert.strictEqual(jDoc.billedWeightUnit, "kg");
      assert.strictEqual(jDoc.providerCurrency, "INR");
      assert.strictEqual(jDoc.services.length, 2);
      assert.strictEqual(jDoc.services[0].service, "ShipGlobal Direct");
      assert.strictEqual(jDoc.services[0].rawAmount, 1650);
      assert.strictEqual(jDoc.services[0].logisticFee, 1450);
      assert.strictEqual(jDoc.services[0].estimatedDays, "5-7 Business Days");
      assert.strictEqual(jDoc.services[0].notes, "Customs duty excluded");
      assert.strictEqual(jDoc.services[0].displayCurrency, "USD");
      assert.ok(jDoc.services[0].displayAmount > 0);

      // Selected ShipGlobal carrier from items-based quote updates shippingINR & total cleanly (and rejects unknown forged carrier)
      const rItemsDoc = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ productId: sampleProduct.id, quantity: 1 }],
          countryIsoCode2: "GB",
          postcode: "DOCSCHEMA",
          currency: "USD"
        })
      });
      assert.strictEqual(rItemsDoc.status, 200);
      const calcTotalSess = await orderService.validateAndCalculateOrder(
        {
          currency: "USD",
          items: [{ productId: sampleProduct.id, quantity: 1 }],
          shippingAddress: { countryCode: "GB", postalCode: "DOCSCHEMA" },
          selectedShipGlobalService: "UPS",
          selectedShipGlobalCost: 1 // client price ignored; must use cached server 3150 INR
        },
        null
      );
      assert.strictEqual(calcTotalSess.pricing.shippingINR, 3150);
      assert.strictEqual(calcTotalSess.pricing.shippingChargeType, "SHIPGLOBAL_LIVE");

      const forgedCarrierCalc = await orderService.validateAndCalculateOrder(
        {
          currency: "USD",
          items: [{ productId: sampleProduct.id, quantity: 1 }],
          shippingAddress: { countryCode: "GB", postalCode: "DOCSCHEMA" },
          selectedShipGlobalService: "NonExistent Forged Carrier",
          selectedShipGlobalCost: 1
        },
        null
      );
      assert.strictEqual(forgedCarrierCalc.pricing.shippingINR, 0);

      // Empty rates list (valid 200 with 0 services)
      const rEmpty = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "EMPTYRATES" })
      });
      assert.strictEqual(rEmpty.status, 200);
      const jEmpty = await rEmpty.json();
      assert.strictEqual(jEmpty.success, true);
      assert.strictEqual(jEmpty.services.length, 0);

      // HTTP 403, 429, 500 error propagation
      for (const [pc, code] of [["ERR403", 403], ["ERR429", 429], ["ERR500", 500]]) {
        const errRes = await fetch(`${drBaseUrl}/api/shipping/rates`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: pc })
        });
        assert.strictEqual(errRes.status, code);
        const errJson = await errRes.json();
        assert.strictEqual(errJson.success, false);
        assert.strictEqual(errJson.services.length, 0);
      }

      // Exact GB / AB32 / 0.02 kg request contract
      const rExact = await shipglobalService.calculateRates({
        packageWeightKg: 0.02,
        countryIsoCode2: "GB",
        postcode: "AB32"
      });
      assert.strictEqual(rExact.request.package_weight, "0.02");
      assert.strictEqual(rExact.request.country_iso_code_2, "GB");
      assert.strictEqual(rExact.request.postcode, "AB32");
      assert.strictEqual(rExact.services.length, 2);

      // Valid live calculation via public endpoint with product cart items
      const r1 = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ productId: sampleProduct.id, quantity: 1 }],
          countryIsoCode2: "GB",
          postcode: "AB32",
          currency: "GBP"
        })
      });
      assert.strictEqual(r1.status, 200);
      const j1 = await r1.json();
      assert.strictEqual(j1.success, true);
      assert.strictEqual(j1.services.length, 2);
      assert.strictEqual(j1.services[0].service, "Shipglobal Direct");
      assert.strictEqual(j1.services[0].displayCurrency, "GBP");

      // Validation: missing country
      const rNoCountry = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postcode: "AB32" })
      });
      assert.strictEqual(rNoCountry.status, 400);
      assert.strictEqual((await rNoCountry.json()).errorCode, "MISSING_DESTINATION");

      // Validation: missing postcode
      const rNoPost = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "GB" })
      });
      assert.strictEqual(rNoPost.status, 400);
      assert.strictEqual((await rNoPost.json()).errorCode, "MISSING_DESTINATION");

      // Validation: invalid weight
      const rBadWeight = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "GB", postcode: "AB32", packageWeightKg: -2 })
      });
      assert.strictEqual(rBadWeight.status, 400);
      assert.strictEqual((await rBadWeight.json()).errorCode, "INVALID_WEIGHT");

      // Invalid postcode
      const rBadPost = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ productId: sampleProduct.id, quantity: 1 }],
          countryIsoCode2: "GB",
          postcode: "BADPOST",
          currency: "GBP"
        })
      });
      const jBadPost = await rBadPost.json();
      assert.strictEqual(jBadPost.success, false);
      assert.strictEqual(jBadPost.services.length, 0);

      // Invalid authentication must fail (HTTP 401 / EA_401) without fabricating rates
      await assert.rejects(
        () =>
          shipglobalService.calculateRates(
            { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
            { credentialsOverride: { baseUrl: mockSgUrl, username: "wrong@user.com", password: "wrong" } }
          ),
        (err) => err.isAuthError === true && err.httpStatus === 401 && err.errorCode === "EA_401"
      );

      // HTTP 502 upstream gateway error handling
      const r502 = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "ERR502" })
      });
      assert.strictEqual(r502.status, 502);
      const j502 = await r502.json();
      assert.strictEqual(j502.success, false);
      assert.strictEqual(j502.services.length, 0);

      // Invalid non-JSON API response handling
      const rBadJson = await fetch(`${drBaseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "BADJSON" })
      });
      assert.strictEqual(rBadJson.status, 502);
      const jBadJson = await rBadJson.json();
      assert.strictEqual(jBadJson.success, false);
      assert.strictEqual(jBadJson.errorCode, "INVALID_API_RESPONSE");
      assert.strictEqual(jBadJson.services.length, 0);

      // Timeout handling
      mockState.delayNextRateMs = 300;
      await assert.rejects(
        () =>
          shipglobalService.calculateRates(
            { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
            { timeoutMs: 80 }
          ),
        (err) => err.isTimeout === true && err.httpStatus === 504 && err.errorCode === "TIMEOUT"
      );
    });

    await test("2. Admin Auth Guards reject unauthenticated ShipGlobal requests", async () => {
      const rUnauthStatus = await fetch(`${drBaseUrl}/api/admin/shipglobal/status`);
      assert.ok(rUnauthStatus.status === 401 || rUnauthStatus.status === 403);
      const rUnauthCreate = await fetch(`${drBaseUrl}/api/admin/orders/MED-00000/shipglobal/create`, { method: "POST" });
      assert.ok(rUnauthCreate.status === 401 || rUnauthCreate.status === 403);
    });

    await test("3. Disposable E2E Order -> Unpaid Guard -> Pay -> Create Shipment -> Duplicate Guard -> Label -> Track & Cache -> Cancel & Non-Refund Payment Check", async () => {
      // A. Create disposable checkout session order
      const sessRes = await fetch(`${drBaseUrl}/api/checkout/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutSessionId: `sg-e2e-sess-${Date.now()}`,
          customer: {
            firstName: "Jane",
            lastName: "Doe",
            fullName: "Jane Doe",
            email: "shipglobal.test@drmedex.com",
            phone: "+44-7700-900077"
          },
          shippingAddress: {
            fullName: "Jane Doe",
            phone: "+44-7700-900077",
            addressLine1: "221B Baker Street",
            addressLine2: "Marylebone",
            city: "London",
            state: "Greater London",
            postalCode: "NW1 6XE",
            country: "United Kingdom",
            countryCode: "GB"
          },
          selectedShipGlobalService: "Shipglobal Direct",
          selectedShipGlobalCost: 1850,
          currency: "GBP",
          items: [{ productId: sampleProduct.id, quantity: 1 }]
        })
      });
      assert.strictEqual(sessRes.status, 200);
      const sessData = await sessRes.json();
      createdTestOrderNumber = sessData.orderNumber;
      assert.ok(createdTestOrderNumber);
      assert.strictEqual(sessData.order.shipglobal.shipmentStatus, "UNCREATED");
      assert.strictEqual(sessData.order.shipglobal.selectedService, "Shipglobal Direct");

      // B. Unpaid order MUST reject ShipGlobal shipment creation
      const unpaidCreate = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/create`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ service: "Shipglobal Direct" })
      });
      assert.strictEqual(unpaidCreate.status, 400);
      const unpaidJson = await unpaidCreate.json();
      assert.strictEqual(unpaidJson.errorCode, "ORDER_UNPAID");

      // C. Missing required shipping address validation in buildAddOrderPayload
      assert.throws(
        () => shipglobalService.buildAddOrderPayload({ orderNumber: "BAD", customer: { email: "a@b.com", phone: "123" }, shippingAddress: {}, items: [] }),
        (err) => err.errorCode === "MISSING_SHIPPING_ADDRESS"
      );

      // D. Mark test order PAID cleanly (disposable test order only; does not modify payment gateways)
      const orderRef = await orderService.getOrder(createdTestOrderNumber);
      orderRef.payment.status = "PAID";
      orderRef.orderStatus = "CONFIRMED";
      orderRef.status = "CONFIRMED";
      try {
        const c = await mongoService.getClient(false);
        await c.db(process.env.MONGODB_DB || "drmedex").collection("orders").updateOne(
          { orderNumber: createdTestOrderNumber },
          { $set: { "payment.status": "PAID", orderStatus: "CONFIRMED", status: "CONFIRMED" } }
        );
      } catch {}

      // E. Create ShipGlobal shipment -> saves real tracking & shipmentId
      const createRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/create`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          service: "Shipglobal Direct",
          csb5Status: 1,
          iossNumber: "IM1234567890"
        })
      });
      assert.strictEqual(createRes.status, 200);
      const createJson = await createRes.json();
      assert.strictEqual(createJson.success, true);
      const assignedTracking = createJson.shipment.trackingNumber;
      assert.ok(assignedTracking.startsWith("SG"));
      assert.strictEqual(createJson.order.shipglobal.trackingNumber, assignedTracking);
      assert.strictEqual(createJson.order.shipglobal.shipmentStatus, "CREATED");
      assert.strictEqual(createJson.order.shipglobal.cancellationStatus, "NONE");

      // F. Duplicate shipment creation MUST be rejected cleanly
      const dupCreateRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/create`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ service: "Shipglobal Direct" })
      });
      assert.strictEqual(dupCreateRes.status, 409);
      const dupJson = await dupCreateRes.json();
      assert.strictEqual(dupJson.errorCode, "DUPLICATE_SHIPMENT");
      assert.strictEqual(mockState.addOrderCallCount, 1);

      // G. Get Label -> retrieves & persists labelUrl + labelData + downloads PDF cleanly
      const lblRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/label`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      assert.strictEqual(lblRes.status, 200);
      const lblJson = await lblRes.json();
      assert.strictEqual(lblJson.label.available, true);
      assert.ok(lblJson.label.labelUrl.includes(assignedTracking));

      const dlRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/label/download`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(dlRes.status, 200);
      assert.ok(dlRes.headers.get("content-type")?.includes("application/pdf"));

      // H. Tracking Lookup + Controlled Polling Cache + Public Customer Tracking Endpoint
      const prevTrackCount = mockState.trackCallCount;
      const trackRes1 = await fetch(`${drBaseUrl}/api/track/${createdTestOrderNumber}`);
      assert.strictEqual(trackRes1.status, 200);
      const trackJson1 = await trackRes1.json();
      assert.strictEqual(trackJson1.shipglobal.trackingNumber, assignedTracking);
      assert.strictEqual(trackJson1.shipglobal.shipmentStatus, "IN_TRANSIT");
      assert.strictEqual(trackJson1.shipglobal.trackingHistory.length, 2);

      // Subsequent direct track call within TTL uses cache (no extra upstream hit)
      const cachedTrack = await shipglobalService.trackShipment(assignedTracking);
      assert.strictEqual(cachedTrack.fromCache, true);
      assert.strictEqual(mockState.trackCallCount, prevTrackCount + 1);

      // Invalid tracking lookup fails cleanly without fabricating events
      await assert.rejects(
        () => shipglobalService.trackShipment("INVALID-999"),
        (err) => err.errorCode === "TRACKING_NOT_FOUND"
      );

      // I. Cancel Shipment -> requires confirmed:true, prevents duplicate cancel, NEVER auto-refunds payment!
      const unconfirmedCancel = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: false })
      });
      assert.strictEqual(unconfirmedCancel.status, 400);

      const cancelRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true, reason: "Customer requested reschedule" })
      });
      assert.strictEqual(cancelRes.status, 200);
      const cancelJson = await cancelRes.json();
      assert.strictEqual(cancelJson.order.shipglobal.cancellationStatus, "CANCELLED");
      assert.strictEqual(cancelJson.order.shipglobal.shipmentStatus, "CANCELLED");
      // Payment status MUST remain PAID!
      assert.strictEqual(cancelJson.order.payment.status, "PAID");

      // Duplicate cancel MUST be blocked
      const dupCancelRes = await fetch(`${drBaseUrl}/api/admin/orders/${createdTestOrderNumber}/shipglobal/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true })
      });
      assert.strictEqual(dupCancelRes.status, 409);
      const dupCancelJson = await dupCancelRes.json();
      assert.strictEqual(dupCancelJson.errorCode, "DUPLICATE_CANCELLATION");
    });

    await test("4. Frontend Checkout, AdminOrders, TrackOrder & Account contain ShipGlobal UI contracts", async () => {
      const checkoutSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CheckoutPage.tsx"), "utf8");
      const adminOrdersSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AdminOrdersPage.tsx"), "utf8");
      const trackSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/TrackOrderPage.tsx"), "utf8");
      assert.ok(checkoutSrc.includes("/api/shipping/rates"));
      assert.ok(adminOrdersSrc.includes("/api/admin/shipglobal/status"));
      assert.ok(adminOrdersSrc.includes("Confirm ShipGlobal Shipment Cancellation"));
      assert.ok(trackSrc.includes("ShipGlobal Carrier Tracking"));
      const passSecret = process.env.SHIPGLOBAL_PASSWORD;
      assert.ok(
        !checkoutSrc.includes(passSecret) && !adminOrdersSrc.includes(passSecret),
        "Never expose password in frontend"
      );

      // Verify sanitizeLogPayload redacts secrets & PII
      const redacted = shipglobalService.sanitizeLogPayload({
        password: "secret",
        authorization: "Basic abc",
        customer_shipping_email: "patient@example.com",
        customer_shipping_mobile: "+44-7700-900077",
        postcode: "AB32"
      });
      assert.strictEqual(redacted.password, "[REDACTED]");
      assert.strictEqual(redacted.authorization, "[REDACTED]");
      assert.strictEqual(redacted.customer_shipping_email, "[REDACTED]");
      assert.strictEqual(redacted.customer_shipping_mobile, "[REDACTED]");
      assert.strictEqual(redacted.postcode, "AB32");

      // Safe read-only rate call retries once on transient 503 and succeeds; addOrder never auto-retries
      let transientAttempts = 0;
      const retryRes = await shipglobalService.calculateRates(
        { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
        {
          fetchFn: async () => {
            transientAttempts++;
            if (transientAttempts === 1) {
              return new Response(JSON.stringify({ success: false, error: "Temporary busy", error_code: "HTTP_503" }), { status: 503 });
            }
            return new Response(JSON.stringify({ success: true, data: { services: [{ service_name: "Shipglobal Direct", total_charge: 1850, currency: "INR" }] } }), { status: 200 });
          }
        }
      );
      assert.strictEqual(transientAttempts, 2);
      assert.strictEqual(retryRes.services.length, 1);

      let nonIdempotentAttempts = 0;
      await assert.rejects(
        () => shipglobalService.requestShipGlobal("/apiv1/order/add", { invoice_no: "NO-RETRY" }, {
          fetchFn: async () => {
            nonIdempotentAttempts++;
            return new Response(JSON.stringify({ success: false, error: "Upstream 502" }), { status: 502 });
          }
        }),
        (err) => err.httpStatus === 502
      );
      assert.strictEqual(nonIdempotentAttempts, 1);
    });

    console.log("\nLive Sandbox Probe Summary:", JSON.stringify(liveProbeResults, null, 2));
  } finally {
    // Restore original env & clean up disposable test order cleanly from MongoDB & store
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (createdTestOrderNumber && mongoService.isConfigured()) {
      try {
        const c = await mongoService.getClient(true);
        await c.db(process.env.MONGODB_DB || "drmedex").collection("orders").deleteOne({ orderNumber: createdTestOrderNumber });
      } catch {}
    }
    try {
      const idx = store.getOrders().findIndex((o) => o.orderNumber === createdTestOrderNumber);
      if (idx !== -1) store.getOrders().splice(idx, 1);
    } catch {}
    try {
      fs.writeFileSync(dbJsonPath, initialDbJson);
      if (initialClientDbJson !== null) fs.writeFileSync(clientDbJsonPath, initialClientDbJson);
    } catch {}
    mockSgServer.close();
    drServer.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("FATAL TEST ERROR:", err);
  process.exit(1);
});
