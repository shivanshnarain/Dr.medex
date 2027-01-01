require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const app = require("../index");
const paymentEligibilityService = require("../services/paymentEligibilityService");
const orderService = require("../services/orderService");
const shipglobalService = require("../services/shipglobalService");
const store = require("../services/store");

function makeAdminToken() {
  const secret =
    (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const adminEmail = (process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").trim().toLowerCase();
  const payload = {
    email: adminEmail,
    name: "DR.MEDEX Super Admin",
    role: "SUPER_ADMIN",
    iat: Date.now(),
    exp: Date.now() + 3600 * 1000,
    jti: crypto.randomBytes(8).toString("hex")
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function run() {
  console.log("Running COD Test Mode & ShipGlobal Eligibility + E2E Test Suite...");

  const origFlag = process.env.COD_TEST_MODE_ENABLED;
  const origAdminEmail = process.env.ADMIN_EMAIL;
  const origSandboxUser = process.env.SHIPGLOBAL_SANDBOX_USERNAME;
  const origSandboxPass = process.env.SHIPGLOBAL_SANDBOX_PASSWORD;
  const origSandboxUrl = process.env.SHIPGLOBAL_SANDBOX_BASE_URL;
  const origFetch = global.fetch;

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

  try {
    // 1. Default disabled state: COD_TEST_MODE_ENABLED=false
    process.env.COD_TEST_MODE_ENABLED = "false";
    const disabledRes = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: "IN",
      requestedCurrency: "INR",
      codTestAuthorized: true,
      merchantOverrides: {
        razorpayConfig: { configured: true, mode: "test", currency: "INR" },
        paypalConfig: { configured: true, mode: "sandbox" }
      }
    });
    assert.strictEqual(disabledRes.eligibleProviders.includes("COD_TEST"), false, "COD_TEST must be hidden when flag is false");
    assert.strictEqual(disabledRes.eligibleProviders.includes("RAZORPAY"), true, "Razorpay must remain unaffected for IN");

    const disabledHttp = await origFetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=IN&currency=INR`, {
      headers: { "x-admin-token": adminToken }
    });
    const disabledJson = await disabledHttp.json();
    assert.strictEqual(disabledJson.eligibleProviders.includes("COD_TEST"), false, "HTTP eligibility must hide COD_TEST when flag is false");

    const disabledCreateRes = await origFetch(`${baseUrl}/api/payment/cod/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": adminToken },
      body: JSON.stringify({ customer: { email: "test@example.com" } })
    });
    assert.strictEqual(disabledCreateRes.status, 403, "Disabled COD test mode must reject order creation with 403");

    // 2. Enabled state: COD_TEST_MODE_ENABLED=true
    process.env.COD_TEST_MODE_ENABLED = "true";
    process.env.ADMIN_EMAIL = "admin@drmedex.test";
    const enabledAdminToken = makeAdminToken();

    assert.strictEqual(paymentEligibilityService.isCodTestEmailAllowed("admin@drmedex.test"), true);
    assert.strictEqual(paymentEligibilityService.isCodTestEmailAllowed("customer@example.com"), false);

    // Unauthenticated caller spoofing email header MUST NOT be authorized
    const spoofRes = await origFetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=US&currency=USD`, {
      headers: { "x-cod-test-email": "admin@drmedex.test" }
    });
    const spoofJson = await spoofRes.json();
    assert.strictEqual(spoofJson.eligibleProviders.includes("COD_TEST"), false, "Unauthenticated email spoof must not unlock COD_TEST");
    assert.strictEqual(spoofJson.eligibleProviders.includes("PAYPAL"), true, "PayPal must remain unaffected for US");

    const spoofCreate = await origFetch(`${baseUrl}/api/payment/cod/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cod-test-email": "admin@drmedex.test" },
      body: JSON.stringify({ customer: { email: "admin@drmedex.test" } })
    });
    assert.strictEqual(spoofCreate.status, 403, "Unauthenticated caller must get 403 on COD create-order");

    // Authorized Admin sees COD_TEST alongside Razorpay (IN) and PayPal (US)
    const authHttpIn = await origFetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=IN&currency=INR`, {
      headers: { "x-admin-token": enabledAdminToken }
    });
    const authJsonIn = await authHttpIn.json();
    assert.strictEqual(authJsonIn.eligibleProviders.includes("COD_TEST"), true, "Authorized Admin must see COD_TEST for IN");
    assert.strictEqual(authJsonIn.eligibleProviders.includes("RAZORPAY"), true, "Razorpay must remain available alongside COD_TEST for IN");

    const authHttpUs = await origFetch(`${baseUrl}/api/payment/eligibility?shippingCountryCode=US&currency=USD`, {
      headers: { "x-admin-token": enabledAdminToken }
    });
    const authJsonUs = await authHttpUs.json();
    assert.strictEqual(authJsonUs.eligibleProviders.includes("COD_TEST"), true, "Authorized Admin must see COD_TEST for US");
    assert.strictEqual(authJsonUs.eligibleProviders.includes("PAYPAL"), true, "PayPal must remain available alongside COD_TEST for US");
    assert.strictEqual(authJsonUs.providers.COD_TEST.label, "Cash on Delivery (Testing Only)");

    // 3. Sanctioned destination still blocked
    const sanctionedRes = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: "KP",
      requestedCurrency: "USD",
      codTestAuthorized: true
    });
    assert.strictEqual(sanctionedRes.eligibleProviders.includes("COD_TEST"), false, "Sanctioned country must block COD_TEST");

    // 4. ShipGlobal eligibility rule
    assert.strictEqual(
      orderService.isOrderEligibleForShipGlobal({ payment: { status: "PENDING", provider: "RAZORPAY" } }),
      false,
      "Unpaid non-test order must not be eligible for ShipGlobal"
    );
    assert.strictEqual(
      orderService.isOrderEligibleForShipGlobal({ payment: { status: "PAID", provider: "PAYPAL" } }),
      true,
      "Paid order must be eligible for ShipGlobal"
    );
    assert.strictEqual(
      orderService.isOrderEligibleForShipGlobal({
        isTestOrder: true,
        payment: { status: "COD_TEST_PENDING", provider: "COD_TEST" }
      }),
      true,
      "COD_TEST_PENDING test order must be eligible for ShipGlobal"
    );

    // 5. Full E2E COD Test Order -> Admin -> Customer -> ShipGlobal Sandbox (Add -> Label -> Track -> Cancel)
    const sampleProduct = store.getProducts(true).find((p) => p && p.id && p.status !== "ARCHIVED" && (p.stock === undefined || p.stock > 0));
    assert(sampleProduct, "Need an active in-stock product in store for E2E test");

    process.env.SHIPGLOBAL_SANDBOX_USERNAME = "sandbox-tester@drmedex.test";
    process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sandbox-test-password";
    process.env.SHIPGLOBAL_SANDBOX_BASE_URL = "https://v1.sandbox.shipglobal.in";

    shipglobalService.clearRateCache();
    shipglobalService.clearIdempotencyGuards();

    // Seed ShipGlobal rate quote for US / 10001 so createOrRetrieveCheckoutSession resolves carrier/cost deterministically
    const metrics = orderService.calculatePackageMetricsForItems([{ productId: sampleProduct.id, quantity: 1 }]);
    const activeSgEnv = shipglobalService.getConfig().environment;
    shipglobalService.recordRatesQuote({
      environment: activeSgEnv,
      countryIsoCode2: "US",
      postcode: "10001",
      packageWeightKg: metrics.totalWeightKg,
      services: [
        {
          service: "ShipGlobal Direct US",
          courierName: "ShipGlobal Direct",
          amountINR: 1450.5,
          estimatedDays: "6-9 Business Days"
        }
      ]
    });

    const testCustomerEmail = `cod-e2e-${Date.now()}@drmedex.test`;
    const checkoutPayload = {
      customerId: `cust-e2e-${Date.now()}`,
      customer: {
        firstName: "Roshan",
        lastName: "Tester",
        fullName: "Roshan Tester",
        email: testCustomerEmail,
        phone: "+12125550199",
        countryCode: "US"
      },
      shippingAddress: {
        fullName: "Roshan Tester",
        phone: "+12125550199",
        addressLine1: "350 Fifth Avenue",
        city: "New York",
        state: "NY",
        postalCode: "10001",
        country: "United States",
        countryCode: "US"
      },
      billingSameAsShipping: true,
      currency: "USD",
      shippingMethod: {
        id: "shipglobal-shipglobal-direct-us",
        provider: "SHIPGLOBAL",
        name: "ShipGlobal Direct US",
        carrier: "ShipGlobal Direct",
        shipglobalService: "ShipGlobal Direct US",
        estimatedDays: "6-9 Business Days"
      },
      items: [{ productId: sampleProduct.id, quantity: 1 }]
    };

    const createCodRes = await origFetch(`${baseUrl}/api/payment/cod/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": enabledAdminToken },
      body: JSON.stringify(checkoutPayload)
    });
    assert.strictEqual(createCodRes.status, 200, "Authorized COD test order placement must succeed");
    const createCodJson = await createCodRes.json();
    assert.strictEqual(createCodJson.success, true);
    const createdOrder = createCodJson.order;
    assert(createdOrder && /^MED-\d+$/.test(createdOrder.orderNumber), "Must generate MED-* orderNumber");
    assert.strictEqual(createdOrder.isTestOrder, true);
    assert.strictEqual(createdOrder.orderStatus, "TEST_ORDER");
    assert.strictEqual(createdOrder.payment.status, "COD_TEST_PENDING");
    assert.strictEqual(createdOrder.payment.provider, "COD_TEST");
    assert.strictEqual(createdOrder.payment.method, "COD (Testing Only)");
    assert.strictEqual(createdOrder.payment.paidAt, null);
    assert.strictEqual(createdOrder.shipglobal.environment, "sandbox");
    assert.strictEqual(createdOrder.shipglobal.shippingAmountINR, 92000, "Business US rate ₹2,300/kg × 40 kg chargeable = ₹92,000");
    assert.strictEqual(createdOrder.pricing.shippingIncludedInSubtotal, true);
    assert.strictEqual(createdOrder.pricing.deliveryDisplayLabel, "FREE");

    // Admin All Orders & Shipments Overview visibility
    const adminOrdersRes = await origFetch(`${baseUrl}/api/admin/orders?search=${encodeURIComponent(createdOrder.orderNumber)}`, {
      headers: { Authorization: `Bearer ${enabledAdminToken}` }
    });
    const adminOrdersJson = await adminOrdersRes.json();
    assert(adminOrdersJson.orders.some((o) => o.orderNumber === createdOrder.orderNumber), "COD test order must appear in Admin All Orders");

    const shipmentsRes = await origFetch(`${baseUrl}/api/admin/orders/shipments/overview`, {
      headers: { Authorization: `Bearer ${enabledAdminToken}` }
    });
    const shipmentsJson = await shipmentsRes.json();
    const shipRow = shipmentsJson.shipments.find((s) => s.orderNumber === createdOrder.orderNumber);
    assert(shipRow, "COD test order must appear in Admin Shipping & Logistics");
    assert.strictEqual(shipRow.isTestOrder, true);
    assert.strictEqual(shipRow.environment, "sandbox");

    // Customer Account visibility (strictly enforces customer/admin auth on /api/customer/orders)
    const unauthCustOrdersRes = await origFetch(`${baseUrl}/api/customer/orders?email=${encodeURIComponent(testCustomerEmail)}`);
    assert.strictEqual(unauthCustOrdersRes.status, 401, "Unauthenticated /api/customer/orders must return 401");

    const { signCustomerSessionToken } = require("../services/shipglobalLifecycleService");
    const custToken = signCustomerSessionToken({ email: testCustomerEmail, customerId: checkoutPayload.customerId });
    const custOrdersRes = await origFetch(`${baseUrl}/api/customer/orders?email=${encodeURIComponent(testCustomerEmail)}`, {
      headers: { Authorization: `Bearer ${custToken}` }
    });
    assert.strictEqual(custOrdersRes.status, 200);
    const custOrdersJson = await custOrdersRes.json();
    const custCodOrder = custOrdersJson.orders.find((o) => o.orderNumber === createdOrder.orderNumber);
    assert(custCodOrder, "COD test order must appear in Customer Account orders");
    assert.strictEqual(custCodOrder.auditLogs, undefined, "Customer response must not expose internal auditLogs");

    // Prevent marking COD test order as PAID or refunding
    const markPaidRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/payment-status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${enabledAdminToken}` },
      body: JSON.stringify({ paymentStatus: "PAID", verificationProof: "FAKE-PROOF" })
    });
    assert.strictEqual(markPaidRes.status, 400, "COD test order must never be marked as PAID");

    const refundRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${enabledAdminToken}` },
      body: JSON.stringify({ reason: "Test" })
    });
    assert.strictEqual(refundRes.status, 400, "COD test order must never trigger refund");

    // Mock ShipGlobal Sandbox HTTP endpoints and verify Sandbox-only targeting
    const mockTracking = `TRK-SB-COD-${Date.now()}`;
    const sandboxUrlsCalled = [];
    global.fetch = async (url, init) => {
      const sUrl = String(url);
      if (sUrl.startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      assert(sUrl.startsWith("https://v1.sandbox.shipglobal.in/"), `COD test order MUST target Sandbox only, got: ${sUrl}`);
      assert(!sUrl.includes("app.shipglobal.in"), "COD test order must NEVER target Production ShipGlobal");
      sandboxUrlsCalled.push(sUrl);
      if (sUrl.endsWith("/apiv1/rates/calculate")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, currency: "INR", services: [{ title: "ShipGlobal Direct US", subtotal_fee: 1450.5, transit_time: "6-9 Days" }] })
        };
      }
      if (sUrl.endsWith("/apiv1/order/add")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, data: { order_id: "SG-SB-777", tracking: mockTracking } })
        };
      }
      if (sUrl.endsWith("/apiv1/order/getLabel")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, data: { label_url: `https://v1.sandbox.shipglobal.in/labels/${mockTracking}.pdf` } })
        };
      }
      if (sUrl.endsWith("/apiv1/tools/tracking")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, data: { current_status: "BOOKED", tracking_events: [{ status: "BOOKED", location: "Delhi Hub", details: "Sandbox shipment created" }] } })
        };
      }
      if (sUrl.endsWith("/apiv1/order/cancelRefundOrder")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ success: true, message: "Sandbox shipment cancelled" })
        };
      }
      throw new Error(`Unexpected external fetch: ${sUrl}`);
    };

    const addSgRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/shipglobal/create-shipment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${enabledAdminToken}` },
      body: JSON.stringify({})
    });
    const addSgJson = await addSgRes.json();
    assert.strictEqual(addSgRes.status, 200, `Admin ShipGlobal Add Order must succeed for COD test order, got: ${JSON.stringify(addSgJson)}`);
    assert.strictEqual(addSgJson.result.trackingNumber, mockTracking);
    assert.strictEqual(addSgJson.order.shipglobal.environment, "sandbox");

    const labelRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/shipglobal/get-label`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${enabledAdminToken}` },
      body: JSON.stringify({})
    });
    const labelJson = await labelRes.json();
    assert.strictEqual(labelRes.status, 200, `Label failed: ${JSON.stringify(labelJson)}`);
    assert.strictEqual(labelJson.label.labelUrl, `https://v1.sandbox.shipglobal.in/labels/${mockTracking}.pdf`);

    const trackRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/shipglobal/track?refresh=1`, {
      headers: { Authorization: `Bearer ${enabledAdminToken}` }
    });
    assert.strictEqual(trackRes.status, 200);
    const trackJson = await trackRes.json();
    assert.strictEqual(trackJson.tracking.rawProviderStatus, "BOOKED");
    assert.strictEqual(trackJson.tracking.shipmentStatus, "LABEL_GENERATED");

    const cancelSgRes = await origFetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(createdOrder.orderNumber)}/shipglobal/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${enabledAdminToken}` },
      body: JSON.stringify({ confirmed: true })
    });
    assert.strictEqual(cancelSgRes.status, 200);
    const cancelSgJson = await cancelSgRes.json();
    assert.strictEqual(cancelSgJson.cancellation.cancellationStatus, "CANCELLED");
    assert.strictEqual(cancelSgJson.order.shipglobal.shipmentStatus, "CANCELLED");
    assert(sandboxUrlsCalled.length >= 4, "All ShipGlobal operations must hit Sandbox URLs");

    console.log("All COD Test Mode & ShipGlobal E2E assertions passed!");
  } finally {
    global.fetch = origFetch;
    server.close();
    try {
      const { getClient } = require("../services/mongoService");
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection("orders").deleteMany({ "customer.email": /^cod-e2e-.*@drmedex\.test$/i });
    } catch {
      // Ignore cleanup error when offline
    }
    if (origFlag === undefined) delete process.env.COD_TEST_MODE_ENABLED;
    else process.env.COD_TEST_MODE_ENABLED = origFlag;
    if (origAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = origAdminEmail;
    if (origSandboxUser === undefined) delete process.env.SHIPGLOBAL_SANDBOX_USERNAME;
    else process.env.SHIPGLOBAL_SANDBOX_USERNAME = origSandboxUser;
    if (origSandboxPass === undefined) delete process.env.SHIPGLOBAL_SANDBOX_PASSWORD;
    else process.env.SHIPGLOBAL_SANDBOX_PASSWORD = origSandboxPass;
    if (origSandboxUrl === undefined) delete process.env.SHIPGLOBAL_SANDBOX_BASE_URL;
    else process.env.SHIPGLOBAL_SANDBOX_BASE_URL = origSandboxUrl;
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
  });
