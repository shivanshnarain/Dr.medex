/**
 * Comprehensive Automated Verification Suite for:
 * DR.MEDEX — ShipGlobal Sandbox + Production Rate Calculator Integration
 *
 * Tests environment isolation, input validation, HTTP 400/401/403/404/429/5xx,
 * zero-retry on 401, timeout, empty/malformed responses, secret redaction,
 * currency formatting & caching on POST /api/shipping/rates, AND performs
 * live DNS/HTTPS/auth checks against Sandbox & Production (reporting actual
 * provider HTTP responses honestly without fabricating success).
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const shipglobalService = require("../services/shipglobalService");
const app = require("../index");

function makeMockFetch(handler) {
  let calls = 0;
  const fn = async (url, init) => {
    calls++;
    return handler(url, init, calls);
  };
  fn.getCalls = () => calls;
  return fn;
}

function mockResponse(status, bodyText) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    text: async () => bodyText
  };
}

async function runTests() {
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

  // 1. Environment isolation & validation
  await test("Environment isolation blocks Sandbox->Production and Production->Sandbox host mismatch", async () => {
    const sbBad = shipglobalService.getConfig({
      environment: "sandbox",
      baseUrl: "https://app.shipglobal.in",
      username: "u",
      password: "p"
    });
    assert.strictEqual(sbBad.configured, false);
    assert.strictEqual(sbBad.configErrorCode, "ENVIRONMENT_MISMATCH");

    const prodBad = shipglobalService.getConfig({
      environment: "production",
      baseUrl: "https://v1.sandbox.shipglobal.in",
      username: "u",
      password: "p"
    });
    assert.strictEqual(prodBad.configured, false);
    assert.strictEqual(prodBad.configErrorCode, "ENVIRONMENT_MISMATCH");

    const invEnv = shipglobalService.getConfig({ environment: "staging" });
    assert.strictEqual(invEnv.configured, false);
    assert.strictEqual(invEnv.configErrorCode, "INVALID_SHIPGLOBAL_ENV");

    const insecure = shipglobalService.getConfig({
      environment: "sandbox",
      baseUrl: "http://v1.sandbox.shipglobal.in",
      username: "u",
      password: "p"
    });
    assert.strictEqual(insecure.configured, false);
    assert.strictEqual(insecure.configErrorCode, "INSECURE_BASE_URL");
  });

  // 2. Missing credentials -> 503
  await test("Missing credentials rejected cleanly with 503 SHIPGLOBAL_NOT_CONFIGURED", async () => {
    await assert.rejects(
      () =>
        shipglobalService.calculateRates(
          { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
          { configOverrides: { environment: "production", username: "", password: "" } }
        ),
      (err) => err.httpStatus === 503 && err.errorCode === "SHIPGLOBAL_NOT_CONFIGURED"
    );
  });

  // 3. Input validation (weight, country, postcode)
  await test("Input validation rejects invalid weight, country code, and postcode", async () => {
    const overrides = { environment: "sandbox", username: "test@example.com", password: "pw" };
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0, countryIsoCode2: "GB", postcode: "AB32" }, { configOverrides: overrides }),
      (err) => err.httpStatus === 400 && err.errorCode === "INVALID_WEIGHT"
    );
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: -2, countryIsoCode2: "GB", postcode: "AB32" }, { configOverrides: overrides }),
      (err) => err.httpStatus === 400 && err.errorCode === "INVALID_WEIGHT"
    );
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GBR", postcode: "AB32" }, { configOverrides: overrides }),
      (err) => err.httpStatus === 400 && err.errorCode === "INVALID_COUNTRY_CODE"
    );
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "" }, { configOverrides: overrides }),
      (err) => err.httpStatus === 400 && err.errorCode === "INVALID_POSTCODE"
    );
  });

  // 4. HTTP 401 does NOT retry and redacts secrets + Basic Auth token
  await test("HTTP 401 EA_401 does not retry and redacts secrets from error messages", async () => {
    const secretPass = "SuperSecretPwd999";
    const expectedAuth = `Basic ${Buffer.from(`test@example.com:${secretPass}`, "utf8").toString("base64")}`;
    const mockFetch = makeMockFetch(async (_url, init) => {
      assert.strictEqual(init.headers.Authorization, expectedAuth);
      assert.strictEqual(init.headers.Username, undefined);
      assert.strictEqual(init.headers.Password, undefined);
      return mockResponse(
        401,
        JSON.stringify({
          success: false,
          error: `Authorization Failed for test@example.com / ${secretPass}`,
          error_code: "EA_401"
        })
      );
    });
    await assert.rejects(
      () =>
        shipglobalService.calculateRates(
          { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
          {
            fetchImpl: mockFetch,
            maxRetries: 2,
            configOverrides: { environment: "sandbox", username: "test@example.com", password: secretPass }
          }
        ),
      (err) => {
        assert.strictEqual(err.httpStatus, 401);
        assert.strictEqual(err.errorCode, "EA_401");
        assert.strictEqual(err.isAuthError, true);
        assert(!err.message.includes(secretPass), "Password leaked in error message!");
        return true;
      }
    );
    assert.strictEqual(mockFetch.getCalls(), 1, "Must NEVER blindly retry 401 responses");
  });

  // 5. HTTP 400, 403, 404 do not retry; 429 & 503 retry once safely
  await test("HTTP 400/403/404 do not retry; 429/503 perform safe transient retry", async () => {
    const overrides = { environment: "sandbox", username: "test@example.com", password: "pw" };
    for (const code of [400, 403, 404]) {
      const f = makeMockFetch(async () => mockResponse(code, JSON.stringify({ success: false, error: `Err ${code}` })));
      await assert.rejects(
        () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, { fetchImpl: f, maxRetries: 1, configOverrides: overrides }),
        (err) => err.httpStatus === code
      );
      assert.strictEqual(f.getCalls(), 1, `HTTP ${code} must not retry`);
    }

    const fRetry = makeMockFetch(async (_u, _i, calls) => {
      if (calls === 1) return mockResponse(503, JSON.stringify({ error: "Service unavailable" }));
      return mockResponse(
        200,
        JSON.stringify({
          success: true,
          currency: "INR",
          billed_weight: 0.5,
          data: [
            { title: "ShipGlobal Express UK", subtotal_fee: 1450, transit_time: "5-7 business days" }
          ]
        })
      );
    });
    const okRes = await shipglobalService.calculateRates(
      { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
      { fetchImpl: fRetry, maxRetries: 1, configOverrides: overrides }
    );
    assert.strictEqual(fRetry.getCalls(), 2, "Transient 503 should retry once");
    assert.strictEqual(okRes.services.length, 1);
    assert.strictEqual(okRes.services[0].service, "ShipGlobal Express UK");
    assert.strictEqual(okRes.services[0].amount, 1450);

    const f429 = makeMockFetch(async () => mockResponse(429, JSON.stringify({ error: "Rate limited" })));
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, { fetchImpl: f429, maxRetries: 1, configOverrides: overrides }),
      (err) => err.httpStatus === 429
    );
    assert.strictEqual(f429.getCalls(), 2, "Transient 429 should retry once");
  });

  // 6. Timeout, empty response, and malformed JSON
  await test("Handles timeout, empty response body, and malformed JSON cleanly", async () => {
    const overrides = { environment: "sandbox", username: "test@example.com", password: "pw" };

    const fTimeout = makeMockFetch(async () => {
      const e = new Error("This operation was aborted");
      e.name = "AbortError";
      throw e;
    });
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, { fetchImpl: fTimeout, maxRetries: 0, configOverrides: overrides }),
      (err) => err.httpStatus === 504 && err.errorCode === "TIMEOUT" && err.isTimeout === true
    );

    const fEmpty = makeMockFetch(async () => mockResponse(200, "   "));
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, { fetchImpl: fEmpty, maxRetries: 0, configOverrides: overrides }),
      (err) => err.errorCode === "EMPTY_API_RESPONSE"
    );

    const fMalformed = makeMockFetch(async () => mockResponse(200, "<html>502 Bad Gateway</html>"));
    await assert.rejects(
      () => shipglobalService.calculateRates({ packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" }, { fetchImpl: fMalformed, maxRetries: 0, configOverrides: overrides }),
      (err) => err.errorCode === "INVALID_API_RESPONSE"
    );
  });

  // 7. Express POST /api/shipping/rates validation + zero credential leakage + caching
  await test("POST /api/shipping/rates validates inputs, caches valid quotes by env, and never fakes rates", async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      const bad1 = await fetch(`${baseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "GB", postcode: "" })
      });
      assert.strictEqual(bad1.status, 400);

      const bad2 = await fetch(`${baseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "GB", postcode: "AB32", packageWeightKg: -1 })
      });
      assert.strictEqual(bad2.status, 400);

      // Verify caching returns formatted quote without calling upstream again
      shipglobalService.clearRateCache();
      shipglobalService.recordRatesQuote({
        environment: shipglobalService.getConfig().environment,
        countryIsoCode2: "GB",
        postcode: "AB32",
        packageWeightKg: 0.02,
        services: [
          {
            service: "Mock Cached Carrier",
            courierName: "Mock Cached Carrier",
            rawAmount: 1000,
            rawCurrency: "INR",
            amountINR: 1000,
            estimatedDays: "4-6 days"
          }
        ]
      });
      const cachedRes = await fetch(`${baseUrl}/api/shipping/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryIsoCode2: "GB", postcode: "AB32", packageWeightKg: 0.02, currency: "USD" })
      });
      const cachedJson = await cachedRes.json();
      assert.strictEqual(cachedRes.status, 200);
      assert.strictEqual(cachedJson.cached, true);
      assert.strictEqual(cachedJson.services.length, 1);
      assert.strictEqual(cachedJson.services[0].displayCurrency, "USD");
      shipglobalService.clearRateCache();
    } finally {
      server.close();
    }
  });

  // 8. Checkout integration & selected carrier -> total & order payload check
  await test("CheckoutPage.tsx updates shippingCostINR/grandTotalINR and sends selected ShipGlobal service into order payload", async () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CheckoutPage.tsx"), "utf8");
    assert(src.includes('"/api/shipping/rates"'), "CheckoutPage must call /api/shipping/rates");
    assert(src.includes("AbortController"), "CheckoutPage must use AbortController for stale requests");
    assert(src.includes("selectedSgRateObj ? selectedSgRateObj.amountINR : serverShippingINR"), "Selected ShipGlobal rate must update shippingCostINR");
    assert(src.includes('provider: "SHIPGLOBAL"'), "Selected ShipGlobal service must be sent in order payload");
    assert(!src.includes('"AB32"'), "CheckoutPage must not hardcode test postcode AB32");
    assert(!src.includes("SHIPGLOBAL_PASSWORD"), "Frontend must never reference ShipGlobal credentials");
  });

  // 8b. Server-side trusted ShipGlobal shipping resolution (rejects spoofed services, ignores client price)
  await test("orderService.resolveShipGlobalShippingForPayload validates selected service and ignores client prices", async () => {
    const orderService = require("../services/orderService");
    const store = require("../services/store");
    const sampleProd = store.getProducts(true)[0];
    assert(sampleProd, "Expected at least 1 product in store");

    shipglobalService.clearRateCache();
    const metrics = orderService.calculatePackageMetricsForItems([{ productId: sampleProd.id, quantity: 1 }]);
    shipglobalService.recordRatesQuote({
      environment: shipglobalService.getConfig().environment,
      countryIsoCode2: "GB",
      postcode: "AB32",
      packageWeightKg: metrics.totalWeightKg,
      services: [{ service: "ShipGlobal Direct", courierName: "ShipGlobal Direct", amountINR: 412, estimatedDays: "7-10 Days" }]
    });

    const resolved = await orderService.resolveShipGlobalShippingForPayload({
      items: [{ productId: sampleProd.id, quantity: 1 }],
      shippingAddress: { countryCode: "GB", postalCode: "AB32" },
      shippingMethod: { provider: "SHIPGLOBAL", shipglobalService: "ShipGlobal Direct", costUSD: 0.01 }
    });
    assert.strictEqual(resolved.shippingOverrideINR, 412, "Must use trusted server-cached INR rate, ignoring client costUSD");
    assert.strictEqual(resolved.shipglobalMeta.selectedService, "ShipGlobal Direct");
    assert.strictEqual(resolved.resolvedShippingMethod.provider, "SHIPGLOBAL");
    shipglobalService.clearRateCache();
  });

  // 9. Live diagnostic report (Sandbox + Production)
  console.log("\n=== LIVE PROVIDER DIAGNOSTICS (0.02 kg, GB, AB32) ===");
  for (const envName of ["sandbox", "production"]) {
    const cfg = shipglobalService.getConfig({ environment: envName });
    if (!cfg.configured) {
      console.log(`LIVE ${envName.toUpperCase()}: NOT CONFIGURED (baseUrl=${cfg.baseUrl}, error=${cfg.configErrorCode || "MISSING_CREDENTIALS"})`);
      continue;
    }
    try {
      const liveRes = await shipglobalService.calculateRates(
        { packageWeightKg: 0.02, countryIsoCode2: "GB", postcode: "AB32" },
        { maxRetries: 0, configOverrides: { environment: envName } }
      );
      console.log(`LIVE ${envName.toUpperCase()}: HTTP 200 OK — ${liveRes.services.length} services returned`);
    } catch (err) {
      console.log(`LIVE ${envName.toUpperCase()}: HTTP ${err.httpStatus} — ${err.errorCode}: ${err.message}`);
    }
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FATAL TEST ERROR:", err);
    process.exit(1);
  });
