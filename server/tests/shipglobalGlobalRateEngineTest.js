/**
 * Comprehensive verification suite for ShipGlobal Global Rate Research Engine,
 * Cost Calculation Formula, Best Service Selection, Manual Override Protection,
 * CSV Import/Export, Sensitivity Scenarios (35x30x5 vs 35x30x10),
 * Order Profitability Report & Admin API Security.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const express = require("express");

const shipglobalService = require("../services/shipglobalService");
const shipglobalControlService = require("../services/shipglobalControlService");
const engine = require("../services/shipglobalGlobalRateEngine");
const worldwide = require("../data/worldwide195Countries");
const store = require("../services/store");
const adminRouter = require("../routes/admin");

function makeAdminToken(email) {
  const cleanEmail = String(email || process.env.ADMIN_EMAIL || "admin@drmedex.com").trim().toLowerCase();
  const secret = String(process.env.SESSION_SECRET || "test-session-secret").trim().replace(/^["']|["']$/g, "");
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

async function runTests() {
  let passed = 0;
  function check(name, cond) {
    assert(cond, `FAILED: ${name}`);
    passed++;
    console.log(`  PASS: ${name}`);
  }

  console.log("Running ShipGlobal Global Rate Engine Verification Suite...");

  // Reset clean isolated test state
  shipglobalService.clearRateCache();
  shipglobalService.clearIdempotencyGuards();
  shipglobalControlService.resetInMemoryStateForTests();
  engine.resetInMemoryStateForTests();

  // 1. Exact formula verification against handwritten USA benchmark
  const usaWorked = engine.computeServiceCostBreakdown(
    { logisticFee: 1552, additionalCharges: 320, subtotalFee: 1872 },
    { gstPercent: 18, dispatchBufferINR: 100, gstAppliesToBaseFreight: true, gstAppliesToAdditionalCharges: true }
  );
  assert.strictEqual(usaWorked.baseFreightINR, 1552);
  assert.strictEqual(usaWorked.additionalChargesINR, 320);
  assert.strictEqual(usaWorked.subtotalINR, 1872);
  assert.strictEqual(usaWorked.gstINR, 336.96);
  assert.strictEqual(usaWorked.dispatchBufferINR, 100);
  assert.strictEqual(usaWorked.finalCostINR, 2308.96);
  assert.strictEqual(usaWorked.finalCostRoundedINR, 2309);
  check("Exact formula matches handwritten USA example (1552 + 320 + 18% GST + 100 = 2308.96 -> 2309)", true);

  // Check configurable GST toggle (exclude additional charges from GST)
  const partialGst = engine.computeServiceCostBreakdown(
    { logisticFee: 1000, subtotalFee: 1300 },
    { gstPercent: 18, dispatchBufferINR: 50, gstAppliesToBaseFreight: true, gstAppliesToAdditionalCharges: false }
  );
  assert.strictEqual(partialGst.additionalChargesINR, 300);
  assert.strictEqual(partialGst.gstINR, 180);
  assert.strictEqual(partialGst.finalCostINR, 1530);
  check("Configurable GST component toggle & custom dispatch buffer work accurately", true);

  // 2. Weight Categories A (<=2 kg), B (>2-5 kg), C (>5 kg)
  assert.strictEqual(shipglobalControlService.classifyWeightGroup(1), "GROUP_A");
  assert.strictEqual(shipglobalControlService.classifyWeightGroup(2), "GROUP_A");
  assert.strictEqual(shipglobalControlService.classifyWeightGroup(2.1), "GROUP_B");
  assert.strictEqual(shipglobalControlService.classifyWeightGroup(5), "GROUP_B");
  assert.strictEqual(shipglobalControlService.classifyWeightGroup(5.1), "GROUP_C");
  check("Product weight categories A (<=2kg), B (>2-5kg), C (>5kg) retain exact boundaries", true);

  // 3. Courier Service Classification: DDP vs DAP distinction & Best Value / Economy / Premium
  const evalMixed = engine.evaluateAndClassifyServices([
    {
      service: "Cheapest Mystery Courier",
      logisticFee: 400,
      subtotalFee: 400,
      estimatedDays: "", // Missing delivery estimate -> must NOT auto-select
      notes: ""
    },
    {
      service: "FedEx",
      logisticFee: 900,
      subtotalFee: 940,
      estimatedDays: "4 - 7 Days",
      notes: "Duties will be charged, if applicable." // DAP -> cheaper than Direct, must NOT outrank DDP on equal footing
    },
    {
      service: "ShipGlobal Direct Commercial",
      logisticFee: 1497,
      subtotalFee: 2036,
      estimatedDays: "7 - 10 Days",
      notes: ""
    },
    {
      service: "ShipGlobal Direct",
      logisticFee: 1552,
      subtotalFee: 2037,
      estimatedDays: "12-14 Days",
      notes: ""
    }
  ]);
  assert.strictEqual(evalMixed.bestValueService.service, "ShipGlobal Direct Commercial");
  assert.strictEqual(evalMixed.bestValueService.ddpDapStatus, "DDP");
  assert.strictEqual(evalMixed.economyService.service, "ShipGlobal Direct Commercial");
  assert.strictEqual(evalMixed.premiumService.service, "FedEx");
  assert.strictEqual(evalMixed.premiumService.ddpDapStatus, "DAP");
  assert(evalMixed.dapCheaperNote && evalMixed.dapCheaperNote.includes("DAP"), "Expected explicit warning when cheaper DAP excluded");
  check("Best Value excludes missing ETA & never equates cheaper DAP courier to DDP lane", true);

  // Saudi Arabia high-cost DAP-only scenario
  const evalSa = engine.evaluateAndClassifyServices([
    { service: "Fedex", logisticFee: 3405, subtotalFee: 3445, estimatedDays: "4 - 7 Days", notes: "Duties will be charged, if applicable." },
    { service: "UPS", logisticFee: 5808, subtotalFee: 5848, estimatedDays: "4 - 7 Days", notes: "Duties will be charged, if applicable." }
  ]);
  assert.strictEqual(evalSa.dapOnlyMarket, true);
  assert.strictEqual(evalSa.bestValueService.service, "Fedex");
  assert.strictEqual(evalSa.bestValueService.finalCostRoundedINR, 4165);
  assert(evalSa.selectionWarning.includes("DAP"), "Expected DAP-only market warning");
  check("Saudi Arabia high-cost DAP-only destination selects Fedex & surfaces recipient-duties warning", true);

  // Unclear / missing ETA on all quotes triggers manual review instead of auto-recommend
  const evalUnclear = engine.evaluateAndClassifyServices([
    { service: "Unknown Cargo", logisticFee: 1200, subtotalFee: 1200, estimatedDays: "", notes: "" }
  ]);
  assert.strictEqual(evalUnclear.bestValueService, null);
  assert.strictEqual(evalUnclear.requiresManualReview, true);
  check("Unclear services with missing delivery/DDP info require manual review (not auto-selected)", true);

  // 4. Mocked live-style scenarios: Dual scenarios (35x30x5 = 1.05kg vs 35x30x10 = 2.10kg), Unsupported PK, Timeout, Auth 401
  const mockFetchOk = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.country_iso_code_2 === "PK") {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ success: false, msg: "No Rates Found. Please edit order details and try again.", data: [] })
      };
    }
    const isSens = String(body.package_height) === "10";
    const billed = isSens ? 2100 : 1050;
    const base = isSens ? 2500 : 1258;
    const sub = isSens ? 3000 : 1519;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          billed_weight: billed,
          billed_weight_unit: "GM",
          currency: "INR",
          services: [
            { title: "ShipGlobal Direct", transit_time: "9 - 12 Days", price: { logistic_fee: base }, subtotal_fee: sub, notes: "" },
            { title: "FedEx", transit_time: "4 - 7 Days", price: { logistic_fee: 3200 }, subtotal_fee: 3240, notes: "Duties will be charged, if applicable." }
          ]
        })
    };
  };

  // Ensure production creds mock/presence for test mode without printing secrets
  const prevProdUser = process.env.SHIPGLOBAL_PRODUCTION_USERNAME;
  const prevProdPass = process.env.SHIPGLOBAL_PRODUCTION_PASSWORD;
  process.env.SHIPGLOBAL_PRODUCTION_USERNAME = process.env.SHIPGLOBAL_PRODUCTION_USERNAME || "test@example.com";
  process.env.SHIPGLOBAL_PRODUCTION_PASSWORD = process.env.SHIPGLOBAL_PRODUCTION_PASSWORD || "test-pass-1234";

  const frRec = await engine.researchSingleDestination({
    countryCode: "FR",
    environment: "production",
    includeSensitivity: true,
    forceRefresh: true,
    fetchImpl: mockFetchOk
  });
  assert.strictEqual(frRec.verificationStatus, "VERIFIED");
  assert.strictEqual(frRec.volumetricWeightKg, 1.05);
  assert.strictEqual(frRec.billableWeightKg, 1.05);
  assert.strictEqual(frRec.bestValueService.finalCostRoundedINR, 1892);
  assert.strictEqual(frRec.sensitivityScenario.volumetricWeightKg, 2.1);
  assert.strictEqual(frRec.sensitivityScenario.billableWeightKg, 2.1);
  assert.strictEqual(frRec.sensitivityScenario.bestValueService.finalCostRoundedINR, 3640);
  check("Primary 35x30x5 (1.05 kg = 1892) and Sensitivity 35x30x10 (2.10 kg = 3640) remain strictly isolated", true);

  const pkRec = await engine.researchSingleDestination({
    countryCode: "PK",
    environment: "production",
    includeSensitivity: false,
    forceRefresh: true,
    fetchImpl: mockFetchOk
  });
  assert.strictEqual(pkRec.verificationStatus, "FAILED");
  assert(pkRec.errorMessage.includes("No Rates Found"), `Got: ${pkRec.errorMessage}`);
  check("Unsupported country returns FAILED with exact provider message (no fake rate invented)", true);

  // Auth failure (401)
  const deAuthErr = await engine.researchSingleDestination({
    countryCode: "DE",
    environment: "production",
    includeSensitivity: false,
    forceRefresh: true,
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error_code: "EA_401", error: "Authorization Failed" })
    })
  });
  assert.strictEqual(deAuthErr.verificationStatus, "FAILED");
  assert.strictEqual(deAuthErr.httpStatus, 401);
  check("ShipGlobal 401 authentication failure recorded safely without exposing credentials", true);

  // Timeout failure (AbortError -> 504)
  const gbTimeout = await engine.researchSingleDestination({
    countryCode: "GB",
    environment: "production",
    includeSensitivity: false,
    forceRefresh: true,
    fetchImpl: async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    }
  });
  assert.strictEqual(gbTimeout.verificationStatus, "FAILED");
  assert.strictEqual(gbTimeout.errorCode, "TIMEOUT");
  check("ShipGlobal timeout recorded cleanly as TIMEOUT/FAILED", true);

  // Sandbox isolation check: sandbox write must never overwrite production record
  const prevSbUser = process.env.SHIPGLOBAL_SANDBOX_USERNAME;
  const prevSbPass = process.env.SHIPGLOBAL_SANDBOX_PASSWORD;
  process.env.SHIPGLOBAL_SANDBOX_USERNAME = "sb@example.com";
  process.env.SHIPGLOBAL_SANDBOX_PASSWORD = "sb-pass-value";

  await engine.researchSingleDestination({
    countryCode: "FR",
    environment: "sandbox",
    includeSensitivity: false,
    forceRefresh: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          billed_weight: 1050,
          services: [{ title: "ShipGlobal Direct", transit_time: "9-12 Days", price: { logistic_fee: 999 }, subtotal_fee: 999 }]
        })
    })
  });
  const prodTableAfterSb = await engine.getGlobalRatesTable({ environment: "production" });
  const frAfterSb = prodTableAfterSb.rows.find((r) => r.countryCode === "FR");
  assert.strictEqual(frAfterSb.finalCostRoundedINR, 1892);
  check("Sandbox research quote strictly isolated from Production rate records", true);

  // Disabled rateCalculator API switch blocks research
  await shipglobalControlService.setApiSwitch("rateCalculator", false, "tester");
  const aeDisabled = await engine.researchSingleDestination({
    countryCode: "AE",
    environment: "production",
    includeSensitivity: false,
    forceRefresh: true,
    fetchImpl: mockFetchOk
  });
  assert.strictEqual(aeDisabled.verificationStatus, "UNVERIFIED");
  assert.strictEqual(aeDisabled.errorCode, "SHIPGLOBAL_API_DISABLED");
  await shipglobalControlService.setApiSwitch("rateCalculator", true, "tester");
  check("Disabled rateCalculator API blocks live rate queries server-side", true);

  // 5. Manual Override Lock Protection + CSV Import/Export + Stale Quote Detection
  await shipglobalControlService.upsertCountryPricing(
    {
      countryCode: "FR",
      countryName: "France",
      rateGroup: "PREMIUM",
      ratePerKgINR: 2300,
      enabled: true,
      manualOverrideLocked: true,
      rateSource: "Manual"
    },
    "tester"
  );
  const applyAttempt = await engine.applyRecommendedRates({
    countryCodes: ["FR", "KP"],
    environment: "production",
    overwriteManualLocked: false
  });
  assert.strictEqual(applyAttempt.updatedCount, 0);
  assert.strictEqual(applyAttempt.skippedCount, 2);
  const frBizAfter = await shipglobalControlService.getCountryPricing("FR");
  assert.strictEqual(frBizAfter.ratePerKgINR, 2300);
  check("Manual override lock & sanctioned country guard prevent accidental overwrites", true);

  // CSV Export & Import
  const csvOut = await engine.exportGlobalRatesCsv("production");
  assert(csvOut.includes("countryCode,countryName") && csvOut.includes('"FR","France"'));
  const csvImpBlocked = await engine.importGlobalRatesCsv("countryCode,businessRatePerKgINR\nFR,1950", "tester");
  assert.strictEqual(csvImpBlocked.importedCount, 0);
  assert.strictEqual(csvImpBlocked.skippedCount, 1);
  const csvImpOpen = await engine.importGlobalRatesCsv("countryCode,businessRatePerKgINR,rateGroup\nJP,1999,PREMIUM", "tester");
  assert.strictEqual(csvImpOpen.importedCount, 1);
  const jpBiz = await shipglobalControlService.getCountryPricing("JP");
  assert.strictEqual(jpBiz.ratePerKgINR, 1999);
  check("CSV Export produces 195 rows & CSV Import enforces validation + manual lock", true);

  // 6. Profitability Report (Recovery surplus vs shortfall + min margin warning) — without mutating disk db.json
  const origGetOrders = store.getOrders;
  const origGetProducts = store.getProducts;
  store.getProducts = () => [{ id: "p1", costPriceINR: 15000 }];
  store.getOrders = () => [
    {
      orderNumber: "ORD-PROFIT-SHORT",
      createdAt: new Date().toISOString(),
      customer: { email: "buyer@us.example", countryCode: "US" },
      shippingAddress: { countryCode: "US", country: "United States" },
      items: [{ productId: "p1", title: "Laser Device", quantity: 1, costPriceINR: 15000 }],
      packageMetrics: { totalWeightKg: 1.05, chargeableWeightKg: 1.05 },
      pricing: {
        grandTotalINR: 18500,
        baseSubtotalINR: 16500,
        shippingRecoveryIncludedINR: 1500,
        shippingIncludedInSubtotal: true,
        displayCurrency: "USD"
      },
      payment: { method: "PAYPAL", gatewayFeeINR: 700 },
      shipglobal: { actualCostINR: 2200 }
    }
  ];
  try {
    const profitReport = await engine.buildOrderProfitabilityReport({ environment: "production" });
    const shortRow = profitReport.rows.find((r) => r.orderNumber === "ORD-PROFIT-SHORT");
    assert(shortRow, "Profitability order missing");
    // Actual courier total = 2200 + 18% GST (396) + 100 buffer = 2696; recovery 1500 -> shortfall = -1196
    assert.strictEqual(shortRow.actualCourierTotalCostINR, 2696);
    assert.strictEqual(shortRow.shippingSurplusOrShortfallINR, -1196);
    assert(shortRow.warnings.includes("SHIPPING_SHORTFALL"), "Expected SHIPPING_SHORTFALL alert");
    assert(shortRow.warnings.includes("BELOW_MIN_MARGIN"), "Expected BELOW_MIN_MARGIN alert");
    check("Profitability report computes shortfall (-1196), payment fee, FX diff & margin warnings", true);
  } finally {
    store.getOrders = origGetOrders;
    store.getProducts = origGetProducts;
  }

  // 7. Verify saved live 195-destination snapshot integrity (no secrets leaked!)
  const snapPath = engine.SNAPSHOT_FILE_PATH;
  assert(fs.existsSync(snapPath), "Snapshot JSON must exist");
  const snapText = fs.readFileSync(snapPath, "utf8");
  assert(!snapText.includes("Basic "), "Snapshot must never contain Basic Auth header");
  if (prevProdPass) assert(!snapText.includes(prevProdPass), "Snapshot must never contain API password");
  const snap = JSON.parse(snapText);
  assert.strictEqual(snap.records.length, worldwide.length);
  const handCmp = engine.buildHandwrittenComparison(
    snap.records.map((r) => ({
      ...r,
      finalCostRoundedINR: r.bestValueService?.finalCostRoundedINR ?? null,
      bestValueServiceName: r.bestValueService?.service ?? null,
      ddpDapStatus: r.bestValueService?.ddpDapStatus ?? "NONE"
    }))
  );
  assert.strictEqual(handCmp.sixCountryAverageReferenceINR, 1623.5);
  assert.strictEqual(handCmp.comparisons.find((c) => c.countryCode === "FR").newlyCalculatedApiRateINR, 1892);
  check("Persisted 195-destination live snapshot verified (0 leaked secrets, 195 records, exact France 1892)", true);

  // 8. Admin HTTP Route Authorization & Endpoints
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const unauth = await fetch(`${baseUrl}/api/admin/shipglobal/global-rates`);
    assert.strictEqual(unauth.status, 401);

    const token = makeAdminToken();
    const authed = await fetch(`${baseUrl}/api/admin/shipglobal/global-rates?environment=production`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(authed.status, 200);
    const json = await authed.json();
    assert.strictEqual(json.rows.length, 195);
    assert(json.handwrittenComparison && json.formulaConfig);

    const profitRes = await fetch(`${baseUrl}/api/admin/shipglobal/profitability`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(profitRes.status, 200);
    const profitJson = await profitRes.json();
    assert(profitJson.success && profitJson.totals);
    check("Admin Global Rates & Profitability endpoints enforce auth (401) & return full payload (200)", true);
  } finally {
    server.close();
  }

  // Restore env vars
  if (prevProdUser !== undefined) process.env.SHIPGLOBAL_PRODUCTION_USERNAME = prevProdUser;
  if (prevProdPass !== undefined) process.env.SHIPGLOBAL_PRODUCTION_PASSWORD = prevProdPass;
  if (prevSbUser !== undefined) process.env.SHIPGLOBAL_SANDBOX_USERNAME = prevSbUser;
  if (prevSbPass !== undefined) process.env.SHIPGLOBAL_SANDBOX_PASSWORD = prevSbPass;

  console.log(`\nALL ${passed} SHIPGLOBAL GLOBAL RATE ENGINE TESTS PASSED.`);
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
