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

    // Mode 2 Market Price Override test on temporary clone of a real product
    const dbProducts = store.getProducts(true);
    const sample = dbProducts.find((p) => p.basePrice > 0);
    assert.ok(sample);
    const originalOverrides = sample.marketPrices;
    sample.marketPrices = {
      GB: { price: 777.5, currency: "GBP" }
    };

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
      sample.marketPrices = originalOverrides;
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

    // WorldMapCountryModal refinements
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
    assert.ok(!modalSrc.includes("bg-[#F6FAF7]"));
    assert.ok(!modalSrc.includes("border-[#DCECE3]"));
    assert.ok(modalSrc.includes("zoomTransform.focus.centroid"));
    assert.ok(modalSrc.includes('navigate("/")'));
    assert.ok(modalSrc.includes("resolveCountryByCode"));

    // Footer button refinement & CSS float animation
    assert.ok(footerSrc.includes("Select Country"));
    assert.ok(footerSrc.includes("ArrowRight"));
    assert.ok(footerSrc.includes("animate-country-float"));
    assert.ok(!footerSrc.includes("Select Country / Region"));
    assert.ok(!footerSrc.includes("bg-[#EAF5EF]"));
    assert.ok(!footerSrc.includes("border-[#7AA05A]/30"));
    assert.ok(cssSrc.includes("@keyframes countryFloat"));
    assert.ok(cssSrc.includes("prefers-reduced-motion: reduce"));

    // Authoritative currency rate coverage for Russia (RUB) & Pakistan (PKR)
    const rateInfo = currencySvc.getExchangeRates();
    assert.ok(rateInfo.rates.RUB > 0, "RUB rate missing in currencyService");
    assert.ok(rateInfo.rates.PKR > 0, "PKR rate missing in currencyService");
    assert.ok(currencyCtxSrc.includes("RUB:"), "RUB missing in CurrencyContext");
    assert.ok(currencyCtxSrc.includes("PKR:"), "PKR missing in CurrencyContext");
  });

  console.log(`\n📊 Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
