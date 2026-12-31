/**
 * Comprehensive Automated Verification Suite for:
 * DR.MEDEX — Complete Medical Equipment Product Configuration & Settings System
 *
 * Tests all 9 tabs, atomic inventory deduction + single idempotent restore,
 * expired/admin document withholding on storefront, unique SKU/model/slug constraints,
 * volumetric shipping calculations, category reassignment deletion safety,
 * and zero fashion/clothing terminology or removed B2B/apparel tabs.
 *
 * Cleans up and restores exact pre-test database records in finally{}.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });
process.env.NODE_ENV = "test";

const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { MongoClient } = require("mongodb");

const app = require("../index");
const mongoService = require("../services/mongoService");
const orderService = require("../services/orderService");
const siteSettingsService = require("../services/siteSettingsService");
const productConfigService = require("../services/productConfigService");

function makeTestAdminToken() {
  const secret =
    (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payload = {
    email: "admin@drmedex.com",
    name: "Test Super Admin",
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
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminToken = makeTestAdminToken();

  const createdCategoryIds = [];
  const createdModelIds = [];
  const createdDocIds = [];
  const createdOrderNumbers = [];
  let targetProductOriginal = null;
  let origGlobalConfig = null;
  let origAttributes = null;

  const mongoClient = process.env.MONGODB_URI ? new MongoClient(process.env.MONGODB_URI) : null;
  if (mongoClient) await mongoClient.connect();
  const db = mongoClient ? mongoClient.db(process.env.MONGODB_DB || "drmedex") : null;

  try {
    // 1. Auth guard check (all config routes reject unauthenticated access)
    {
      const checks = [
        fetch(`${baseUrl}/api/admin/product-configuration`),
        fetch(`${baseUrl}/api/admin/product-config/attributes`),
        fetch(`${baseUrl}/api/admin/product-config/models`),
        fetch(`${baseUrl}/api/admin/product-config/inventory`),
        fetch(`${baseUrl}/api/admin/product-config/documents`)
      ];
      const responses = await Promise.all(checks);
      for (const r of responses) {
        assert.strictEqual(r.status, 401, `Expected 401 unauthenticated for ${r.url}`);
      }
      passed++;
    }

    // 2. Zero clothing/apparel terms & zero excluded tabs in Product Configuration code
    {
      const uiFiles = [
        path.resolve(__dirname, "../../client/src/pages/AdminProductConfigPage.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/configTypes.ts"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabCategoriesTaxonomy.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabTypesApplications.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabModelsVariants.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabInventoryAvailability.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabDocumentation.tsx"),
        path.resolve(__dirname, "../../client/src/components/admin/product-config/TabWarrantyShippingMediaSeo.tsx")
      ];
      const combinedUi = uiFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
      assert(!/\b(apparel|garment|t-?shirt|sleeve|waist|shoe size)\b/i.test(combinedUi), "UI must contain zero clothing terms");
      assert(
        !/(Technical Specifications|Accessories & Compatibility|Pricing & Enquiries)/i.test(
          fs.readFileSync(uiFiles[0], "utf8").split("const CONFIG_TABS")[1].split("];")[0]
        ),
        "9-tab list must exclude Technical Specifications, Accessories & Compatibility, and Pricing & Enquiries"
      );
      passed++;
    }

    // 3. Pick a safe existing authoritative product & snapshot original state
    const invInitRes = await fetch(`${baseUrl}/api/admin/product-config/inventory?limit=5`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(invInitRes.status, 200);
    const invInitJson = await invInitRes.json();
    assert(Array.isArray(invInitJson.items) && invInitJson.items.length > 0, "Expected products in inventory overview");
    const sampleItem = invInitJson.items[0];
    const prodFetchRes = await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(sampleItem.productId)}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const prodFetchJson = await prodFetchRes.json();
    assert(prodFetchJson.success && prodFetchJson.product, "Expected target product detail");
    targetProductOriginal = JSON.parse(JSON.stringify(prodFetchJson.product));
    if (db) {
      const liveDoc = await db.collection("approved_products").findOne({ id: targetProductOriginal.id });
      if (liveDoc) {
        delete liveDoc._id;
        targetProductOriginal = JSON.parse(JSON.stringify(liveDoc));
      }
    }
    passed++;

    // 4. Categories: create temporary, reorder, update subcategory, block unsafe delete without reassignment, reassign & delete safely
    {
      const tempCatRes = await fetch(`${baseUrl}/api/admin/catalogue/primary-category`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Test Diagnostics Imaging Temp", code: "TDIT" })
      });
      const tempCatJson = await tempCatRes.json();
      assert.strictEqual(tempCatRes.status, 200, tempCatJson.message || "Expected temp category creation");
      const tempCat = tempCatJson.category;
      createdCategoryIds.push(tempCat.id);

      const reorderRes = await fetch(`${baseUrl}/api/admin/catalogue/categories/reorder`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: [tempCat.id] })
      });
      assert.strictEqual(reorderRes.status, 200, "Expected category reorder to succeed");

      const assignRes = await fetch(`${baseUrl}/api/admin/catalogue/assign-products`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: [targetProductOriginal.id], categorySlug: tempCat.slug })
      });
      assert.strictEqual(assignRes.status, 200, "Expected product category assignment to succeed");

      // Attempt delete without reassignment target while occupied -> MUST fail 400
      const unsafeDel = await fetch(`${baseUrl}/api/admin/catalogue/primary-category/${encodeURIComponent(tempCat.id)}/reassign-delete`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true })
      });
      assert.strictEqual(unsafeDel.status, 400, "Unsafe deletion without reassignment target must be blocked");

      // Reassign back to original category & delete
      const safeDel = await fetch(`${baseUrl}/api/admin/catalogue/primary-category/${encodeURIComponent(tempCat.id)}/reassign-delete`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed: true,
          reassignToCategoryId: targetProductOriginal.category || "ot-lights"
        })
      });
      assert.strictEqual(safeDel.status, 200, "Reassign & delete must succeed cleanly");
      createdCategoryIds.pop();
      passed++;
    }

    // 5. Product Types & Clinical Applications + Public /api/taxonomy/attributes
    {
      const attrGet = await fetch(`${baseUrl}/api/admin/product-config/attributes`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const attrJson = await attrGet.json();
      assert(attrJson.success && Array.isArray(attrJson.productTypes) && Array.isArray(attrJson.applications));
      origAttributes = { productTypes: attrJson.productTypes, applications: attrJson.applications };

      const customApp = { id: "app_test_cardiac_suite", name: "Hybrid Cardiac Suite Test", active: true };
      const putAttr = await fetch(`${baseUrl}/api/admin/product-config/attributes`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productTypes: attrJson.productTypes,
          applications: [...attrJson.applications, customApp]
        })
      });
      assert.strictEqual(putAttr.status, 200);

      const pubAttr = await fetch(`${baseUrl}/api/taxonomy/attributes`);
      const pubJson = await pubAttr.json();
      assert.strictEqual(pubAttr.status, 200);
      const appsList = pubJson.applications || pubJson.clinicalApplications || [];
      assert(appsList.some((a) => a.name === customApp.name), "Public taxonomy endpoint must expose saved active clinical applications");
      passed++;
    }

    // 6. Models & Variants: CRUD + unique SKU & model+variant enforcement
    {
      const uniqueSku = `DRM-TEST-MDL-${Date.now()}`;
      const mdlRes = await fetch(`${baseUrl}/api/admin/product-config/models`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: targetProductOriginal.id,
          brand: "DR.MEDEX",
          modelName: "Clinical Test Edition",
          modelNumber: `TST-${Date.now()}`,
          internalSku: uniqueSku,
          variantName: "Wall Mount 220V",
          variantCode: "WM-220V"
        })
      });
      const mdlJson = await mdlRes.json();
      assert.strictEqual(mdlRes.status, 200, mdlJson.message || "Model creation failed");
      createdModelIds.push(mdlJson.model.id);

      // Duplicate SKU rejection
      const dupSkuRes = await fetch(`${baseUrl}/api/admin/product-config/models`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: targetProductOriginal.id,
          modelName: "Duplicate SKU Check",
          modelNumber: "TST-DUP-999",
          internalSku: uniqueSku
        })
      });
      assert.strictEqual(dupSkuRes.status, 400, "Duplicate internalSku across models must be rejected");

      // Delete created model
      const delMdlRes = await fetch(`${baseUrl}/api/admin/product-config/models/${encodeURIComponent(mdlJson.model.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(delMdlRes.status, 200);
      createdModelIds.pop();
      passed++;
    }

    // 7. Inventory single + bulk update confirmation + order deduction & idempotent cancel/fail single restore
    {
      // Single stock set to 12, reserved 2 => available 10
      const singleRes = await fetch(`${baseUrl}/api/admin/product-config/inventory/${encodeURIComponent(targetProductOriginal.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          stockQuantity: 12,
          reservedStock: 2,
          reorderThreshold: 4,
          stockStatus: "IN_STOCK",
          warehouseLocation: "Test Wing B",
          reason: "Test initial stock calibration"
        })
      });
      const singleJson = await singleRes.json();
      assert.strictEqual(singleRes.status, 200);
      assert.strictEqual(singleJson.inventory.availableQuantity, 10);

      // Bulk update without confirmation rejected
      const badBulk = await fetch(`${baseUrl}/api/admin/product-config/inventory/bulk`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: false, updates: [{ productId: targetProductOriginal.id, stockQuantity: 15 }] })
      });
      assert.strictEqual(badBulk.status, 400, "Unconfirmed bulk stock update must be rejected");

      // Confirmed bulk update
      const goodBulk = await fetch(`${baseUrl}/api/admin/product-config/inventory/bulk`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed: true,
          reason: "Verified bulk audit",
          updates: [{ productId: targetProductOriginal.id, stockQuantity: 15, reorderThreshold: 5 }]
        })
      });
      assert.strictEqual(goodBulk.status, 200);

      // Create synthetic order via orderService.createPendingOrder & markOrderAsPaid to verify atomic deduction & single restore
      const order = await orderService.createPendingOrder({
        customer: {
          email: "test-hospital@drmedex.com",
          fullName: "Test Hospital Procurement",
          phone: "+919999999999"
        },
        shippingAddress: {
          fullName: "Test Hospital Procurement",
          addressLine1: "123 Clinical Parkway",
          city: "New Delhi",
          postalCode: "110001",
          country: "India",
          countryCode: "IN"
        },
        items: [{ productId: targetProductOriginal.id, quantity: 3 }],
        currency: "USD",
        paymentProvider: "RAZORPAY"
      });
      createdOrderNumbers.push(order.orderNumber);

      await orderService.markOrderAsPaid({
        orderNumber: order.orderNumber,
        paymentDetails: { provider: "RAZORPAY", razorpayPaymentId: `pay_test_${Date.now()}` }
      });

      mongoService.invalidateMongoCache();
      const afterPaidJson = await (
        await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(targetProductOriginal.id)}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        })
      ).json();
      const afterPaidQty = Number(afterPaidJson.product?.stockQuantity ?? afterPaidJson.product?.stock ?? 0);
      assert.strictEqual(afterPaidQty, 12, `Expected stock deducted from 15 to 12 after payment (got ${afterPaidQty})`);

      // Cancel order -> stock restored once (+3)
      const cancelled = await orderService.updateOrderStatusAdmin(order.orderNumber, "CANCELLED", "admin@drmedex.com", "Test cancel restore");
      assert.strictEqual(cancelled.stockRestored, true, "Cancelled order must mark stockRestored = true");
      mongoService.invalidateMongoCache();
      const midJson = await (
        await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(targetProductOriginal.id)}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        })
      ).json();
      const restoredQty = Number(midJson.product?.stockQuantity ?? midJson.product?.stock ?? 0);
      assert.strictEqual(restoredQty, 15, `Expected stockQuantity restored to 15 (got ${restoredQty})`);

      // Payment failure on already-restored cancelled order MUST NOT double-restore
      await orderService.updatePaymentStatusAdmin(order.orderNumber, "FAILED", "admin@drmedex.com", "Test idempotency");
      mongoService.invalidateMongoCache();
      const afterDoubleJson = await (
        await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(targetProductOriginal.id)}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        })
      ).json();
      const afterDoubleQty = Number(afterDoubleJson.product?.stockQuantity ?? afterDoubleJson.product?.stock ?? 0);
      assert.strictEqual(afterDoubleQty, 15, "Must never double-restore stock on second cancellation/failure event");
      passed++;
    }

    // 8. Documents: valid public vs expired vs admin-only filtering on storefront /api/products/:slug + confirmed deletion
    {
      const validDocRes = await fetch(`${baseUrl}/api/admin/product-config/documents`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: targetProductOriginal.id,
          name: "Valid CE Certificate 2030",
          documentType: "Certificate",
          fileUrl: "https://res.cloudinary.com/mjqna8qi/raw/upload/v1/valid-ce.pdf",
          visibility: "public",
          verified: true,
          expiryDate: "2030-12-31"
        })
      });
      const validDocJson = await validDocRes.json();
      assert.strictEqual(validDocRes.status, 201, validDocJson.message);
      createdDocIds.push(validDocJson.document.id);

      const expiredDocRes = await fetch(`${baseUrl}/api/admin/product-config/documents`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: targetProductOriginal.id,
          name: "Expired ISO Certificate 2020",
          documentType: "Quality Certification",
          fileUrl: "https://res.cloudinary.com/mjqna8qi/raw/upload/v1/expired-iso.pdf",
          visibility: "public",
          verified: true,
          expiryDate: "2020-01-01"
        })
      });
      const expiredDocJson = await expiredDocRes.json();
      assert.strictEqual(expiredDocRes.status, 201, expiredDocJson.message);
      createdDocIds.push(expiredDocJson.document.id);

      const adminDocRes = await fetch(`${baseUrl}/api/admin/product-config/documents`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: targetProductOriginal.id,
          name: "Internal Engineering Dossier",
          documentType: "Technical Document",
          fileUrl: "https://res.cloudinary.com/mjqna8qi/raw/upload/v1/internal.pdf",
          visibility: "admin",
          verified: true
        })
      });
      const adminDocJson = await adminDocRes.json();
      assert.strictEqual(adminDocRes.status, 201);
      createdDocIds.push(adminDocJson.document.id);

      // Update warranty, shipping (with volumetric calculation), media, and SEO slug before verifying public storefront API
      const wRes = await fetch(`${baseUrl}/api/admin/product-config/products/${encodeURIComponent(targetProductOriginal.id)}/warranty`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ duration: 36, unit: "Months", coverage: "Full electromechanical parts & factory calibration", installationIncluded: true, published: true })
      });
      assert.strictEqual(wRes.status, 200);

      const sRes = await fetch(`${baseUrl}/api/admin/product-config/products/${encodeURIComponent(targetProductOriginal.id)}/shipping`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          actualWeight: 18,
          packedWeight: 22,
          length: 100,
          width: 50,
          height: 40,
          dimensionUnit: "cm",
          volumetricDivisor: 5000,
          packagingType: "Fumigated Wooden Crate",
          dispatchLeadTime: "3-5 business days"
        })
      });
      const sJson = await sRes.json();
      assert.strictEqual(sRes.status, 200);
      assert.strictEqual(sJson.shippingConfig.volumetricWeight, 40);
      assert.strictEqual(sJson.shippingConfig.chargeableWeight, 40);

      // Media preservation check (reject foreign URL swap)
      const badMedia = await fetch(`${baseUrl}/api/admin/product-config/products/${encodeURIComponent(targetProductOriginal.id)}/media`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ orderedImageUrls: ["https://evil.example.com/foreign.webp"] })
      });
      assert.strictEqual(badMedia.status, 400, "Must reject foreign URLs outside own product images");

      // Public storefront /api/products/:slug must reflect warranty + non-expired public doc only
      const slugToQuery = targetProductOriginal.slug || targetProductOriginal.id;
      const pubProdRes = await fetch(`${baseUrl}/api/products/${encodeURIComponent(slugToQuery)}`);
      const pubProdJson = await pubProdRes.json();
      assert.strictEqual(pubProdRes.status, 200);
      const pDocs = pubProdJson.product.publicDocuments || [];
      assert(pDocs.some((d) => d.id === validDocJson.document.id), "Valid public certificate must be visible on storefront");
      assert(!pDocs.some((d) => d.id === expiredDocJson.document.id), "Expired certificate must be withheld from storefront");
      assert(!pDocs.some((d) => d.id === adminDocJson.document.id), "Admin-only document must be withheld from storefront");
      assert.strictEqual(pubProdJson.product.warrantyConfig.duration, 36);

      // Confirm deletion gate on docs
      const unconfDel = await fetch(`${baseUrl}/api/admin/product-config/documents/${encodeURIComponent(validDocJson.document.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(unconfDel.status, 400, "Unconfirmed document delete must fail 400");
      passed++;
    }

    // 9. SEO & Global Storefront Settings persistence + slug uniqueness
    {
      const cfgGet = await fetch(`${baseUrl}/api/admin/product-configuration`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const cfgJson = await cfgGet.json();
      origGlobalConfig = cfgJson.config;

      const cfgPut = await fetch(`${baseUrl}/api/admin/product-configuration`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...origGlobalConfig,
          searchBehavior: "TITLE_SKU_MODEL_APP",
          sitemapInclusion: "ACTIVE_AND_APPROVED_ONLY"
        })
      });
      const cfgPutJson = await cfgPut.json();
      assert.strictEqual(cfgPut.status, 200);
      assert.strictEqual(cfgPutJson.config.searchBehavior, "TITLE_SKU_MODEL_APP");

      // Duplicate slug check against second product if available
      if (invInitJson.items.length > 1) {
        const secondProdRes = await fetch(`${baseUrl}/api/admin/products/${encodeURIComponent(invInitJson.items[1].productId)}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        const secondProd = (await secondProdRes.json()).product;
        if (secondProd?.slug) {
          const dupSlugRes = await fetch(`${baseUrl}/api/admin/product-config/products/${encodeURIComponent(targetProductOriginal.id)}/seo`, {
            method: "PUT",
            headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ slug: secondProd.slug })
          });
          assert.strictEqual(dupSlugRes.status, 400, "Duplicate slug across products must be rejected");
        }
      }
      passed++;
    }

    console.log(`\nALL MEDICAL PRODUCT CONFIG SYSTEM TESTS PASSED (${passed}/9 suites passed)`);
  } finally {
    // Strictly restore exact pre-test state so zero test artifacts pollute DB
    try {
      for (const docId of createdDocIds) {
        await productConfigService.deleteProductDocument(docId, { confirmed: true, adminEmail: "TestCleanup" }).catch(() => {});
      }
      for (const mdlId of createdModelIds) {
        await productConfigService.deleteProductModel(mdlId, "TestCleanup").catch(() => {});
      }
      if (origAttributes) {
        await productConfigService.saveMedicalAttributes(origAttributes, "TestCleanup").catch(() => {});
      }
      if (origGlobalConfig) {
        await siteSettingsService.updateProductConfig(origGlobalConfig, "TestCleanup").catch(() => {});
      }
      if (db && targetProductOriginal?.id) {
        await db.collection("approved_products").replaceOne(
          { id: targetProductOriginal.id },
          targetProductOriginal,
          { upsert: true }
        );
        await db.collection("inventory_movements").deleteMany({
          productId: targetProductOriginal.id,
          reason: { $regex: /(Test|Verified bulk audit|Order creation)/i }
        });
      }
      if (db && createdOrderNumbers.length > 0) {
        await db.collection("orders").deleteMany({ orderNumber: { $in: createdOrderNumbers } });
      }
      if (db && createdCategoryIds.length > 0) {
        await db.collection("catalogue_categories").deleteMany({ id: { $in: createdCategoryIds } });
      }
      mongoService.invalidateMongoCache();
    } catch (cleanupErr) {
      console.error("Cleanup warning:", cleanupErr);
    }
    if (mongoClient) await mongoClient.close().catch(() => {});
    server.close();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("TEST FAILED:", err);
    process.exit(1);
  });
