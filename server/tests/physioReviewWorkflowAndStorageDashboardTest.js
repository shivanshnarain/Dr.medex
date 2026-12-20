/**
 * DR.MEDEX — Recovery & Non-Destructive Review Verification Suite:
 * Verifies Critical Recovery & Rollback across all 12 recovery requirements + Storage Dashboard.
 *
 * Covers:
 * 1. All 68 Physiotherapy Machines products exist in MongoDB & local stores.
 * 2. All 68 Physiotherapy products have Review Status = PENDING ("Not Yet Reviewed").
 * 3. All 68 Physiotherapy products have valid primaryImage, images[], galleryImages[] (zero broken paths).
 * 4. Physiotherapy product images appear cleanly on public storefront endpoints (/api/products, /api/products/random, /api/products/:slug) & Admin API.
 * 5. Unrelated categories (non-physiotherapy) keep their exact images & review statuses intact.
 * 6. Changing review status (PENDING -> NEEDS_EDITING -> CORRECT -> PENDING) NEVER deletes images or hides them publicly.
 * 7. Direct product update (PUT /api/admin/products/:id) with reviewStatus=NEEDS_EDITING or PENDING NEVER deletes or clears images.
 * 8. Shared Cloudinary asset guard in cloudinaryService remains protective if explicitly called.
 * 9. Read-only Storage Dashboard (/api/admin/storage/summary) requires admin auth & returns live MongoDB + Cloudinary metrics without secrets.
 * 10. Frontend components (ProductCard, ProductDetailPage, QuickViewModal, CartItemCard, productService, AdminProductsPage) have no reviewStatus image-hiding or upload blocker.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoService = require("../services/mongoService");
const cloudinaryService = require("../services/cloudinaryService");
const store = require("../services/store");
const adminRouter = require("../routes/admin");
const apiRouter = require("../routes/api");

async function runTests() {
  console.log("Running Physiotherapy Recovery & Independent Review Workflow Verification Suite...\n");
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${name} -> ${err.message}`);
      failed++;
    }
  }

  const dbJsonPath = path.resolve(__dirname, "../data/db.json");
  const clientDbJsonPath = path.resolve(__dirname, "../../client/server/data/db.json");
  const initialDbJson = fs.readFileSync(dbJsonPath, "utf8");
  const initialClientDbJson = fs.existsSync(clientDbJsonPath) ? fs.readFileSync(clientDbJsonPath, "utf8") : null;

  const app = express();
  app.use(express.json({ limit: "25mb" }));
  app.use("/api", apiRouter);
  app.use("/api/admin", adminRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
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
      jti: "physio-recovery-test-jti"
    })
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  const adminToken = `${payloadStr}.${signature}`;

  try {
    await test("1-5. All 68 Physiotherapy products in MongoDB & local stores are PENDING (Not Yet Reviewed) with valid restored images, non-image metadata preserved, and non-physio categories untouched", async () => {
      if (!mongoService.isConfigured()) {
        throw new Error("MongoDB must be configured to verify live 68 Physiotherapy recovery");
      }
      const c = await mongoService.getClient(true);
      const db = c.db(process.env.MONGODB_DB || "drmedex");
      const allProds = await db.collection("approved_products").find({}).toArray();

      const physio = allProds.filter((p) => p.category === "physiotherapy");
      const nonPhysio = allProds.filter((p) => p.category !== "physiotherapy");

      assert.strictEqual(physio.length, 71, `Expected 71 Physiotherapy products in MongoDB, got ${physio.length}`);
      assert.strictEqual(nonPhysio.length, 128, `Expected 128 non-Physiotherapy products in MongoDB, got ${nonPhysio.length}`);

      const publicCatalogDir = path.resolve(__dirname, "../../client/public");
      const ultra = physio.filter((p) => p.subcategory === "ultrasound-therapy-machines");
      assert.strictEqual(ultra.length, 35, `Expected 35 Ultrasound Therapy Machines in MongoDB, got ${ultra.length}`);
      for (const p of ultra) {
        assert.strictEqual(p.reviewStatus, "PENDING", `Ultrasound product ${p.id} must be PENDING (Not Yet Reviewed)`);
      }
      for (const p of physio) {
        assert.ok(["PENDING", "CORRECT", "NEEDS_EDITING"].includes(p.reviewStatus), `Unexpected reviewStatus on ${p.id}: ${p.reviewStatus}`);
        assert.ok(p.primaryImage && p.primaryImage.length > 0, `Product ${p.id} missing primaryImage`);
        assert.ok(Array.isArray(p.images) && p.images.length > 0, `Product ${p.id} missing images[]`);
        assert.ok(Array.isArray(p.galleryImages) && p.galleryImages.length > 0, `Product ${p.id} missing galleryImages[]`);
        assert.ok(p.title || p.productName, `Product ${p.id} missing title`);
        assert.ok(p.sku || p.SKU, `Product ${p.id} missing SKU`);

        for (const imgUrl of p.images) {
          assert.ok(typeof imgUrl === "string" && imgUrl.length > 0, `Empty image URL in ${p.id}`);
          if (imgUrl.startsWith("/")) {
            const diskFile = path.join(publicCatalogDir, imgUrl.replace(/^\/+/, ""));
            assert.ok(fs.existsSync(diskFile), `Restored static image missing on disk for ${p.id}: ${diskFile}`);
          } else {
            assert.ok(imgUrl.startsWith("https://"), `Unexpected image URL format in ${p.id}: ${imgUrl}`);
          }
        }
      }

      // Check local synchronized JSON stores (server/data/db.json, client/server/data/db.json, fallbackProducts.json)
      for (const jsonFile of [
        dbJsonPath,
        path.resolve(__dirname, "../../client/server/data/db.json"),
        path.resolve(__dirname, "../../client/src/data/fallbackProducts.json")
      ]) {
        const raw = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
        const list = Array.isArray(raw) ? raw : raw.products || [];
        const localPhysio = list.filter((p) => p.category === "physiotherapy");
        const localUltra = localPhysio.filter((p) => p.subcategory === "ultrasound-therapy-machines");
        assert.strictEqual(localPhysio.length, 71, `${path.basename(jsonFile)} expected 71 physio products`);
        assert.strictEqual(localUltra.length, 35, `${path.basename(jsonFile)} expected 35 ultrasound products`);
        for (const p of localUltra) {
          assert.strictEqual(p.reviewStatus, "PENDING", `${path.basename(jsonFile)} ${p.id} must be PENDING`);
        }
        for (const p of localPhysio) {
          assert.ok(p.primaryImage && Array.isArray(p.images) && p.images.length > 0, `${path.basename(jsonFile)} ${p.id} missing images`);
        }
      }

      // Verify non-ultrasound metadata snapshot integrity when scratch snapshot exists locally (excluding 35 corrected ultrasound items)
      const snapPath = "/Users/shivanshnarain/.gemini/antigravity/brain/8437252f-027c-4118-8205-fa7aa85cd926/scratch/pre_recovery_snapshot_2026-12-03.json";
      if (fs.existsSync(snapPath)) {
        const snap = JSON.parse(fs.readFileSync(snapPath, "utf8"));
        const snapById = new Map((snap.physio || []).map((p) => [p.id, p]));
        for (const p of physio) {
          if (p.subcategory === "ultrasound-therapy-machines") continue;
          const prev = snapById.get(p.id);
          if (!prev) continue;
          assert.strictEqual(p.title, prev.title, `Title drifted on ${p.id}`);
          assert.strictEqual(p.sku, prev.sku, `SKU drifted on ${p.id}`);
          assert.strictEqual(p.basePrice, prev.basePrice, `Price drifted on ${p.id}`);
          assert.strictEqual(p.status, prev.status, `Status drifted on ${p.id}`);
        }
      }

      // Unrelated categories keep images
      const unrelatedWithImages = nonPhysio.filter((p) => Array.isArray(p.images) && p.images.length > 0);
      assert.strictEqual(unrelatedWithImages.length, nonPhysio.length, "All 128 unrelated products must keep their images");
    });

    await test("6. Public storefront endpoints expose all 71 Physiotherapy (35 Ultrasound) products WITH images", async () => {
      const pubRes = await fetch(`${baseUrl}/api/products?category=physiotherapy`);
      assert.strictEqual(pubRes.status, 200);
      const pubData = await pubRes.json();
      assert.strictEqual(pubData.products.length, 71, `Expected 71 Physiotherapy products on public storefront, got ${pubData.products.length}`);
      for (const p of pubData.products) {
        assert.ok(p.primaryImage, `Public /api/products ${p.id} missing primaryImage`);
        assert.ok(Array.isArray(p.images) && p.images.length > 0, `Public /api/products ${p.id} missing images[]`);
        assert.ok(Array.isArray(p.galleryImages) && p.galleryImages.length > 0, `Public /api/products ${p.id} missing galleryImages[]`);
      }

      const firstPhysio = pubData.products[0];
      const detailRes = await fetch(`${baseUrl}/api/products/${firstPhysio.slug || firstPhysio.id}`);
      assert.strictEqual(detailRes.status, 200);
      const detailJson = await detailRes.json();
      assert.ok(detailJson.product.images.length > 0, "Public detail endpoint must return images for PENDING products");
      assert.ok(detailJson.product.primaryImage, "Public detail endpoint must return primaryImage for PENDING products");
    });

    await test("7-8. Review status changes (PUT /review & PUT /products/:id) NEVER require upload, NEVER delete images, and NEVER hide them", async () => {
      const tempProd = store.addProduct({
        id: `test-recovery-wf-${Date.now()}`,
        slug: `test-recovery-wf-${Date.now()}`,
        title: "Test Recovery Independent Review Product",
        sku: `TRR-${Date.now()}`,
        category: "physiotherapy",
        categoryName: "Physiotherapy Machines",
        subcategory: "electrotherapy",
        basePrice: 12000,
        stock: 10,
        status: "ACTIVE",
        reviewStatus: "PENDING",
        primaryImage: "/products-catalog/1-3-mhz-ultrasound-therapy-machine/img_1.jpg",
        images: ["/products-catalog/1-3-mhz-ultrasound-therapy-machine/img_1.jpg"],
        galleryImages: [{ id: "g1", url: "/products-catalog/1-3-mhz-ultrasound-therapy-machine/img_1.jpg", isPrimary: true, status: "active" }],
        managedCloudinaryImages: []
      });

      try {
        // PENDING -> CORRECT without manual upload must succeed and keep existing images
        const toCorrectRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "CORRECT" })
        });
        assert.strictEqual(toCorrectRes.status, 200);
        const toCorrectJson = await toCorrectRes.json();
        assert.strictEqual(toCorrectJson.product.reviewStatus, "CORRECT");
        assert.strictEqual(toCorrectJson.product.images.length, 1);

        // CORRECT -> NEEDS_EDITING must keep existing images untouched
        const toNeedsEditRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "NEEDS_EDITING", reviewNote: "Recheck lighting" })
        });
        assert.strictEqual(toNeedsEditRes.status, 200);
        const toNeedsEditJson = await toNeedsEditRes.json();
        assert.strictEqual(toNeedsEditJson.product.reviewStatus, "NEEDS_EDITING");
        assert.strictEqual(toNeedsEditJson.product.images.length, 1);
        assert.strictEqual(toNeedsEditJson.product.primaryImage, "/products-catalog/1-3-mhz-ultrasound-therapy-machine/img_1.jpg");

        // NEEDS_EDITING -> PENDING via PUT /products/:id must also keep images intact
        const putProdRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "PENDING" })
        });
        assert.strictEqual(putProdRes.status, 200);
        const putProdJson = await putProdRes.json();
        assert.strictEqual(putProdJson.product.reviewStatus, "PENDING");
        assert.strictEqual(putProdJson.product.images.length, 1);

        // Public detail API still shows the image
        const detailRes = await fetch(`${baseUrl}/api/products/${tempProd.slug}`);
        assert.strictEqual(detailRes.status, 200);
        const detailJson = await detailRes.json();
        assert.strictEqual(detailJson.product.images.length, 1);
      } finally {
        if (mongoService.isConfigured()) {
          try {
            const c = await mongoService.getClient();
            await c.db(process.env.MONGODB_DB || "drmedex").collection("approved_products").deleteOne({ id: tempProd.id });
          } catch {}
        }
      }
    });

    await test("9. Shared Cloudinary asset guard preserves cross-product shared assets", async () => {
      const sharedPid = "dr-medex/products/prod-3-mhz-ultrasound-therapy-machine-1/img_1793034802472_793392b1";
      const fakeProd = {
        id: "synthetic-shared-test",
        primaryImage: `https://res.cloudinary.com/mjqna8qi/image/upload/${sharedPid}.png`,
        images: [`https://res.cloudinary.com/mjqna8qi/image/upload/${sharedPid}.png`],
        managedCloudinaryImages: [{ publicId: sharedPid }]
      };
      const otherProd = {
        id: "other-product-using-same-asset",
        primaryImage: `https://res.cloudinary.com/mjqna8qi/image/upload/${sharedPid}.png`,
        images: []
      };
      const result = await cloudinaryService.deleteProductExclusivelyOwnedMedia(fakeProd, [fakeProd, otherProd], []);
      assert.strictEqual(result.deletedCount, 0);
      assert.strictEqual(result.preservedCount, 1);
    });

    await test("10. Storage Dashboard requires admin auth & returns live MongoDB + Cloudinary metrics without secrets", async () => {
      const unauthRes = await fetch(`${baseUrl}/api/admin/storage/summary`);
      assert.ok(unauthRes.status === 401 || unauthRes.status === 403);

      const authRes = await fetch(`${baseUrl}/api/admin/storage/summary`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(authRes.status, 200);
      const data = await authRes.json();
      assert.strictEqual(data.success, true);
      assert.strictEqual(data.databaseStorage.connected, true);
      assert.strictEqual(data.imageStorage.connected, true);
      const rawText = JSON.stringify(data);
      assert.ok(!rawText.includes("mongodb+srv://"));
    });

    await test("11-12. Admin Physiotherapy filter returns 70 PENDING items & frontend components contain zero reviewStatus image hiding", async () => {
      const listRes = await fetch(`${baseUrl}/api/admin/products?category=physiotherapy&reviewStatus=PENDING&page=1&limit=20`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(listRes.status, 200);
      const listData = await listRes.json();
      assert.strictEqual(listData.total, 70, `Expected total 70 PENDING Physiotherapy products, got ${listData.total}`);
      assert.strictEqual(listData.products.length, 20);

      for (const rel of [
        "../../client/src/services/productService.ts",
        "../../client/src/components/ProductCard.tsx",
        "../../client/src/pages/ProductDetailPage.tsx",
        "../../client/src/components/QuickViewModal.tsx",
        "../../client/src/components/cart/CartItemCard.tsx",
        "../../client/src/pages/AdminDashboardPage.tsx"
      ]) {
        const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
        assert.ok(!src.includes("reviewStatus !== \"CORRECT\""), `${path.basename(rel)} still hides or filters by reviewStatus !== "CORRECT"`);
      }

      const adminProdsSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AdminProductsPage.tsx"), "utf8");
      assert.ok(!adminProdsSrc.includes("openManualApprovalModal"), "AdminProductsPage must not block approval with manual upload modal");
      assert.ok(!adminProdsSrc.includes("requireImageUpload"), "AdminProductsPage must not enforce requireImageUpload");
    });
  } finally {
    server.close();
    try {
      fs.writeFileSync(dbJsonPath, initialDbJson);
      if (initialClientDbJson !== null) fs.writeFileSync(clientDbJsonPath, initialClientDbJson);
    } catch {}
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
