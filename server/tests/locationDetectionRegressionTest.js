/**
 * Regression Tests for DR.MEDEX Geolocation, Reverse-Geocoding Validation & Checkout Country Sync
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const app = require("../index");
const locationService = require("../services/locationService");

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

  await test("Coordinate validation rejects India->GB mismatch and UK->IN mismatch", async () => {
    assert.strictEqual(locationService.validateCoordinatesAgainstCountry(28.6139, 77.2090, "IN"), true);
    assert.strictEqual(locationService.validateCoordinatesAgainstCountry(28.6139, 77.2090, "GB"), false);
    assert.strictEqual(locationService.validateCoordinatesAgainstCountry(19.0760, 72.8777, "GB"), false);
    assert.strictEqual(locationService.validateCoordinatesAgainstCountry(51.5074, -0.1278, "GB"), true);
    assert.strictEqual(locationService.validateCoordinatesAgainstCountry(51.5074, -0.1278, "IN"), false);
  });

  await test("Rejects invalid (0, 0) and out-of-range coordinates", async () => {
    await assert.rejects(() => locationService.reverseGeocode(0, 0), /Invalid latitude/);
    await assert.rejects(() => locationService.reverseGeocode(95, 200), /Invalid latitude/);
  });

  await test("Live India reverse-geocode (Delhi 28.6139, 77.2090) returns India (IN), never England/GB", async () => {
    const res = await locationService.reverseGeocode(28.6139, 77.2090, 20);
    assert.strictEqual(res.countryCode, "IN");
    assert.strictEqual(res.country, "India");
    assert.strictEqual(res.countryData.dialCode, "+91");
  });

  await test("Live UK reverse-geocode (London 51.4975, -0.1357) returns United Kingdom (GB)", async () => {
    const res = await locationService.reverseGeocode(51.4975, -0.1357, 25);
    assert.strictEqual(res.countryCode, "GB");
    assert.strictEqual(res.country, "United Kingdom");
    assert.strictEqual(res.countryData.dialCode, "+44");
  });

  await test("IP approximate fallback marks isApproximate=true and never fabricates street/postcode", async () => {
    const ipIn = locationService.detectApproximateIpLocation({
      "x-vercel-ip-country": "IN",
      "x-vercel-ip-city": "Mumbai",
      "x-vercel-ip-country-region": "MH"
    });
    assert.strictEqual(ipIn.isApproximate, true);
    assert.strictEqual(ipIn.sourceType, "ip_approximate");
    assert.strictEqual(ipIn.countryCode, "IN");
    assert.strictEqual(ipIn.postalCode, "");
    assert.strictEqual(ipIn.streetAddress, "");
  });

  await test("GET /api/location/ip-fallback endpoint responds cleanly", async () => {
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/location/ip-fallback`, {
        headers: { "x-vercel-ip-country": "GB", "x-vercel-ip-city": "Aberdeen" }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.isApproximate, true);
      assert.strictEqual(data.countryCode, "GB");
    } finally {
      server.close();
    }
  });

  await test("CheckoutPage clears stale city/state/postcode and quote state when country changes without exposing carrier rate lists", async () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/CheckoutPage.tsx"), "utf8");
    assert(src.includes("countryChanged"), "handleLocationDetected must detect country changes and clear stale fields");
    assert(src.includes("setQuoteBlocked(false)"), "Changing country must reset stale shipping quote state");
    assert(!src.includes("/api/shipping/rates"), "CheckoutPage must never expose carrier-by-carrier shipping rate lists to customers");
    assert(src.includes("isIndiaTz && resolvedCode && resolvedCode !== \"IN\""), "Must guard against coarse IP proxy UK mismatch for India timezone");
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FATAL:", err);
    process.exit(1);
  });
