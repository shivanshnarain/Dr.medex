/**
 * Automated Regression Suite: Product Active/Inactive Visibility & Review Status Independence
 * Verifies all 6 mandatory status transition scenarios without modifying existing database records permanently:
 *  1. Active -> Inactive preserves Correct
 *  2. Inactive -> Active preserves Correct
 *  3. Active -> Inactive & Inactive -> Active preserve Needs Editing
 *  4. Active -> Inactive & Inactive -> Active preserve Not Yet Reviewed (PENDING)
 *  5. Public listing, detail (/api/products/:slug), and live search (/api/search/live) hide INACTIVE products & restore ACTIVE products
 *  6. Explicit review status updates do not alter product ACTIVE/INACTIVE status
 *  7. MongoDB partial updates ($set status-only / review-only) never overwrite unrelated fields
 */

const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const app = require("../index");
const mongoService = require("../services/mongoService");
const store = require("../services/store");

function makeAdminToken() {
  const secret = (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payloadStr = Buffer.from(
    JSON.stringify({
      email: "admin@drmedex.com",
      name: "Super Admin",
      role: "SUPER_ADMIN",
      iat: Date.now(),
      exp: Date.now() + 3600000
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function runTests() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

  // Stub mongoService methods cleanly with an in-memory authoritative clone so zero production MongoDB docs are mutated!
  const seedProds = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/db.json"), "utf8")).products;
  const simMongo = new Map(
    seedProds.slice(0, 15).map((p) => [
      String(p.id),
      {
        ...p,
        status: "ACTIVE",
        stock: 10,
        stockQuantity: 10,
        stockStatus: "IN_STOCK"
      }
    ])
  );

  // Pick 3 real test clones representing CORRECT, NEEDS_EDITING, and PENDING (Not Yet Reviewed)
  const pCorrect = Array.from(simMongo.values())[0];
  const pNeedsEdit = Array.from(simMongo.values())[1];
  const pPending = Array.from(simMongo.values())[2];
  pCorrect.reviewStatus = "CORRECT";
  pCorrect.reviewNote = null;
  pNeedsEdit.reviewStatus = "NEEDS_EDITING";
  pNeedsEdit.reviewNote = "Verify technical wattage spec";
  pPending.reviewStatus = "PENDING";
  pPending.reviewNote = null;

  const origIsConf = mongoService.isConfigured;
  const origGetProd = mongoService.getApprovedProduct;
  const origGetProds = mongoService.getProductsFromMongo;
  const origGetDel = mongoService.getDeletedProductIds;
  const origUpdateStatusOnly = mongoService.updateProductStatusOnly;
  const origUpdateReview = mongoService.updateProductReviewStatus;

  mongoService.isConfigured = () => true;
  mongoService.getDeletedProductIds = async () => new Set();
  mongoService.getApprovedProduct = async (key) => {
    for (const d of simMongo.values()) {
      if (d.id === key || d.slug === key) return { ...d };
    }
    return null;
  };
  mongoService.getProductsFromMongo = async (filters = {}) => {
    let list = Array.from(simMongo.values()).map((d) => ({ ...d }));
    if (filters.category && filters.category !== "ALL") list = list.filter((d) => d.category === filters.category);
    return list;
  };
  mongoService.updateProductStatusOnly = async (id, statusUpdates) => {
    const cur = simMongo.get(String(id));
    assert.ok(cur, `Product ${id} missing from simulated MongoDB`);
    // Explicitly assert NO reviewStatus/reviewNote keys exist in statusUpdates!
    assert.strictEqual("reviewStatus" in statusUpdates, false, "statusUpdates must NEVER carry reviewStatus");
    assert.strictEqual("reviewNote" in statusUpdates, false, "statusUpdates must NEVER carry reviewNote");
    simMongo.set(String(id), {
      ...cur,
      status: statusUpdates.status,
      isRetired: statusUpdates.isRetired,
      inCatalogue: statusUpdates.inCatalogue,
      updatedAt: statusUpdates.updatedAt
    });
    return { success: true, status: "SYNCED", id };
  };
  mongoService.updateProductReviewStatus = async (id, reviewStatus, reviewNote, adminEmail) => {
    const cur = simMongo.get(String(id));
    assert.ok(cur);
    simMongo.set(String(id), {
      ...cur,
      reviewStatus,
      reviewNote,
      reviewedBy: adminEmail,
      reviewedAt: new Date().toISOString()
    });
    return { success: true, status: "UPDATED", id, reviewStatus };
  };

  async function setProductStatus(id, status) {
    const res = await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(id)}/status`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });
    assert.strictEqual(res.status, 200);
    return res.json();
  }

  async function assertPublicVisibility(prod, shouldBeVisible) {
    // 1. Public list (/api/products)
    const listRes = await fetch(`${baseUrl}/api/products?limit=200`);
    const listJson = await listRes.json();
    const inList = listJson.products.some((x) => x.id === prod.id);
    assert.strictEqual(inList, shouldBeVisible, `Expected /api/products visibility=${shouldBeVisible} for ${prod.id}`);

    // 2. Public detail (/api/products/:slug)
    const detRes = await fetch(`${baseUrl}/api/products/${encodeURIComponent(prod.slug || prod.id)}`);
    assert.strictEqual(detRes.status, shouldBeVisible ? 200 : 404, `Expected detail HTTP ${shouldBeVisible ? 200 : 404} for ${prod.slug}`);

    // 3. Live search (/api/search/live)
    const q = (prod.title || prod.productName).split(" ").slice(0, 2).join(" ");
    const searchRes = await fetch(`${baseUrl}/api/search/live?q=${encodeURIComponent(q)}`);
    const searchJson = await searchRes.json();
    const inSearch = searchJson.products.some((x) => x.id === prod.id);
    assert.strictEqual(inSearch, shouldBeVisible, `Expected /api/search/live visibility=${shouldBeVisible} for ${prod.id}`);
  }

  try {
    // Scenario 1 & 2: CORRECT -> Active -> Inactive -> Active
    {
      const r1 = await setProductStatus(pCorrect.id, "INACTIVE");
      assert.strictEqual(r1.product.status, "INACTIVE");
      assert.strictEqual(r1.product.reviewStatus, "CORRECT", "Active -> Inactive must preserve CORRECT");
      assert.strictEqual(simMongo.get(pCorrect.id).reviewStatus, "CORRECT");
      await assertPublicVisibility(pCorrect, false);

      const r2 = await setProductStatus(pCorrect.id, "ACTIVE");
      assert.strictEqual(r2.product.status, "ACTIVE");
      assert.strictEqual(r2.product.reviewStatus, "CORRECT", "Inactive -> Active must preserve CORRECT");
      await assertPublicVisibility(pCorrect, true);
    }

    // Scenario 3 & 4: NEEDS_EDITING -> Active -> Inactive -> Active (also verify reviewNote preserved)
    {
      const r1 = await setProductStatus(pNeedsEdit.id, "INACTIVE");
      assert.strictEqual(r1.product.reviewStatus, "NEEDS_EDITING", "Active -> Inactive must preserve NEEDS_EDITING");
      assert.strictEqual(r1.product.reviewNote, "Verify technical wattage spec");
      await assertPublicVisibility(pNeedsEdit, false);

      const r2 = await setProductStatus(pNeedsEdit.id, "ACTIVE");
      assert.strictEqual(r2.product.reviewStatus, "NEEDS_EDITING", "Inactive -> Active must preserve NEEDS_EDITING");
      assert.strictEqual(r2.product.reviewNote, "Verify technical wattage spec");
      await assertPublicVisibility(pNeedsEdit, true);
    }

    // Scenario 5 & 6: PENDING (Not Yet Reviewed) -> Active -> Inactive -> Active
    {
      const r1 = await setProductStatus(pPending.id, "INACTIVE");
      assert.strictEqual(r1.product.reviewStatus, "PENDING", "Active -> Inactive must preserve PENDING");
      await assertPublicVisibility(pPending, false);

      const r2 = await setProductStatus(pPending.id, "ACTIVE");
      assert.strictEqual(r2.product.reviewStatus, "PENDING", "Inactive -> Active must preserve PENDING");
      await assertPublicVisibility(pPending, true);
    }

    // Explicit Review Status update must preserve INACTIVE status
    {
      await setProductStatus(pPending.id, "INACTIVE");
      const revRes = await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(pPending.id)}/review`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reviewStatus: "CORRECT" })
      });
      assert.strictEqual(revRes.status, 200);
      const revJson = await revRes.json();
      assert.strictEqual(revJson.product.reviewStatus, "CORRECT");
      assert.strictEqual(revJson.product.status, "INACTIVE", "Review update must never reactivate INACTIVE product");
      await assertPublicVisibility(pPending, false);
    }

    // Independent Admin filtering by status & reviewStatus simultaneously
    {
      const fRes = await fetch(`${baseUrl}/api/admin/products?status=INACTIVE&reviewStatus=CORRECT&limit=100`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const fJson = await fRes.json();
      assert.ok(fJson.products.some((x) => x.id === pPending.id), "Admin filter INACTIVE + CORRECT should return pPending");
      assert.ok(fJson.products.every((x) => x.status === "INACTIVE" && x.reviewStatus === "CORRECT"));
    }

    // Storefront service check: 404 detail must never fallback to fallbackProducts
    const svcSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/services/productService.ts"), "utf8");
    assert.ok(svcSrc.includes("else if (res.status === 404)"), "getProductBySlug must treat 404 as non-fallback hidden/inactive");

    console.log("ALL PRODUCT STATUS & REVIEW STATUS INDEPENDENCE TESTS PASSED (6/6 transitions + storefront visibility + review preservation)");
  } finally {
    mongoService.isConfigured = origIsConf;
    mongoService.getApprovedProduct = origGetProd;
    mongoService.getProductsFromMongo = origGetProds;
    mongoService.getDeletedProductIds = origGetDel;
    mongoService.updateProductStatusOnly = origUpdateStatusOnly;
    mongoService.updateProductReviewStatus = origUpdateReview;
    // Restore local db.json state in store
    if (typeof store.reload === "function") store.reload();
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("TEST FAILED:", err);
    process.exit(1);
  });
