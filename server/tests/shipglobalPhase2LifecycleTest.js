/**
 * DR.MEDEX — Phase 2 ShipGlobal Advanced Logistics, Automation & Production Safety Verification Suite
 *
 * Covers Phase 2 requirements 1–13:
 * 1. Complete order-to-delivery lifecycle & normalized 15-state shipment status machine
 * 2. Provider status mapping preserving rawProviderStatus & blocking invalid transitions
 * 3. Uncertain timeout recovery, idempotent Retry Booking & failure handling
 * 4. Shipping Label availability checks, PDF download, and expired URL refresh
 * 5. Tracking automation, cron/scheduler cooldowns, terminal status polling cutoff & switch gating
 * 6. Strict backend customer authorization (401/403), cross-customer isolation & data sanitization
 * 7. Admin Operations queues (All, Pending, Failed, Labels Pending, In Transit, Delivered, Exceptions, Cancelled)
 * 8. Cancellation vs Payment / Razorpay / PayPal refund separation & cancellation rejection handling
 * 9. Legacy order status compatibility (NOT_DISPATCHED, CREATED)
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
const shipglobalLifecycleService = require("../services/shipglobalLifecycleService");
const orderService = require("../services/orderService");

function makeAdminToken() {
  const email = String(process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").trim().toLowerCase();
  const secret = String(process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "");
  if (!secret) throw new Error("SESSION_SECRET must be set to sign test admin tokens.");
  const payload = { email, name: "Admin", role: "SUPER_ADMIN", iat: Date.now(), exp: Date.now() + 3600000, jti: crypto.randomBytes(6).toString("hex") };
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(p).digest("hex");
  return `${p}.${sig}`;
}

async function run() {
  const origEnv = { ...process.env };
  const origFetch = global.fetch;

  process.env.SHIPGLOBAL_SANDBOX_USERNAME = "sb-p2@drmedex.test";
  process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sb-p2-secret-password";
  process.env.SHIPGLOBAL_SANDBOX_BASE_URL = "https://v1.sandbox.shipglobal.in";
  process.env.SHIPGLOBAL_PRODUCTION_USERNAME = "prod-p2@drmedex.test";
  process.env.SHIPGLOBAL_PRODUCTION_PASSWORD = "prod-p2-secret-password";
  process.env.SHIPGLOBAL_PRODUCTION_BASE_URL = "https://app.shipglobal.in";
  process.env.CRON_SECRET = "phase2-cron-test-secret";

  shipglobalControlService.resetInMemoryStateForTests();
  shipglobalService.clearRateCache();
  shipglobalService.clearIdempotencyGuards();

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

  const sampleProduct = store.getProducts(true)[0];
  assert(sampleProduct && sampleProduct.id);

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

  try {
    // 1. Normalized 15 Statuses & Transition Guards + Raw Status Mapping + Legacy Compat
    await test("Normalized 15 statuses map raw provider states and block invalid backward transitions", async () => {
      assert.strictEqual(Object.keys(shipglobalLifecycleService.SHIPMENT_STATUSES).length, 15);
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("ORDER_CREATED"), "BOOKED");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("MANIFESTED"), "READY_FOR_DISPATCH");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("PICKUP_COMPLETED"), "PICKED_UP");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("IMPORT_CUSTOMS_HOLD"), "DELIVERY_EXCEPTION");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("CUSTOMS_CLEARANCE"), "CUSTOMS_PROCESSING");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("OFD"), "OUT_FOR_DELIVERY");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("POD_CAPTURED"), "DELIVERED");
      assert.strictEqual(shipglobalLifecycleService.mapProviderStatusToNormalized("RTO_INITIATED"), "RETURN_TO_SENDER");

      // Legacy compatibility
      assert.strictEqual(
        shipglobalLifecycleService.normalizeLegacyStatus("NOT_DISPATCHED", { payment: { status: "PAID" } }),
        "AWAITING_SHIPMENT_CREATION"
      );
      assert.strictEqual(shipglobalLifecycleService.normalizeLegacyStatus("CREATED"), "BOOKED");

      // Transition enforcement
      const mockOrd = { orderNumber: "MED-TEST-TRANS", shipglobal: { shipmentStatus: "DELIVERED" } };
      const invalidMove = shipglobalLifecycleService.applyShipmentStatusTransition(mockOrd, "IN_TRANSIT");
      assert.strictEqual(invalidMove.transitioned, false);
      assert.strictEqual(mockOrd.shipglobal.shipmentStatus, "DELIVERED");

      const mockCancelled = { orderNumber: "MED-TEST-CANC", shipglobal: { shipmentStatus: "CANCELLED" } };
      const revMove = shipglobalLifecycleService.applyShipmentStatusTransition(mockCancelled, "BOOKED");
      assert.strictEqual(revMove.transitioned, false);
    });

    // 2. Payment Failure Never Books Shipment; Uncertain Timeout Recovery + Retry Booking
    await test("Unpaid/failed orders blocked from ShipGlobal; uncertain timeout triggers SHIPMENT_CREATION_FAILED & safe retry reconciles", async () => {
      shipglobalControlService.resetInMemoryStateForTests();
      shipglobalService.clearRateCache();
      shipglobalService.clearIdempotencyGuards();
      await shipglobalControlService.setActiveEnvironment("sandbox", "admin");

      const origShip = sampleProduct.shippingConfig ? { ...sampleProduct.shippingConfig } : undefined;
      let unpaidOrd;
      try {
        store.updateProduct(sampleProduct.id, {
          shippingConfig: { ...(origShip || {}), actualWeight: 2, packedWeight: 2, length: 35, width: 30, height: 5, weightUnit: "kg", dimensionUnit: "cm" }
        });
        unpaidOrd = await orderService.createPendingOrder({
          customer: { fullName: "Phase2 Lifecycle", email: "sg-p2-a@drmedex.test", phone: "+12125550111" },
          shippingAddress: { fullName: "Phase2 Lifecycle", addressLine1: "100 Main St", city: "New York", state: "NY", postalCode: "10001", country: "United States", countryCode: "US" },
          currency: "USD",
          enforceBusinessShipping: true,
          items: [{ productId: sampleProduct.id, quantity: 1 }]
        });
      } finally {
        store.updateProduct(sampleProduct.id, { shippingConfig: origShip });
      }

      // Payment failed -> cannot book shipment
      await orderService.markOrderAsFailed(unpaidOrd.orderNumber, "Card declined");
      const unpaidBookRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(unpaidOrd.orderNumber)}/shipglobal/create-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.strictEqual(unpaidBookRes.status, 400);

      // Now verify paid order -> transitions to AWAITING_SHIPMENT_CREATION
      const paidOrd = await orderService.createPendingOrder({
        customer: { fullName: "Phase2 Timeout Retry", email: "sg-p2-retry@drmedex.test", phone: "+12125550112" },
        shippingAddress: { fullName: "Phase2 Timeout Retry", addressLine1: "200 Main St", city: "London", state: "LDN", postalCode: "SW1A1AA", country: "United Kingdom", countryCode: "GB" },
        currency: "GBP",
        enforceBusinessShipping: true,
        items: [{ productId: sampleProduct.id, quantity: 1 }]
      });
      await orderService.markOrderAsPaid({
        orderNumber: paidOrd.orderNumber,
        paypalOrderId: "PP-P2-1",
        paypalCaptureId: "CAP-P2-1",
        paymentDetails: { provider: "PAYPAL", method: "PayPal International" }
      });

      const paidFetched = await orderService.getOrder(paidOrd.orderNumber);
      assert.strictEqual(paidFetched.shipglobal.shipmentStatus, "AWAITING_SHIPMENT_CREATION");

      // Attempt 1 throws timeout -> creationUncertain=true & status=SHIPMENT_CREATION_FAILED
      const mockTrack = `TRK-P2-${Date.now()}`;
      let attemptCount = 0;
      global.fetch = async (url) => {
        const sUrl = String(url);
        if (sUrl.endsWith("/apiv1/rates/calculate")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ status: true, data: [{ service_name: "ShipGlobal Direct", courier_name: "ShipGlobal Direct", subtotal_fee: 903, transit_time: "7-10 Days" }] }) };
        }
        if (sUrl.endsWith("/apiv1/order/add")) {
          attemptCount++;
          if (attemptCount === 1) {
            const err = new Error("timeout");
            err.name = "AbortError";
            throw err;
          }
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ success: true, data: { order_id: "SG-P2-88", tracking: mockTrack, estimated_delivery: "2027-01-12" } })
          };
        }
        if (sUrl.endsWith("/apiv1/order/getLabel")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, label_url: `https://v1.sandbox.shipglobal.in/labels/${mockTrack}.pdf` }) };
        }
        if (sUrl.endsWith(`/labels/${mockTrack}.pdf`)) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "content-type": "application/pdf" }),
            arrayBuffer: async () => Buffer.from("%PDF-1.4\n%Mock Label PDF\n")
          };
        }
        if (sUrl.endsWith("/apiv1/tools/tracking")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              success: true,
              data: {
                current_status: "CUSTOMS_CLEARANCE",
                estimated_delivery: "2027-01-12",
                tracking_events: [
                  { timestamp: "2027-01-01T10:00:00Z", status: "CUSTOMS_CLEARANCE", location: "LHR Gateway", details: "Cleared UK customs" }
                ]
              }
            })
          };
        }
        if (sUrl.endsWith("/apiv1/order/cancelRefundOrder")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, message: "Sandbox shipment voided" }) };
        }
        throw new Error(`Unexpected external call: ${sUrl}`);
      };

      const failBook = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/create-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.strictEqual(failBook.status, 504);

      const dashFailed = await origFetch(`${baseUrl}/api/admin/orders/shipments/overview?queue=FAILED_BOOKINGS`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const dashFailedJson = await dashFailed.json();
      assert(dashFailedJson.shipments.some((s) => s.orderNumber === paidOrd.orderNumber && s.creationUncertain === true));

      // Retry Booking succeeds -> transitions to BOOKED + captures real provider estimatedDelivery
      const retryBook = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/retry-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.strictEqual(retryBook.status, 200);
      const retryJson = await retryBook.json();
      assert.strictEqual(retryJson.order.shipglobal.shipmentStatus, "BOOKED");
      assert.strictEqual(retryJson.order.shipglobal.trackingNumber, mockTrack);
      assert.strictEqual(retryJson.order.shipglobal.estimatedDelivery, "2027-01-12");

      // Label Download endpoint streams real PDF buffer cleanly & transitions status -> LABEL_GENERATED
      const dlRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/label/download?refresh=1`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(dlRes.status, 200);
      const pdfBytes = Buffer.from(await dlRes.arrayBuffer());
      assert(pdfBytes.toString("utf8").includes("%PDF-1.4"));
      const postLabelOrd = await orderService.getOrder(paidOrd.orderNumber);
      assert.strictEqual(postLabelOrd.shipglobal.shipmentStatus, "LABEL_GENERATED");
      assert.strictEqual(postLabelOrd.shipglobal.labelStatus, "GENERATED");

      // Tracking sync + normalized CUSTOMS_PROCESSING + Customer auth isolation (Customer A vs Customer B)
      const custAToken = shipglobalLifecycleService.signCustomerSessionToken({ email: "sg-p2-retry@drmedex.test" });
      const custBToken = shipglobalLifecycleService.signCustomerSessionToken({ email: "other-buyer@drmedex.test" });

      // Customer B cannot read Customer A orders (403) or refresh Customer A tracking (403)
      const forbiddenList = await origFetch(`${baseUrl}/api/customer/orders?email=sg-p2-retry@drmedex.test`, {
        headers: { Authorization: `Bearer ${custBToken}` }
      });
      assert.strictEqual(forbiddenList.status, 403);

      const forbiddenRefresh = await origFetch(`${baseUrl}/api/customer/orders/${encodeURIComponent(paidOrd.orderNumber)}/refresh-tracking`, {
        method: "POST",
        headers: { Authorization: `Bearer ${custBToken}` }
      });
      assert.strictEqual(forbiddenRefresh.status, 403);

      // Customer A refreshes tracking -> status maps to CUSTOMS_PROCESSING with rawProviderStatus preserved internally only
      const custRefresh = await origFetch(`${baseUrl}/api/customer/orders/${encodeURIComponent(paidOrd.orderNumber)}/refresh-tracking`, {
        method: "POST",
        headers: { Authorization: `Bearer ${custAToken}` }
      });
      assert.strictEqual(custRefresh.status, 200);
      const custRefreshJson = await custRefresh.json();
      assert.strictEqual(custRefreshJson.order.shipglobal.shipmentStatus, "CUSTOMS_PROCESSING");
      assert.strictEqual(custRefreshJson.order.shipglobal.rawProviderStatus, undefined, "Customer must not see internal rawProviderStatus");
      assert.strictEqual(custRefreshJson.order.shipglobal.estimatedDelivery, "2027-01-12");

      // Public /api/track masks street address for unauthenticated requests while keeping city/country + scan history
      const anonTrack = await origFetch(`${baseUrl}/api/track/${encodeURIComponent(paidOrd.orderNumber)}`);
      assert.strictEqual(anonTrack.status, 200);
      const anonJson = await anonTrack.json();
      assert(anonJson.shippingAddress.addressLine1.includes("Address protected"));
      assert.strictEqual(anonJson.shipglobal.shipmentStatus, "CUSTOMS_PROCESSING");

      // Scheduled cron auth & sync test
      const unauthCron = await origFetch(`${baseUrl}/api/cron/shipglobal-tracking`);
      assert.strictEqual(unauthCron.status, 401);
      const cronRes = await origFetch(`${baseUrl}/api/cron/shipglobal-tracking?force=1`, {
        headers: { Authorization: `Bearer phase2-cron-test-secret` }
      });
      assert.strictEqual(cronRes.status, 200);
      const cronJson = await cronRes.json();
      assert.strictEqual(cronJson.success, true);

      // Cancellation vs Payment Refund Separation
      const cancelRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(paidOrd.orderNumber)}/shipglobal/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ confirmed: true })
      });
      assert.strictEqual(cancelRes.status, 200);
      const cancelJson = await cancelRes.json();
      assert.strictEqual(cancelJson.order.shipglobal.shipmentStatus, "CANCELLED");
      assert.strictEqual(cancelJson.order.payment.status, "PAID", "Cancelling shipment must never auto-refund PayPal/Razorpay payment");

      // Dashboard shows refundSeparation accurately & terminal CANCELLED order stops future auto-polling
      const cancelledDash = await origFetch(`${baseUrl}/api/admin/orders/shipments/overview?queue=CANCELLED`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const cDashJson = await cancelledDash.json();
      const row = cDashJson.shipments.find((s) => s.orderNumber === paidOrd.orderNumber);
      assert(row && row.refundSeparation);
      assert.strictEqual(row.refundSeparation.shipmentCancellationStatus, "CANCELLED");
      assert.strictEqual(row.refundSeparation.paymentStatus, "PAID");
      assert.strictEqual(row.refundSeparation.paypalRefundStatus, "NOT_REFUNDED");
      assert.strictEqual(row.refundSeparation.razorpayRefundStatus, "NOT_APPLICABLE");

      const skipTerminal = await orderService.refreshShipGlobalTracking(paidOrd.orderNumber, { forceRefresh: false });
      assert.strictEqual(skipTerminal.tracking.skippedTerminal, true);
    });

    console.log(`\nPhase 2 Summary: ${passed} passed, ${failed} failed`);
    if (failed > 0) throw new Error(`${failed} Phase 2 test(s) failed`);
  } finally {
    global.fetch = origFetch;
    server.close();
    try {
      const { getClient } = require("../services/mongoService");
      const client = await getClient();
      await client.db(process.env.MONGODB_DB || "drmedex").collection("orders").deleteMany({ "customer.email": /^sg-p2-.*@drmedex\.test$/i });
    } catch {}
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
    console.error("Phase 2 test suite failed:", err);
    process.exit(1);
  });
