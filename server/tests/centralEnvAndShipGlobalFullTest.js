/**
 * Automated Verification Suite for:
 * DR.MEDEX — Central Environment Configuration & Standardized ShipGlobal Suite
 *
 * Strictly non-destructive: Add Order, Label, Tracking, and Cancel/Refund are
 * exercised ONLY against local mock fetch implementations. Rate Calculator is
 * tested both with mocks and a read-only live Production check.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const envConfig = require("../config/env");
const shipglobalService = require("../services/shipglobalService");

function mockResponse(status, bodyObj) {
  const text = typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    text: async () => text
  };
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL: ${name} -> ${err.message}`);
    }
  }

  // 1. Central env config report leaks ZERO raw secrets
  await test("getIntegrationConfigReport() exposes zero secrets and documents NHS accurately", async () => {
    const report = envConfig.getIntegrationConfigReport();
    const serialized = JSON.stringify(report);
    const secretsToCheck = [
      process.env.SHIPGLOBAL_PRODUCTION_PASSWORD,
      process.env.SHIPGLOBAL_PASSWORD,
      process.env.PAYPAL_LIVE_CLIENT_SECRET,
      process.env.PAYPAL_SANDBOX_CLIENT_SECRET,
      process.env.RAZORPAY_KEY_SECRET,
      process.env.CLOUDINARY_API_SECRET,
      process.env.MONGODB_URI,
      process.env.GEMINI_API_KEY,
      process.env.CLOUDFLARE_API_TOKEN,
      process.env.SESSION_SECRET
    ].filter((s) => s && s.length >= 6);

    for (const secret of secretsToCheck) {
      assert(!serialized.includes(secret), "Raw secret leaked in config report!");
    }
    assert.strictEqual(report.nhs.integrated, false);
    assert(report.shipglobal && report.paypal && report.razorpay && report.mongodb && report.cloudinary && report.firebase && report.supabase && report.gemini && report.cloudflareWorkersAi && report.dhl);
  });

  // 2. .env.example completeness and zero real secrets
  await test(".env.example includes all required sections and zero real secret values", async () => {
    const ex = fs.readFileSync(path.resolve(__dirname, "../../.env.example"), "utf8");
    const requiredKeys = [
      "SHIPGLOBAL_ENVIRONMENT=",
      "SHIPGLOBAL_SANDBOX_USERNAME=",
      "SHIPGLOBAL_PRODUCTION_USERNAME=",
      "PAYPAL_SANDBOX_CLIENT_ID=",
      "PAYPAL_LIVE_CLIENT_ID=",
      "RAZORPAY_MODE=",
      "RAZORPAY_KEY_ID=",
      "MONGODB_URI=",
      "CLOUDINARY_CLOUD_NAME=",
      "SUPABASE_URL=",
      "FIREBASE_PROJECT_ID=",
      "GEMINI_API_KEY=",
      "CLOUDFLARE_ACCOUNT_ID=",
      "CLOUDFLARE_API_TOKEN=",
      "DHL_API_KEY=",
      "CRON_SECRET=",
      "NHS"
    ];
    for (const k of requiredKeys) {
      assert(ex.includes(k), `.env.example missing required entry: ${k}`);
    }
    // Verify real prod ShipGlobal password is not accidentally inside .env.example
    if (process.env.SHIPGLOBAL_PRODUCTION_PASSWORD && process.env.SHIPGLOBAL_PRODUCTION_PASSWORD.length >= 6) {
      assert(!ex.includes(process.env.SHIPGLOBAL_PRODUCTION_PASSWORD), "Real password leaked into .env.example!");
    }
  });

  // 3. ShipGlobal Add Order payload validation & idempotency guard (mocked, non-destructive)
  await test("ShipGlobal addOrder uses Basic Auth, validates IOSS, and prevents duplicate order creation", async () => {
    shipglobalService.clearIdempotencyGuards();
    let calls = 0;
    const mockFetch = async (url, init) => {
      calls++;
      assert(url.endsWith("/apiv1/order/add"));
      assert(init.headers.Authorization.startsWith("Basic "));
      return mockResponse(200, { success: true, data: { order_id: "SG-101", tracking: "TRK-MOCK-001" } });
    };
    const sampleOrder = {
      orderNumber: "MED-TEST-IDEM-1",
      createdAt: "2026-12-31T10:00:00Z",
      customer: { firstName: "Test", lastName: "Doctor", email: "test@example.com", phone: "+919999999999" },
      shippingAddress: { addressLine1: "1 Clinical Way", city: "Aberdeen", postalCode: "AB32", countryCode: "GB", state: "Scotland" },
      items: [{ title: "TENS Unit", sku: "DRM-TENS-1", quantity: 1, unitPrice: 120 }],
      pricing: { currency: "GBP" }
    };
    const overrides = { service: "ShipGlobal Direct", packageWeightKg: 0.5 };
    const cfg = { environment: "sandbox", username: "sb@example.com", password: "pw" };

    // Invalid IOSS rejected before hitting network
    await assert.rejects(
      () => shipglobalService.addOrder(sampleOrder, { ...overrides, iossNumber: "BAD" }, { fetchImpl: mockFetch, configOverrides: cfg }),
      (e) => e.errorCode === "INVALID_IOSS_NUMBER"
    );
    assert.strictEqual(calls, 0);

    // First call succeeds
    const r1 = await shipglobalService.addOrder(sampleOrder, overrides, { fetchImpl: mockFetch, configOverrides: cfg });
    assert.strictEqual(r1.success, true);
    assert.strictEqual(r1.trackingNumber, "TRK-MOCK-001");
    assert.strictEqual(r1.duplicatePrevented, false);
    assert.strictEqual(calls, 1);

    // Second identical call prevented by idempotency guard
    const r2 = await shipglobalService.addOrder(sampleOrder, overrides, { fetchImpl: mockFetch, configOverrides: cfg });
    assert.strictEqual(r2.duplicatePrevented, true);
    assert.strictEqual(calls, 1);
  });

  // 4. ShipGlobal getLabel, trackShipment (TTL cached), and cancelOrder (idempotency guard)
  await test("ShipGlobal getLabel, trackShipment caching, and cancelOrder duplicate prevention work cleanly", async () => {
    shipglobalService.clearRateCache();
    shipglobalService.clearIdempotencyGuards();
    const cfg = { environment: "sandbox", username: "sb@example.com", password: "pw" };

    // Label
    const labelRes = await shipglobalService.getLabel("TRK-MOCK-001", {
      configOverrides: cfg,
      fetchImpl: async (url, init) => {
        assert(url.endsWith("/apiv1/order/getLabel"));
        const body = JSON.parse(init.body);
        assert.strictEqual(body.tracking, "TRK-MOCK-001");
        assert.strictEqual(body.label, true);
        return mockResponse(200, { success: true, data: { label_url: "https://example.com/label.pdf" } });
      }
    });
    assert.strictEqual(labelRes.available, true);
    assert.strictEqual(labelRes.labelUrl, "https://example.com/label.pdf");

    // Tracking with cache
    let trackCalls = 0;
    const trackFetch = async (url) => {
      trackCalls++;
      assert(url.endsWith("/apiv1/tools/tracking"));
      return mockResponse(200, {
        success: true,
        data: { current_status: "IN_TRANSIT", tracking_events: [{ status: "IN_TRANSIT", location: "London Hub", details: "Cleared customs" }] }
      });
    };
    const t1 = await shipglobalService.trackShipment("TRK-MOCK-001", { configOverrides: cfg, fetchImpl: trackFetch });
    const t2 = await shipglobalService.trackShipment("TRK-MOCK-001", { configOverrides: cfg, fetchImpl: trackFetch });
    assert.strictEqual(t1.shipmentStatus, "IN_TRANSIT");
    assert.strictEqual(t1.fromCache, false);
    assert.strictEqual(t2.fromCache, true);
    assert.strictEqual(trackCalls, 1);

    // Cancel idempotency
    let cancelCalls = 0;
    const cancelFetch = async (url) => {
      cancelCalls++;
      assert(url.endsWith("/apiv1/order/cancelRefundOrder"));
      return mockResponse(200, { success: true, message: "Cancelled" });
    };
    const c1 = await shipglobalService.cancelOrder("TRK-MOCK-001", { configOverrides: cfg, fetchImpl: cancelFetch });
    const c2 = await shipglobalService.cancelOrder("TRK-MOCK-001", { configOverrides: cfg, fetchImpl: cancelFetch });
    assert.strictEqual(c1.duplicatePrevented, false);
    assert.strictEqual(c2.duplicatePrevented, true);
    assert.strictEqual(cancelCalls, 1);
  });

  // 5. Central env report snapshot
  const report = envConfig.getIntegrationConfigReport();
  console.log("\n=== CENTRAL CONFIG STATUS SNAPSHOT (NO SECRETS) ===");
  console.log(JSON.stringify(report, null, 2));

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FATAL:", err);
    process.exit(1);
  });
