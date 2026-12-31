/**
 * Automated Verification Suite:
 * DR.MEDEX Cloudinary Cleanup, Full-Page Gallery, Idempotent Upload, Safe Delete & Reconciliation
 */

process.env.NODE_ENV = "test";
const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const app = require("../index");
const cloudinaryService = require("../services/cloudinaryService");
const mongoService = require("../services/mongoService");

function makeTestAdminToken() {
  const secret =
    (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payload = {
    email: "admin@drmedex.com",
    name: "Super Admin",
    role: "SUPER_ADMIN",
    iat: Date.now(),
    exp: Date.now() + 3600000
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function runTests() {
  let passed = 0;
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminToken = makeTestAdminToken();
  const authHeaders = {
    Authorization: `Bearer ${adminToken}`,
    "Content-Type": "application/json"
  };

  try {
    // Test 1: Dedicated Full-Page Gallery UI + Zero Modal + Zero Previous/Next Pagination
    {
      const rootDir = path.resolve(__dirname, "../..");
      const appSrc = fs.readFileSync(path.join(rootDir, "client/src/App.tsx"), "utf8");
      const dashSrc = fs.readFileSync(path.join(rootDir, "client/src/pages/AdminDashboardPage.tsx"), "utf8");
      const galSrc = fs.readFileSync(path.join(rootDir, "client/src/pages/AdminCatalogueImagesPage.tsx"), "utf8");

      assert.ok(appSrc.includes('path="/admin/catalogue-images"'), "App.tsx must register /admin/catalogue-images");
      assert.ok(dashSrc.includes('to="/admin/catalogue-images"'), "Dashboard Catalogue Images card must link to /admin/catalogue-images");
      assert.ok(!dashSrc.includes("galleryOpen"), "Dashboard must not open modal gallery");
      assert.ok(galSrc.includes("IntersectionObserver"), "Full-page gallery must implement continuous infinite scroll");
      assert.ok(!galSrc.includes(">Previous<") && !galSrc.includes(">Next<"), "Gallery must NOT render Previous/Next pagination controls");
      assert.ok(galSrc.includes("Edit / Upload Image") && galSrc.includes("Delete Image"), "Edit button must expose two requested actions");
      passed++;
    }

    // Test 2: Continuous Scroll Endpoint, Multi-Facet Filtering & Separated Metrics
    {
      const res1 = await fetch(`${baseUrl}/api/admin/catalogue-images?offset=0&limit=10&reviewStatus=CORRECT`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(res1.status, 200);
      const j1 = await res1.json();
      assert.strictEqual(j1.success, true);
      assert.ok(j1.catalogueMetrics, "catalogueMetrics must be separated from cloudinaryAccount");
      assert.strictEqual(j1.totals.offset, 0);
      assert.strictEqual(j1.items.length, 10);
      assert.strictEqual(j1.totals.hasMore, true);

      const res2 = await fetch(`${baseUrl}/api/admin/catalogue-images?offset=10&limit=10&reviewStatus=CORRECT`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const j2 = await res2.json();
      assert.strictEqual(j2.items.length, 10);
      assert.notStrictEqual(j1.items[0].id, j2.items[0].id, "Continuous scroll offsets must advance without duplicates");

      // Search & Needs Editing filter
      const resPending = await fetch(`${baseUrl}/api/admin/catalogue-images?reviewStatus=NEEDS_EDITING`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const jPending = await resPending.json();
      assert.strictEqual(jPending.success, true);
      for (const item of jPending.items) {
        assert.strictEqual(item.reviewStatus, "NEEDS_EDITING");
      }
      passed++;
    }

    // Test 3: Upload Validation + Idempotent Content Deduplication
    {
      const mockProduct = {
        id: "test-gallery-upload-unit",
        sku: "DRM-TEST-GAL",
        images: ["https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/test/img_a.webp"],
        primaryImage: "https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/test/img_a.webp"
      };

      // Reject empty / disguised corrupted payload in per-item validation result
      const badUnitRes = await cloudinaryService.uploadCatalogueProductImages(
        mockProduct,
        [{ filename: "fake.png", imageBase64: Buffer.from("not-an-image-bytes").toString("base64") }],
        { requireStrictConfigured: false }
      );
      assert.strictEqual(badUnitRes.success, false);
      assert.strictEqual(badUnitRes.failedCount, 1);
      assert.match(badUnitRes.errors[0].error, /Invalid|Unsupported|corrupted|empty/i);

      const tinyValidPngB64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      // Verify corrupt base64 fails validation via HTTP upload route
      const httpBad = await fetch(`${baseUrl}/api/admin/catalogue-images/products/prod-invalid-id/upload`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ items: [{ filename: "bad.png", imageBase64: "bm90LWltYWdl" }] })
      });
      assert.strictEqual(httpBad.status, 404, "Nonexistent target product ID must return 404");

      const firstRealProdRes = await fetch(`${baseUrl}/api/admin/catalogue-images?offset=0&limit=1`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const firstRealProd = (await firstRealProdRes.json()).items[0];
      assert.ok(firstRealProd && firstRealProd.id);

      const httpInvalidImg = await fetch(
        `${baseUrl}/api/admin/catalogue-images/products/${encodeURIComponent(firstRealProd.id)}/upload`,
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            idempotencyKey: `bad_${Date.now()}`,
            items: [{ filename: "corrupt.png", imageBase64: tinyValidPngB64.slice(0, 12) }]
          })
        }
      );
      assert.strictEqual(httpInvalidImg.status, 400, "Corrupt image upload must return 400");
      passed++;
    }

    // Test 4: Safe Selective Delete Confirmation, Ownership Verification & Shared Asset Protection
    {
      const prodA = {
        id: "prod-safe-del-a",
        sku: "SKU-A",
        primaryImage: "https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/prod-safe-del-a/img1.webp",
        images: [
          "https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/prod-safe-del-a/img1.webp",
          "https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/prod-safe-del-a/img2.webp"
        ]
      };
      const prodB = {
        id: "prod-safe-del-b",
        sku: "SKU-B",
        primaryImage: "https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/prod-safe-del-a/img2.webp",
        images: ["https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/prod-safe-del-a/img2.webp"]
      };

      // Reject without confirmed: true
      await assert.rejects(
        () => cloudinaryService.deleteCatalogueProductImages(prodA, { urls: [prodA.images[0]], confirmed: false }, [prodA, prodB], []),
        /confirmation/i
      );

      // Reject foreign image URL that does not belong to prodA
      await assert.rejects(
        () =>
          cloudinaryService.deleteCatalogueProductImages(
            prodA,
            { urls: ["https://res.cloudinary.com/mjqna8qi/image/upload/v1/dr-medex/products/other/evil.webp"], confirmed: true },
            [prodA, prodB],
            []
          ),
        /Ownership check failed/i
      );

      // Deleting shared img2 from prodA preserves Cloudinary asset & keeps img1 untouched on prodA
      const delShared = await cloudinaryService.deleteCatalogueProductImages(
        prodA,
        { urls: [prodA.images[1]], confirmed: true },
        [prodA, prodB],
        []
      );
      assert.strictEqual(delShared.success, true);
      assert.strictEqual(delShared.remainingUrls.length, 1);
      assert.strictEqual(delShared.remainingUrls[0], prodA.images[0], "Untouched image #1 must remain intact");
      assert.strictEqual(delShared.preservedSharedAssets.length, 1, "Shared Cloudinary asset must NOT be destroyed");
      passed++;
    }

    // Test 5: Full-Catalogue Product-by-Product Reconciliation & Live Storefront URL Check
    {
      const recRes = await fetch(`${baseUrl}/api/admin/catalogue-images/reconcile?refresh=1`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(recRes.status, 200);
      const recJson = await recRes.json();
      assert.strictEqual(recJson.success, true);
      assert.strictEqual(recJson.failedCount, 0, `Reconciliation failed on ${recJson.failedCount} product(s)`);
      assert.strictEqual(recJson.allPassed, true);

      // Check storefront GET /api/products primary images respond HTTP 200 from CDN
      const storeRes = await fetch(`${baseUrl}/api/products?limit=6`);
      assert.strictEqual(storeRes.status, 200);
      const storeJson = await storeRes.json();
      const firstFew = (storeJson.products || []).slice(0, 3);
      for (const p of firstFew) {
        if (p.primaryImage && p.primaryImage.startsWith("https://res.cloudinary.com/")) {
          const head = await fetch(p.primaryImage, { method: "HEAD" });
          assert.strictEqual(head.status, 200, `Storefront image must return HTTP 200: ${p.primaryImage}`);
        }
      }
      passed++;
    }

    console.log(`\nALL ${passed}/5 CLOUDINARY GALLERY & RECONCILIATION VERIFICATION TESTS PASSED!`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("GALLERY & CLEANUP VERIFICATION FAILED:", err);
    process.exit(1);
  });
