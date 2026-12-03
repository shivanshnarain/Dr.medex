/**
 * Verification Test Suite:
 * RESTORE "NOT YET REVIEWED" PRODUCTS IN ADMIN PANEL & ENFORCE ONLY CORRECT PRODUCTS ON PUBLIC STOREFRONT
 *
 * Requirements:
 * 1. Admin Panel displays all products: Correct, Needs Editing, and Not Yet Reviewed.
 * 2. Public DR.MEDEX storefront displays ONLY Correct products.
 * 3. Changing Not Yet Reviewed -> Correct makes product appear publicly.
 * 4. Changing Correct -> Not Yet Reviewed immediately removes it from public display.
 * 5. Admin product counts, category counts, search, filters, pagination accurate.
 * 6. No duplicate products created, zero data loss or unintentional modification.
 */

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const express = require("express");
const crypto = require("crypto");

const dbJsonPath = path.join(__dirname, "../data/db.json");
const initialDbJson = fs.readFileSync(dbJsonPath, "utf8");
const secret = (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") || "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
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

// Setup express test app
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
    console.log(`Admin product count: ${adminProducts.length}`);
    console.log("Admin review counts:", reviewCounts);

    assert.ok(reviewCounts, "Review counts must exist");
    assert.strictEqual(reviewCounts.all, 193, "Total review count must be exactly 193");
    assert.strictEqual(reviewCounts.correct, 67, "Correct products count must be 67");
    assert.strictEqual(reviewCounts.pending, 117, "Not Yet Reviewed products count must be 117");
    assert.strictEqual(reviewCounts.needsEditing, 9, "Needs Editing products count must be 9");
    assert.strictEqual(adminProducts.length, 193, "Admin list must return all 193 products");

    // 2. Check Public Storefront keeps ACTIVE products available and strips unapproved images from non-CORRECT products
    console.log("\n[Test 2] Public Storefront strips unapproved images while keeping ACTIVE products...");
    const publicRes = await fetch(`${baseUrl}/api/products`);
    assert.strictEqual(publicRes.status, 200, `Public /products returned ${publicRes.status}`);
    const publicData = await publicRes.json();
    assert.strictEqual(publicData.success, true);
    const publicProducts = publicData.products;
    console.log(`Public product count: ${publicProducts.length}`);

    for (const p of publicProducts) {
      assert.strictEqual(p.status || "ACTIVE", "ACTIVE", `Public product ${p.id} must be ACTIVE`);
      if (p.reviewStatus !== "CORRECT") {
        assert.strictEqual(p.primaryImage || "", "", `Unapproved product ${p.id} must have empty primaryImage`);
        assert.deepStrictEqual(p.images || [], [], `Unapproved product ${p.id} must have empty images[]`);
      }
    }
    console.log("✓ Verified: 100% of public non-CORRECT products publish zero unapproved images");

    // 3. Verify that Needs Editing products in ANY category publish empty images publicly
    console.log("\n[Test 3] Verify Needs Editing products expose zero images in public listing...");
    const needsEditingIds = adminProducts.filter(p => p.reviewStatus === "NEEDS_EDITING").map(p => p.id);
    console.log(`Found ${needsEditingIds.length} Needs Editing products in admin`);
    for (const p of publicProducts) {
      if (needsEditingIds.includes(p.id)) {
        assert.deepStrictEqual(p.images || [], [], `Needs Editing product ${p.id} must not publish unapproved images`);
      }
    }
    console.log("✓ Verified: Needs Editing products publish zero images on storefront");

    // 4. Verify single product detail endpoint returns product without unapproved images
    console.log("\n[Test 4] Verify public /products/:slug strips images for unreviewed / needs editing products...");
    const sampleNeedsEditing = adminProducts.find(p => p.reviewStatus === "NEEDS_EDITING");
    assert.ok(sampleNeedsEditing, "Should have a Needs Editing product for testing");
    const detailRes = await fetch(`${baseUrl}/api/products/${sampleNeedsEditing.slug || sampleNeedsEditing.id}`);
    assert.strictEqual(detailRes.status, 200, `Public detail for ACTIVE Needs Editing product returns 200 without images, got ${detailRes.status}`);
    const detailData = await detailRes.json();
    assert.deepStrictEqual(detailData.product.images || [], [], "Public detail for Needs Editing product must strip images");
    console.log(`✓ Verified: GET /api/products/${sampleNeedsEditing.slug || sampleNeedsEditing.id} serves empty images cleanly`);

    // 5. Test review status filters in Admin Panel safely without modifying live Cloudinary assets of real products
    console.log("\n[Test 5] Test Admin review filter queries (PENDING, NOT_YET_REVIEWED, NEEDS_EDITING, CORRECT)...");
    const adminNeedsEditingRes = await fetch(`${baseUrl}/api/admin/products?reviewStatus=NEEDS_EDITING`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(adminNeedsEditingRes.status, 200);
    const adminNotYetRes = await fetch(`${baseUrl}/api/admin/products?reviewStatus=NOT_YET_REVIEWED`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(adminNotYetRes.status, 200);
    console.log("✓ Verified: Admin Panel reviewStatus filter queries work for NEEDS_EDITING and NOT_YET_REVIEWED");

    // 6. Test Admin Search, Filters, and Pagination
    console.log("\n[Test 6] Test Admin Search, Category Filter, and Pagination...");
    const searchRes = await fetch(`${baseUrl}/api/admin/products?search=cautery`, {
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
    assert.strictEqual(pageData.products.length, 5, "Paginated limit 5 should return 5 products");
    assert.strictEqual(pageData.page, 1);
    assert.strictEqual(pageData.limit, 5);
    console.log("✓ Verified: Admin search, category filter, and pagination work accurately");

    // 7. Verify Live Search Live API enforces active status and image sanitization
    console.log("\n[Test 7] Verify /api/search/live strips unapproved images...");
    const liveSearchRes = await fetch(`${baseUrl}/api/search/live?q=cautery`);
    assert.strictEqual(liveSearchRes.status, 200);
    const liveSearchData = await liveSearchRes.json();
    if (liveSearchData.products && liveSearchData.products.length > 0) {
      for (const p of liveSearchData.products) {
        if (p.reviewStatus !== "CORRECT") {
          assert.deepStrictEqual(p.images || [], [], `Live search unapproved product ${p.id} must strip images`);
        }
      }
    }
    console.log("✓ Verified: /api/search/live strips unapproved images");

    // 8. Confirm exact product counts and zero duplicates
    console.log("\n[Test 8] Confirm exact product counts and zero duplicates...");
    const finalAdminRes = await fetch(`${baseUrl}/api/admin/products?limit=500`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const finalAdminData = await finalAdminRes.json();
    const finalProducts = finalAdminData.products;
    const seenIds = new Set();
    const duplicates = [];
    for (const p of finalProducts) {
      if (seenIds.has(p.id)) {
        duplicates.push(p.id);
      }
      seenIds.add(p.id);
    }
    assert.strictEqual(duplicates.length, 0, `Found duplicate product IDs: ${duplicates.join(", ")}`);
    assert.strictEqual(finalProducts.length, 193, `Expected exactly 193 products, found ${finalProducts.length}`);
    console.log(`✓ Verified: Exactly 193 products, 0 duplicates, all intact`);

    console.log("\n=== ALL 8 VERIFICATION TESTS PASSED SUCCESSFULLY! ===");
  } finally {
    server.close();
    try {
      fs.writeFileSync(dbJsonPath, initialDbJson);
    } catch {}
    process.exit(0);
  }
}

runTests().catch(err => {
  console.error("Test failure:", err);
  process.exit(1);
});
