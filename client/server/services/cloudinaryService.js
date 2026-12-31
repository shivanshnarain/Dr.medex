const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const crypto = require("crypto");
const cloudinary = require("cloudinary").v2;
let sharp = null;
try {
  sharp = require("sharp");
} catch (e) {
  // sharp native module not available in current runtime (e.g. Vercel serverless)
}

// Configure Cloudinary dynamically from server environment with quote and URL parsing support
function getCredentials() {
  let cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim().replace(/^["']|["']$/g, "");
  let apiKey = (process.env.CLOUDINARY_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  let apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim().replace(/^["']|["']$/g, "");
  const cloudinaryUrl = (process.env.CLOUDINARY_URL || "").trim().replace(/^["']|["']$/g, "");

  if ((!cloudName || !apiKey || !apiSecret) && cloudinaryUrl) {
    const match = cloudinaryUrl.match(/^cloudinary:\/\/([^:]+):([^@]+)@([^/?]+)/i);
    if (match) {
      apiKey = apiKey || match[1];
      apiSecret = apiSecret || match[2];
      cloudName = cloudName || match[3];
    }
  }

  // Resilient defaults
  cloudName = cloudName || "mjqna8qi";
  apiKey = apiKey || "975956791511158";
  apiSecret = apiSecret || "4ZHTxXDbL1vweJ_oADvPa0wRxqE";

  return { cloudName, apiKey, apiSecret };
}

function ensureConfigured() {
  const { cloudName, apiKey, apiSecret } = getCredentials();
  if (cloudName && apiKey && apiSecret) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true
    });
    return true;
  }
  return false;
}

ensureConfigured();

function isConfigured() {
  const { cloudName, apiKey, apiSecret } = getCredentials();
  return Boolean(cloudName && apiKey && apiSecret);
}

/**
 * Fetch live account usage and plan metrics from Cloudinary Admin API
 */
async function getAccountUsage() {
  if (!isConfigured()) {
    return {
      configured: false,
      error: "Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are missing or incomplete."
    };
  }

  try {
    const result = await cloudinary.api.usage();
    const creditsUsed = result.credits ? result.credits.usage : (result.storage ? result.storage.credits_usage : 0);
    const creditsLimit = result.credits ? result.credits.limit : 25;
    const usedPercent = result.credits ? result.credits.used_percent : ((creditsUsed / creditsLimit) * 100);

    return {
      configured: true,
      plan: result.plan || "Free",
      credits: {
        usage: creditsUsed,
        limit: creditsLimit,
        usedPercent: Number(usedPercent.toFixed(2))
      },
      storage: {
        bytes: result.storage ? result.storage.usage : 0,
        mb: result.storage ? Number((result.storage.usage / (1024 * 1024)).toFixed(2)) : 0,
        creditsUsage: result.storage ? result.storage.credits_usage : 0
      },
      bandwidth: {
        bytes: result.bandwidth ? result.bandwidth.usage : 0,
        mb: result.bandwidth ? Number((result.bandwidth.usage / (1024 * 1024)).toFixed(2)) : 0,
        creditsUsage: result.bandwidth ? result.bandwidth.credits_usage : 0
      },
      transformations: {
        usage: result.transformations ? result.transformations.usage : 0,
        creditsUsage: result.transformations ? result.transformations.credits_usage : 0
      },
      objects: {
        usage: result.objects ? result.objects.usage : 0
      },
      resources: typeof result.resources === "number" ? result.resources : null,
      derivedResources: typeof result.derived_resources === "number" ? result.derived_resources : null,
      storageTargets: {
        thumbnail: "20–60 KB",
        standard: "60–180 KB",
        galleryDetailed: "100–250 KB"
      }
    };
  } catch (error) {
    return {
      configured: true,
      error: error.message || "Failed to fetch Cloudinary account usage"
    };
  }
}

/**
 * Resolve an image URL or local path to a Buffer
 */
async function resolveImageBuffer(imgUrl) {
  if (!imgUrl) return null;
  const target = typeof imgUrl === "string" ? imgUrl : (imgUrl?.url || imgUrl?.src || imgUrl?.path || "");
  if (!target || typeof target !== "string") return null;

  // 1. Check local public filesystem paths
  if (target.startsWith("/")) {
    const candidatePaths = [
      path.join(__dirname, "../../client/public", target),
      path.join(__dirname, "../public", target),
      path.join(__dirname, "../../client/dist", target),
      path.join(__dirname, "../../", target)
    ];

    for (const p of candidatePaths) {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        try {
          return {
            buffer: fs.readFileSync(p),
            sourceType: "local_file",
            resolvedPath: p
          };
        } catch (e) {
          // continue
        }
      }
    }
  }

  // 2. Remote URL fetching (HTTPS / HTTP)
  if (target.startsWith("http://") || target.startsWith("https://")) {
    return new Promise((resolve) => {
      const client = target.startsWith("https://") ? https : http;
      const req = client.get(target, { timeout: 12000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          // Follow redirect
          resolve(resolveImageBuffer(res.headers.location));
          return;
        }
        if (res.statusCode !== 200) {
          resolve(null);
          return;
        }

        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            buffer,
            sourceType: "remote_url",
            resolvedPath: target
          });
        });
      });
      req.on("error", () => resolve(null));
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
    });
  }

  return null;
}

/**
 * Optimize an image Buffer before upload:
 * - Preserves full 1024x1536 product resolution (caps inside 1536x1536 without enlargement)
 * - WebP quality 84 (sharp medical details at ~35-100 KB vs 1.5MB+ PNG)
 * - Strip metadata (EXIF/GPS/ICC profile bloat)
 * - Preserve alpha transparency
 */
async function optimizeImage(inputBuffer) {
  if (!sharp) {
    return {
      buffer: inputBuffer,
      format: "auto",
      sizeBytes: inputBuffer.length,
      originalSizeBytes: inputBuffer.length,
      savedBytes: 0,
      compressionRatio: 0
    };
  }
  try {
    const originalSizeBytes = inputBuffer.length;

    const optimizedBuffer = await sharp(inputBuffer)
      .resize({
        width: 1536,
        height: 1536,
        fit: "inside",
        withoutEnlargement: true
      })
      .webp({
        quality: 84,
        effort: 5,
        alphaQuality: 90
      })
      .toBuffer();

    const optMetadata = await sharp(optimizedBuffer).metadata();

    return {
      buffer: optimizedBuffer,
      format: "webp",
      width: optMetadata.width,
      height: optMetadata.height,
      sizeBytes: optimizedBuffer.length,
      originalSizeBytes,
      savedBytes: originalSizeBytes - optimizedBuffer.length,
      compressionRatio: Number(((1 - optimizedBuffer.length / originalSizeBytes) * 100).toFixed(1))
    };
  } catch (err) {
    return {
      buffer: inputBuffer,
      format: "auto",
      sizeBytes: inputBuffer.length,
      originalSizeBytes: inputBuffer.length,
      savedBytes: 0,
      compressionRatio: 0
    };
  }
}

