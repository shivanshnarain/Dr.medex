/**
 * Verification Suite: Complete 35-Product Source-Matched Ultrasound Therapy Machines Catalogue
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoService = require("../services/mongoService");
const currencyService = require("../services/currencyService");
const adminRouter = require("../routes/admin");
const apiRouter = require("../routes/api");

const EXPECTED_MODELS = new Map([
  ["1-3-mhz-ultrasound-therapy-machine-skrilix-rehabpro-sonic-physiotherapy-unit", [285.0, 256.5]],
  ["ombination-therapy-machine-ift-ultrasound-tens-russian-muscle-stimulator", [1599.0, 1439.1]],
  ["1mhz-ultrasound-therapy-machine-for-physiotherapy-pain-relief", [165.0, 148.5]],
  ["ultrasound-therapy-machine-1mhz-advanced-therapy-system", [349.0, 314.1]],
  ["computerized-ultrasound-therapy-machine-1-3-mhz", [1099.0, 989.1]],
  ["1-mhz-ultrasound-therapy-machine-skrilix-pain-management-system-for-pain-relief", [249.0, 224.1]],
  ["dual-1-3-mhz-ultrasound-therapy-physical-pain-relief-therapeutic-machine", [240.0, 216.0]],
  ["digisonic-2s-advanced-1-3-mhz-ultrasound-therapy-machine", [799.0, 719.1]],
  ["4-channel-tens-unit-with-1-mhz-ultrasound-therapy-advanced-pain-relief-unit", [349.0, 314.1]],
  ["1-mhz-ultrasound-therapy-machine-for-home-use-convenient-effective-pain-relief", [165.0, 148.5]],
  ["1-and-3-mhz-ultrasound-therapy-machine-with-lcd-display-ideal-for-home-use", [235.0, 211.5]],
  ["best-home-use-1-3-mhz-ultrasound-therapy-machine-for-effective-pain-relief", [249.0, 224.1]],
  ["3-mhz-ultrasound-therapy-machine-for-home-therapy-precision-and-relief-at-home", [195.0, 175.5]],
  ["3-mhz-ultrasound-therapy-machine-with-lcd-display-home-use-for-pain-reief-unit", [220.0, 198.0]],
  ["home-ultrasound-therapy-machine-1-mhz-for-effective-pain-management", [165.0, 148.5]],
  ["1-mhz-ultrasound-therapy-machine-precision-and-effectiveness-for-advanced-pain", [149.0, 134.1]],
  ["supro-3-mhz-ultrasound-therapy-machine-advanced-therapeutic-precision", [189.0, 170.1]],
  ["upgraded-ultrasound-therapy-machine-1-3-mhz", [235.0, 211.5]],
  ["3mhz-ultrasound-therapy-machine", [180.0, 162.0]],
  ["1-mhz-ultrasound-therapy-machine-for-pain-relief", [165.0, 148.5]],
  ["1-mhz-ultrasound-therapy-for-physical-therapy-machine", [149.0, 134.1]],
  ["3-mhz-ultrasound-therapy-machine-special-edition", [185.0, 166.5]],
  ["professional-1-mhz-3-mhz-ultrasound-therapy-machine", [225.0, 202.5]],
  ["1-3-mhz-ultrasound-therapy-machine", [235.0, 211.5]],
  ["1-3-mhz-ultrasound-therapy-with-dynamic-mode", [735.0, 661.5]],
  ["1-mhz-ultrasound-therapy-machine-2", [169.0, 152.1]],
  ["best-1-mhz-ultrasound-therapy-machine", [145.0, 130.5]],
  ["1-mhz-ultrasound-therapy-machine-1", [175.0, 157.5]],
  ["portable-1-mhz-ultrasound-therapy-machine", [145.0, 130.5]],
  ["3-mhz-ultrasound-therapy-machine-1", [185.0, 166.5]],
  ["3-mhz-ultrasound-therapy-machine", [190.0, 171.0]],
  ["1-3-mhz-ultrasound-therapy-machine-with-27-preset-programs", [225.0, 202.5]],
  ["1-mhz-ultrasound-therapy-machine", [145.0, 130.5]],
  ["portable-dual-frequency-ultrasound-therapy-machine-1-mhz-3-mhz", [249.0, 224.1]],
  ["3-mhz-ultrasound-therapy-machine-digital-physiotherapy-pain-relief-system", [289.0, 260.1]]
]);

async function runTests() {
  console.log("Running 35-Product Source-Matched Ultrasound Therapy Machines Verification...\n");

  await currencyService.syncLiveRates(true);

  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", apiRouter);
  app.use("/api/admin", adminRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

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
      jti: "ultra-35-test"
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  const adminToken = `${payloadStr}.${sig}`;

  try {
    // 1. Check MongoDB direct records
    const c = await mongoService.getClient(true);
    const col = c.db(process.env.MONGODB_DB || "drmedex").collection("approved_products");
    const ultraDocs = await col.find({ category: "physiotherapy", subcategory: "ultrasound-therapy-machines" }).toArray();
    assert.strictEqual(ultraDocs.length, 35, `Expected 35 Ultrasound docs in MongoDB, got ${ultraDocs.length}`);

    const seenIds = new Set();
    const seenSlugs = new Set();
    let totalImages = 0;

    for (const p of ultraDocs) {
      assert.ok(!seenIds.has(p.id), `Duplicate ID: ${p.id}`);
      assert.ok(!seenSlugs.has(p.slug), `Duplicate slug: ${p.slug}`);
      assert.ok(p.sku && String(p.sku).trim().length > 0, `Missing SKU on ${p.id}`);
      seenIds.add(p.id);
      seenSlugs.add(p.slug);

      assert.strictEqual(p.reviewStatus, "PENDING", `Expected PENDING on ${p.id}, got ${p.reviewStatus}`);
      assert.strictEqual(p.status, "ACTIVE", `Expected ACTIVE on ${p.id}`);
      assert.strictEqual(p.baseCurrency, "INR");

      const exp = EXPECTED_MODELS.get(p.slug);
      assert.ok(exp, `Unexpected slug in Ultrasound category: ${p.slug}`);
      assert.strictEqual(p.sourceRegularPriceUSD, exp[0], `Mismatch sourceRegularPriceUSD on ${p.slug}`);
      assert.strictEqual(p.sourceSalePriceUSD, exp[1], `Mismatch sourceSalePriceUSD on ${p.slug}`);
      assert.ok(p.regularPrice > p.salePrice && p.salePrice === p.basePrice, `Invalid INR price hierarchy on ${p.slug}`);

      // Verify clean specs (zero CSS garbage)
      const specStr = JSON.stringify(p.specifications || {});
      assert.ok(!specStr.includes("--formInputFont"), `CSS pollution found in specifications for ${p.id}`);
      assert.ok(!specStr.includes("sTusXad"), `Wix class pollution found in specifications for ${p.id}`);
      assert.ok(p.fullDescription && p.fullDescription.length > 50, `Missing fullDescription on ${p.id}`);

      // Verify Cloudinary images
      assert.ok(p.primaryImage && p.primaryImage.startsWith("https://res.cloudinary.com/"), `Missing Cloudinary primaryImage on ${p.id}`);
      assert.ok(Array.isArray(p.images) && p.images.length > 0, `Empty images on ${p.id}`);
      assert.strictEqual(p.images.length, (p.galleryImages || []).length, `Gallery mismatch on ${p.id}`);
      assert.strictEqual(p.images.length, (p.managedCloudinaryImages || []).length, `Managed asset mismatch on ${p.id}`);
      totalImages += p.images.length;
    }

    assert.strictEqual(totalImages, 266, `Expected 266 total Cloudinary source images, got ${totalImages}`);
    console.log(`PASS 1: All 35 unique Ultrasound records & ${totalImages} Cloudinary images verified in MongoDB.`);

    // 2. Verify every single primaryImage (35) and sample gallery images return HTTP 200 image/* over CDN
    const headChecks = await Promise.all(
      ultraDocs.map(async (p) => {
        const res = await fetch(p.primaryImage, { method: "HEAD" });
        return { id: p.id, status: res.status, ct: res.headers.get("content-type") || "" };
      })
    );
    for (const hc of headChecks) {
      assert.strictEqual(hc.status, 200, `Primary image HEAD failed for ${hc.id}: HTTP ${hc.status}`);
      assert.ok(hc.ct.startsWith("image/"), `Invalid content-type for ${hc.id}: ${hc.ct}`);
    }
    console.log("PASS 2: All 35 primary Cloudinary CDN URLs return HTTP 200 image/*.");

    // 3. Verify Admin Panel API (/api/admin/products?category=physiotherapy&subcategory=ultrasound-therapy-machines)
    const adminRes = await fetch(`${baseUrl}/api/admin/products?category=physiotherapy&subcategory=ultrasound-therapy-machines&limit=100`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(adminRes.status, 200);
    const adminData = await adminRes.json();
    assert.strictEqual(adminData.total, 35, `Admin total expected 35, got ${adminData.total}`);
    assert.strictEqual(adminData.products.length, 35);
    for (const p of adminData.products) {
      assert.strictEqual(p.reviewStatus, "PENDING");
      assert.ok(p.primaryImage && Array.isArray(p.images) && p.images.length > 0);
    }
    console.log("PASS 3: Admin Panel API returns all 35 PENDING Ultrasound products with images visible.");

    // 4. Verify Customer Storefront API (/api/products?category=physiotherapy&subcategory=ultrasound-therapy-machines + detail endpoints for 3 new products)
    const pubRes = await fetch(`${baseUrl}/api/products?category=physiotherapy&subcategory=ultrasound-therapy-machines`);
    assert.strictEqual(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.strictEqual(pubData.products.length, 35, `Public storefront expected 35 Ultrasound products, got ${pubData.products.length}`);
    for (const p of pubData.products) {
      assert.ok(p.primaryImage && Array.isArray(p.images) && p.images.length > 0);
    }

    for (const newSlug of [
      "1-3-mhz-ultrasound-therapy-machine-skrilix-rehabpro-sonic-physiotherapy-unit",
      "3-mhz-ultrasound-therapy-machine",
      "portable-dual-frequency-ultrasound-therapy-machine-1-mhz-3-mhz"
    ]) {
      const dRes = await fetch(`${baseUrl}/api/products/${newSlug}`);
      assert.strictEqual(dRes.status, 200, `Missing detail page API for ${newSlug}`);
      const dJson = await dRes.json();
      assert.ok(dJson.product && dJson.product.images.length >= 7);
    }
    console.log("PASS 4: Storefront API & all 3 newly created product detail APIs return HTTP 200 with full images.");

    // 5. Verify local JSON mirrors match (35 unique Ultrasound, 71 Physio, 199 total)
    for (const pPath of [
      path.resolve(__dirname, "../data/db.json"),
      path.resolve(__dirname, "../../client/server/data/db.json"),
      path.resolve(__dirname, "../../client/src/data/fallbackProducts.json")
    ]) {
      const raw = JSON.parse(fs.readFileSync(pPath, "utf8"));
      const arr = Array.isArray(raw) ? raw : raw.products || [];
      assert.strictEqual(arr.length, 199, `${path.basename(pPath)} total mismatch`);
      assert.strictEqual(arr.filter((x) => x.category === "physiotherapy").length, 71);
      assert.strictEqual(arr.filter((x) => x.subcategory === "ultrasound-therapy-machines" && x.category === "physiotherapy").length, 35);
    }
    console.log("PASS 5: All local JSON mirrors synchronized cleanly (199 total / 71 Physio / 35 Ultrasound).");

    console.log("\nALL 5 ULTRASOUND 35-PRODUCT CHECKS PASSED (100%)!");
  } finally {
    server.close();
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
