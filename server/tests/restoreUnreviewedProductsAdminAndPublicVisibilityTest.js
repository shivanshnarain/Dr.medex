/**
 * Verification Test Suite:
 * PRODUCT REVIEW STATUS & INDEPENDENT PUBLIC IMAGE VISIBILITY
 *
 * Ensures review status (PENDING / NEEDS_EDITING / CORRECT) NEVER hides or deletes images:
 * 1. Admin Panel displays all products across Correct, Needs Editing, and Not Yet Reviewed.
 * 2. Public storefront (/api/products, /api/products/:slug, /api/search/live) displays ALL ACTIVE products
 *    and preserves their images regardless of reviewStatus (PENDING, NEEDS_EDITING, CORRECT).
 * 3. Admin search, reviewStatus filter queries, category filter, and pagination remain accurate.
 * 4. Transitioning PENDING -> CORRECT -> NEEDS_EDITING -> PENDING never deletes or hides product images.
 * 5. Zero duplicate product IDs.
 */

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const express = require("express");
const crypto = require("crypto");

const dbJsonPath = path.join(__dirname, "../data/db.json");
const clientDbJsonPath = path.resolve(__dirname, "../../client/server/data/db.json");
const initialDbJson = fs.readFileSync(dbJsonPath, "utf8");
const initialClientDbJson = fs.existsSync(clientDbJsonPath) ? fs.readFileSync(clientDbJsonPath, "utf8") : null;
const secret =
  (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
  "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
const adminPayload = {
  email: "admin@drmedex.com",
  name: "DR.MEDEX Admin",
  role: "SUPER_ADMIN",
  iat: Date.now(),
  exp: Date.now() + 86400000,
  jti: "test-jti"
};
const payloadStr = Buffer.from(JSON.stringify(adminPayload)).toString("base64url");
const signature = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
const adminToken = `${payloadStr}.${signature}`;

const app = express();
app.use(express.json());
const apiRoutes = require("../routes/api");
const adminRoutes = require("../routes/admin");
app.use("/api", apiRoutes);
app.use("/api/admin", adminRoutes);

const store = require("../services/store");
const mongoService = require("../services/mongoService");

async function runTests() {
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  let failed = false;

  console.log(`=== STARTING PRODUCT VISIBILITY & REVIEW STATUS VERIFICATION (Port ${port}) ===`);

  try {
    // 1. Check Admin Panel returns all products regardless of review status
    console.log("\n[Test 1] Admin Panel shows ALL products (Correct, Needs Editing, Not Yet Reviewed)...");
    const adminRes = await fetch(`${baseUrl}/api/admin/products?limit=500`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(adminRes.status, 200, `Admin /products returned ${adminRes.status}`);
    const adminData = await adminRes.json();
    assert.strictEqual(adminData.success, true);
    const adminProducts = adminData.products;
    const reviewCounts = adminData.reviewCounts;
    console.log(`Admin product count: ${adminProducts.length}`, reviewCounts);

    assert.ok(reviewCounts, "Review counts must exist");
    assert.ok(adminProducts.length >= 190, `Expected full catalog, got ${adminProducts.length}`);
    assert.strictEqual(
      reviewCounts.correct + reviewCounts.pending + reviewCounts.needsEditing,
      reviewCounts.all,
      "Review status buckets must sum cleanly to total review count"
    );

    const physioAdmin = adminProducts.filter((p) => p.category === "physiotherapy");
    assert.strictEqual(physioAdmin.length, 71, `Expected 71 Physiotherapy products, got ${physioAdmin.length}`);
    const ultraAdmin = physioAdmin.filter((p) => p.subcategory === "ultrasound-therapy-machines");
    assert.strictEqual(ultraAdmin.length, 35, `Expected 35 Ultrasound Therapy Machines products, got ${ultraAdmin.length}`);
    for (const p of ultraAdmin) {
      assert.strictEqual(p.reviewStatus, "PENDING", `Ultrasound product ${p.id} must be Not Yet Reviewed (PENDING)`);
      assert.ok(p.primaryImage || (Array.isArray(p.images) && p.images.length > 0), `Ultrasound product ${p.id} must have restored images in Admin`);
    }

    // 2. Public Storefront keeps ACTIVE products available WITH their images across ALL review statuses
    console.log("\n[Test 2] Public Storefront preserves images for ACTIVE products regardless of reviewStatus...");
    const publicRes = await fetch(`${baseUrl}/api/products`);
    assert.strictEqual(publicRes.status, 200, `Public /products returned ${publicRes.status}`);
    const publicData = await publicRes.json();
    assert.strictEqual(publicData.success, true);
    const publicProducts = publicData.products;
    console.log(`Public product count: ${publicProducts.length}`);

    const publicPhysio = publicProducts.filter((p) => p.category === "physiotherapy");
    assert.strictEqual(publicPhysio.length, 71, `Expected all 71 active Physiotherapy products on public /api/products, got ${publicPhysio.length}`);
    for (const p of publicPhysio) {
      assert.ok(p.primaryImage && p.primaryImage.length > 0, `Public Physiotherapy product ${p.id} must expose primaryImage`);
      assert.ok(Array.isArray(p.images) && p.images.length > 0, `Public Physiotherapy product ${p.id} must expose images[]`);
    }

    // 3. Single product detail endpoint returns full images for PENDING / NEEDS_EDITING products
    console.log("\n[Test 3] Verify public /api/products/:slug serves images for PENDING products...");
    const samplePending = publicPhysio[0];
    const detailRes = await fetch(`${baseUrl}/api/products/${samplePending.slug || samplePending.id}`);
    assert.strictEqual(detailRes.status, 200);
    const detailData = await detailRes.json();
    assert.ok(detailData.product.primaryImage, "Public detail for PENDING product must expose primaryImage");
    assert.ok(Array.isArray(detailData.product.images) && detailData.product.images.length > 0, "Public detail for PENDING product must expose images[]");
    console.log(`✓ Verified: GET /api/products/${samplePending.slug || samplePending.id} serves ${detailData.product.images.length} images`);

    // 4. Non-destructive review transition test on isolated temp product
    console.log("\n[Test 4] Verify review transitions NEVER delete or hide product images...");
    const tempProd = store.addProduct({
      id: `test-vis-indep-${Date.now()}`,
      slug: `test-vis-indep-${Date.now()}`,
      title: "Test Independent Review Visibility Device",
      sku: `TVI-${Date.now()}`,
      category: "physiotherapy",
      categoryName: "Physiotherapy Machines",
      subcategory: "electrotherapy",
      basePrice: 15000,
      stock: 5,
      status: "ACTIVE",
      reviewStatus: "PENDING",
      primaryImage: "/products-catalog/3-mhz-ultrasound-therapy-machine-1/img_1.jpg",
      images: ["/products-catalog/3-mhz-ultrasound-therapy-machine-1/img_1.jpg"],
      galleryImages: [{ id: "g1", url: "/products-catalog/3-mhz-ultrasound-therapy-machine-1/img_1.jpg", isPrimary: true, status: "active" }],
      managedCloudinaryImages: []
    });

    try {
      for (const nextStatus of ["NEEDS_EDITING", "CORRECT", "PENDING"]) {
        const revRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: nextStatus })
        });
        assert.strictEqual(revRes.status, 200, `Setting reviewStatus=${nextStatus} failed with HTTP ${revRes.status}`);
        const revData = await revRes.json();
        assert.strictEqual(revData.product.reviewStatus, nextStatus);
        assert.strictEqual(revData.product.primaryImage, "/products-catalog/3-mhz-ultrasound-therapy-machine-1/img_1.jpg");
        assert.strictEqual(revData.product.images.length, 1);

        const pubCheckRes = await fetch(`${baseUrl}/api/products/${tempProd.slug}`);
        assert.strictEqual(pubCheckRes.status, 200);
        const pubCheckData = await pubCheckRes.json();
        assert.strictEqual(pubCheckData.product.primaryImage, "/products-catalog/3-mhz-ultrasound-therapy-machine-1/img_1.jpg");
        assert.strictEqual(pubCheckData.product.images.length, 1);
      }
      console.log("✓ Verified: PENDING -> NEEDS_EDITING -> CORRECT -> PENDING preserves images everywhere");
    } finally {
      if (mongoService.isConfigured()) {
        try {
          const c = await mongoService.getClient();
          await c.db(process.env.MONGODB_DB || "drmedex").collection("approved_products").deleteOne({ id: tempProd.id });
        } catch {}
      }
    }

    // 5. Test Admin review status filter queries, search, and pagination
    console.log("\n[Test 5] Test Admin review filter queries, search, and pagination...");
    const adminPendingRes = await fetch(`${baseUrl}/api/admin/products?category=physiotherapy&reviewStatus=PENDING&limit=100`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(adminPendingRes.status, 200);
    const adminPendingData = await adminPendingRes.json();
    assert.strictEqual(adminPendingData.total, 70, `Expected 70 PENDING physiotherapy products, got ${adminPendingData.total}`);

    const searchRes = await fetch(`${baseUrl}/api/admin/products?search=ultrasound`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(searchRes.status, 200);
    const searchData = await searchRes.json();
    assert.ok(searchData.products.length > 0, "Admin search should return matching products");

    const pageRes = await fetch(`${baseUrl}/api/admin/products?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(pageRes.status, 200);
    const pageData = await pageRes.json();
    assert.strictEqual(pageData.products.length, 5);
    console.log("✓ Verified: Admin search, filters, and pagination work accurately");

    // 6. Verify Live Search API returns products with images regardless of reviewStatus
    console.log("\n[Test 6] Verify /api/search/live preserves images for active products...");
    const liveSearchRes = await fetch(`${baseUrl}/api/search/live?q=ultrasound`);
    assert.strictEqual(liveSearchRes.status, 200);
    const liveSearchData = await liveSearchRes.json();
    assert.ok(Array.isArray(liveSearchData.products) && liveSearchData.products.length > 0, "Live search must return ultrasound products");
    const hasImg = liveSearchData.products.some((p) => Array.isArray(p.images) && p.images.length > 0);
    assert.ok(hasImg, "Live search products must preserve images");

    // 7. Confirm zero duplicate IDs
    console.log("\n[Test 7] Confirm zero duplicate product IDs...");
    const seenIds = new Set();
    for (const p of adminProducts) {
      assert.ok(!seenIds.has(p.id), `Duplicate product ID found: ${p.id}`);
      seenIds.add(p.id);
    }
    console.log(`✓ Verified: ${adminProducts.length} unique products, 0 duplicates`);
    console.log("\n=== ALL VERIFICATION TESTS PASSED SUCCESSFULLY! ===");
  } catch (err) {
    failed = true;
    console.error("Test failure:", err);
  } finally {
    server.close();
    try {
      fs.writeFileSync(dbJsonPath, initialDbJson);
      if (initialClientDbJson !== null) fs.writeFileSync(clientDbJsonPath, initialClientDbJson);
    } catch {}
    process.exit(failed ? 1 : 0);
  }
}

runTests();
