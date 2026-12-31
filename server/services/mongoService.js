const { MongoClient, ObjectId } = require("mongodb");
const dns = require("dns");

// Configure robust public DNS fallback for local environments where macOS resolver drops SRV queries
try {
  if (!process.env.VERCEL) {
    dns.setServers(["8.8.8.8", "1.1.1.1"]);
  }
} catch (e) {
  // Ignore DNS config errors
}

const dbName = process.env.MONGODB_DB || "drmedex";
const COLLECTION_NAME = "approved_products";
const DELETED_COLLECTION_NAME = "deleted_products";

function buildProductFilter(identifier) {
  if (!identifier) return null;
  const idStr = String(identifier).trim().replace(/\/+$/, "").replace(/\.html$/i, "");
  let decoded = idStr;
  try {
    decoded = decodeURIComponent(idStr).trim();
  } catch {}
  const lowerPid = decoded.toLowerCase();
  const clauses = [
    { id: idStr },
    { id: decoded },
    { id: lowerPid },
    { slug: idStr },
    { slug: decoded },
    { slug: lowerPid },
    { canonicalSlug: idStr },
    { canonicalSlug: decoded },
    { canonicalSlug: lowerPid }
  ];
  if (ObjectId.isValid(decoded) && String(new ObjectId(decoded)) === decoded) {
    clauses.push({ _id: new ObjectId(decoded) });
  }
  return { $or: clauses };
}

// In-memory high performance cache for MongoDB queries (60s TTL)
let cachedMongoProducts = null;
let cachedMongoProductsTime = 0;
const MONGO_PRODUCTS_CACHE_TTL = 60000;

// Taxonomy collections and memory cache
const TAXONOMY_COLLECTION_NAME = "catalogue_taxonomy";
const DELETED_TAXONOMY_COLLECTION_NAME = "deleted_taxonomies";
let cachedMongoHierarchy = null;
let cachedMongoHierarchyTime = 0;
let cachedMongoCategories = null;
let cachedMongoCategoriesTime = 0;
let cachedDeletedTaxonomies = null;
let cachedDeletedTaxonomiesTime = 0;
const TAXONOMY_CACHE_TTL = 3000;

function invalidateTaxonomyCache() {
  cachedMongoHierarchy = null;
  cachedMongoHierarchyTime = 0;
  cachedMongoCategories = null;
  cachedMongoCategoriesTime = 0;
  cachedDeletedTaxonomies = null;
  cachedDeletedTaxonomiesTime = 0;
}

function invalidateMongoCache() {
  cachedMongoProducts = null;
  cachedMongoProductsTime = 0;
  cachedDeletedIds = null;
  invalidateTaxonomyCache();
}

/**
 * Patch a single product inside the warm in-memory MongoDB cache without
 * invalidating the entire 193-product snapshot.
 */
function patchCachedProduct(productId, updates) {
  if (!Array.isArray(cachedMongoProducts) || !productId || !updates) return false;
  const cleanId = String(productId).trim().toLowerCase();
  const idx = cachedMongoProducts.findIndex(p => {
    if (!p) return false;
    return (
      String(p.id || "").toLowerCase() === cleanId ||
      String(p.slug || "").toLowerCase() === cleanId ||
      (p._id && String(p._id).toLowerCase() === cleanId)
    );
  });
  if (idx === -1) return false;
  cachedMongoProducts[idx] = { ...cachedMongoProducts[idx], ...updates };
  return true;
}

/**
 * Return cached MongoDB products array if currently fresh in memory, else null.
 */
function getCachedProductsSnapshot() {
  if (Array.isArray(cachedMongoProducts) && (Date.now() - cachedMongoProductsTime < MONGO_PRODUCTS_CACHE_TTL)) {
    return cachedMongoProducts;
  }
  return null;
}

