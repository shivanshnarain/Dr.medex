/**
 * DR.MEDEX — Global Cleanup, Dynamic Footer CMS, World Map & Market Config Verification Suite
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");

const siteSettingsService = require("../services/siteSettingsService");
const orderService = require("../services/orderService");
const store = require("../services/store");
const apiRouter = require("../routes/api");
const adminRouter = require("../routes/admin");

async function runTests() {
  console.log("🚀 Running Global Map, Dynamic Footer CMS & Cleanup Verification Suite...\n");
  const dbJsonPath = path.join(__dirname, "../data/db.json");
  const clientDbJsonPath = path.join(__dirname, "../../client/server/data/db.json");
  const initialDbJson = fs.readFileSync(dbJsonPath, "utf8");
  const initialClientDbJson = fs.existsSync(clientDbJsonPath) ? fs.readFileSync(clientDbJsonPath, "utf8") : null;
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

  await test("Part 1: WorldwideNetworkPage & ContactPage removed with zero dead customer routes/links", async () => {
    const pagesDir = path.join(__dirname, "../../client/src/pages");
    assert.ok(!fs.existsSync(path.join(pagesDir, "WorldwideNetworkPage.tsx")));
    assert.ok(!fs.existsSync(path.join(pagesDir, "ContactPage.tsx")));

    const appSrc = fs.readFileSync(path.join(__dirname, "../../client/src/App.tsx"), "utf8");
    const footerSrc = fs.readFileSync(path.join(__dirname, "../../client/src/components/Footer.tsx"), "utf8");
    const countrySrc = fs.readFileSync(path.join(__dirname, "../../client/src/pages/CountryPage.tsx"), "utf8");

    assert.ok(!appSrc.includes("/worldwide-network"));
    assert.ok(!appSrc.includes("/contact"));
    assert.ok(!footerSrc.includes("/worldwide-network"));
    assert.ok(!footerSrc.includes("/contact"));
    assert.ok(!footerSrc.includes("View Full Catalog"));
    assert.ok(!footerSrc.includes("Global Hub Map"));
    assert.ok(!countrySrc.includes("/worldwide-network"));
    assert.ok(!countrySrc.includes("/contact"));
  });

  await test("Part 3: Shared Company Settings sanitize XSS, validate email, preserve defaults & require admin auth", async () => {
    const initial = await siteSettingsService.getCompanySettings();
    assert.strictEqual(initial.companyName, "DR.MEDEX");
    assert.strictEqual(initial.city, "Boston");
    assert.strictEqual(initial.salesEmail, "sales@drmedex.com");

    const updated = await siteSettingsService.updateCompanySettings(
      {
        city: "<b>London</b>",
        primaryHotline: "+44 20 7946 0000",
        salesEmail: "uk-sales@drmedex.com"
      },
      "admin@drmedex.com"
    );
    assert.strictEqual(updated.city, "London");
    assert.strictEqual(updated.primaryHotline, "+44 20 7946 0000");
    assert.strictEqual(updated.salesEmail, "uk-sales@drmedex.com");
    assert.strictEqual(updated.companyName, "DR.MEDEX"); // Preserved existing field

    let invalidEmailBlocked = false;
    try {
      await siteSettingsService.updateCompanySettings({ salesEmail: "not-an-email" }, "admin");
    } catch {
      invalidEmailBlocked = true;
    }
    assert.ok(invalidEmailBlocked);

    // Restore default values in memory after test
    await siteSettingsService.updateCompanySettings(
      {
        city: initial.city,
        primaryHotline: initial.primaryHotline,
        salesEmail: initial.salesEmail
      },
      "test-restore"
    );
  });

  await test("Part 3 & 5 Backend HTTP Auth Guard: /api/admin/company-settings & /api/admin/markets reject unauthenticated requests", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", apiRouter);
    app.use("/api/admin", adminRouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    try {
      const pubRes = await fetch(`http://127.0.0.1:${port}/api/company-settings`);
      const pubJson = await pubRes.json();
      assert.strictEqual(pubRes.status, 200);
      assert.strictEqual(pubJson.success, true);

      const unauthComp = await fetch(`http://127.0.0.1:${port}/api/admin/company-settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: "HackerCity" })
      });
      assert.ok(unauthComp.status === 401 || unauthComp.status === 403);

      const unauthMkt = await fetch(`http://127.0.0.1:${port}/api/admin/markets`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ market: { code: "ZZ", name: "Fake", currency: "USD" } })
      });
      assert.ok(unauthMkt.status === 401 || unauthMkt.status === 403);
    } finally {
      server.close();
    }
  });

  await test("Part 2: Dynamic Equipment Categories reflect create, rename, and deactivate via public API (includeEmpty=true)", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", apiRouter);
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    const origGetCategoriesAsync = store.getCategoriesAsync;
    store.getCategoriesAsync = async (includeInactive = false) => store.getCategories(includeInactive);
    try {
      const catSlug = `temp-test-footer-${Date.now()}`;
      const catId = catSlug;
      // Add temporary category cleanly to in-memory list
      const allCats = store.getAllCategories();
      allCats.push({
        id: catId,
        slug: catSlug,
        name: "Temp Footer Monitor",
        status: "ACTIVE",
        active: true,
        displayOrder: 998,
        subcategories: []
      });

      const res1 = await fetch(`http://127.0.0.1:${port}/api/categories?includeEmpty=true`);
      const json1 = await res1.json();
      assert.ok(json1.categories.some((c) => c.slug === catSlug && c.name === "Temp Footer Monitor"));

      // Rename
      const target = allCats.find((c) => c.id === catId);
      target.name = "Renamed Footer Monitor";
      const res2 = await fetch(`http://127.0.0.1:${port}/api/categories?includeEmpty=true`);
      const json2 = await res2.json();
      assert.ok(json2.categories.some((c) => c.slug === catSlug && c.name === "Renamed Footer Monitor"));

      // Deactivate -> must disappear from public footer API
      target.status = "INACTIVE";
      target.active = false;
      const res3 = await fetch(`http://127.0.0.1:${port}/api/categories?includeEmpty=true`);
      const json3 = await res3.json();
      assert.ok(!json3.categories.some((c) => c.slug === catSlug));

      // Remove test artifact
      const removeIdx = allCats.findIndex((c) => c.id === catId);
      if (removeIdx !== -1) allCats.splice(removeIdx, 1);
    } finally {
      store.getCategoriesAsync = origGetCategoriesAsync;
      server.close();
    }
  });

  await test("Part 4 & 5: Admin Market Configuration supports adding/deactivating markets & Mode 2 country price override", async () => {
    const res = await siteSettingsService.upsertMarket(
      {
        code: "SE",
        name: "Sweden",
        flag: "🇸🇪",
        currency: "EUR",
        symbol: "€",
        locale: "sv-SE",
        active: true
      },
      "admin@drmedex.com"
    );
    assert.ok(res.markets.some((m) => m.code === "SE" && m.currency === "EUR"));

    // Mode 2 Market Price Override test on temporary clone of a real active in-stock product
    const dbProducts = store.getProducts({ includeInactive: true });
    const sample = dbProducts.find(
      (p) => p.basePrice > 0 && (p.status || "ACTIVE") === "ACTIVE" && Number(p.stock ?? p.stockQuantity ?? 0) >= 5
    );
    assert.ok(sample);
    const originalOverrides = sample.marketPrices;
    store.updateProduct(sample.id, {
      marketPrices: {
        GB: { price: 777.5, currency: "GBP" }
      }
    });

    try {
      const calcGB = orderService.validateAndCalculateOrder({
        items: [{ productId: sample.id, quantity: 2 }],
        currency: "GBP",
        shippingMethod: "STANDARD_AIR",
        shippingAddress: { countryCode: "GB", country: "United Kingdom" }
      });
      assert.strictEqual(calcGB.items[0].pricingMode, "MARKET_OVERRIDE");
      assert.strictEqual(calcGB.items[0].unitPriceDisplay, 777.5);
      assert.strictEqual(calcGB.pricing.subtotal, 1555);
      assert.strictEqual(calcGB.pricing.currency, "GBP");

      // Without override -> falls back cleanly to Mode 1 INR FX conversion
      const calcUS = orderService.validateAndCalculateOrder({
        items: [{ productId: sample.id, quantity: 1 }],
        currency: "USD",
        shippingMethod: "STANDARD_AIR",
        shippingAddress: { countryCode: "US", country: "United States" }
      });
      assert.strictEqual(calcUS.items[0].pricingMode, "FX_CONVERTED");
      assert.strictEqual(calcUS.pricing.currency, "USD");
    } finally {
      store.updateProduct(sample.id, { marketPrices: originalOverrides });
    }

    // Restore default markets list cleanly
    const restored = (await siteSettingsService.getMarkets(true)).filter((m) => m.code !== "SE");
    await siteSettingsService.saveMarkets(restored, "test-restore");
  });

  await test("Part 4: WorldMapCountryModal & Footer selector refinement + authoritative RUB/PKR currency consistency", async () => {
    const modalSrc = fs.readFileSync(
      path.join(__dirname, "../../client/src/components/WorldMapCountryModal.tsx"),
      "utf8"
    );
    const footerSrc = fs.readFileSync(
      path.join(__dirname, "../../client/src/components/Footer.tsx"),
      "utf8"
    );
    const cssSrc = fs.readFileSync(
      path.join(__dirname, "../../client/src/index.css"),
      "utf8"
    );
    const currencyCtxSrc = fs.readFileSync(
      path.join(__dirname, "../../client/src/context/CurrencyContext.tsx"),
      "utf8"
    );
    const currencySvc = require("../services/currencyService");

    // WorldMapCountryModal green theme, single selection, zoom, flag overlay, and homepage navigation
    assert.ok(modalSrc.includes("world-atlas/countries-110m.json"));
    assert.ok(modalSrc.includes("geoNaturalEarth1"));
    assert.ok(modalSrc.includes("setCountry"));
    assert.ok(!modalSrc.includes('"South Asia"'));
    assert.ok(modalSrc.includes("Select Country"));
    assert.ok(!modalSrc.includes("Select Country / Region Market"));
    assert.ok(!modalSrc.includes("Active Market:"));
    assert.ok(!modalSrc.includes("Click any country on the map"));
    assert.ok(!modalSrc.includes("190+ Countries Supported"));
    assert.ok(!modalSrc.includes("checkout update automatically"));
    assert.ok(modalSrc.includes('stroke="#7AA05A"'), "Country boundary lines must use MEDEX light-green #7AA05A");
    assert.ok(modalSrc.includes('"#2D5A4A"'), "Selected country must highlight using DR. brand dark-green #2D5A4A");
    assert.ok(modalSrc.includes("activeSelectionCode"), "Single selection code enforced across map & list");
    assert.ok(modalSrc.includes("World View"), "World View reset button must be present");
    assert.ok(modalSrc.includes("zoomTransform.focus.centroid"));
    assert.ok(modalSrc.includes('navigate("/")'));
    assert.ok(modalSrc.includes("resolveCountryByCode"));

    // Footer & AccountPage green floating "Select Country ->" control and reused modal
    const accountSrc = fs.readFileSync(
      path.join(__dirname, "../../client/src/pages/AccountPage.tsx"),
      "utf8"
    );
    assert.ok(footerSrc.includes("Select More Countries"));
    assert.ok(footerSrc.includes("ArrowRight"));
    assert.ok(footerSrc.includes("animate-country-float"));
    assert.ok(footerSrc.includes("text-[#7AA05A]"));
    assert.ok(!footerSrc.includes("Select Country / Region"));
    assert.ok(accountSrc.includes("Select Country for Pricing"));
    assert.ok(accountSrc.includes("Choose your country to view product prices in your local currency."));
    assert.ok(accountSrc.includes("WorldMapCountryModal"));
    assert.ok(!accountSrc.includes('id="account-country-select"'));
    assert.ok(cssSrc.includes("@keyframes countryFloat"));
    assert.ok(cssSrc.includes("prefers-reduced-motion: reduce"));

    // Authoritative currency rate coverage for Russia (RUB) & Pakistan (PKR)
    const rateInfo = currencySvc.getExchangeRates();
    assert.ok(rateInfo.rates.RUB > 0, "RUB rate missing in currencyService");
    assert.ok(rateInfo.rates.PKR > 0, "PKR rate missing in currencyService");
    assert.ok(currencyCtxSrc.includes("RUB:"), "RUB missing in CurrencyContext");
    assert.ok(currencyCtxSrc.includes("PKR:"), "PKR missing in CurrencyContext");
  });

  await test("Part 5: Exact FX conversion formula (INR ₹92.95 -> USD/GBP/RUB/AUD/CAD/EUR/JPY/KWD), ISO precision & API failure fallback", async () => {
    const currencySvc = require("../services/currencyService");
    const countryGeoList = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../../client/src/data/geo/countries.json"), "utf8")
    );

    // 1. Deterministic live refresh test (1 USD = ₹92.95 -> 1 INR = 1/92.95 USD)
    currencySvc._resetForTest();
    const mockRates = {
      INR: 1,
      USD: 1 / 92.95,
      GBP: 0.0086,
      RUB: 0.893232,
      AUD: 0.01674,
      CAD: 0.01501,
      EUR: 0.00991,
      JPY: 1.652,
      KWD: 0.003363
    };
    await currencySvc.syncLiveRates(true, {
      fetchFn: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          result: "success",
          time_last_update_unix: 1796256151,
          time_next_update_unix: 1796343661,
          rates: mockRates
        })
      })
    });

    const refreshedState = currencySvc.getExchangeRates();
    assert.strictEqual(refreshedState.rateStatus, "LIVE_REFRESHED");
    assert.strictEqual(refreshedState.isCachedFallback, false);
    assert.ok(refreshedState.providerLastUpdatedAt, "Provider last update timestamp must be stored");

    // 2. Verify exact ₹92.95 INR -> INR / USD / GBP / RUB / AUD / CAD / EUR / JPY / KWD conversions
    assert.strictEqual(currencySvc.convertPrice(92.95, "INR"), 92.95, "Base INR must remain ₹92.95");
    assert.strictEqual(currencySvc.convertPrice(92.95, "USD"), 1.0, "₹92.95 at 1 USD = ₹92.95 must convert to $1.00");
    assert.strictEqual(currencySvc.convertPrice(92.95, "GBP"), 0.8, "₹92.95 at 0.0086 must round cleanly to £0.80");
    assert.strictEqual(currencySvc.convertPrice(92.95, "RUB"), 83.03, "RUB precision = 2 decimals");
    assert.strictEqual(currencySvc.convertPrice(92.95, "AUD"), 1.56, "AUD precision = 2 decimals");
    assert.strictEqual(currencySvc.convertPrice(92.95, "CAD"), 1.4, "CAD precision = 2 decimals");
    assert.strictEqual(currencySvc.convertPrice(92.95, "JPY"), 154, "JPY must format with 0 decimals");
    assert.strictEqual(currencySvc.convertPrice(92.95, "KWD"), 0.313, "KWD must use 3 decimals");

    // 3. Shared EUR countries resolve identically
    const germany = countryGeoList.find((c) => c.code === "DE");
    const france = countryGeoList.find((c) => c.code === "FR");
    assert.strictEqual(germany.currency, "EUR");
    assert.strictEqual(france.currency, "EUR");
    assert.strictEqual(
      currencySvc.convertPrice(92.95, germany.currency),
      currencySvc.convertPrice(92.95, france.currency)
    );

    // 4. Intl.NumberFormat output checks
    assert.ok(currencySvc.formatPrice(154, "JPY").includes("154") && !currencySvc.formatPrice(154, "JPY").includes("."));
    assert.ok(currencySvc.formatPrice(0.313, "KWD").includes("0.313"));
    assert.ok(currencySvc.formatPrice(1.4, "CAD").includes("CA$"));
    assert.ok(currencySvc.formatPrice(1.56, "AUD").includes("A$"));

    // 5. Missing currency must NEVER return 1.0 (₹1 != $1 safety)
    assert.strictEqual(currencySvc.getRateForCurrency("ZZZ"), null);
    assert.strictEqual(currencySvc.convertPrice(92.95, "ZZZ"), null);

    // 6. Failure fallback: API down after valid sync preserves last stored valid rates & marks LAST_KNOWN_STORED
    await currencySvc.syncLiveRates(true, {
      fetchFn: async () => {
        throw new Error("Simulated upstream API outage");
      }
    });
    const failedFallbackState = currencySvc.getExchangeRates();
    assert.strictEqual(failedFallbackState.rateStatus, "LAST_KNOWN_STORED");
    assert.strictEqual(failedFallbackState.isCachedFallback, true);
    assert.strictEqual(currencySvc.convertPrice(92.95, "USD"), 1.0, "Must keep previously stored valid USD rate");

    currencySvc._resetForTest();
  });

  await new Promise((r) => setTimeout(r, 150));
  fs.writeFileSync(dbJsonPath, initialDbJson);
  if (initialClientDbJson !== null) fs.writeFileSync(clientDbJsonPath, initialClientDbJson);
  console.log(`\n📊 Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