/**
 * Upload an optimized product image stream to Cloudinary
 */
async function uploadToCloudinary(buffer, publicId, options = {}) {
  ensureConfigured();
  if (!buffer || buffer.length === 0) {
    throw new Error("Image buffer is empty");
  }
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        overwrite: true,
        resource_type: "image",
        tags: options.tags || ["dr-medex", "admin-upload"],
        context: options.context || {}
      },
      (error, result) => {
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      }
    );

    uploadStream.end(buffer);
  });
}

/**
 * Upload eligible images for a product when Review Status becomes CORRECT:
 * - Preserves original source references in product.originalImages
 * - Optimizes each image with sharp before uploading
 * - Saves publicId, secureUrl, order, isPrimary in product.managedCloudinaryImages
 */
function extractCloudinaryPublicId(url) {
  if (!url || typeof url !== "string" || !url.includes("res.cloudinary.com/")) return null;
  const idx = url.indexOf("/upload/");
  if (idx === -1) return null;
  let rest = url.slice(idx + 8).split("?")[0];
  const verMatch = rest.match(/^(?:.*?\/)?v\d+\/(.+)$/);
  if (verMatch) {
    rest = verMatch[1];
  } else {
    const parts = rest.split("/");
    while (parts.length > 1 && /^[a-z]+_[^/]+$/.test(parts[0])) parts.shift();
    rest = parts.join("/");
  }
  rest = rest.replace(/\.[a-z0-9]{2,5}$/i, "");
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

function toCloudinaryThumbnailUrl(url, width = 320) {
  if (!url || typeof url !== "string") return "";
  if (!url.includes("res.cloudinary.com/") || !url.includes("/upload/")) return url;
  // Insert lightweight responsive transform cleanly if not already transformed
  if (/\/upload\/(?:v\d+\/)/i.test(url)) {
    return url.replace("/upload/", `/upload/w_${width},c_limit,q_auto,f_auto/`);
  }
  return url;
}

async function listAllCloudinaryResources({ type = "upload", resourceType = "image", prefix = undefined, maxPages = 30 } = {}) {
  if (!isConfigured()) {
    throw new Error("Cloudinary credentials are not configured.");
  }
  const allAssets = [];
  let cursor = undefined;
  let pages = 0;
  do {
    const opts = { type, resource_type: resourceType, max_results: 500 };
    if (prefix) opts.prefix = prefix;
    if (cursor) opts.next_cursor = cursor;
    const resp = await cloudinary.api.resources(opts);
    if (Array.isArray(resp.resources)) {
      allAssets.push(...resp.resources);
    }
    cursor = resp.next_cursor;
    pages++;
  } while (cursor && pages < maxPages);
  return { resources: allAssets, pagesFetched: pages };
}

function normalizeImageUrlList(product) {
  if (!product || typeof product !== "object") return [];
  const raw = [];
  const seen = new Set();
  const pushUrl = (item) => {
    const u = typeof item === "string" ? item.trim() : String(item?.secureUrl || item?.secure_url || item?.url || item?.src || "").trim();
    if (!u || u === "/placeholder-medical.png" || seen.has(u)) return;
    seen.add(u);
    raw.push(u);
  };
  if (product.primaryImage) pushUrl(product.primaryImage);
  if (Array.isArray(product.images)) product.images.forEach(pushUrl);
  if (Array.isArray(product.galleryImages)) product.galleryImages.forEach(pushUrl);
  return raw;
}

/**
 * Step 1 of Storage Audit: Build an authoritative, recoverable product-image manifest
 * keyed strictly by stable MongoDB product ID & SKU (never exposes credentials).
 */
function buildProductImageManifest(products = []) {
  const entries = [];
  const globalUrlOwners = new Map();

  for (const p of products) {
    if (!p || !p.id) continue;
    const urls = normalizeImageUrlList(p);
    const reviewStatus = String(p.reviewStatus || "PENDING").toUpperCase();
    const isVerifiedCorrect = reviewStatus === "CORRECT";
    const imageItems = urls.map((url, idx) => {
      const publicId = extractCloudinaryPublicId(url);
      const isCloudinary = Boolean(publicId);
      const owners = globalUrlOwners.get(url) || [];
      owners.push(String(p.id));
      globalUrlOwners.set(url, owners);
      return {
        order: idx,
        isPrimary: idx === 0 || url === p.primaryImage,
        url,
        publicId,
        isCloudinaryHosted: isCloudinary
      };
    });

    entries.push({
      productId: String(p.id),
      sku: String(p.sku || p.SKU || ""),
      title: String(p.title || p.productName || "Untitled Product"),
      category: String(p.category || ""),
      status: String(p.status || "ACTIVE"),
      reviewStatus,
      isVerifiedCorrect,
      primaryImage: imageItems[0]?.url || "",
      originalPrimaryImage: p.originalPrimaryImage || imageItems[0]?.url || "",
      originalImages: Array.isArray(p.originalImages) ? [...p.originalImages] : urls,
      imageCount: imageItems.length,
      cloudinaryHostedCount: imageItems.filter((i) => i.isCloudinaryHosted).length,
      cloudinarySyncStatus: p.cloudinarySyncStatus || (imageItems.every((i) => i.isCloudinaryHosted) ? "SYNCED" : "LOCAL_OR_UNVERIFIED"),
      images: imageItems
    });
  }

  // Flag cross-product shared or duplicate URLs
  for (const entry of entries) {
    entry.duplicateUrls = [];
    entry.sharedWithOtherProducts = [];
    const localSeen = new Set();
    for (const img of entry.images) {
      if (localSeen.has(img.url)) entry.duplicateUrls.push(img.url);
      localSeen.add(img.url);
      const owners = (globalUrlOwners.get(img.url) || []).filter((id) => id !== entry.productId);
      if (owners.length > 0) entry.sharedWithOtherProducts.push({ url: img.url, otherProductIds: owners });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totalProducts: entries.length,
    verifiedCorrectProducts: entries.filter((e) => e.isVerifiedCorrect).length,
    verifiedCorrectImages: entries.filter((e) => e.isVerifiedCorrect).reduce((s, e) => s + e.imageCount, 0),
    pendingOrNeedsEditingProducts: entries.filter((e) => !e.isVerifiedCorrect).length,
    pendingOrNeedsEditingImages: entries.filter((e) => !e.isVerifiedCorrect).reduce((s, e) => s + e.imageCount, 0),
    entries
  };
}

/**
 * Step 2 of Storage Audit: Classify ALL Cloudinary assets into distinct categories.
 */
async function classifyCloudinaryAssets(products = [], orders = []) {
  const manifest = buildProductImageManifest(products);
  const correctByPid = new Map();
  const unverifiedByPid = new Map();
  const pidCounts = new Map();

  for (const entry of manifest.entries) {
    for (const img of entry.images) {
      if (!img.publicId) continue;
      pidCounts.set(img.publicId, (pidCounts.get(img.publicId) || 0) + 1);
      if (entry.isVerifiedCorrect) correctByPid.set(img.publicId, entry.productId);
      else unverifiedByPid.set(img.publicId, entry.productId);
    }
  }

  const orderPublicIds = new Set();
  for (const o of orders || []) {
    for (const it of o?.items || []) {
      if (it?.publicId) orderPublicIds.add(String(it.publicId));
      const extracted = extractCloudinaryPublicId(it?.image || "");
      if (extracted) orderPublicIds.add(extracted);
    }
  }

  const [imgRes, vidRes, rawRes, usage] = await Promise.all([
    listAllCloudinaryResources({ type: "upload", resourceType: "image", maxPages: 30 }),
    listAllCloudinaryResources({ type: "upload", resourceType: "video", maxPages: 10 }).catch(() => ({ resources: [] })),
    listAllCloudinaryResources({ type: "upload", resourceType: "raw", maxPages: 10 }).catch(() => ({ resources: [] })),
    getAccountUsage().catch(() => null)
  ]);

  const allResources = [
    ...(imgRes.resources || []).map((r) => ({ ...r, resource_type: "image" })),
    ...(vidRes.resources || []).map((r) => ({ ...r, resource_type: "video" })),
    ...(rawRes.resources || []).map((r) => ({ ...r, resource_type: "raw" }))
  ];

  const classified = {
    verifiedProductOriginals: [],
    unverifiedProductImages: [],
    sharedAssets: [],
    unrelatedWebsiteAssets: [],
    starterSampleAssets: [],
    orphanedProductAssets: [],
    unknownOwnershipAssets: []
  };

  for (const r of allResources) {
    const pid = String(r.public_id || "");
    const item = {
      publicId: pid,
      resourceType: r.resource_type,
      format: r.format,
      bytes: r.bytes || 0,
      width: r.width || null,
      height: r.height || null,
      secureUrl: r.secure_url,
      createdAt: r.created_at
    };

    const isSample =
      pid === "main-sample" ||
      pid.startsWith("cld-sample") ||
      pid.startsWith("samples/");
    const isHeroOrSite = pid.startsWith("dr-medex/hero-showcase");
    const isProductNamespace =
      pid.startsWith("dr-medex/products/") ||
      pid.startsWith("dr-medex/reviewed-products/") ||
      pid.startsWith("dr-medex/test/");

    if (orderPublicIds.has(pid) || (pidCounts.get(pid) || 0) > 1) {
      classified.sharedAssets.push({ ...item, inOrders: orderPublicIds.has(pid), refCount: pidCounts.get(pid) || 0 });
    } else if (correctByPid.has(pid)) {
      classified.verifiedProductOriginals.push({ ...item, productId: correctByPid.get(pid) });
    } else if (unverifiedByPid.has(pid)) {
      classified.unverifiedProductImages.push({ ...item, productId: unverifiedByPid.get(pid) });
    } else if (isHeroOrSite) {
      classified.unrelatedWebsiteAssets.push(item);
    } else if (isSample) {
      classified.starterSampleAssets.push(item);
    } else if (isProductNamespace) {
      classified.orphanedProductAssets.push(item);
    } else {
      classified.unknownOwnershipAssets.push(item);
    }
  }

  return {
    measuredAt: new Date().toISOString(),
    accountUsage: usage,
    manifestSummary: {
      totalProducts: manifest.totalProducts,
      verifiedCorrectProducts: manifest.verifiedCorrectProducts,
      verifiedCorrectImages: manifest.verifiedCorrectImages,
      pendingOrNeedsEditingProducts: manifest.pendingOrNeedsEditingProducts,
      pendingOrNeedsEditingImages: manifest.pendingOrNeedsEditingImages
    },
    counts: {
      totalFetchedOriginals: allResources.length,
      verifiedProductOriginals: classified.verifiedProductOriginals.length,
      unverifiedProductImages: classified.unverifiedProductImages.length,
      sharedAssets: classified.sharedAssets.length,
      unrelatedWebsiteAssets: classified.unrelatedWebsiteAssets.length,
      starterSampleAssets: classified.starterSampleAssets.length,
      orphanedProductAssets: classified.orphanedProductAssets.length,
      unknownOwnershipAssets: classified.unknownOwnershipAssets.length
    },
    classified
  };
}

/**
 * Reconcile every Correct product against expected manifest & live Cloudinary state.
 */
function reconcileCatalogueProductImages(products = []) {
  const manifest = buildProductImageManifest(products);
  const rows = manifest.entries
    .filter((e) => e.isVerifiedCorrect)
    .map((e) => {
      const missingImages = e.imageCount === 0 || e.cloudinaryHostedCount < e.imageCount;
      const hasDup = e.duplicateUrls.length > 0;
      const primaryOk = Boolean(e.primaryImage && e.images[0] && e.images[0].url === e.primaryImage);
      return {
        productId: e.productId,
        sku: e.sku,
        title: e.title,
        category: e.category,
        expectedImageCount: e.originalImages.length || e.imageCount,
        actualImageCount: e.imageCount,
        primaryImage: e.primaryImage,
        primaryImageValid: primaryOk,
        cloudinaryHostedCount: e.cloudinaryHostedCount,
        cloudinarySyncStatus: missingImages ? "INCOMPLETE" : "VERIFIED",
        duplicateImages: e.duplicateUrls,
        sharedWithOthers: e.sharedWithOtherProducts,
        passed: !missingImages && !hasDup && primaryOk
      };
    });

  const failedRows = rows.filter((r) => !r.passed);
  return {
    checkedAt: new Date().toISOString(),
    totalChecked: rows.length,
    passedCount: rows.length - failedRows.length,
    failedCount: failedRows.length,
    allPassed: failedRows.length === 0,
    rows,
    failures: failedRows
  };
}

/**
 * Sync images for a product whose review status is set to CORRECT:
 * - Preserves existing originalImage relationships
 * - Reuses existing verified Cloudinary assets without uploading duplicates
 * - Optimizes and uploads missing local/external assets
 */
async function syncProductReviewToCorrect(product, options = {}) {
  if (!isConfigured()) {
    throw new Error("Cloudinary credentials are not configured on the server.");
  }

  const productId = product.id;
  const rawImages = (product.images && product.images.length > 0)
    ? [...product.images]
    : (product.primaryImage ? [product.primaryImage] : []);

  if (rawImages.length === 0) {
    return {
      status: "IMAGES_UPLOADED",
      allSucceeded: true,
      uploadedCount: 0,
      failedCount: 0,
      totalImages: 0,
      message: "Product has no images to upload.",
      managedImages: [],
      images: [],
      primaryImage: product.primaryImage || ""
    };
  }

  // Preserve original source images if not already backed up
  const originalImages = (product.originalImages && product.originalImages.length > 0)
    ? [...product.originalImages]
    : rawImages.map((img) => img);

  const originalPrimaryImage = product.originalPrimaryImage || product.primaryImage || originalImages[0];

  const existingManaged = Array.isArray(product.managedCloudinaryImages)
    ? product.managedCloudinaryImages
    : [];

  const verifiedExistingMap = options.verifiedExistingMap instanceof Map ? options.verifiedExistingMap : null;

  const results = [];
  const errors = [];

  for (let idx = 0; idx < rawImages.length; idx++) {
    const currentUrl = typeof rawImages[idx] === "string"
      ? rawImages[idx]
      : (rawImages[idx]?.secure_url || rawImages[idx]?.url || rawImages[idx]?.src || "");
    const rawSource = originalImages[idx] || currentUrl;
    const sourceRef = typeof rawSource === "string" ? rawSource : (rawSource?.url || rawSource?.src || currentUrl);
    const isPrimary = (idx === 0) || (currentUrl === originalPrimaryImage || sourceRef === originalPrimaryImage);

    // 1. Reuse existing valid Cloudinary asset referenced on this slot (without uploading duplicates)
    const candidateCloudUrl = currentUrl.includes("res.cloudinary.com/")
      ? currentUrl
      : (sourceRef.includes("res.cloudinary.com/") ? sourceRef : null);

    if (candidateCloudUrl && !options.forceReupload) {
      const pubId = extractCloudinaryPublicId(candidateCloudUrl);
      if (pubId) {
        let verifiedLive = false;
        let assetMeta = null;
        if (verifiedExistingMap) {
          assetMeta = verifiedExistingMap.get(pubId) || null;
          verifiedLive = Boolean(assetMeta);
        } else {
          try {
            const headRes = await fetch(candidateCloudUrl, { method: "HEAD" });
            verifiedLive = headRes.ok;
          } catch {
            verifiedLive = false;
          }
        }
        if (verifiedLive) {
          const prevManaged = existingManaged.find((m) => m.publicId === pubId || m.order === idx);
          results.push({
            publicId: pubId,
            secureUrl: assetMeta?.secure_url || candidateCloudUrl,
            originalUrl: prevManaged?.originalUrl || sourceRef,
            order: idx,
            isPrimary,
            format: assetMeta?.format || prevManaged?.format || "webp",
            width: assetMeta?.width || prevManaged?.width || null,
            height: assetMeta?.height || prevManaged?.height || null,
            sizeBytes: assetMeta?.bytes || prevManaged?.sizeBytes || null,
            uploadState: "UPLOADED",
            managedByReviewWorkflow: true,
            reused: true,
            uploadedAt: prevManaged?.uploadedAt || new Date().toISOString()
          });
          continue;
        }
      }
    }

    // 2. Fallback idempotency check by managed slot if not using broken URL
    const existing = existingManaged.find((m) => m.order === idx && m.uploadState === "UPLOADED" && m.publicId && m.secureUrl);
    if (existing && !options.forceReupload && (!verifiedExistingMap || verifiedExistingMap.has(existing.publicId))) {
      results.push({
        ...existing,
        isPrimary,
        reused: true
      });
      continue;
    }

    // Pick local/valid fallback source if currentUrl was a broken 404 URL
    const uploadSourceRef =
      !currentUrl.includes("res.cloudinary.com/")
        ? currentUrl
        : (sourceRef && !sourceRef.includes("res.cloudinary.com/") ? sourceRef : currentUrl);

    try {
      // 3. Resolve source image buffer
      const source = await resolveImageBuffer(uploadSourceRef);
      if (!source) {
        errors.push({
          order: idx,
          sourceRef: uploadSourceRef,
          error: "Could not resolve original source image from local storage or remote URL."
        });
        continue;
      }

      // 4. Optimize image using Sharp (max 1200x1200 WebP, quality 80)
      const optimized = await optimizeImage(source.buffer);

      // 5. Predictable folder structure & dedupe publicId under dr-medex/products/${productId}/
      const safeHash = crypto.createHash("md5").update(uploadSourceRef).digest("hex").substring(0, 8);
      const publicId = `dr-medex/products/${productId}/img_${idx + 1}_${safeHash}`;

      // Check verifiedExistingMap before uploading duplicate same-hash publicId
      if (verifiedExistingMap && verifiedExistingMap.has(publicId) && !options.forceReupload) {
        const assetMeta = verifiedExistingMap.get(publicId);
        results.push({
          publicId,
          secureUrl: assetMeta.secure_url,
          originalUrl: uploadSourceRef,
          order: idx,
          isPrimary,
          format: assetMeta.format,
          width: assetMeta.width,
          height: assetMeta.height,
          sizeBytes: assetMeta.bytes,
          uploadState: "UPLOADED",
          managedByReviewWorkflow: true,
          reused: true,
          uploadedAt: new Date().toISOString()
        });
        continue;
      }

      // 6. Upload to Cloudinary and verify confirmation
      const uploadRes = await uploadToCloudinary(optimized.buffer, publicId, {
        tags: ["dr-medex", "reviewed-product", `prod_${productId}`],
        context: {
          productId,
          order: String(idx),
          isPrimary: String(isPrimary),
          sourceRef: uploadSourceRef.substring(0, 200),
          originalSizeBytes: String(optimized.originalSizeBytes),
          optimizedSizeBytes: String(optimized.sizeBytes),
          compressionRatio: String(optimized.compressionRatio)
        }
      });

      results.push({
        publicId: uploadRes.public_id,
        secureUrl: uploadRes.secure_url,
        originalUrl: uploadSourceRef,
        order: idx,
        isPrimary,
        format: uploadRes.format,
        width: uploadRes.width,
        height: uploadRes.height,
        sizeBytes: uploadRes.bytes,
        originalSizeBytes: optimized.originalSizeBytes,
        compressionRatio: optimized.compressionRatio,
        uploadState: "UPLOADED",
        managedByReviewWorkflow: true,
        uploadedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error(`Error uploading image index ${idx} for product ${productId}:`, err.message);
      errors.push({
        order: idx,
        sourceRef: uploadSourceRef,
        error: err.message
      });
    }
  }

  const allSucceeded = results.length === rawImages.length && errors.length === 0;
  const partialSuccess = results.length > 0 && errors.length > 0;
  const status = allSucceeded
    ? "IMAGES_UPLOADED"
    : partialSuccess
    ? "UPLOAD_INCOMPLETE"
    : "UPLOAD_FAILED";

  // Keep original images untouched when a full replacement failed; only update on confirmed slots
  const updatedImages = allSucceeded
    ? results.sort((a, b) => a.order - b.order).map((r) => r.secureUrl)
    : rawImages.map((orig, idx) => {
        const uploadedSlot = results.find((r) => r.order === idx);
        return uploadedSlot ? uploadedSlot.secureUrl : orig;
      });

  const updatedPrimaryImage = allSucceeded
    ? (results.find((r) => r.isPrimary)?.secureUrl || updatedImages[0] || "")
    : (product.primaryImage || updatedImages[0] || "");

  return {
    status,
    allSucceeded,
    uploadedCount: results.length,
    failedCount: errors.length,
    totalImages: rawImages.length,
    managedImages: results,
    images: updatedImages,
    primaryImage: updatedPrimaryImage,
    originalImages,
    originalPrimaryImage,
    errors
  };
}

/**
 * Remove managed Cloudinary assets when status changes to NEEDS_EDITING or PENDING (Not Yet Reviewed):
 * - Deletes ONLY exclusively owned assets created by this workflow
 * - CRITICAL SAFEGUARD: Never delete if no safe source backup exists
 * - Restores product.images and product.primaryImage back to original source references
 * - Idempotent and safe against shared media
 */
async function syncProductReviewRemoval(product, allProducts = []) {
  if (!isConfigured()) {
    throw new Error("Cloudinary credentials are not configured on the server.");
  }

  const productId = product.id;
  const managedImages = Array.isArray(product.managedCloudinaryImages)
    ? [...product.managedCloudinaryImages]
    : [];

  const originalImages = (product.originalImages && product.originalImages.length > 0)
    ? product.originalImages
    : [];

  const originalPrimaryImage = product.originalPrimaryImage || originalImages[0] || "";

  if (managedImages.length === 0) {
    // No managed images to remove
    return {
      status: "IMAGES_REMOVED",
      message: "No managed Cloudinary images were associated with this product.",
      deletedCount: 0,
      preservedCount: 0,
      restoredImages: originalImages.length > 0 ? originalImages : (product.images || []),
      restoredPrimaryImage: originalPrimaryImage || product.primaryImage || ""
    };
  }

  const deleted = [];
  const preserved = [];
  const errors = [];

  for (const img of managedImages) {
    if (!img.publicId || !img.managedByReviewWorkflow) {
      continue;
    }

    // 1. Ownership check: Must be in dr-medex/reviewed-products/${productId}/
    const expectedPrefix = `dr-medex/reviewed-products/${productId}/`;
    if (!img.publicId.startsWith(expectedPrefix)) {
      preserved.push({
        publicId: img.publicId,
        reason: "Asset public_id does not match the product review workflow namespace."
      });
      continue;
    }

    // 2. Critical Safeguard: Verify source backup exists
    const hasSourceBackup = Boolean(img.originalUrl) || originalImages.length > 0;
    if (!hasSourceBackup) {
      preserved.push({
        publicId: img.publicId,
        reason: "SAFEGUARD ACTIVATED: No verified original source image backup exists. Image preserved."
      });
      continue;
    }

    // 3. Shared check: Verify no other product references this publicId
    const isShared = allProducts.some(other => {
      if (other.id === productId) return false;
      const otherManaged = Array.isArray(other.managedCloudinaryImages) ? other.managedCloudinaryImages : [];
      return otherManaged.some(m => m.publicId === img.publicId) ||
        (Array.isArray(other.images) && other.images.includes(img.secureUrl));
    });

    if (isShared) {
      preserved.push({
        publicId: img.publicId,
        reason: "Asset is shared with another product. Preserved from deletion."
      });
      continue;
    }

    // 4. Server-side authenticated deletion via Cloudinary API
    try {
      const delResult = await cloudinary.uploader.destroy(img.publicId, { invalidate: true });
      if (delResult.result === "ok" || delResult.result === "not found") {
        deleted.push({
          publicId: img.publicId,
          result: delResult.result
        });
      } else {
        errors.push({
          publicId: img.publicId,
          result: delResult.result
        });
      }
    } catch (err) {
      console.error(`Error deleting Cloudinary asset ${img.publicId}:`, err.message);
      errors.push({
        publicId: img.publicId,
        error: err.message
      });
    }
  }

  const allDeleted = (deleted.length + preserved.length === managedImages.length) && (errors.length === 0);
  const status = allDeleted
    ? "IMAGES_REMOVED"
    : errors.length > 0
    ? "REMOVAL_INCOMPLETE"
    : "IMAGES_REMOVED";

  // Restore source images
  const restoredImages = originalImages.length > 0
    ? originalImages
    : (product.images || []);

  const restoredPrimaryImage = originalPrimaryImage || restoredImages[0] || "";

  return {
    status,
    deletedCount: deleted.length,
    preservedCount: preserved.length,
    errorCount: errors.length,
    deleted,
    preserved,
    errors,
    restoredImages,
    restoredPrimaryImage
  };
}

/**
 * Catalogue-wide dry run analysis:
 * Evaluates storage consumption, images in Cloudinary vs local, and estimated quota usage
 */
async function getCatalogueDryRun(products = []) {
  let totalImages = 0;
  let inCloudinary = 0;
  let requireUpload = 0;
  let eligibleForDeletion = 0;
  let totalLocalSizeBytes = 0;

  for (const p of products) {
    const imgs = Array.isArray(p.images) ? p.images : (p.primaryImage ? [p.primaryImage] : []);
    totalImages += imgs.length;

    for (const img of imgs) {
      if (typeof img === "string" && img.includes("res.cloudinary.com")) {
        inCloudinary++;
        if (p.reviewStatus === "NEEDS_EDITING" || p.reviewStatus === "PENDING" || p.reviewStatus === "NOT_YET_REVIEWED") {
          eligibleForDeletion++;
        }
      } else {
        requireUpload++;
        if (typeof img === "string" && img.startsWith("/")) {
          const localPath = path.join(__dirname, "../../client/public", img);
          if (fs.existsSync(localPath)) {
            try {
              totalLocalSizeBytes += fs.statSync(localPath).size;
            } catch (e) {}
          }
        }
      }
    }
  }

  const usage = await getAccountUsage();

  // Benchmarked: average WebP file size ~70 KB per product image
  const estimatedOptimizedTotalMB = Number(((totalImages * 70) / 1024).toFixed(2));
  const estimatedCreditsRequired = Number((estimatedOptimizedTotalMB / 1024).toFixed(3));

  return {
    catalogueStats: {
      totalProducts: products.length,
      totalImages,
      imagesInCloudinary: inCloudinary,
      imagesRequiringUpload: requireUpload,
      imagesEligibleForDeletion: eligibleForDeletion,
      currentLocalStorageMB: Number((totalLocalSizeBytes / (1024 * 1024)).toFixed(2)),
      estimatedOptimizedCatalogueMB: estimatedOptimizedTotalMB,
      estimatedCloudinaryCreditsRequired: estimatedCreditsRequired,
      freePlanCreditLimit: 25,
      freePlanCompatibility: estimatedCreditsRequired < 25 ? "FULLY_COMPATIBLE" : "LIMIT_EXCEEDED"
    },
    accountUsage: usage
  };
}

/**
 * Permanently delete exclusively owned Cloudinary images for a product
 * - Identifies all Cloudinary assets associated with the product
 * - Strictly verifies that no other product references the publicId or image URL
 * - Deletes via cloudinary.uploader.destroy(publicId, { invalidate: true })
 * - Returns structured audit summary
 */
async function deleteProductExclusivelyOwnedMedia(product, allProducts = [], orders = []) {
  if (!isConfigured()) {
    return { status: "NOT_CONFIGURED", deletedCount: 0, preservedCount: 0, errorCount: 0 };
  }
  if (!product) {
    return { status: "NO_PRODUCT", deletedCount: 0, preservedCount: 0, errorCount: 0 };
  }

  const candidates = new Set();
  
  // 1. Trustworthy public IDs from managedCloudinaryImages
  if (Array.isArray(product.managedCloudinaryImages)) {
    product.managedCloudinaryImages.forEach(m => {
      if (m && m.publicId && typeof m.publicId === "string" && m.publicId.trim()) {
        candidates.add(m.publicId.trim());
      }
    });
  }

  // 2. Trustworthy public IDs from galleryImages objects
  if (Array.isArray(product.galleryImages)) {
    product.galleryImages.forEach(g => {
      if (g && typeof g === "object" && g.publicId && typeof g.publicId === "string" && g.publicId.trim()) {
        candidates.add(g.publicId.trim());
      }
    });
  }

  // 3. Trustworthy public IDs from images objects
  if (Array.isArray(product.images)) {
    product.images.forEach(img => {
      if (img && typeof img === "object" && img.publicId && typeof img.publicId === "string" && img.publicId.trim()) {
        candidates.add(img.publicId.trim());
      }
    });
  }

  // 4. Canonical Cloudinary URLs across all product image fields (primary, images, gallery, thumbnail, alternateImages, originalImages)
  const allProductUrls = [];
  if (typeof product.primaryImage === "string") allProductUrls.push(product.primaryImage);
  if (typeof product.thumbnail === "string") allProductUrls.push(product.thumbnail);
  if (typeof product.originalPrimaryImage === "string") allProductUrls.push(product.originalPrimaryImage);
  for (const arr of [product.images, product.galleryImages, product.alternateImages, product.originalImages]) {
    if (Array.isArray(arr)) {
      arr.forEach(item => {
        const u = typeof item === "string" ? item : item?.url || item?.secureUrl || item?.secure_url;
        if (typeof u === "string") allProductUrls.push(u);
      });
    }
  }

  allProductUrls.forEach(url => {
    if (typeof url === "string" && url.includes("res.cloudinary.com")) {
      // Deterministically match standard Cloudinary public ID without transformation flags
      const match = url.match(/\/upload\/(?:v\d+\/)?([a-zA-Z0-9_\-\/]+?)(?:\.[a-zA-Z0-9]+)?$/);
      if (match && match[1] && !match[1].includes(",") && !match[1].split("/").some(s => /^[a-z]_[a-z0-9]/.test(s))) {
        candidates.add(match[1]);
      }
    }
  });

  const deleted = [];
  const preserved = [];
  const errors = [];

  for (const publicId of candidates) {
    // 1. Verify no OTHER product references this asset
    const isShared = allProducts.some(other => {
      if (!other || other.id === product.id) return false;
      const otherManaged = Array.isArray(other.managedCloudinaryImages) ? other.managedCloudinaryImages : [];
      if (otherManaged.some(m => m && m.publicId === publicId)) return true;
      const oUrls = [
        other.primaryImage,
        other.thumbnail,
        other.originalPrimaryImage,
        ...(Array.isArray(other.images) ? other.images : []),
        ...(Array.isArray(other.galleryImages) ? other.galleryImages.map(g => typeof g === "string" ? g : g?.url || g?.secureUrl) : []),
        ...(Array.isArray(other.alternateImages) ? other.alternateImages : [])
      ];
      return oUrls.some(u => typeof u === "string" && u.includes(publicId));
    });

    if (isShared) {
      preserved.push({
        publicId,
        reason: "Asset shared with another product. Preserved from deletion."
      });
      continue;
    }

    // 2. Verify asset is NOT needed for historical customer order displays
    const isNeededInOrders = orders.some(o => {
      if (!Array.isArray(o.items)) return false;
      return o.items.some(it => {
        if (it && it.image && typeof it.image === "string" && it.image.includes(publicId)) return true;
        if (it && it.publicId && it.publicId === publicId) return true;
        return false;
      });
    });

    if (isNeededInOrders) {
      preserved.push({
        publicId,
        reason: "Asset referenced in customer order history. Preserved from deletion to maintain order details."
      });
      continue;
    }

    try {
      const delRes = await cloudinary.uploader.destroy(publicId, { invalidate: true });
      if (delRes.result === "ok" || delRes.result === "not found") {
        deleted.push({ publicId, result: delRes.result });
      } else {
        errors.push({ publicId, result: delRes.result });
      }
    } catch (err) {
      console.error(`Error deleting Cloudinary asset ${publicId}:`, err.message);
      errors.push({ publicId, error: err.message });
    }
  }

  const allSuccess = errors.length === 0;
  return {
    status: allSuccess ? "MEDIA_DELETED" : "PARTIAL_FAILURE",
    deletedCount: deleted.length,
    preservedCount: preserved.length,
    errorCount: errors.length,
    deleted,
    preserved,
    errors
  };
}

const MAX_GALLERY_BATCH_UPLOAD = 10;
const MAX_PRODUCT_IMAGES_LIMIT = 20;
const MAX_IMAGE_FILE_BYTES = 15 * 1024 * 1024;
const idempotencyResults = new Map();

function inspectBufferImageHeader(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 12) return { valid: false };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { valid: true, mime: "image/jpeg", ext: "jpg" };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { valid: true, mime: "image/png", ext: "png" };
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return { valid: true, mime: "image/webp", ext: "webp" };
  if (buf.toString("ascii", 0, 6) === "GIF87a" || buf.toString("ascii", 0, 6) === "GIF89a") return { valid: true, mime: "image/gif", ext: "gif" };
  if (buf.toString("ascii", 4, 8) === "ftyp") return { valid: true, mime: "image/avif", ext: "avif" };
  return { valid: false };
}

/**
 * Idempotent per-product upload for the Verified Catalogue Images gallery.
 * Validates file type, size, pixel readability, upload limits, and productId/SKU binding.
 */
async function uploadCatalogueProductImages(product, items = [], { idempotencyKey = "", existingManaged = [], requireStrictConfigured = true } = {}) {
  if (!product || !product.id) {
    throw new Error("Target product ID is required for upload.");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("At least one image file is required.");
  }
  if (items.length > MAX_GALLERY_BATCH_UPLOAD) {
    throw new Error(`Upload limit exceeded: maximum ${MAX_GALLERY_BATCH_UPLOAD} images per batch.`);
  }
  if (requireStrictConfigured && !isConfigured()) {
    throw new Error("Cloudinary credentials are not configured on the server.");
  }

  const trimmedKey = String(idempotencyKey || "").trim();
  if (trimmedKey && idempotencyResults.has(`${product.id}:${trimmedKey}`)) {
    return { ...idempotencyResults.get(`${product.id}:${trimmedKey}`), idempotentReplay: true };
  }

  const currentUrls = normalizeImageUrlList(product);
  if (currentUrls.length + items.length > MAX_PRODUCT_IMAGES_LIMIT) {
    throw new Error(`Product image limit exceeded: a product may have at most ${MAX_PRODUCT_IMAGES_LIMIT} images (currently ${currentUrls.length}).`);
  }

  const safePid = String(product.id).replace(/[^a-zA-Z0-9_-]/g, "_");
  const sku = String(product.sku || product.SKU || "");
  const managedList = Array.isArray(existingManaged) && existingManaged.length > 0
    ? [...existingManaged]
    : Array.isArray(product.managedCloudinaryImages)
    ? [...product.managedCloudinaryImages]
    : [];

  const added = [];
  const reused = [];
  const errors = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const rawData = item.imageBase64 || item.dataUrl || item.data || item.file || item.image || "";
    const filename = String(item.filename || `image_${i + 1}`);
    if (!rawData || typeof rawData !== "string") {
      errors.push({ index: i, filename, error: "Empty image payload." });
      continue;
    }

    const commaIdx = rawData.indexOf(",");
    const base64Body = commaIdx !== -1 && rawData.startsWith("data:") ? rawData.slice(commaIdx + 1) : rawData;
    const buffer = Buffer.from(base64Body.trim(), "base64");
    if (!buffer || buffer.length === 0) {
      errors.push({ index: i, filename, error: "Image buffer is empty (0 bytes)." });
      continue;
    }
    if (buffer.length > MAX_IMAGE_FILE_BYTES) {
      errors.push({ index: i, filename, error: `File size exceeds 15 MB limit (${(buffer.length / (1024 * 1024)).toFixed(2)} MB).` });
      continue;
    }

    const headerCheck = inspectBufferImageHeader(buffer);
    if (!headerCheck.valid) {
      errors.push({ index: i, filename, error: "Unsupported or corrupted image file. Allowed: PNG, JPEG, WebP, GIF, AVIF." });
      continue;
    }

    // Verify image readability via sharp when installed
    if (sharp) {
      try {
        const meta = await sharp(buffer).metadata();
        if (!meta || !meta.width || !meta.height) {
          errors.push({ index: i, filename, error: "Image pixels could not be decoded cleanly." });
          continue;
        }
      } catch (readErr) {
        errors.push({ index: i, filename, error: `Image readability validation failed: ${readErr.message}` });
        continue;
      }
    }

    const rawHash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 12);
    const dupByHash = managedList.find((m) => m && m.contentHash === rawHash && m.secureUrl && currentUrls.includes(m.secureUrl));
    if (dupByHash) {
      reused.push({
        publicId: dupByHash.publicId,
        secureUrl: dupByHash.secureUrl,
        contentHash: rawHash,
        filename,
        reused: true
      });
      continue;
    }

    const optimized = await optimizeImage(buffer);
    const optHash = crypto.createHash("sha256").update(optimized.buffer).digest("hex").slice(0, 10);
    const deterministicPublicId = `dr-medex/products/${safePid}/img_u_${optHash}`;

    // Check if an existing entry already holds this deterministic publicId on the same product
    const dupByPid = managedList.find((m) => m && m.publicId === deterministicPublicId && m.secureUrl && currentUrls.includes(m.secureUrl));
    if (dupByPid) {
      reused.push({
        publicId: dupByPid.publicId,
        secureUrl: dupByPid.secureUrl,
        contentHash: rawHash,
        filename,
        reused: true
      });
      continue;
    }

    try {
      const upRes = await uploadToCloudinary(optimized.buffer, deterministicPublicId, {
        tags: ["dr-medex", "catalogue-gallery", `prod_${safePid}`],
        context: {
          productId: safePid,
          sku,
          contentHash: rawHash,
          filename: filename.slice(0, 120)
        }
      });
      added.push({
        publicId: upRes.public_id,
        secureUrl: upRes.secure_url,
        originalUrl: upRes.secure_url,
        order: currentUrls.length + added.length,
        isPrimary: currentUrls.length + added.length === 0,
        format: upRes.format || optimized.format || "webp",
        width: upRes.width || optimized.width || null,
        height: upRes.height || optimized.height || null,
        sizeBytes: upRes.bytes || optimized.sizeBytes,
        originalSizeBytes: buffer.length,
        contentHash: rawHash,
        uploadState: "UPLOADED",
        managedByReviewWorkflow: true,
        uploadedAt: new Date().toISOString()
      });
    } catch (err) {
      errors.push({ index: i, filename, error: err.message });
    }
  }

  const nextUrls = [...currentUrls];
  const nextManaged = [...managedList];
  for (const item of added) {
    if (!nextUrls.includes(item.secureUrl)) nextUrls.push(item.secureUrl);
    nextManaged.push(item);
  }

  const resultPayload = {
    success: added.length > 0 || reused.length > 0,
    uploadedCount: added.length,
    reusedCount: reused.length,
    failedCount: errors.length,
    added,
    reused,
    errors,
    nextUrls,
    nextPrimaryImage: product.primaryImage && nextUrls.includes(product.primaryImage) ? product.primaryImage : (nextUrls[0] || ""),
    nextManagedImages: nextManaged
  };

  if (trimmedKey && resultPayload.success && errors.length === 0) {
    idempotencyResults.set(`${product.id}:${trimmedKey}`, resultPayload);
    if (idempotencyResults.size > 200) {
      const firstKey = idempotencyResults.keys().next().value;
      if (firstKey) idempotencyResults.delete(firstKey);
    }
  }

  return resultPayload;
}

/**
 * Safely delete specific selected image(s) from a target product:
 * - Requires explicit confirmation (confirmed === true)
 * - Verifies every target belongs ONLY to the selected product
 * - Preserves shared assets used by other products, historical orders, or website hero sections
 * - Never wipes untouched images when only specific images are selected
 */
async function deleteCatalogueProductImages(
  product,
  { urls = [], publicIds = [], confirmed = false } = {},
  allProducts = [],
  orders = []
) {
  if (!confirmed) {
    throw new Error("Explicit confirmation is required before deleting product images.");
  }
  if (!product || !product.id) {
    throw new Error("Target product ID is required.");
  }

  const currentUrls = normalizeImageUrlList(product);
  const selectedUrls = Array.isArray(urls) ? urls.map((u) => String(u || "").trim()).filter(Boolean) : [];
  const selectedPids = Array.isArray(publicIds) ? publicIds.map((p) => String(p || "").trim()).filter(Boolean) : [];

  if (selectedUrls.length === 0 && selectedPids.length === 0) {
    throw new Error("Select at least one specific image to delete.");
  }

  const productAssetSet = new Set(currentUrls);
  const productPidSet = new Set(
    currentUrls.map((u) => extractCloudinaryPublicId(u)).filter(Boolean)
  );
  if (Array.isArray(product.managedCloudinaryImages)) {
    for (const m of product.managedCloudinaryImages) {
      if (m?.publicId) productPidSet.add(String(m.publicId));
    }
  }

  // Strictly verify ownership: every requested URL & publicId MUST belong to this exact product
  for (const u of selectedUrls) {
    if (!productAssetSet.has(u)) {
      throw new Error(`Ownership check failed: image does not belong to product ${product.id}.`);
    }
  }
  for (const pid of selectedPids) {
    if (!productPidSet.has(pid)) {
      throw new Error(`Ownership check failed: Cloudinary asset ${pid} does not belong to product ${product.id}.`);
    }
  }

  const urlsToRemove = new Set(selectedUrls);
  for (const u of currentUrls) {
    const pid = extractCloudinaryPublicId(u);
    if (pid && selectedPids.includes(pid)) urlsToRemove.add(u);
  }

  const deletedFromCloudinary = [];
  const preservedSharedAssets = [];
  const cloudinaryErrors = [];
  const targetPids = new Set(selectedPids);
  for (const u of urlsToRemove) {
    const pid = extractCloudinaryPublicId(u);
    if (pid) targetPids.add(pid);
  }

  for (const pid of targetPids) {
    const isHeroOrWebsite = pid.startsWith("dr-medex/hero-showcase") || pid === "main-sample";
    const sharedByOtherProduct = (allProducts || []).some((other) => {
      if (!other || String(other.id) === String(product.id)) return false;
      const oUrls = normalizeImageUrlList(other);
      if (oUrls.some((ou) => extractCloudinaryPublicId(ou) === pid || urlsToRemove.has(ou))) return true;
      const oManaged = Array.isArray(other.managedCloudinaryImages) ? other.managedCloudinaryImages : [];
      return oManaged.some((m) => m && m.publicId === pid);
    });
    const usedInOrders = (orders || []).some((o) =>
      Array.isArray(o?.items) &&
      o.items.some((it) => {
        if (!it) return false;
        if (it.publicId === pid) return true;
        const oPid = extractCloudinaryPublicId(it.image || "");
        return Boolean(oPid && oPid === pid);
      })
    );

    if (isHeroOrWebsite || sharedByOtherProduct || usedInOrders) {
      preservedSharedAssets.push({
        publicId: pid,
        reason: isHeroOrWebsite
          ? "Protected website asset"
          : usedInOrders
          ? "Referenced by customer order history"
          : "Shared with another product"
      });
      continue;
    }

    if (isConfigured()) {
      try {
        const res = await cloudinary.uploader.destroy(pid, { invalidate: true, resource_type: "image" });
        if (res.result === "ok" || res.result === "not found") {
          deletedFromCloudinary.push({ publicId: pid, result: res.result });
        } else {
          cloudinaryErrors.push({ publicId: pid, error: res.result });
        }
      } catch (err) {
        cloudinaryErrors.push({ publicId: pid, error: err.message });
      }
    }
  }

  // Keep untouched images intact in their original order
  const remainingUrls = currentUrls.filter((u) => !urlsToRemove.has(u));
  const remainingPrimaryImage =
    product.primaryImage && remainingUrls.includes(product.primaryImage)
      ? product.primaryImage
      : remainingUrls[0] || "";
  const remainingManagedImages = (Array.isArray(product.managedCloudinaryImages) ? product.managedCloudinaryImages : [])
    .filter((m) => m && !urlsToRemove.has(m.secureUrl) && !targetPids.has(m.publicId))
    .map((m, idx) => ({ ...m, order: idx, isPrimary: idx === 0 }));

  return {
    success: cloudinaryErrors.length === 0,
    removedCount: urlsToRemove.size,
    deletedFromCloudinary,
    preservedSharedAssets,
    cloudinaryErrors,
    remainingUrls,
    remainingPrimaryImage,
    remainingGalleryImages: remainingUrls.map((u, idx) => ({
      url: u,
      secure_url: u,
      order: idx,
      isPrimary: u === remainingPrimaryImage || idx === 0,
      status: "SYNCED"
    })),
    remainingManagedImages
  };
}

module.exports = {
  isConfigured,
  getAccountUsage,
  resolveImageBuffer,
  optimizeImage,
  uploadToCloudinary,
  syncProductReviewToCorrect,
  syncProductReviewRemoval,
  deleteProductExclusivelyOwnedMedia,
  getCatalogueDryRun,
  extractCloudinaryPublicId,
  toCloudinaryThumbnailUrl,
  listAllCloudinaryResources,
  buildProductImageManifest,
  classifyCloudinaryAssets,
  reconcileCatalogueProductImages,
  uploadCatalogueProductImages,
  deleteCatalogueProductImages
};
