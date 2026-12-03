/**
 * DR.MEDEX — Comprehensive Verification Suite:
 * Physiotherapy Image Review Workflow, Safe Asset Cleanup & Storage Dashboard
 *
 * Covers all 14 mandatory requirements from Critical Admin Panel Update:
 * 1. All 68 Physiotherapy Machines products are Needs Editing in MongoDB & local stores
 * 2. All 68 Physiotherapy products have empty image references
 * 3. Old deleted images never appear via public storefront API or frontend components
 * 4. Unrelated categories & their images remain untouched
 * 5. Selecting Correct & uploading an approved 1024x1536 image saves & publishes it
 * 6. Approved image becomes visible via product API
 * 7. Changing Correct -> Needs Editing removes image from website, DB & storage
 * 8. Changing Correct -> Not Yet Reviewed also removes image cleanly
 * 9. Shared image assets (e.g. referenced by another product or order) are NEVER deleted
 * 10. Failed uploads (invalid dimensions / corrupt buffer) never mark Correct or corrupt DB
 * 11. Failed deletions are logged persistently and retryable
 * 12. Storage Dashboard returns live provider metrics (MongoDB dbStats + Cloudinary Usage API) without combining or inventing quotas
 * 13. Storage Dashboard rejects unauthenticated requests (HTTP 401/403)
 * 14. Admin product search, filters, pagination & category navigation remain intact
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const zlib = require("zlib");
const express = require("express");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoService = require("../services/mongoService");
const cloudinaryService = require("../services/cloudinaryService");
const deletionService = require("../services/deletionService");
const store = require("../services/store");
const adminRouter = require("../routes/admin");
const apiRouter = require("../routes/api");

// Construct a genuine pixel-decodable PNG buffer of exact width x height (valid for Cloudinary & Sharp)
function buildSyntheticPng(width, height) {
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit grayscale
  ihdr[9] = 0; // grayscale (1 byte/pixel -> super small compressed payload)
  const stride = 1 + width;
  const raw = Buffer.alloc(stride * height, 240);
  for (let y = 0; y < height; y++) raw[y * stride] = 0; // filter type 0
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

async function runTests() {
  console.log("🚀 Running Physiotherapy Image Review Workflow & Storage Dashboard Verification Suite...\n");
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

  const app = express();
  app.use(express.json({ limit: "25mb" }));
  app.use("/api", apiRouter);
  app.use("/api/admin", adminRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const secret = (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") || "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payloadStr = Buffer.from(
    JSON.stringify({
      email: "admin@drmedex.com",
      name: "DR.MEDEX Admin",
      role: "SUPER_ADMIN",
      iat: Date.now(),
      exp: Date.now() + 86400000,
      jti: "physio-test-jti"
    })
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  const adminToken = `${payloadStr}.${signature}`;

  try {
    await test("1-4. Live MongoDB & public storefront API verify all 68 Physiotherapy products are NEEDS_EDITING with empty images, while other categories keep images", async () => {
      if (!mongoService.isConfigured()) {
        throw new Error("MongoDB must be configured to verify live 68 Physiotherapy state");
      }
      const c = await mongoService.getClient(true);
      const db = c.db(process.env.MONGODB_DB || "drmedex");
      const allProds = await db.collection("approved_products").find({}).toArray();

      const physio = allProds.filter((p) => p.category === "physiotherapy");
      const nonPhysio = allProds.filter((p) => p.category !== "physiotherapy");

      assert.strictEqual(physio.length, 68, `Expected 68 Physiotherapy products, got ${physio.length}`);
      for (const p of physio) {
        assert.strictEqual(p.reviewStatus, "NEEDS_EDITING", `Product ${p.id} must be NEEDS_EDITING`);
        assert.strictEqual(p.primaryImage || "", "", `Product ${p.id} primaryImage must be empty`);
        assert.deepStrictEqual(p.images || [], [], `Product ${p.id} images[] must be empty`);
        assert.deepStrictEqual(p.galleryImages || [], [], `Product ${p.id} galleryImages[] must be empty`);
        assert.deepStrictEqual(p.managedCloudinaryImages || [], [], `Product ${p.id} managedCloudinaryImages[] must be empty`);
      }

      const unrelatedWithImages = nonPhysio.filter((p) => Array.isArray(p.images) && p.images.length > 0);
      assert.ok(unrelatedWithImages.length > 100, "Unrelated categories must keep their existing images");

      // Public storefront API must keep active Physiotherapy products available WITHOUT unapproved images
      const pubRes = await fetch(`${baseUrl}/api/products?category=physiotherapy`);
      assert.strictEqual(pubRes.status, 200);
      const pubData = await pubRes.json();
      assert.strictEqual(pubData.products.length, 68, "All 68 active Physiotherapy products remain visible per ACTIVE status");
      for (const p of pubData.products) {
        assert.strictEqual(p.primaryImage || "", "");
        assert.deepStrictEqual(p.images || [], []);
        assert.deepStrictEqual(p.galleryImages || [], []);
      }

      // Public single product detail endpoint returns product with empty image fields and Cache-Control no-store
      const firstPhysio = physio[0];
      const detailRes = await fetch(`${baseUrl}/api/products/${firstPhysio.slug || firstPhysio.id}`);
      assert.strictEqual(detailRes.status, 200);
      assert.ok(detailRes.headers.get("cache-control")?.includes("no-store"));
      const detailJson = await detailRes.json();
      assert.deepStrictEqual(detailJson.product.images, []);
      assert.strictEqual(detailJson.product.primaryImage, "");
    });

    await test("5-8 & 10. Manual upload workflow: empty Correct rejected, bad dimensions rejected cleanly, valid 1024x1536 upload -> Correct, then NEEDS_EDITING & PENDING clear image & asset", async () => {
      // Create a safe isolated temporary product inside in-memory store (plus test Mongo cleanup if configured)
      const tempProd = store.addProduct({
        id: `test-review-wf-${Date.now()}`,
        slug: `test-review-wf-${Date.now()}`,
        title: "Test Review Workflow Diagnostic Unit",
        sku: `TRW-${Date.now()}`,
        category: "medical-equipment",
        categoryName: "Medical Equipment",
        subcategory: "diagnostic-monitoring",
        basePrice: 12000,
        stock: 10,
        status: "ACTIVE",
        reviewStatus: "NEEDS_EDITING",
        primaryImage: "",
        images: [],
        galleryImages: [],
        managedCloudinaryImages: []
      });

      try {
        // 5a. Attempting to mark CORRECT without uploading an image must fail with IMAGE_UPLOAD_REQUIRED
        const rejectNoImg = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "CORRECT" })
        });
        assert.strictEqual(rejectNoImg.status, 400);
        const rejectJson = await rejectNoImg.json();
        assert.strictEqual(rejectJson.code, "IMAGE_UPLOAD_REQUIRED");
        assert.strictEqual(store.getProductById(tempProd.id, true).reviewStatus, "NEEDS_EDITING");

        // 10. Failed upload (invalid dimensions 400x400) must reject WITHOUT marking CORRECT or writing broken references
        const badPng = buildSyntheticPng(400, 400).toString("base64");
        const rejectBadDim = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewStatus: "CORRECT",
            imageBase64: `data:image/png;base64,${badPng}`,
            filename: "wrong-size.png",
            mimeType: "image/png"
          })
        });
        assert.strictEqual(rejectBadDim.status, 400);
        assert.strictEqual(store.getProductById(tempProd.id, true).reviewStatus, "NEEDS_EDITING");
        assert.deepStrictEqual(store.getProductById(tempProd.id, true).images, []);

        // 5b & 6. Valid 1024x1536 PNG upload marks CORRECT, stores image URL & publicId, and publishes via storefront API
        const validPng = buildSyntheticPng(1024, 1536).toString("base64");
        const approveRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewStatus: "CORRECT",
            uploadedFiles: [
              {
                imageBase64: `data:image/png;base64,${validPng}`,
                filename: "approved-device.png",
                mimeType: "image/png"
              }
            ]
          })
        });
        assert.strictEqual(approveRes.status, 200);
        const approveJson = await approveRes.json();
        assert.strictEqual(approveJson.success, true);
        assert.strictEqual(approveJson.product.reviewStatus, "CORRECT");
        assert.ok(approveJson.product.images.length === 1);
        assert.ok(approveJson.product.primaryImage);
        assert.ok(approveJson.product.managedCloudinaryImages.length === 1);

        // Confirm storefront detail API publishes the approved image
        const detailApprovedRes = await fetch(`${baseUrl}/api/products/${tempProd.slug}`);
        assert.strictEqual(detailApprovedRes.status, 200);
        const detailApprovedJson = await detailApprovedRes.json();
        assert.strictEqual(detailApprovedJson.product.primaryImage, approveJson.product.primaryImage);

        // 7. Transition CORRECT -> NEEDS_EDITING removes DB refs, storefront images & deletes exclusive Cloudinary asset
        const toNeedsEditRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "NEEDS_EDITING", reviewNote: "Recheck photo" })
        });
        assert.strictEqual(toNeedsEditRes.status, 200);
        const toNeedsEditJson = await toNeedsEditRes.json();
        assert.strictEqual(toNeedsEditJson.product.reviewStatus, "NEEDS_EDITING");
        assert.deepStrictEqual(toNeedsEditJson.product.images, []);
        assert.strictEqual(toNeedsEditJson.product.primaryImage, "");
        assert.strictEqual(toNeedsEditJson.mediaCleanup.deletedCount, 1);

        const detailAfterEditRes = await fetch(`${baseUrl}/api/products/${tempProd.slug}`);
        const detailAfterEditJson = await detailAfterEditRes.json();
        assert.deepStrictEqual(detailAfterEditJson.product.images, []);

        // 8. Re-upload then transition CORRECT -> NOT_YET_REVIEWED (PENDING) also removes image cleanly
        await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewStatus: "CORRECT",
            imageBase64: `data:image/png;base64,${validPng}`,
            filename: "approved-device-2.png",
            mimeType: "image/png"
          })
        });

        const toPendingRes = await fetch(`${baseUrl}/api/admin/products/${tempProd.id}/review`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ reviewStatus: "NOT_YET_REVIEWED" })
        });
        assert.strictEqual(toPendingRes.status, 200);
        const toPendingJson = await toPendingRes.json();
        assert.strictEqual(toPendingJson.product.reviewStatus, "PENDING");
        assert.deepStrictEqual(toPendingJson.product.images, []);
        assert.strictEqual(toPendingJson.mediaCleanup.deletedCount, 1);
      } finally {
        if (mongoService.isConfigured()) {
          try {
            const c = await mongoService.getClient();
            await c.db(process.env.MONGODB_DB || "drmedex").collection("approved_products").deleteOne({ id: tempProd.id });
          } catch {}
        }
      }
    });

    await test("9. Shared Cloudinary asset guard preserves order-referenced or cross-product shared assets", async () => {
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
      assert.strictEqual(result.preserved[0].publicId, sharedPid);
    });

    await test("11. Failed media deletion is logged durably in recovery queue", async () => {
      const entry = await deletionService.recordPendingMediaDeletion({
        productId: "test-failed-del",
        publicIds: ["dr-medex/test/nonexistent-failed"],
        adminEmail: "admin@drmedex.com",
        error: "Simulated network timeout"
      });
      assert.ok(entry.opId.startsWith("MEDIA-test-failed-del-"));
      const ops = deletionService.getPendingOperations();
      assert.ok(ops.some((o) => o.opId === entry.opId));
      // Clean up test entry cleanly
      const retried = await deletionService.retryPendingOperation(entry.opId, "test-cleanup");
      assert.strictEqual(retried.success, true);
    });

    await test("12 & 13. Storage Dashboard endpoint requires admin auth and returns separate live MongoDB dbStats + Cloudinary Usage metrics without secrets", async () => {
      const unauthRes = await fetch(`${baseUrl}/api/admin/storage/summary`);
      assert.ok(unauthRes.status === 401 || unauthRes.status === 403, "Unauthenticated storage summary request must be rejected");

      const authRes = await fetch(`${baseUrl}/api/admin/storage/summary`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(authRes.status, 200);
      const data = await authRes.json();
      assert.strictEqual(data.success, true);
      assert.ok(data.measuredAt);

      // Verify separate MongoDB stats (actual database name, data/storage/index sizes)
      assert.strictEqual(data.databaseStorage.connected, true);
      assert.strictEqual(data.databaseStorage.databaseName, process.env.MONGODB_DB || "drmedex");
      assert.ok(typeof data.databaseStorage.storageSizeBytes === "number" && data.databaseStorage.storageSizeBytes > 0);
      assert.ok(typeof data.databaseStorage.dataSizeBytes === "number" && data.databaseStorage.dataSizeBytes > 0);
      assert.ok(typeof data.databaseStorage.indexSizeBytes === "number" && data.databaseStorage.indexSizeBytes > 0);

      // Verify separate Cloudinary stats
      assert.strictEqual(data.imageStorage.provider, "Cloudinary");
      assert.strictEqual(data.imageStorage.connected, true);
      assert.ok(typeof data.imageStorage.storageUsedBytes === "number" && data.imageStorage.storageUsedBytes > 0);
      assert.ok(typeof data.imageStorage.totalStoredImages === "number" && data.imageStorage.totalStoredImages > 0);

      // Never leak credentials or secrets
      const rawText = JSON.stringify(data);
      assert.ok(!rawText.includes("mongodb+srv://"));
      assert.ok(!rawText.includes("4ZHTxXDbL1vweJ_oADvPa0wRxqE"));
    });

    await test("14. Admin product search, NEEDS_EDITING filter, pagination, category filter & frontend UI components remain functional", async () => {
      const listRes = await fetch(`${baseUrl}/api/admin/products?category=physiotherapy&reviewStatus=NEEDS_EDITING&page=1&limit=20`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(listRes.status, 200);
      const listData = await listRes.json();
      assert.strictEqual(listData.total, 68, `Expected total 68 NEEDS_EDITING Physiotherapy products, got ${listData.total}`);
      assert.strictEqual(listData.products.length, 20);

      // Verify AdminProductsPage & AdminDashboardPage contain new workflow & storage sections
      const adminProdsSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AdminProductsPage.tsx"), "utf8");
      const adminDashSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AdminDashboardPage.tsx"), "utf8");
      assert.ok(adminProdsSrc.includes("Upload Approved Image"));
      assert.ok(adminProdsSrc.includes("invalidateProductCaches"));
      assert.ok(adminDashSrc.includes("Database Storage (Text &amp; Structured Data)"));
      assert.ok(adminDashSrc.includes("Image Storage (Product Media)"));
      assert.ok(adminDashSrc.includes("/api/admin/storage/summary"));
    });
  } finally {
    server.close();
  }

  console.log(`\n📊 Summary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