function getNormalizedUri() {
  const vercelEnv = String(process.env.VERCEL_ENV || "").trim().toLowerCase();
  const defaultDb = (vercelEnv === "preview" || vercelEnv === "development") ? "drmedex_test" : "drmedex";
  const currentDb = (process.env.MONGODB_DB || defaultDb).trim().replace(/^["']|["']$/g, "");
  let raw = (process.env.MONGODB_URI || "").trim().replace(/^["']|["']$/g, "");
  if (!raw) {
    raw = "mongodb+srv://roshanofficial0009_db_user:ExUyOvI6KQ5NNJOq@cluster0.7y0dbdy.mongodb.net/?appName=Cluster0";
  }
  try {
    const u = new URL(raw);
    u.pathname = `/${currentDb}`;
    return u.toString();
  } catch (e) {
    const [base, query] = raw.split("?");
    const parts = base.split("/");
    if (parts.length >= 4) {
      parts[3] = currentDb;
      return `${parts.join("/")}${query ? `?${query}` : ""}`;
    }
    return `${base.replace(/\/+$/, "")}/${currentDb}${query ? `?${query}` : ""}`;
  }
}

function getDatabase(customName) {
  const target = (customName || process.env.MONGODB_DB || "drmedex").trim().replace(/^["']|["']$/g, "");
  return global._mongoClient ? global._mongoClient.db(target) : null;
}

let indexesEnsured = false;
let connectionFailureCount = 0;
let lastFailureTime = 0;
let lastFailureError = null;

function isConfigured() {
  return Boolean(getNormalizedUri());
}

function sanitizeMongoError(err) {
  if (!err) return "Unknown database error";
  const msg = typeof err === "string" ? err : err.message || String(err);
  if (msg.includes("SSL alert number 80") || msg.includes("tlsv1 alert internal error")) {
    return "MongoDB Atlas TLS connection rejected (SSL alert 80): Connecting IP address is not whitelisted in MongoDB Atlas Network Access.";
  }
  if (msg.includes("Authentication failed") || msg.includes("bad auth")) {
    return "MongoDB Atlas authentication failed: invalid credentials or authSource.";
  }
  if (msg.includes("ETIMEDOUT") || msg.includes("timed out") || msg.includes("ECONNREFUSED")) {
    return "MongoDB Atlas cluster unreachable (network timeout or connection refused).";
  }
  return msg.replace(/mongodb(\+srv)?:\/\/[^@]+@/g, "mongodb$1://***:***@");
}

/**
 * Get or initialize MongoDB Atlas client singleton
 */
async function getClient(forceRetry = false) {
  const activeUri = getNormalizedUri();
  if (!activeUri) {
    throw new Error("MONGODB_URI is not configured in server environment.");
  }

  // If forceRetry is requested, clear any cached failed state
  if (forceRetry) {
    global._mongoClientPromise = null;
    global._mongoClient = null;
    connectionFailureCount = 0;
    lastFailureTime = 0;
    lastFailureError = null;
  } else if (connectionFailureCount > 0 && (Date.now() - lastFailureTime < 10000)) {
    throw new Error(lastFailureError || "MongoDB Atlas cluster unreachable (circuit breaker active)");
  }

  // Serverless-safe global singleton
  if (!global._mongoClientPromise) {
    global._mongoClient = new MongoClient(activeUri, {
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      socketTimeoutMS: 15000,
      retryWrites: true,
      retryReads: true
    });
    global._mongoClientPromise = global._mongoClient.connect()
      .then(c => {
        connectionFailureCount = 0;
        lastFailureError = null;
        return c;
      })
      .catch(err => {
        connectionFailureCount++;
        lastFailureTime = Date.now();
        lastFailureError = sanitizeMongoError(err);
        global._mongoClientPromise = null;
        global._mongoClient = null;
        throw new Error(lastFailureError);
      });
  }

  try {
    await global._mongoClientPromise;
    return global._mongoClient;
  } catch (err) {
    global._mongoClientPromise = null;
    global._mongoClient = null;
    throw err;
  }
}

/**
 * Get approved products collection
 */
async function getCollection() {
  const c = await getClient();
  const db = c.db(process.env.MONGODB_DB || "drmedex");
  const collection = db.collection(COLLECTION_NAME);

  if (!indexesEnsured) {
    indexesEnsured = true;
    Promise.all([
      collection.createIndex({ id: 1 }, { unique: true }),
      collection.createIndex({ slug: 1 }),
      collection.createIndex({ sku: 1 }),
      collection.createIndex({ category: 1 }),
      collection.createIndex({ status: 1 }),
      collection.createIndex({ reviewStatus: 1 }),
      collection.createIndex({ updatedAt: -1 })
    ]).catch(() => {});
  }

  return collection;
}

let deletedIndexesEnsured = false;
async function getDeletedCollection() {
  const c = await getClient();
  const db = c.db(process.env.MONGODB_DB || "drmedex");
  const collection = db.collection(DELETED_COLLECTION_NAME);

  if (!deletedIndexesEnsured) {
    try {
      await collection.createIndex({ id: 1 }, { unique: true });
      deletedIndexesEnsured = true;
    } catch (e) {
      deletedIndexesEnsured = true;
    }
  }

  return collection;
}

let cachedDeletedIds = null;
let lastDeletedFetch = 0;

async function getDeletedProductIds(forceRefresh = false) {
  if (!isConfigured()) return new Set();
  const now = Date.now();
  if (!forceRefresh && cachedDeletedIds && (now - lastDeletedFetch < 10000)) {
    return cachedDeletedIds;
  }
  try {
    const col = await getDeletedCollection();
    const docs = await col.find({}, { projection: { id: 1 } }).toArray();
    cachedDeletedIds = new Set(docs.map(d => String(d.id)));
    lastDeletedFetch = now;
    return cachedDeletedIds;
  } catch (err) {
    return cachedDeletedIds || new Set();
  }
}

/**
 * Validate product required fields
 */
function validateProduct(product) {
  if (!product) throw new Error("Product data is required");
  if (!product.id) throw new Error("Product ID is required for MongoDB synchronization");
  const title = product.title || product.productName;
  if (!title) throw new Error("Product title/name is required");
  return true;
}

/**
 * Upsert approved product text data into MongoDB Atlas
 * - Uses stable product ID as unique key (no duplicates on repeated clicks)
 * - Compact structured BSON
 * - Image URLs/references only (no base64 or binaries)
 * - Never alters existing source database
 */
async function upsertApprovedProduct(product, adminEmail = "admin@drmedex.com") {
  if (!isConfigured()) {
    return { success: false, status: "NOT_CONFIGURED", message: "MongoDB Atlas is not configured." };
  }

  validateProduct(product);
  const collection = await getCollection();

  // Extract clean, compact text fields
  const approvedRecord = {
    id: String(product.id),
    slug: String(product.slug || product.id || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    title: String(product.title || product.productName).trim(),
    productName: product.productName || product.title,
    sku: String(product.sku || product.SKU || "").trim(),
    modelNumber: product.modelNumber && product.modelNumber !== "—" ? String(product.modelNumber).trim() : "",
    brand: product.brand || "DR.MEDEX Global",
    category: product.category || "",
    categoryName: product.categoryName || "",
    subcategory: product.subcategory || "",
    subcategoryName: product.subcategoryName || "",
    productType: product.productType || product.equipmentType || "Medical Equipment",
    shortDescription: product.shortDescription || "",
    overview: product.overview || "",
    fullDescription: product.fullDescription || "",
    metaTitle: product.metaTitle !== undefined ? product.metaTitle : (product.seoTitle !== undefined ? product.seoTitle : ""),
    seoTitle: product.seoTitle !== undefined ? product.seoTitle : (product.metaTitle !== undefined ? product.metaTitle : ""),
    metaDescription: product.metaDescription !== undefined ? product.metaDescription : (product.seoDescription !== undefined ? product.seoDescription : ""),
    seoDescription: product.seoDescription !== undefined ? product.seoDescription : (product.metaDescription !== undefined ? product.metaDescription : ""),
    clinicalIndications: Array.isArray(product.clinicalIndications) ? product.clinicalIndications : [],
    engineeringHighlights: Array.isArray(product.engineeringHighlights) ? product.engineeringHighlights : [],
    packageItems: Array.isArray(product.packageItems) ? product.packageItems : [],
    technicalSpecifications: product.technicalSpecifications || product.specifications || {},
    featured: Boolean(product.featured || product.isFeatured),
    isFeatured: Boolean(product.featured || product.isFeatured),
    bestseller: Boolean(product.bestseller || product.isBestSeller),
    isBestSeller: Boolean(product.bestseller || product.isBestSeller),
    features: Array.isArray(product.features) ? product.features : [],
    applications: Array.isArray(product.applications) ? product.applications : [],
    specifications: product.technicalSpecifications || product.specifications || {},
    basePrice: Number(product.basePrice || 0),
    regularPrice: product.regularPrice !== undefined ? Number(product.regularPrice) : null,
    salePrice: product.salePrice !== undefined ? Number(product.salePrice) : null,
    baseCurrency: product.baseCurrency || "INR",
    stock: Number(
      product.stock !== undefined && product.stock !== null && !isNaN(Number(product.stock))
        ? product.stock
        : (product.stockQuantity !== undefined && product.stockQuantity !== null && !isNaN(Number(product.stockQuantity))
            ? product.stockQuantity
            : 0)
    ),
    stockQuantity: Number(
      product.stock !== undefined && product.stock !== null && !isNaN(Number(product.stock))
        ? product.stock
        : (product.stockQuantity !== undefined && product.stockQuantity !== null && !isNaN(Number(product.stockQuantity))
            ? product.stockQuantity
            : 0)
    ),
    stockStatus: product.stockStatus || (
      Number(
        product.stock !== undefined && product.stock !== null && !isNaN(Number(product.stock))
          ? product.stock
          : (product.stockQuantity !== undefined && product.stockQuantity !== null && !isNaN(Number(product.stockQuantity))
              ? product.stockQuantity
              : 0)
      ) > 0 ? "IN_STOCK" : "OUT_OF_STOCK"
    ),
    status: product.status || "ACTIVE",
    isRetired: Boolean(product.isRetired),
    inCatalogue: product.inCatalogue !== undefined ? Boolean(product.inCatalogue) : (product.status !== "ARCHIVED" && !product.isRetired),
    archivedAt: product.archivedAt || null,
    archivedBy: product.archivedBy || null,
    reviewStatus: product.reviewStatus || "PENDING",
    reviewNote: product.reviewNote || null,
    mongoSyncStatus: "SYNCED",
    mongoSyncedAt: new Date().toISOString(),
    // Store only verified image URLs/references — NEVER raw binaries or base64
    images: Array.isArray(product.images) ? product.images.filter(i => typeof i === "string" && !i.startsWith("data:")) : [],
    galleryImages: Array.isArray(product.galleryImages) ? product.galleryImages : [],
    primaryImage: typeof product.primaryImage === "string" && !product.primaryImage.startsWith("data:") ? product.primaryImage : "",
    thumbnail: typeof product.thumbnail === "string" && !product.thumbnail.startsWith("data:") ? product.thumbnail : "",
    alternateImages: Array.isArray(product.alternateImages) ? product.alternateImages.filter(i => typeof i === "string" && !i.startsWith("data:")) : [],
    originalImages: Array.isArray(product.originalImages) ? product.originalImages : [],
    originalPrimaryImage: typeof product.originalPrimaryImage === "string" ? product.originalPrimaryImage : "",
    managedCloudinaryImages: Array.isArray(product.managedCloudinaryImages) ? product.managedCloudinaryImages : [],
    cloudinarySyncStatus: product.cloudinarySyncStatus || null,
    approvedAt: product.reviewStatus === "CORRECT" ? (product.approvedAt || new Date().toISOString()) : (product.approvedAt || null),
    approvedBy: product.reviewStatus === "CORRECT" ? adminEmail : (product.approvedBy || null),
    updatedAt: new Date().toISOString()
  };

  const result = await collection.updateOne(
    { id: approvedRecord.id },
    { $set: approvedRecord },
    { upsert: true }
  );

  // Clear from deleted_products if it was previously marked deleted
  try {
    const delCol = await getDeletedCollection();
    await delCol.deleteOne({ id: approvedRecord.id });
    if (cachedDeletedIds) cachedDeletedIds.delete(approvedRecord.id);
  } catch (e) {}

  invalidateMongoCache();

  return {
    success: true,
    status: "SYNCED",
    id: approvedRecord.id,
    upserted: Boolean(result.upsertedCount > 0),
    modified: Boolean(result.modifiedCount > 0),
    matched: Boolean(result.matchedCount > 0)
  };
}

/**
 * Update review status in MongoDB Atlas without deleting any product data or images
 */
async function updateProductReviewStatus(productId, reviewStatus, reviewNote = null, adminEmail = "admin@drmedex.com", fullProduct = null, extraUpdates = null) {
  if (!isConfigured()) {
    return { success: false, status: "NOT_CONFIGURED", message: "MongoDB Atlas is not configured." };
  }

  if (!productId) throw new Error("Product ID is required for review status update");
  const collection = await getCollection();
  const nowIso = new Date().toISOString();

  const updates = {
    reviewStatus,
    reviewNote: reviewNote !== undefined ? (reviewNote ? String(reviewNote).trim() : null) : null,
    mongoSyncStatus: "SYNCED",
    mongoSyncedAt: nowIso,
    reviewedBy: adminEmail,
    reviewedAt: nowIso,
    updatedAt: nowIso
  };

  if (reviewStatus === "CORRECT") {
    updates.approvedAt = nowIso;
    updates.approvedBy = adminEmail;
  }

  if (extraUpdates && typeof extraUpdates === "object") {
    for (const k of [
      "images",
      "primaryImage",
      "galleryImages",
      "originalImages",
      "originalPrimaryImage",
      "managedCloudinaryImages",
      "cloudinarySyncStatus",
      "cloudinaryLastSyncedAt"
    ]) {
      if (extraUpdates[k] !== undefined) {
        updates[k] = extraUpdates[k];
      }
    }
  }

  // Strictly partial $set of review fields only when document exists (never modifies product active/inactive status)
  const filter = buildProductFilter(productId) || { id: String(productId) };
  const result = await collection.updateOne(filter, { $set: updates });

  if (result.matchedCount === 0 && fullProduct) {
    const candidate = { ...fullProduct, ...updates };
    return await upsertApprovedProduct(candidate, adminEmail);
  }

  invalidateMongoCache();

  return {
    success: true,
    status: "UPDATED",
    id: String(productId),
    reviewStatus,
    modified: Boolean(result.modifiedCount > 0),
    matched: Boolean(result.matchedCount > 0),
    upserted: false
  };
}

/**
 * Partial status-only update in MongoDB Atlas (ACTIVE / INACTIVE / DRAFT / ARCHIVED).
 * Never overwrites or resets reviewStatus, reviewNote, reviewedBy, reviewedAt, or product metadata.
 */
async function updateProductStatusOnly(productId, statusUpdates = {}, fallbackDoc = null) {
  if (!isConfigured()) {
    return { success: false, status: "NOT_CONFIGURED", message: "MongoDB Atlas is not configured." };
  }
  if (!productId) throw new Error("Product ID is required for product status update");

  const collection = await getCollection();
  const nowIso = new Date().toISOString();
  const safeSet = {
    status: statusUpdates.status || "ACTIVE",
    isRetired: Boolean(statusUpdates.isRetired),
    inCatalogue: statusUpdates.inCatalogue !== undefined ? Boolean(statusUpdates.inCatalogue) : statusUpdates.status !== "ARCHIVED",
    archivedAt: statusUpdates.archivedAt !== undefined ? statusUpdates.archivedAt : null,
    archivedBy: statusUpdates.archivedBy !== undefined ? statusUpdates.archivedBy : null,
    updatedBy: statusUpdates.updatedBy || "SYSTEM_ADMIN",
    updatedAt: statusUpdates.updatedAt || nowIso,
    mongoSyncStatus: "SYNCED",
    mongoSyncedAt: nowIso
  };

  const filter = buildProductFilter(productId) || { id: String(productId) };
  const result = await collection.updateOne(filter, { $set: safeSet });

  if (result.matchedCount === 0 && fallbackDoc) {
    return await upsertApprovedProduct({ ...fallbackDoc, ...safeSet }, safeSet.updatedBy);
  }

  invalidateMongoCache();

  return {
    success: true,
    status: "SYNCED",
    id: String(productId),
    matched: Boolean(result.matchedCount > 0),
    modified: Boolean(result.modifiedCount > 0)
  };
}

/**
 * Remove approved product from MongoDB Atlas ONLY on explicit permanent deletion
 * - Matches by id, slug, or MongoDB _id (ObjectId)
 * - Safely records tombstone in deleted_products to prevent resurrection from seed files
 */
async function removeApprovedProduct(productId, adminEmail = "admin@drmedex.com") {
  if (!isConfigured()) {
    return { success: false, status: "NOT_CONFIGURED", message: "MongoDB Atlas is not configured." };
  }

  if (!productId) throw new Error("Product ID is required for removal");
  const filter = buildProductFilter(productId);
  if (!filter) throw new Error("Invalid product identifier for removal");

  const collection = await getCollection();
  const existing = await collection.findOne(filter);
  const canonicalId = existing?.id || String(productId);

  const result = await collection.deleteOne(filter);

  // Add tombstone to deleted_products collection
  try {
    const delCol = await getDeletedCollection();
    await delCol.updateOne(
      { id: canonicalId },
      { $set: { id: canonicalId, deletedAt: new Date().toISOString(), deletedBy: adminEmail } },
      { upsert: true }
    );
    if (cachedDeletedIds) cachedDeletedIds.add(canonicalId);
  } catch (tombErr) {
    console.warn("[mongoService] Failed to record deleted tombstone:", tombErr.message);
  }

  invalidateMongoCache();

  return {
    success: true,
    status: "REMOVED",
    id: canonicalId,
    deletedCount: result.deletedCount,
    document: existing || null
  };
}

/**
 * Get product by ID or slug from MongoDB Atlas
 */
async function getApprovedProduct(productId) {
  if (!isConfigured() || !productId) return null;
  if (Date.now() - lastFailureTime < 15000 && connectionFailureCount > 0) return null;
  try {
    const cleanId = String(productId).trim().replace(/\/+$/, "").replace(/\.html$/i, "");
    let decoded = cleanId;
    try { decoded = decodeURIComponent(cleanId).trim(); } catch {}
    const lowerId = decoded.toLowerCase();
    const deletedSet = await getDeletedProductIds();

    // 1. Check in-memory MongoDB cache first (instant sub-millisecond response)
    if (cachedMongoProducts && (Date.now() - cachedMongoProductsTime < MONGO_PRODUCTS_CACHE_TTL)) {
      const cachedMatch = cachedMongoProducts.find(p => {
        if (!p) return false;
        const pid = String(p.id || "").toLowerCase();
        const pslug = String(p.slug || "").toLowerCase();
        const pcan = String(p.canonicalSlug || "").toLowerCase();
        const p_id = p._id ? String(p._id).toLowerCase() : "";
        const psku = String(p.sku || p.SKU || "").toLowerCase();
        return pid === lowerId || pslug === lowerId || pcan === lowerId || p_id === lowerId || (cleanId.length > 5 && psku === lowerId);
      });
      if (cachedMatch) {
        if (deletedSet.has(String(cachedMatch.id))) return null;
        return cachedMatch;
      }
    }

    const filter = buildProductFilter(cleanId);
    if (!filter) return null;

    const collection = await getCollection();
    const doc = await collection.findOne(filter);
    if (doc) {
      if (deletedSet.has(String(doc.id))) return null;
    }
    return doc;
  } catch (err) {
    return null;
  }
}

/**
 * Count valid, deduplicated catalogue image assets belonging to a product.
 * Excludes broken/replacement-required entries and deduplicates CDN transforms / query variants.
 */
function countValidProductImages(product) {
  if (!product || typeof product !== "object") {
    return { count: 0, urls: [], brokenCount: 0, cloudinaryVerifiedCount: 0, isApproved: false };
  }

  const seenCanonical = new Set();
  const urls = [];
  let brokenCount = 0;
  let cloudinaryVerifiedCount = 0;

  const isCloudinaryUploadedMeta = Array.isArray(product.managedCloudinaryImages) && product.managedCloudinaryImages.some(m => m && m.uploadState === "UPLOADED");

  const canonicalizeImageUrl = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean) return null;
    if (clean.startsWith("data:") || clean === "about:blank" || /placeholder\.(png|jpg|jpeg|webp)$/i.test(clean)) {
      brokenCount++;
      return null;
    }
    if (!/^https?:\/\//i.test(clean) && !clean.startsWith("/")) {
      brokenCount++;
      return null;
    }
    const noQuery = clean.split("?")[0];
    const canonical = noQuery.replace(/\/upload\/(?:[^/]+\/)*(v\d+\/)/, "/upload/$1");
    return { original: clean, canonical };
  };

  const addCandidate = (raw, metaObj = null) => {
    if (metaObj && typeof metaObj === "object") {
      if (metaObj.status === "REPLACEMENT_REQUIRED" || metaObj.isBroken === true || metaObj.valid === false) {
        brokenCount++;
        return;
      }
    }
    const parsed = canonicalizeImageUrl(raw);
    if (!parsed) return;
    if (seenCanonical.has(parsed.canonical)) return;
    seenCanonical.add(parsed.canonical);
    urls.push(parsed.original);
    if (/res\.cloudinary\.com\//i.test(parsed.canonical) || isCloudinaryUploadedMeta) {
      cloudinaryVerifiedCount++;
    }
  };

  if (Array.isArray(product.galleryImages)) {
    for (const g of product.galleryImages) {
      const u = typeof g === "string" ? g : (g && (g.secure_url || g.url || g.src));
      addCandidate(u, typeof g === "object" ? g : null);
    }
  }
  if (Array.isArray(product.images)) {
    for (const im of product.images) {
      const u = typeof im === "string" ? im : (im && (im.secure_url || im.url || im.src));
      addCandidate(u, typeof im === "object" ? im : null);
    }
  }
  if (product.primaryImage) {
    addCandidate(product.primaryImage);
  }

  const rv = String(product.reviewStatus || "PENDING").toUpperCase();
  const isApproved = rv === "CORRECT";
  return { count: urls.length, urls, brokenCount, cloudinaryVerifiedCount, isApproved };
}

/**
 * Deduplicate a product array by unique product ID while preserving order
 */
function deduplicateProductsById(products = []) {
  const seen = new Set();
  const result = [];
  for (const p of products) {
    if (!p || !p.id) continue;
    const key = String(p.id).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(p);
  }
  return result;
}

/**
 * Query all products directly from MongoDB collection with in-memory caching
 */
async function getProductsFromMongo(filters = {}) {
  if (!isConfigured()) return null;
  if (!filters.forceRefresh && Date.now() - lastFailureTime < 15000 && connectionFailureCount > 0) {
    return null;
  }
  try {
    const deletedSet = await getDeletedProductIds(Boolean(filters.forceRefresh));
    let allDocs = null;
    const isCacheFresh =
      !filters.forceRefresh &&
      cachedMongoProducts &&
      Date.now() - cachedMongoProductsTime < MONGO_PRODUCTS_CACHE_TTL;

    if (isCacheFresh) {
      allDocs = cachedMongoProducts;
    } else {
      const collection = await getCollection();
      allDocs = await collection.find({}).toArray();
      cachedMongoProducts = allDocs;
      cachedMongoProductsTime = Date.now();
    }

    let docs = deduplicateProductsById(allDocs).filter(d => !deletedSet.has(String(d.id)));

    if (filters.category && filters.category !== "ALL") {
      docs = docs.filter(d => d.category === filters.category);
    }
    if (filters.reviewStatus && filters.reviewStatus !== "ALL" && filters.reviewStatus !== "all") {
      const normReview = String(filters.reviewStatus).toUpperCase();
      if (normReview === "PENDING" || normReview === "NOT_REVIEWED" || normReview === "NOT_YET_REVIEWED") {
        docs = docs.filter(d => !d.reviewStatus || d.reviewStatus === "PENDING" || d.reviewStatus === "NOT_YET_REVIEWED" || d.reviewStatus === "NOT_REVIEWED");
      } else if (normReview === "CORRECT") {
        docs = docs.filter(d => d.reviewStatus === "CORRECT");
      } else if (normReview === "NEEDS_EDITING") {
        docs = docs.filter(d => d.reviewStatus === "NEEDS_EDITING");
      } else {
        docs = docs.filter(d => d.reviewStatus === filters.reviewStatus);
      }
    }
    return docs;
  } catch (err) {
    console.warn("[mongoService] getProductsFromMongo:", sanitizeMongoError(err));
    return null;
  }
}

/**
 * Get product count in MongoDB collection
 */
async function getProductsCount() {
  if (!isConfigured()) return null;
  if (Date.now() - lastFailureTime < 15000 && connectionFailureCount > 0) return null;
  try {
    const collection = await getCollection();
    return await collection.countDocuments();
  } catch {
    return null;
  }
}

function getEgressIp() {
  return new Promise((resolve) => {
    const https = require("https");
    const req = https.get("https://api.ipify.org?format=json", { timeout: 2000 }, (res) => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => {
        try {
          resolve(JSON.parse(data).ip);
        } catch {
          resolve(data.trim() || "unknown");
        }
      });
    });
    req.on("error", () => resolve("unknown"));
    req.on("timeout", () => {
      req.destroy();
      resolve("timeout");
    });
  });
}

/**
 * Get MongoDB Atlas status and collection counts
 */
async function getMongoStatus() {
  if (!isConfigured()) {
    return { configured: false };
  }

  let clusterHost = "unknown";
  let hasCustomEnv = Boolean(process.env.MONGODB_URI);
  try {
    const raw = getNormalizedUri();
    const urlObj = new URL(raw.replace(/^mongodb(\+srv)?:\/\//, "http://"));
    clusterHost = urlObj.host;
  } catch (e) {}

  const egressIp = await getEgressIp().catch(() => "unknown");

  try {
    const c = await getClient(true);
    const db = c.db(process.env.MONGODB_DB || "drmedex");
    const ping = await db.command({ ping: 1 });
    const collection = db.collection(COLLECTION_NAME);
    const count = await collection.countDocuments();

    return {
      configured: true,
      connected: Boolean(ping.ok === 1),
      database: process.env.MONGODB_DB || "drmedex",
      collection: COLLECTION_NAME,
      approvedProductsCount: count,
      clusterHost,
      egressIp,
      hasCustomEnv
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      clusterHost,
      egressIp,
      hasCustomEnv,
      error: sanitizeMongoError(err)
    };
  }
}

async function getTaxonomyCollection() {
  const c = await getClient();
  const db = c.db(process.env.MONGODB_DB || "drmedex");
  return db.collection(TAXONOMY_COLLECTION_NAME);
}

let deletedTaxonomyIndexesEnsured = false;
async function getDeletedTaxonomyCollection() {
  const c = await getClient();
  const db = c.db(process.env.MONGODB_DB || "drmedex");
  const col = db.collection(DELETED_TAXONOMY_COLLECTION_NAME);
  if (!deletedTaxonomyIndexesEnsured) {
    try {
      await col.createIndex({ id: 1 });
      await col.createIndex({ type: 1 });
      deletedTaxonomyIndexesEnsured = true;
    } catch (e) {
      deletedTaxonomyIndexesEnsured = true;
    }
  }
  return col;
}

async function getCatalogueHierarchyFromMongo(forceRefresh = false) {
  if (!isConfigured()) return null;
  const now = Date.now();
  if (!forceRefresh && cachedMongoHierarchy && now - cachedMongoHierarchyTime < TAXONOMY_CACHE_TTL) {
    return cachedMongoHierarchy;
  }
  try {
    const col = await getTaxonomyCollection();
    const doc = await col.findOne({ _id: "catalogue_hierarchy" });
    if (doc && doc.hierarchy && typeof doc.hierarchy === "object") {
      cachedMongoHierarchy = doc.hierarchy;
      cachedMongoHierarchyTime = now;
      return cachedMongoHierarchy;
    }
    return null;
  } catch (err) {
    console.warn("[mongoService] getCatalogueHierarchyFromMongo error:", sanitizeMongoError(err));
    return cachedMongoHierarchy;
  }
}

async function saveCatalogueHierarchyToMongo(hierarchy, adminEmail = "ADMIN") {
  if (!isConfigured() || !hierarchy) return false;
  cachedMongoHierarchy = JSON.parse(JSON.stringify(hierarchy));
  cachedMongoHierarchyTime = Date.now();
  try {
    const col = await getTaxonomyCollection();
    await col.updateOne(
      { _id: "catalogue_hierarchy" },
      {
        $set: {
          _id: "catalogue_hierarchy",
          hierarchy,
          updatedAt: new Date().toISOString(),
          updatedBy: adminEmail
        }
      },
      { upsert: true }
    );
    return true;
  } catch (err) {
    console.warn("[mongoService] saveCatalogueHierarchyToMongo error:", sanitizeMongoError(err));
    return false;
  }
}

async function getCategoriesFromMongo(forceRefresh = false) {
  if (!isConfigured()) return null;
  const now = Date.now();
  if (!forceRefresh && cachedMongoCategories && now - cachedMongoCategoriesTime < TAXONOMY_CACHE_TTL) {
    return cachedMongoCategories;
  }
  try {
    const col = await getTaxonomyCollection();
    const doc = await col.findOne({ _id: "categories_list" });
    if (doc && Array.isArray(doc.categories) && doc.categories.length > 0) {
      cachedMongoCategories = doc.categories;
      cachedMongoCategoriesTime = now;
      return cachedMongoCategories;
    }
    return null;
  } catch (err) {
    console.warn("[mongoService] getCategoriesFromMongo error:", sanitizeMongoError(err));
    return cachedMongoCategories;
  }
}

async function saveCategoriesToMongo(categories, adminEmail = "ADMIN") {
  if (!isConfigured() || !Array.isArray(categories)) return false;
  cachedMongoCategories = JSON.parse(JSON.stringify(categories));
  cachedMongoCategoriesTime = Date.now();
  try {
    const col = await getTaxonomyCollection();
    await col.updateOne(
      { _id: "categories_list" },
      {
        $set: {
          _id: "categories_list",
          categories,
          updatedAt: new Date().toISOString(),
          updatedBy: adminEmail
        }
      },
      { upsert: true }
    );
    return true;
  } catch (err) {
    console.warn("[mongoService] saveCategoriesToMongo error:", sanitizeMongoError(err));
    return false;
  }
}

async function recordDeletedTaxonomy({ type, id, name = "", slug = "", aliases = [], parentCategory = null, parentSubcategory = null, adminEmail = "ADMIN" }) {
  if (!isConfigured() || !id) return false;
  const cleanId = String(id).trim().toLowerCase();
  const cleanParent = parentCategory ? String(parentCategory).trim().toLowerCase() : "";
  const cleanSub = parentSubcategory ? String(parentSubcategory).trim().toLowerCase() : "";
  const key = `${type}:${cleanParent || "root"}:${cleanId}`;

  const aliasList = Array.from(new Set([
    cleanId,
    slug ? String(slug).trim().toLowerCase() : "",
    name ? String(name).trim().toLowerCase() : "",
    ...(aliases || []).map(a => String(a).trim().toLowerCase())
  ])).filter(Boolean);

  try {
    const col = await getDeletedTaxonomyCollection();
    await col.updateOne(
      { _id: key },
      {
        $set: {
          _id: key,
          id: cleanId,
          type: String(type || "subcategory").toLowerCase(),
          name: name ? String(name).trim() : cleanId,
          slug: slug ? String(slug).trim().toLowerCase() : cleanId,
          aliases: aliasList,
          parentCategory: cleanParent || null,
          parentSubcategory: cleanSub || null,
          deletedAt: new Date().toISOString(),
          deletedBy: adminEmail
        }
      },
      { upsert: true }
    );
    invalidateTaxonomyCache();
    return true;
  } catch (err) {
    console.warn("[mongoService] recordDeletedTaxonomy error:", sanitizeMongoError(err));
    return false;
  }
}

async function removeDeletedTaxonomyTombstone({ type, id, parentCategory = null }) {
  if (!isConfigured() || !id) return false;
  const cleanId = String(id).trim().toLowerCase();
  const cleanParent = parentCategory ? String(parentCategory).trim().toLowerCase() : "";
  const key = `${type}:${cleanParent || "root"}:${cleanId}`;

  try {
    const col = await getDeletedTaxonomyCollection();
    await col.deleteMany({
      $or: [
        { _id: key },
        { id: cleanId, type: String(type || "").toLowerCase() }
      ]
    });
    invalidateTaxonomyCache();
    return true;
  } catch (err) {
    return false;
  }
}

async function getDeletedTaxonomies(forceRefresh = false) {
  if (!isConfigured()) return [];
  const now = Date.now();
  if (!forceRefresh && cachedDeletedTaxonomies && now - cachedDeletedTaxonomiesTime < TAXONOMY_CACHE_TTL) {
    return cachedDeletedTaxonomies;
  }
  try {
    const col = await getDeletedTaxonomyCollection();
    const docs = await col.find({}).toArray();
    cachedDeletedTaxonomies = docs || [];
    cachedDeletedTaxonomiesTime = now;
    return cachedDeletedTaxonomies;
  } catch (err) {
    return cachedDeletedTaxonomies || [];
  }
}

function applyTaxonomyTombstones(hierarchy, categories, tombstones) {
  if (!tombstones || !Array.isArray(tombstones) || tombstones.length === 0) return;

  const deletedPrimaryIds = new Set();
  const deletedPrimaryNames = new Set();
  const deletedSubIds = new Set();
  const deletedSubNames = new Set();
  const deletedEqIds = new Set();
  const deletedEqNames = new Set();

  tombstones.forEach(t => {
    const tType = String(t.type || "").toLowerCase();
    const tId = String(t.id || "").trim().toLowerCase();
    const tName = String(t.name || "").trim().toLowerCase();
    const tSlug = String(t.slug || "").trim().toLowerCase();
    const allAliases = Array.from(new Set([
      tId,
      tName,
      tSlug,
      ...(Array.isArray(t.aliases) ? t.aliases.map(a => String(a).trim().toLowerCase()) : [])
    ])).filter(Boolean);

    if (tType === "primary") {
      allAliases.forEach(a => {
        deletedPrimaryIds.add(a);
        deletedPrimaryNames.add(a);
      });
    } else if (tType === "subcategory") {
      allAliases.forEach(a => {
        deletedSubIds.add(a);
        deletedSubNames.add(a);
      });
    } else if (tType === "equipment") {
      allAliases.forEach(a => {
        deletedEqIds.add(a);
        deletedEqNames.add(a);
      });
    }
  });

  // Filter categories array
  if (Array.isArray(categories)) {
    for (let i = categories.length - 1; i >= 0; i--) {
      const cat = categories[i];
      if (!cat) continue;
      const catId = String(cat.id || "").toLowerCase();
      const catSlug = String(cat.slug || "").toLowerCase();
      const catName = String(cat.name || "").toLowerCase();

      if (deletedPrimaryIds.has(catId) || deletedPrimaryIds.has(catSlug) || deletedPrimaryNames.has(catName)) {
        categories.splice(i, 1);
        continue;
      }

      if (Array.isArray(cat.subcategories)) {
        cat.subcategories = cat.subcategories.filter(s => {
          if (!s) return false;
          const sId = String(s.id || "").toLowerCase();
          const sSlug = String(s.slug || "").toLowerCase();
          const sName = String(s.name || "").toLowerCase();
          return !deletedSubIds.has(sId) && !deletedSubIds.has(sSlug) && !deletedSubNames.has(sName);
        });
      }
    }
  }

  // Filter hierarchy object
  if (hierarchy && typeof hierarchy === "object") {
    for (const [hierKey, hierCat] of Object.entries(hierarchy)) {
      if (!hierCat) continue;
      const kLower = hierKey.toLowerCase();
      const catId = String(hierCat.id || "").toLowerCase();
      const catName = String(hierCat.name || "").toLowerCase();

      if (deletedPrimaryIds.has(kLower) || deletedPrimaryIds.has(catId) || deletedPrimaryNames.has(catName)) {
        delete hierarchy[hierKey];
        continue;
      }

      if (Array.isArray(hierCat.subcategories)) {
        hierCat.subcategories = hierCat.subcategories.filter(s => {
          if (!s) return false;
          const sId = String(s.id || "").toLowerCase();
          const sSlug = String(s.slug || "").toLowerCase();
          const sName = String(s.name || "").toLowerCase();
          return !deletedSubIds.has(sId) && !deletedSubIds.has(sSlug) && !deletedSubNames.has(sName);
        });

        hierCat.subcategories.forEach(s => {
          if (Array.isArray(s.equipmentTypes)) {
            s.equipmentTypes = s.equipmentTypes.filter(e => {
              if (!e) return false;
              const eId = String(e.id || "").toLowerCase();
              const eName = String(e.name || "").toLowerCase();
              return !deletedEqIds.has(eId) && !deletedEqNames.has(eName);
            });
          }
        });
      }
    }
  }
}

async function detachProductsFromTaxonomy(type, id, { parentCategory = null, parentSubcategory = null, aliases = [] } = {}) {
  if (!isConfigured() || !id) return { detachedCount: 0 };
  const cleanId = String(id).trim().toLowerCase();
  const allAliases = Array.from(new Set([
    cleanId,
    ...(Array.isArray(aliases) ? aliases.map(a => String(a).trim().toLowerCase()) : [])
  ])).filter(Boolean);

  try {
    const col = await getCollection();
    const escapeRegex = (s) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
    const regexList = allAliases.map(a => new RegExp(`^${escapeRegex(a)}$`, "i"));

    let filter = null;
    let update = null;

    if (type === "primary") {
      filter = {
        $or: [
          { category: { $in: regexList } }
        ]
      };
      update = {
        $set: {
          category: "",
          subcategory: "",
          equipmentType: "",
          subcategories: [],
          updatedAt: new Date().toISOString()
        }
      };
    } else if (type === "subcategory") {
      filter = {
        $or: [
          { subcategory: { $in: regexList } },
          { subcategories: { $in: allAliases } },
          { subcategories: { $in: regexList } }
        ]
      };
      update = {
        $set: {
          subcategory: "",
          equipmentType: "",
          updatedAt: new Date().toISOString()
        },
        $pull: {
          subcategories: { $in: allAliases }
        }
      };
    } else if (type === "equipment") {
      filter = {
        equipmentType: { $in: regexList }
      };
      update = {
        $set: {
          equipmentType: "",
          updatedAt: new Date().toISOString()
        }
      };
    }

    if (filter && update) {
      const res = await col.updateMany(filter, update);
      invalidateMongoCache();
      return { detachedCount: res.modifiedCount || 0 };
    }
    return { detachedCount: 0 };
  } catch (err) {
    console.warn("[mongoService] detachProductsFromTaxonomy error:", sanitizeMongoError(err));
    return { detachedCount: 0, error: sanitizeMongoError(err) };
  }
}

module.exports = {
  isConfigured,
  sanitizeMongoError,
  upsertApprovedProduct,
  upsertProduct: upsertApprovedProduct,
  updateProductReviewStatus,
  updateProductStatusOnly,
  removeApprovedProduct,
  getApprovedProduct,
  getProduct: getApprovedProduct,
  getProductsFromMongo,
  getProductsCount,
  getMongoStatus,
  getDeletedProductIds,
  buildProductFilter,
  getClient,
  getDatabase,
  invalidateMongoCache,
  invalidateTaxonomyCache,
  patchCachedProduct,
  getCachedProductsSnapshot,
  getCatalogueHierarchyFromMongo,
  saveCatalogueHierarchyToMongo,
  getCategoriesFromMongo,
  saveCategoriesToMongo,
  recordDeletedTaxonomy,
  removeDeletedTaxonomyTombstone,
  getDeletedTaxonomies,
  applyTaxonomyTombstones,
  detachProductsFromTaxonomy,
  countValidProductImages,
  deduplicateProductsById
};
