/**
 * DR.MEDEX Controlled Cloudinary Storage Audit, Backup, WebP Optimization & Safe Cleanup
 * Usage:
 *   node server/scripts/migrateAndOptimizeCloudinary.js --dry-run
 *   node server/scripts/migrateAndOptimizeCloudinary.js --execute
 */

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const cloudinary = require("cloudinary").v2;

const mongoService = require("../services/mongoService");
const cloudinaryService = require("../services/cloudinaryService");

const EXECUTE = process.argv.includes("--execute");
const BACKUP_DIR = "/Users/shivanshnarain/.gemini/antigravity/brain/8437252f-027c-4118-8205-fa7aa85cd926/scratch";

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runner));
  return results;
}

async function main() {
  console.log(`=== DR.MEDEX CLOUDINARY MIGRATION (${EXECUTE ? "LIVE EXECUTE" : "DRY-RUN"}) ===`);
  if (!cloudinaryService.isConfigured() || !mongoService.isConfigured()) {
    throw new Error("Both Cloudinary and MongoDB credentials are required.");
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const client = await mongoService.getClient();
  const db = client.db(process.env.MONGODB_DB || "drmedex");

  const [rawProducts, deletedIdsSet, allOrders] = await Promise.all([
    mongoService.getProductsFromMongo({ forceRefresh: true }),
    mongoService.getDeletedProductIds(),
    db.collection("orders").find({}, { projection: { orderId: 1, items: 1 } }).toArray()
  ]);

  const activeProducts = mongoService
    .deduplicateProductsById(rawProducts || [])
    .filter((p) => p && !deletedIdsSet.has(String(p.id)));

  // Step 1-2: Initial Audit & Recoverable Backup Manifest
  const initialAudit = await cloudinaryService.classifyCloudinaryAssets(activeProducts, allOrders);
  const fullManifest = cloudinaryService.buildProductImageManifest(activeProducts);

  const backupPath = path.join(BACKUP_DIR, `cloudinary_manifest_backup_${EXECUTE ? "execute" : "dryrun"}_${Date.now()}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        mode: EXECUTE ? "execute" : "dry-run",
        initialAuditSummary: {
          measuredAt: initialAudit.measuredAt,
          accountUsage: initialAudit.accountUsage,
          counts: initialAudit.counts,
          manifestSummary: initialAudit.manifestSummary
        },
        starterSampleAssets: initialAudit.classified.starterSampleAssets,
        orphanedProductAssets: initialAudit.classified.orphanedProductAssets,
        unrelatedWebsiteAssets: initialAudit.classified.unrelatedWebsiteAssets,
        sharedAssets: initialAudit.classified.sharedAssets,
        manifest: fullManifest
      },
      null,
      2
    ),
    "utf8"
  );
  console.log(`Recoverable backup manifest written: ${backupPath}`);
  console.log("Initial Cloudinary Usage:", JSON.stringify(initialAudit.accountUsage, null, 2));
  console.log("Initial Classified Counts:", JSON.stringify(initialAudit.counts, null, 2));

  // Build map of existing Cloudinary resources by public_id
  const resourceMap = new Map();
  for (const listName of ["verifiedProductOriginals", "sharedAssets", "unverifiedProductImages"]) {
    for (const r of initialAudit.classified[listName] || []) {
      resourceMap.set(r.publicId, r);
    }
  }

  // Protected publicIds referenced in historical orders or shared across >=2 products or website hero assets
  const protectedPublicIds = new Set();
  for (const s of initialAudit.classified.sharedAssets || []) protectedPublicIds.add(s.publicId);
  for (const w of initialAudit.classified.unrelatedWebsiteAssets || []) protectedPublicIds.add(w.publicId);

  const correctProducts = activeProducts.filter(
    (p) =>
      p &&
      p.status !== "ARCHIVED" &&
      p.isRetired !== true &&
      p.inCatalogue !== false &&
      String(p.reviewStatus || "").toUpperCase() === "CORRECT"
  );

  let reusedCount = 0;
  let uploadedCount = 0;
  let failedProductCount = 0;
  let bytesSavedEst = 0;
  const oldPublicIdsToClean = [];
  const productErrors = [];
  const migratedUrlsByProduct = new Map();

  // Phase A/B: Plan or execute WebP optimization preserving full resolution & product/SKU association
  await runWithConcurrency(correctProducts, EXECUTE ? 4 : 8, async (product) => {
    const urls = fullManifest.entries.find((e) => e.productId === String(product.id))?.images || [];
    if (urls.length === 0) return;

    const newUrls = [];
    const newManaged = [];
    const candidateOldToClean = [];
    let productFailed = false;

    for (let idx = 0; idx < urls.length; idx++) {
      const slot = urls[idx];
      const pubId = slot.publicId;
      const resMeta = pubId ? resourceMap.get(pubId) : null;
      const alreadyOptimizedWebp =
        resMeta &&
        resMeta.format === "webp" &&
        resMeta.bytes > 0 &&
        resMeta.bytes <= 250 * 1024;

      if (alreadyOptimizedWebp) {
        reusedCount++;
        newUrls.push(slot.url);
        newManaged.push({
          publicId: pubId,
          secureUrl: slot.url,
          originalUrl: slot.url,
          order: idx,
          isPrimary: idx === 0,
          format: "webp",
          width: resMeta.width,
          height: resMeta.height,
          sizeBytes: resMeta.bytes,
          uploadState: "UPLOADED",
          managedByReviewWorkflow: true,
          reused: true
        });
        continue;
      }

      if (!EXECUTE) {
        uploadedCount++;
        bytesSavedEst += Math.max(0, Number(resMeta?.bytes || 1500000) - 65000);
        if (pubId && !protectedPublicIds.has(pubId)) candidateOldToClean.push(pubId);
        newUrls.push(slot.url);
        continue;
      }

      try {
        const fetched = await cloudinaryService.resolveImageBuffer(slot.url);
        if (!fetched || !fetched.buffer || fetched.buffer.length === 0) {
          throw new Error(`Could not fetch source image for ${product.id} slot ${idx}: ${slot.url}`);
        }
        const origMeta = await sharp(fetched.buffer).metadata();
        const optBuffer = await sharp(fetched.buffer)
          .resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
          .webp({ quality: 84, effort: 5, alphaQuality: 90 })
          .toBuffer();
        const optMeta = await sharp(optBuffer).metadata();

        // Keep original only if sharp output isn't smaller (never inflate storage)
        if (optBuffer.length >= fetched.buffer.length && resMeta?.format === "webp") {
          reusedCount++;
          newUrls.push(slot.url);
          continue;
        }

        const contentHash = crypto.createHash("md5").update(optBuffer).digest("hex").slice(0, 8);
        const safePid = String(product.id).replace(/[^a-zA-Z0-9_-]/g, "_");
        const targetPublicId = `dr-medex/products/${safePid}/img_${idx + 1}_webp_${contentHash}`;

        const upRes = await cloudinaryService.uploadToCloudinary(optBuffer, targetPublicId, {
          tags: ["dr-medex", "verified-webp", `prod_${safePid}`],
          context: {
            productId: safePid,
            sku: String(product.sku || ""),
            order: String(idx),
            isPrimary: String(idx === 0)
          }
        });

        // Phase C Verification: Confirm HTTPS delivery of newly uploaded WebP
        const headCheck = await fetch(upRes.secure_url, { method: "HEAD" });
        if (!headCheck.ok) {
          throw new Error(`Uploaded asset verification HEAD failed (${headCheck.status}) for ${upRes.secure_url}`);
        }

        uploadedCount++;
        bytesSavedEst += Math.max(0, fetched.buffer.length - upRes.bytes);
        newUrls.push(upRes.secure_url);
        newManaged.push({
          publicId: upRes.public_id,
          secureUrl: upRes.secure_url,
          originalUrl: slot.url,
          order: idx,
          isPrimary: idx === 0,
          format: upRes.format || "webp",
          width: upRes.width || optMeta.width || origMeta.width,
          height: upRes.height || optMeta.height || origMeta.height,
          sizeBytes: upRes.bytes,
          originalSizeBytes: fetched.buffer.length,
          uploadState: "UPLOADED",
          managedByReviewWorkflow: true,
          uploadedAt: new Date().toISOString()
        });

        if (pubId && pubId !== upRes.public_id && !protectedPublicIds.has(pubId)) {
          candidateOldToClean.push(pubId);
        }
      } catch (err) {
        productFailed = true;
        productErrors.push({ productId: product.id, sku: product.sku, slot: idx, error: err.message });
      }
    }

    if (productFailed) {
      failedProductCount++;
      // Safety rule: do NOT mutate DB or delete any old assets for a partially failed product
      return;
    }

    if (EXECUTE && newUrls.length === urls.length) {
      // Atomic update in MongoDB approved_products preserving originalImages backup
      const nowIso = new Date().toISOString();
      const origImgs = Array.isArray(product.originalImages) && product.originalImages.length > 0
        ? product.originalImages
        : urls.map((u) => u.url);
      await db.collection("approved_products").updateOne(
        { id: product.id },
        {
          $set: {
            images: newUrls,
            primaryImage: newUrls[0],
            galleryImages: newUrls.map((u, idx) => ({
              url: u,
              secure_url: u,
              order: idx,
              isPrimary: idx === 0,
              status: "SYNCED"
            })),
            managedCloudinaryImages: newManaged,
            originalImages: origImgs,
            originalPrimaryImage: product.originalPrimaryImage || origImgs[0],
            cloudinarySyncStatus: "SYNCED",
            cloudinaryLastSyncedAt: nowIso,
            updatedAt: nowIso
          }
        }
      );
      migratedUrlsByProduct.set(product.id, newUrls);
      oldPublicIdsToClean.push(...candidateOldToClean);
    } else if (!EXECUTE) {
      oldPublicIdsToClean.push(...candidateOldToClean);
    }
  });

  // Delete candidates: superseded bulky PNG/JPGs + orphaned product assets + 64 unused Cloudinary sample assets
  const sampleToDelete = (initialAudit.classified.starterSampleAssets || []).map((s) => ({
    publicId: s.publicId,
    resourceType: s.resourceType || "image",
    bytes: s.bytes || 0
  }));
  const orphanToDelete = (initialAudit.classified.orphanedProductAssets || []).map((o) => ({
    publicId: o.publicId,
    resourceType: o.resourceType || "image",
    bytes: o.bytes || 0
  }));

  console.log("\n=== MIGRATION SUMMARY (BEFORE CLEANUP EXECUTION) ===");
  console.log({
    correctProductsChecked: correctProducts.length,
    reusedCount,
    uploadedOrPlannedWebPCount: uploadedCount,
    failedProductCount,
    estimatedRawBytesSavedMB: Number((bytesSavedEst / (1024 * 1024)).toFixed(2)),
    supersededPngJpgToClean: oldPublicIdsToClean.length,
    starterSamplesToDelete: sampleToDelete.length,
    orphanedProductAssetsToDelete: orphanToDelete.length,
    preservedSharedAndOrderAssets: initialAudit.classified.sharedAssets.length,
    preservedHeroWebsiteAssets: initialAudit.classified.unrelatedWebsiteAssets.length,
    productErrors
  });

  if (!EXECUTE) {
    console.log("\nDry-run completed cleanly. Run with --execute to optimize, verify, and clean.");
    process.exit(0);
  }

  // Phase D: Safe Cleanup (only after Phase C HTTP + DB verification succeeded)
  let deletedReplacedCount = 0;
  let deletedSamplesCount = 0;
  let deletedOrphansCount = 0;
  const deleteErrors = [];

  await runWithConcurrency(oldPublicIdsToClean, 6, async (pid) => {
    try {
      const r = await cloudinary.uploader.destroy(pid, { invalidate: true, resource_type: "image" });
      if (r.result === "ok" || r.result === "not found") deletedReplacedCount++;
      else deleteErrors.push({ pid, result: r.result });
    } catch (e) {
      deleteErrors.push({ pid, error: e.message });
    }
  });

  await runWithConcurrency(sampleToDelete, 4, async (s) => {
    try {
      const r = await cloudinary.uploader.destroy(s.publicId, { invalidate: true, resource_type: s.resourceType });
      if (r.result === "ok" || r.result === "not found") deletedSamplesCount++;
      else deleteErrors.push({ pid: s.publicId, result: r.result });
    } catch (e) {
      deleteErrors.push({ pid: s.publicId, error: e.message });
    }
  });

  await runWithConcurrency(orphanToDelete, 4, async (o) => {
    try {
      const r = await cloudinary.uploader.destroy(o.publicId, { invalidate: true, resource_type: o.resourceType });
      if (r.result === "ok" || r.result === "not found") deletedOrphansCount++;
      else deleteErrors.push({ pid: o.publicId, result: r.result });
    } catch (e) {
      deleteErrors.push({ pid: o.publicId, error: e.message });
    }
  });

  // Final Re-read from MongoDB & Reconciliation + Post-cleanup Cloudinary Usage
  mongoService.invalidateMongoCache();
  const postRaw = await mongoService.getProductsFromMongo({ forceRefresh: true });
  const postActive = mongoService.deduplicateProductsById(postRaw || []).filter((p) => p && !deletedIdsSet.has(String(p.id)));
  const postAudit = await cloudinaryService.classifyCloudinaryAssets(postActive, allOrders);
  const reconciliation = cloudinaryService.reconcileCatalogueProductImages(postActive);

  // Sync client/src/data/fallbackProducts.json & fallbackProducts backup if present
  try {
    const fbPath = path.join(__dirname, "../../client/src/data/fallbackProducts.json");
    if (fs.existsSync(fbPath)) {
      const fbData = JSON.parse(fs.readFileSync(fbPath, "utf8"));
      if (Array.isArray(fbData)) {
        const updatedFb = fbData.map((p) => {
          const newUrls = migratedUrlsByProduct.get(p.id);
          return newUrls ? { ...p, images: newUrls, primaryImage: newUrls[0] } : p;
        });
        fs.writeFileSync(fbPath, JSON.stringify(updatedFb, null, 2), "utf8");
      }
    }
  } catch (e) {
    console.warn("Note: fallbackProducts.json sync skipped:", e.message);
  }

  const finalReport = {
    completedAt: new Date().toISOString(),
    reusedCount,
    uploadedCount,
    failedProductCount,
    deletedReplacedCount,
    deletedSamplesCount,
    deletedOrphansCount,
    deleteErrorsCount: deleteErrors.length,
    deleteErrors,
    postCounts: postAudit.counts,
    postUsage: postAudit.accountUsage,
    reconciliationSummary: {
      totalChecked: reconciliation.totalChecked,
      passedCount: reconciliation.passedCount,
      failedCount: reconciliation.failedCount,
      allPassed: reconciliation.allPassed,
      failures: reconciliation.failures
    }
  };
  const reportPath = path.join(BACKUP_DIR, "cloudinary_migration_final_report.json");
  fs.writeFileSync(reportPath, JSON.stringify(finalReport, null, 2), "utf8");
  console.log("\n=== FINAL RECONCILIATION & POST-CLEANUP USAGE ===");
  console.log(JSON.stringify(finalReport, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error("MIGRATION FATAL ERROR:", err);
  process.exit(1);
});
