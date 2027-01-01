/**
 * DR.MEDEX — Medical Equipment Product Configuration Service
 * Manages normalized taxonomy extensions (reorder, safe category reassignment,
 * medical Product Types & Clinical Applications), Models & Variants, Centralized
 * Atomic Inventory & Movements Ledger, Classification Documentation (with expiry
 * enforcement), Per-Product Warranty, Shipping/Volumetric Calculations, Media
 * Ordering, and Product-Level SEO Synchronization.
 */

const crypto = require("crypto");
const cloudinary = require("cloudinary").v2;
const { getClient } = require("./mongoService");
const mongoService = require("./mongoService");
const cloudinaryService = require("./cloudinaryService");
const store = require("./store");
const deletionService = require("./deletionService");
const shipglobalControlService = require("./shipglobalControlService");

const SETTINGS_COLLECTION = "site_settings";
const PRODUCTS_COLLECTION = "approved_products";
const MODELS_COLLECTION = "product_models";
const DOCUMENTS_COLLECTION = "product_documents";
const MOVEMENTS_COLLECTION = "inventory_movements";

const ALLOWED_DOCUMENT_TYPES = [
  "Product Brochure",
  "Product Datasheet",
  "User Manual",
  "Installation Manual",
  "Technical Document",
  "Certificate",
  "Declaration of Conformity",
  "Quality Certification",
  "Warranty Document",
  "Other Supporting Documents"
];

const ALLOWED_STOCK_STATUSES = new Set([
  "IN_STOCK",
  "LOW_STOCK",
  "OUT_OF_STOCK",
  "MADE_TO_ORDER",
  "DISCONTINUED"
]);

const DEFAULT_PRODUCT_TYPES = [
  { id: "surgical-equipment", name: "Surgical Equipment", slug: "surgical-equipment", active: true, displayOrder: 1 },
  { id: "physiotherapy-equipment", name: "Physiotherapy Equipment", slug: "physiotherapy-equipment", active: true, displayOrder: 2 },
  { id: "electrosurgical-equipment", name: "Electrosurgical Equipment", slug: "electrosurgical-equipment", active: true, displayOrder: 3 },
  { id: "surgical-lighting-equipment", name: "Surgical Lighting Equipment", slug: "surgical-lighting-equipment", active: true, displayOrder: 4 },
  { id: "examination-equipment", name: "Examination Equipment", slug: "examination-equipment", active: true, displayOrder: 5 },
  { id: "diagnostic-equipment", name: "Diagnostic Equipment", slug: "diagnostic-equipment", active: true, displayOrder: 6 },
  { id: "cryosurgical-equipment", name: "Cryosurgical Equipment", slug: "cryosurgical-equipment", active: true, displayOrder: 7 },
  { id: "obstetrics-gynaecology-equipment", name: "Obstetrics & Gynaecology Equipment", slug: "obstetrics-gynaecology-equipment", active: true, displayOrder: 8 }
];

const DEFAULT_CLINICAL_APPLICATIONS = [
  { id: "general-surgery", name: "General Surgery", slug: "general-surgery", active: true },
  { id: "orthopaedics", name: "Orthopaedics", slug: "orthopaedics", active: true },
  { id: "gynaecology", name: "Gynaecology", slug: "gynaecology", active: true },
  { id: "ent", name: "ENT", slug: "ent", active: true },
  { id: "neurosurgery", name: "Neurosurgery", slug: "neurosurgery", active: true },
  { id: "dermatology", name: "Dermatology", slug: "dermatology", active: true },
  { id: "physiotherapy", name: "Physiotherapy", slug: "physiotherapy", active: true },
  { id: "rehabilitation", name: "Rehabilitation", slug: "rehabilitation", active: true },
  { id: "emergency-care", name: "Emergency Care", slug: "emergency-care", active: true },
  { id: "examination-diagnosis", name: "Examination & Diagnosis", slug: "examination-diagnosis", active: true }
];

let memoryProductTypes = null;
let memoryApplications = null;
const memoryModels = [];
const memoryDocuments = [];
const memoryMovements = [];
let indexesEnsured = false;

function cleanText(val, maxLen = 250) {
  if (val === undefined || val === null) return "";
  return String(val).replace(/[<>]/g, "").trim().slice(0, maxLen);
}

function makeSlug(val) {
  return String(val || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function ensureConfigIndexes() {
  if (indexesEnsured || !mongoService.isConfigured()) return;
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await Promise.allSettled([
      db.collection(MODELS_COLLECTION).createIndex({ id: 1 }, { unique: true }),
      db.collection(MODELS_COLLECTION).createIndex({ productId: 1 }),
      db.collection(MODELS_COLLECTION).createIndex(
        { internalSku: 1 },
        { unique: true, partialFilterExpression: { internalSku: { $type: "string", $gt: "" } } }
      ),
      db.collection(DOCUMENTS_COLLECTION).createIndex({ id: 1 }, { unique: true }),
      db.collection(DOCUMENTS_COLLECTION).createIndex({ productId: 1, status: 1, visibility: 1 }),
      db.collection(MOVEMENTS_COLLECTION).createIndex({ productId: 1, createdAt: -1 }),
      db.collection(MOVEMENTS_COLLECTION).createIndex({ createdAt: -1 })
    ]);
    indexesEnsured = true;
  } catch {
    // Non-fatal in unit/offline environments
  }
}

async function loadAuthoritativeProducts() {
  let deletedIds = new Set();
  let list = [];
  if (mongoService.isConfigured()) {
    try {
      const [delRes, mongoList] = await Promise.all([
        mongoService.getDeletedProductIds(),
        mongoService.getProductsFromMongo({ forceRefresh: false })
      ]);
      if (delRes) deletedIds = delRes;
      if (Array.isArray(mongoList)) {
        list = mongoService.deduplicateProductsById(mongoList);
      }
    } catch {}
  }
  if (list.length === 0) {
    list = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true }));
  }
  return list.filter((p) => p && !deletedIds.has(String(p.id)));
}

function normalizeStockFields(prod = {}) {
  const rawQty = prod.stock !== undefined && prod.stock !== null ? Number(prod.stock) : Number(prod.stockQuantity ?? 0);
  const stockQuantity = Number.isFinite(rawQty) ? Math.max(0, Math.round(rawQty)) : 0;
  const reservedStock = Math.max(0, Math.round(Number(prod.reservedStock ?? 0) || 0));
  const soldQuantity = Math.max(0, Math.round(Number(prod.soldQuantity ?? 0) || 0));
  const reorderThreshold = Math.max(0, Math.round(Number(prod.lowStockThreshold ?? prod.reorderThreshold ?? 5) || 5));
  const availableQuantity = Math.max(0, stockQuantity - reservedStock);

  const explicitStatus = String(prod.stockStatus || "").toUpperCase();
  let stockStatus = explicitStatus;
  if (!ALLOWED_STOCK_STATUSES.has(stockStatus)) {
    stockStatus = availableQuantity <= 0 ? "OUT_OF_STOCK" : availableQuantity <= reorderThreshold ? "LOW_STOCK" : "IN_STOCK";
  } else if (explicitStatus !== "MADE_TO_ORDER" && explicitStatus !== "DISCONTINUED") {
    stockStatus = availableQuantity <= 0 ? "OUT_OF_STOCK" : availableQuantity <= reorderThreshold ? "LOW_STOCK" : "IN_STOCK";
  }

  return {
    stock: stockQuantity,
    stockQuantity,
    reservedStock,
    soldQuantity,
    availableQuantity,
    reorderThreshold,
    warehouseLocation: cleanText(prod.warehouseLocation || "Main Medical Distribution Warehouse", 140),
    stockStatus
  };
}

// ============================================================================
// 1. CATEGORIES & SUBCATEGORIES EXTENSIONS (REORDER, UPDATE SUB, REASSIGN)
// ============================================================================
async function reorderCategories(orderedIds = [], adminEmail = "Admin") {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    throw new Error("orderedIds array is required.");
  }
  const cats = store.getAllCategories();
  const orderMap = new Map(orderedIds.map((id, idx) => [String(id).trim(), idx + 1]));

  for (const cat of cats) {
    const newOrder = orderMap.get(cat.id) ?? orderMap.get(cat.slug);
    if (newOrder !== undefined) {
      store.updateCategory(cat.id, { displayOrder: newOrder });
    }
  }
  if (typeof store.syncTaxonomyToMongo === "function") {
    await store.syncTaxonomyToMongo().catch(() => {});
  }
  return store.getCategories(true).sort((a, b) => (a.displayOrder || 999) - (b.displayOrder || 999));
}

async function updateSubcategory({ parentCategory, subcategoryId, name, description, status, displayOrder }, adminEmail = "Admin") {
  const hier = await store.getCatalogueHierarchyAsync();
  const cleanParent = String(parentCategory || "").trim();
  const parentEntry = hier[cleanParent] || Object.values(hier).find((h) => h && (h.slug === cleanParent || h.id === cleanParent));
  if (!parentEntry || !Array.isArray(parentEntry.subcategories)) {
    throw new Error(`Parent category "${cleanParent}" was not found.`);
  }
  const targetSub = parentEntry.subcategories.find(
    (s) => s.id === subcategoryId || s.slug === subcategoryId
  );
  if (!targetSub) {
    throw new Error(`Subcategory "${subcategoryId}" was not found under "${parentEntry.name}".`);
  }

  if (name !== undefined && cleanText(name, 100)) {
    const cleanName = cleanText(name, 100);
    const conflict = parentEntry.subcategories.find(
      (s) => s.id !== targetSub.id && String(s.name || "").trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (conflict) {
      throw new Error(`Another subcategory named "${cleanName}" already exists under ${parentEntry.name}.`);
    }
    targetSub.name = cleanName;
    targetSub.slug = makeSlug(cleanName);
  }
  if (description !== undefined) targetSub.description = cleanText(description, 240);
  if (status !== undefined) {
    targetSub.status = status === "INACTIVE" ? "INACTIVE" : "ACTIVE";
    targetSub.active = targetSub.status === "ACTIVE";
  }
  if (displayOrder !== undefined && Number.isFinite(Number(displayOrder))) {
    targetSub.displayOrder = Number(displayOrder);
  }
  targetSub.updatedAt = new Date().toISOString();
  targetSub.updatedBy = adminEmail;

  if (typeof store.syncTaxonomyToMongo === "function") {
    await store.syncTaxonomyToMongo().catch(() => {});
  }
  if (typeof store.flushPersistSync === "function") store.flushPersistSync();
  return { subcategory: targetSub, hierarchy: store.getCatalogueHierarchy() };
}

async function assignProductsToCategory({ productIds = [], categorySlug, subcategorySlug = "" }, adminEmail = "Admin") {
  if (!Array.isArray(productIds) || productIds.length === 0) {
    throw new Error("Select at least one product to assign.");
  }
  const cats = store.getCategories(true);
  const targetCat = cats.find((c) => c.slug === categorySlug || c.id === categorySlug);
  if (!targetCat) {
    throw new Error(`Target category "${categorySlug}" was not found.`);
  }

  const nowIso = new Date().toISOString();
  const updates = {
    category: targetCat.slug || targetCat.id,
    categoryName: targetCat.name,
    updatedAt: nowIso,
    updatedBy: adminEmail
  };
  if (subcategorySlug !== undefined) {
    updates.subcategory = cleanText(subcategorySlug, 100);
  }

  let updatedCount = 0;
  for (const pid of productIds) {
    store.updateProduct(pid, updates);
    updatedCount++;
  }

  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const res = await db.collection(PRODUCTS_COLLECTION).updateMany(
      { id: { $in: productIds } },
      { $set: updates }
    );
    updatedCount = Math.max(updatedCount, res.modifiedCount || 0);
    mongoService.invalidateMongoCache();
  }

  return { success: true, updatedCount, category: targetCat };
}

async function reassignAndDeleteCategory({ categoryId, reassignToCategoryId = "", confirmed = false, adminEmail = "Admin" }) {
  const cats = store.getCategories(true);
  const sourceCat = cats.find((c) => c.id === categoryId || c.slug === categoryId);
  if (!sourceCat) {
    throw new Error(`Category "${categoryId}" was not found.`);
  }

  const prods = await loadAuthoritativeProducts();
  const assignedProducts = prods.filter(
    (p) => p.category === sourceCat.slug || p.category === sourceCat.id
  );

  if (assignedProducts.length > 0) {
    if (!reassignToCategoryId || !confirmed) {
      throw new Error(
        `Category "${sourceCat.name}" contains ${assignedProducts.length} product(s). Select a target category to reassign those products before deleting.`
      );
    }
    const targetCat = cats.find((c) => c.id === reassignToCategoryId || c.slug === reassignToCategoryId);
    if (!targetCat || targetCat.id === sourceCat.id) {
      throw new Error("A valid different target category is required for product reassignment.");
    }
    await assignProductsToCategory(
      { productIds: assignedProducts.map((p) => p.id), categorySlug: targetCat.slug || targetCat.id },
      adminEmail
    );
  } else if (!confirmed) {
    throw new Error("Explicit confirmation is required to delete a category.");
  }

  const delResult = await deletionService.deleteCategoryWithDependencies("primary", sourceCat.id, { adminEmail });
  return {
    success: true,
    reassignedCount: assignedProducts.length,
    reassignedTo: reassignToCategoryId || null,
    deletedCategory: sourceCat,
    message: delResult.message
  };
}

// ============================================================================
// 2. PRODUCT TYPES & CLINICAL APPLICATIONS
// ============================================================================
async function getMedicalAttributes(forceRefresh = false) {
  if (!forceRefresh && memoryProductTypes && memoryApplications) {
    return { productTypes: memoryProductTypes, applications: memoryApplications };
  }

  let productTypes = [...DEFAULT_PRODUCT_TYPES];
  let applications = [...DEFAULT_CLINICAL_APPLICATIONS];

  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      const [ptDoc, appDoc] = await Promise.all([
        db.collection(SETTINGS_COLLECTION).findOne({ key: "medical_product_types" }),
        db.collection(SETTINGS_COLLECTION).findOne({ key: "clinical_applications" })
      ]);
      if (ptDoc && Array.isArray(ptDoc.items) && ptDoc.items.length > 0) productTypes = ptDoc.items;
      if (appDoc && Array.isArray(appDoc.items) && appDoc.items.length > 0) applications = appDoc.items;
    } catch {}
  }

  // Enrich with existing genuine productType/applications from active products (without overwriting configured active/inactive flags)
  try {
    const prods = await loadAuthoritativeProducts();
    const seenTypes = new Set(productTypes.map((t) => t.name.toLowerCase()));
    const seenApps = new Set(applications.map((a) => a.name.toLowerCase()));
    for (const p of prods) {
      if (p.productType && typeof p.productType === "string") {
        const cleanPt = cleanText(p.productType, 80);
        if (cleanPt && !seenTypes.has(cleanPt.toLowerCase())) {
          seenTypes.add(cleanPt.toLowerCase());
          productTypes.push({ id: makeSlug(cleanPt), name: cleanPt, slug: makeSlug(cleanPt), active: true, displayOrder: productTypes.length + 1 });
        }
      }
      if (Array.isArray(p.applications)) {
        for (const a of p.applications) {
          const cleanApp = cleanText(a, 100);
          if (cleanApp && cleanApp.length <= 60 && !seenApps.has(cleanApp.toLowerCase())) {
            seenApps.add(cleanApp.toLowerCase());
            applications.push({ id: makeSlug(cleanApp), name: cleanApp, slug: makeSlug(cleanApp), active: true });
          }
        }
      }
    }
  } catch {}

  memoryProductTypes = productTypes;
  memoryApplications = applications;
  return { productTypes, applications };
}

async function saveMedicalAttributes({ productTypes, applications }, adminEmail = "Admin") {
  const current = await getMedicalAttributes(true);
  const nextTypes = Array.isArray(productTypes)
    ? productTypes
        .map((t, idx) => {
          const name = cleanText(t.name, 80);
          if (!name) return null;
          const slug = makeSlug(t.slug || name);
          return {
            id: cleanText(t.id || slug, 80) || slug,
            name,
            slug,
            active: t.active !== false,
            displayOrder: Number.isFinite(Number(t.displayOrder)) ? Number(t.displayOrder) : idx + 1
          };
        })
        .filter(Boolean)
    : current.productTypes;

  const nextApps = Array.isArray(applications)
    ? applications
        .map((a) => {
          const name = cleanText(a.name, 80);
          if (!name) return null;
          const slug = makeSlug(a.slug || name);
          return {
            id: cleanText(a.id || slug, 80) || slug,
            name,
            slug,
            active: a.active !== false
          };
        })
        .filter(Boolean)
    : current.applications;

  memoryProductTypes = nextTypes;
  memoryApplications = nextApps;
  const nowIso = new Date().toISOString();

  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await Promise.all([
        db.collection(SETTINGS_COLLECTION).updateOne(
          { key: "medical_product_types" },
          { $set: { key: "medical_product_types", items: nextTypes, updatedAt: nowIso, updatedBy: adminEmail } },
          { upsert: true }
        ),
        db.collection(SETTINGS_COLLECTION).updateOne(
          { key: "clinical_applications" },
          { $set: { key: "clinical_applications", items: nextApps, updatedAt: nowIso, updatedBy: adminEmail } },
          { upsert: true }
        )
      ]);
    } catch {}
  }

  return { productTypes: nextTypes, applications: nextApps, updatedAt: nowIso };
}

async function assignProductTypesAndApplications(productId, { productType, applications }, adminEmail = "Admin") {
  const cleanId = cleanText(productId, 120);
  if (!cleanId) throw new Error("Product ID is required.");
  const updates = { updatedAt: new Date().toISOString(), updatedBy: adminEmail };
  if (productType !== undefined) updates.productType = cleanText(productType, 100);
  if (Array.isArray(applications)) {
    updates.applications = Array.from(new Set(applications.map((a) => cleanText(a, 100)).filter(Boolean)));
  }

  store.updateProduct(cleanId, updates);
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const r = await db.collection(PRODUCTS_COLLECTION).updateOne({ id: cleanId }, { $set: updates });
    if (r.matchedCount === 0 && !store.getProductById(cleanId, true)) {
      throw new Error(`Product ${cleanId} not found.`);
    }
    mongoService.invalidateMongoCache();
  }
  return { success: true, productId: cleanId, ...updates };
}

// ============================================================================
// 3. MODELS & VARIANTS (MEDICAL EQUIPMENT SPECIFIC)
// ============================================================================
async function listProductModels({ productId = "", search = "" } = {}) {
  await ensureConfigIndexes();
  let list = [];
  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      const query = productId ? { productId: String(productId) } : {};
      list = await db.collection(MODELS_COLLECTION).find(query).sort({ updatedAt: -1 }).toArray();
    } catch {}
  }
  if (list.length === 0 && memoryModels.length > 0) {
    list = productId ? memoryModels.filter((m) => m.productId === productId) : [...memoryModels];
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      (m) =>
        String(m.modelName || "").toLowerCase().includes(q) ||
        String(m.modelNumber || "").toLowerCase().includes(q) ||
        String(m.internalSku || "").toLowerCase().includes(q) ||
        String(m.variantName || "").toLowerCase().includes(q) ||
        String(m.brand || "").toLowerCase().includes(q)
    );
  }
  return list;
}

async function upsertProductModel(payload = {}, adminEmail = "Admin") {
  await ensureConfigIndexes();
  const productId = cleanText(payload.productId, 120);
  const brand = cleanText(payload.brand || "DR.MEDEX", 100);
  const modelName = cleanText(payload.modelName, 160);
  const modelNumber = cleanText(payload.modelNumber, 100);
  const internalSku = cleanText(payload.internalSku, 100).toUpperCase();
  const variantName = cleanText(payload.variantName, 140);
  const variantCode = cleanText(payload.variantCode, 80).toUpperCase();
  const mountingType = cleanText(payload.mountingType, 100);
  const configurationType = cleanText(payload.configurationType, 120);
  const status = payload.status === "INACTIVE" ? "INACTIVE" : "ACTIVE";

  if (!productId) throw new Error("Related product ID is required.");
  if (!modelName && !variantName) throw new Error("Product Model Name or Variant Name is required.");
  if (!internalSku) throw new Error("Internal SKU is required for a model/variant.");

  const prods = await loadAuthoritativeProducts();
  const targetProd = prods.find((p) => String(p.id) === productId);
  if (!targetProd) throw new Error(`Product "${productId}" was not found.`);

  const modelId = cleanText(payload.id, 120) || `mdl_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  // Validate unique SKU and Model Number against other models AND unrelated products
  const existingModels = await listProductModels();
  const skuConflictModel = existingModels.find(
    (m) => m.id !== modelId && String(m.internalSku || "").toUpperCase() === internalSku
  );
  if (skuConflictModel) {
    throw new Error(`Duplicate Internal SKU "${internalSku}" already exists on model "${skuConflictModel.modelName || skuConflictModel.variantName}".`);
  }
  const skuConflictProduct = prods.find(
    (p) => String(p.id) !== productId && String(p.sku || p.SKU || "").toUpperCase() === internalSku
  );
  if (skuConflictProduct) {
    throw new Error(`Duplicate Internal SKU "${internalSku}" already belongs to product "${skuConflictProduct.title}".`);
  }

  if (modelNumber) {
    const numConflict = existingModels.find(
      (m) =>
        m.id !== modelId &&
        String(m.modelNumber || "").toLowerCase() === modelNumber.toLowerCase() &&
        String(m.variantCode || "").toLowerCase() === variantCode.toLowerCase()
    );
    if (numConflict) {
      throw new Error(`Duplicate Model Number + Variant ("${modelNumber}" / "${variantCode}") already exists.`);
    }
  }

  const nowIso = new Date().toISOString();
  const record = {
    id: modelId,
    productId,
    productTitle: targetProd.title || targetProd.productName,
    brand,
    modelName,
    modelNumber,
    internalSku,
    variantName,
    variantCode,
    mountingType,
    configurationType,
    attributes: payload.attributes && typeof payload.attributes === "object" ? payload.attributes : {},
    status,
    updatedAt: nowIso,
    updatedBy: adminEmail
  };

  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(MODELS_COLLECTION).updateOne(
      { id: modelId },
      { $set: record, $setOnInsert: { createdAt: nowIso } },
      { upsert: true }
    );
    const prodModels = await db.collection(MODELS_COLLECTION).find({ productId }).toArray();
    await db.collection(PRODUCTS_COLLECTION).updateOne(
      { id: productId },
      { $set: { models: prodModels, updatedAt: nowIso } }
    );
    mongoService.invalidateMongoCache();
  }

  const memIdx = memoryModels.findIndex((m) => m.id === modelId);
  if (memIdx >= 0) memoryModels[memIdx] = record;
  else memoryModels.unshift(record);

  return record;
}

async function deleteProductModel(modelId, adminEmail = "Admin") {
  const cleanId = cleanText(modelId, 120);
  let removed = null;
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(MODELS_COLLECTION).findOne({ id: cleanId });
    if (doc) {
      removed = doc;
      await db.collection(MODELS_COLLECTION).deleteOne({ id: cleanId });
      const rem = await db.collection(MODELS_COLLECTION).find({ productId: doc.productId }).toArray();
      await db.collection(PRODUCTS_COLLECTION).updateOne(
        { id: doc.productId },
        { $set: { models: rem, updatedAt: new Date().toISOString(), updatedBy: adminEmail } }
      );
      mongoService.invalidateMongoCache();
    }
  }
  const idx = memoryModels.findIndex((m) => m.id === cleanId);
  if (idx >= 0) {
    removed = removed || memoryModels[idx];
    memoryModels.splice(idx, 1);
  }
  if (!removed) throw new Error(`Model "${cleanId}" was not found.`);
  return { success: true, deleted: removed };
}

// ============================================================================
// 4. CENTRALIZED INVENTORY & ATOMIC STOCK MOVEMENTS
// ============================================================================
async function getInventoryOverview({ search = "", category = "ALL", stockStatus = "ALL", page = 1, limit = 30 } = {}) {
  await ensureConfigIndexes();
  const prods = await loadAuthoritativeProducts();
  const activeProds = prods.filter((p) => p && p.status !== "ARCHIVED" && p.isRetired !== true);

  let items = activeProds.map((p) => {
    const norm = normalizeStockFields(p);
    return {
      productId: p.id,
      title: p.title || p.productName || "Untitled Equipment",
      sku: p.sku || p.SKU || "—",
      modelNumber: p.modelNumber || "—",
      category: p.category || "",
      categoryName: p.categoryName || p.category || "Uncategorized",
      variant: Array.isArray(p.models) && p.models.length > 0 ? `${p.models.length} variant(s)` : "Standard Unit",
      ...norm,
      updatedAt: p.updatedAt || null
    };
  });

  const summary = {
    totalProducts: items.length,
    inStock: items.filter((i) => i.stockStatus === "IN_STOCK").length,
    lowStock: items.filter((i) => i.stockStatus === "LOW_STOCK").length,
    outOfStock: items.filter((i) => i.stockStatus === "OUT_OF_STOCK").length,
    madeToOrder: items.filter((i) => i.stockStatus === "MADE_TO_ORDER").length,
    discontinued: items.filter((i) => i.stockStatus === "DISCONTINUED").length,
    totalAvailableUnits: items.reduce((s, i) => s + i.availableQuantity, 0)
  };

  if (category && category !== "ALL") {
    items = items.filter((i) => i.category === category);
  }
  if (stockStatus && stockStatus !== "ALL") {
    items = items.filter((i) => i.stockStatus === String(stockStatus).toUpperCase());
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    items = items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        String(i.modelNumber || "").toLowerCase().includes(q)
    );
  }

  const pNum = Math.max(1, parseInt(page, 10) || 1);
  const pLim = Math.min(200, Math.max(1, parseInt(limit, 10) || 30));
  const total = items.length;
  const paginated = items.slice((pNum - 1) * pLim, pNum * pLim);

  return { summary, items: paginated, total, page: pNum, limit: pLim, totalPages: Math.max(1, Math.ceil(total / pLim)) };
}

async function recordInventoryMovement(entry) {
  const movement = {
    id: `mov_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    createdAt: new Date().toISOString(),
    ...entry
  };
  memoryMovements.unshift(movement);
  if (memoryMovements.length > 500) memoryMovements.length = 500;
  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection(MOVEMENTS_COLLECTION).insertOne(movement);
    } catch {}
  }
  return movement;
}

async function getInventoryMovements(productId = "", limit = 50) {
  await ensureConfigIndexes();
  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      const query = productId ? { productId: String(productId) } : {};
      return await db.collection(MOVEMENTS_COLLECTION).find(query).sort({ createdAt: -1 }).limit(limit).toArray();
    } catch {}
  }
  return (productId ? memoryMovements.filter((m) => m.productId === productId) : memoryMovements).slice(0, limit);
}

async function adjustProductStock(productId, payload = {}, adminEmail = "Admin") {
  await ensureConfigIndexes();
  const prods = await loadAuthoritativeProducts();
  const existing = prods.find((p) => String(p.id) === String(productId));
  if (!existing) throw new Error(`Product "${productId}" not found.`);

  const prev = normalizeStockFields(existing);
  const nextQty =
    payload.stockQuantity !== undefined
      ? Math.max(0, Math.round(Number(payload.stockQuantity)))
      : payload.delta !== undefined
      ? Math.max(0, prev.stockQuantity + Math.round(Number(payload.delta)))
      : prev.stockQuantity;

  if (!Number.isFinite(nextQty) || nextQty < 0) {
    throw new Error("Stock quantity must be a non-negative integer.");
  }

  const nextReserved =
    payload.reservedStock !== undefined
      ? Math.max(0, Math.min(nextQty, Math.round(Number(payload.reservedStock))))
      : prev.reservedStock;

  const nextThreshold =
    payload.reorderThreshold !== undefined
      ? Math.max(0, Math.round(Number(payload.reorderThreshold)))
      : prev.reorderThreshold;

  const nextAvailable = Math.max(0, nextQty - nextReserved);
  const reqStatus = payload.stockStatus ? String(payload.stockStatus).toUpperCase() : prev.stockStatus;
  let nextStatus = reqStatus;
  if (!ALLOWED_STOCK_STATUSES.has(nextStatus) || (nextStatus !== "MADE_TO_ORDER" && nextStatus !== "DISCONTINUED")) {
    nextStatus = nextAvailable <= 0 ? "OUT_OF_STOCK" : nextAvailable <= nextThreshold ? "LOW_STOCK" : "IN_STOCK";
  }

  const warehouseLocation =
    payload.warehouseLocation !== undefined ? cleanText(payload.warehouseLocation, 140) : prev.warehouseLocation;
  const nowIso = new Date().toISOString();

  const updateFields = {
    stock: nextQty,
    stockQuantity: nextQty,
    reservedStock: nextReserved,
    availableQuantity: nextAvailable,
    lowStockThreshold: nextThreshold,
    reorderThreshold: nextThreshold,
    warehouseLocation,
    stockStatus: nextStatus,
    updatedAt: nowIso,
    updatedBy: adminEmail
  };

  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    // Conditional atomic concurrency check to never silently overwrite an intervening order deduction
    const filter =
      payload.expectedStock !== undefined
        ? { id: existing.id, $or: [{ stock: Number(payload.expectedStock) }, { stockQuantity: Number(payload.expectedStock) }] }
        : { id: existing.id };
    const updRes = await db.collection(PRODUCTS_COLLECTION).updateOne(filter, { $set: updateFields });
    if (updRes.matchedCount === 0 && payload.expectedStock !== undefined) {
      throw new Error(`Concurrent inventory change detected for ${existing.sku || existing.id}. Refresh and retry.`);
    }
    mongoService.invalidateMongoCache();
  }

  store.updateProduct(existing.id, updateFields);

  await recordInventoryMovement({
    productId: existing.id,
    sku: existing.sku || existing.SKU || "",
    productTitle: existing.title || existing.productName,
    type: payload.movementType || "MANUAL_ADJUSTMENT",
    previousStock: prev.stockQuantity,
    newStock: nextQty,
    delta: nextQty - prev.stockQuantity,
    reason: cleanText(payload.reason || "Admin stock reconciliation", 200),
    actor: adminEmail
  });

  return { productId: existing.id, sku: existing.sku || existing.SKU, ...updateFields, soldQuantity: prev.soldQuantity };
}

async function bulkAdjustStock(updates = [], reason = "Bulk inventory reconciliation", adminEmail = "Admin") {
  if (!Array.isArray(updates) || updates.length === 0) {
    throw new Error("At least one product stock update is required.");
  }
  const results = [];
  const errors = [];
  for (const row of updates) {
    try {
      const updated = await adjustProductStock(
        row.productId,
        {
          stockQuantity: row.stockQuantity,
          reorderThreshold: row.reorderThreshold,
          stockStatus: row.stockStatus,
          warehouseLocation: row.warehouseLocation,
          movementType: "BULK_ADJUSTMENT",
          reason
        },
        adminEmail
      );
      results.push(updated);
    } catch (err) {
      errors.push({ productId: row.productId, error: err.message });
    }
  }
  return { success: errors.length === 0, updatedCount: results.length, failedCount: errors.length, results, errors };
}

// ============================================================================
// 5. CLASSIFICATION & DOCUMENTATION (WITH EXPIRY & VISIBILITY ENFORCEMENT)
// ============================================================================
function normalizeDocRecord(doc) {
  if (!doc) return null;
  const now = new Date();
  const expiryMs = doc.expiryDate ? Date.parse(doc.expiryDate) : NaN;
  const isExpired = Number.isFinite(expiryMs) && expiryMs < now.getTime();
  return {
    ...doc,
    isExpired,
    effectiveStatus: isExpired ? "expired" : doc.status || "active"
  };
}

async function listProductDocuments({ productId = "", documentType = "ALL", visibility = "ALL" } = {}) {
  await ensureConfigIndexes();
  let docs = [];
  if (mongoService.isConfigured()) {
    try {
      const client = await getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      const query = {};
      if (productId) query.productId = String(productId);
      if (documentType && documentType !== "ALL") query.documentType = documentType;
      if (visibility && visibility !== "ALL") query.visibility = visibility;
      docs = await db.collection(DOCUMENTS_COLLECTION).find(query).sort({ updatedAt: -1 }).toArray();
    } catch {}
  }
  if (docs.length === 0 && memoryDocuments.length > 0) {
    docs = memoryDocuments.filter((d) => {
      if (productId && d.productId !== productId) return false;
      if (documentType && documentType !== "ALL" && d.documentType !== documentType) return false;
      if (visibility && visibility !== "ALL" && d.visibility !== visibility) return false;
      return true;
    });
  }
  return docs.map(normalizeDocRecord);
}

async function getPublicDocumentsForProduct(productId) {
  const all = await listProductDocuments({ productId });
  return all.filter(
    (d) =>
      d &&
      d.visibility === "public" &&
      d.verified !== false &&
      d.effectiveStatus === "active" &&
      !d.isExpired
  );
}

async function saveProductDocument(payload = {}, adminEmail = "Admin") {
  await ensureConfigIndexes();
  const productId = cleanText(payload.productId, 120);
  const name = cleanText(payload.name, 160);
  const documentType = ALLOWED_DOCUMENT_TYPES.includes(payload.documentType)
    ? payload.documentType
    : cleanText(payload.documentType, 80);

  if (!productId) throw new Error("Related product ID is required.");
  if (!name) throw new Error("Document name is required.");
  if (!ALLOWED_DOCUMENT_TYPES.includes(documentType)) {
    throw new Error(`Invalid document type. Supported: ${ALLOWED_DOCUMENT_TYPES.join(", ")}`);
  }

  const prods = await loadAuthoritativeProducts();
  const prod = prods.find((p) => String(p.id) === productId);
  if (!prod) throw new Error(`Product "${productId}" was not found.`);

  let fileUrl = cleanText(payload.fileUrl, 800);
  let publicId = cleanText(payload.publicId, 240) || null;
  let mimeType = cleanText(payload.mimeType, 100) || "application/pdf";
  let sizeBytes = Number(payload.sizeBytes || 0);

  if (payload.fileBase64) {
    const raw = String(payload.fileBase64);
    const commaIdx = raw.indexOf(",");
    const base64Body = commaIdx !== -1 && raw.startsWith("data:") ? raw.slice(commaIdx + 1) : raw;
    const buffer = Buffer.from(base64Body.trim(), "base64");
    if (!buffer || buffer.length === 0) throw new Error("Uploaded document is empty.");
    if (buffer.length > 15 * 1024 * 1024) throw new Error("Document exceeds 15 MB size limit.");

    const isPdf = buffer.slice(0, 4).toString("ascii") === "%PDF";
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
    const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8;
    const isWebp = buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    if (!isPdf && !isPng && !isJpg && !isWebp) {
      throw new Error("Unsupported document format. Allowed: PDF, PNG, JPEG, WebP.");
    }

    sizeBytes = buffer.length;
    mimeType = isPdf ? "application/pdf" : isPng ? "image/png" : isJpg ? "image/jpeg" : "image/webp";

    if (cloudinaryService.isConfigured()) {
      const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 10);
      const safePid = productId.replace(/[^a-zA-Z0-9_-]/g, "_");
      const targetPid = `dr-medex/documents/${safePid}/${makeSlug(name)}_${hash}`;
      const up = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            public_id: targetPid,
            overwrite: true,
            resource_type: isPdf ? "raw" : "image",
            tags: ["dr-medex", "product-document", `prod_${safePid}`]
          },
          (err, res) => (err ? reject(err) : resolve(res))
        );
        stream.end(buffer);
      });
      fileUrl = up.secure_url || up.url;
      publicId = up.public_id;
    } else {
      throw new Error("Cloudinary storage is required to host uploaded documents without bloating MongoDB.");
    }
  }

  if (!fileUrl) {
    throw new Error("Either an uploaded file or a valid document file URL is required.");
  }

  const docId = cleanText(payload.id, 120) || `doc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const expiryDate = payload.expiryDate ? cleanText(payload.expiryDate, 40) : null;
  const expiredAlready = Boolean(expiryDate && !Number.isNaN(Date.parse(expiryDate)) && Date.parse(expiryDate) < Date.now());
  const requestedStatus = payload.status === "draft" ? "draft" : expiredAlready ? "expired" : "active";

  const record = {
    id: docId,
    name,
    documentType,
    productId,
    productSku: prod.sku || prod.SKU || "",
    productTitle: prod.title || prod.productName,
    modelId: cleanText(payload.modelId, 120) || null,
    fileUrl,
    publicId,
    mimeType,
    sizeBytes,
    version: cleanText(payload.version || "1.0", 40),
    issueDate: cleanText(payload.issueDate, 40) || new Date().toISOString().slice(0, 10),
    expiryDate,
    visibility: payload.visibility === "admin" ? "admin" : "public",
    status: requestedStatus,
    verified: payload.verified !== false,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };

  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(DOCUMENTS_COLLECTION).updateOne(
      { id: docId },
      { $set: record, $setOnInsert: { createdAt: record.updatedAt } },
      { upsert: true }
    );
  }
  const idx = memoryDocuments.findIndex((d) => d.id === docId);
  if (idx >= 0) memoryDocuments[idx] = record;
  else memoryDocuments.unshift(record);

  return normalizeDocRecord(record);
}

async function deleteProductDocument(docId, { confirmed = false, adminEmail = "Admin" } = {}) {
  if (!confirmed) throw new Error("Explicit confirmation is required before deleting a document.");
  const cleanId = cleanText(docId, 120);
  let target = memoryDocuments.find((d) => d.id === cleanId) || null;
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    target = (await db.collection(DOCUMENTS_COLLECTION).findOne({ id: cleanId })) || target;
    if (target) {
      await db.collection(DOCUMENTS_COLLECTION).deleteOne({ id: cleanId });
    }
  }
  if (!target) throw new Error(`Document "${cleanId}" was not found.`);

  if (target.publicId && cloudinaryService.isConfigured() && String(target.publicId).startsWith("dr-medex/documents/")) {
    try {
      await cloudinary.uploader.destroy(target.publicId, {
        invalidate: true,
        resource_type: target.mimeType === "application/pdf" ? "raw" : "image"
      });
    } catch {}
  }

  const mIdx = memoryDocuments.findIndex((d) => d.id === cleanId);
  if (mIdx >= 0) memoryDocuments.splice(mIdx, 1);

  return { success: true, deletedId: cleanId, deletedBy: adminEmail };
}

// ============================================================================
// 6. WARRANTY, SHIPPING, MEDIA ORDER & PRODUCT SEO UPDATES
// ============================================================================
async function updateProductWarranty(productId, payload = {}, adminEmail = "Admin") {
  const prods = await loadAuthoritativeProducts();
  const prod = prods.find((p) => String(p.id) === String(productId));
  if (!prod) throw new Error(`Product "${productId}" was not found.`);

  const duration = Math.max(0, Math.round(Number(payload.duration ?? 24) || 0));
  const unit = payload.unit === "Years" ? "Years" : "Months";
  const warrantyConfig = {
    duration,
    unit,
    coverage: cleanText(payload.coverage, 600),
    exclusions: cleanText(payload.exclusions, 600),
    installationIncluded: Boolean(payload.installationIncluded),
    installationCharges: cleanText(payload.installationCharges, 140),
    trainingAvailability: cleanText(payload.trainingAvailability, 200),
    technicalSupport: cleanText(payload.technicalSupport, 200),
    maintenanceAvailability: cleanText(payload.maintenanceAvailability, 200),
    serviceContact: cleanText(payload.serviceContact, 200),
    serviceTerms: cleanText(payload.serviceTerms, 600),
    published: payload.published !== false,
    modelId: cleanText(payload.modelId, 120) || null,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };

  const humanSummary = warrantyConfig.published && duration > 0
    ? `${duration}-${unit.replace(/s$/, "")} Warranty${warrantyConfig.coverage ? ` — ${warrantyConfig.coverage}` : ""}`
    : prod.warranty || "";

  const updates = {
    warrantyConfig,
    ...(humanSummary ? { warranty: humanSummary } : {}),
    updatedAt: warrantyConfig.updatedAt,
    updatedBy: adminEmail
  };

  store.updateProduct(prod.id, updates);
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(PRODUCTS_COLLECTION).updateOne({ id: prod.id }, { $set: updates });
    mongoService.invalidateMongoCache();
  }
  return { success: true, productId: prod.id, warrantyConfig };
}

async function updateProductShippingConfig(productId, payload = {}, adminEmail = "Admin") {
  const prods = await loadAuthoritativeProducts();
  const prod = prods.find((p) => String(p.id) === String(productId));
  if (!prod) throw new Error(`Product "${productId}" was not found.`);

  const length = Math.max(0, Number(payload.length || 0));
  const width = Math.max(0, Number(payload.width || 0));
  const height = Math.max(0, Number(payload.height || 0));
  const packedWeight = Math.max(0, Number(payload.packedWeight || 0));
  const actualWeight = Math.max(0, Number(payload.actualWeight || 0));
  const divisor = Math.max(100, Number(payload.volumetricDivisor || 5000));
  const dimUnit = payload.dimensionUnit === "in" ? "in" : "cm";
  const lengthCm = dimUnit === "in" ? length * 2.54 : length;
  const widthCm = dimUnit === "in" ? width * 2.54 : width;
  const heightCm = dimUnit === "in" ? height * 2.54 : height;
  const volumetricWeight =
    lengthCm > 0 && widthCm > 0 && heightCm > 0
      ? Number(((lengthCm * widthCm * heightCm) / divisor).toFixed(2))
      : 0;
  const weightUnit = ["kg", "g", "lb"].includes(payload.weightUnit) ? payload.weightUnit : "kg";
  const packedKg =
    weightUnit === "g" ? packedWeight / 1000 : weightUnit === "lb" ? packedWeight * 0.45359237 : packedWeight;
  const rules = shipglobalControlService.getControlConfigSync()?.packagingRules || {};
  const threshold = Number(rules.volumetricThresholdKg ?? 5);
  const ruleMode = rules.volumetricRuleMode || "THRESHOLD_5KG";
  let chargeableKg = packedKg;
  if (ruleMode === "THRESHOLD_5KG") {
    chargeableKg = volumetricWeight > threshold ? Math.max(packedKg, volumetricWeight) : packedKg;
  } else if (ruleMode === "ALWAYS_MAX") {
    chargeableKg = Math.max(packedKg, volumetricWeight);
  }
  const chargeableWeight = Number(chargeableKg.toFixed(2));
  const computedWeightGroup = shipglobalControlService.classifyWeightGroup(packedKg);

  const shippingConfig = {
    actualWeight,
    packedWeight,
    length,
    width,
    height,
    weightUnit,
    dimensionUnit: dimUnit,
    packagingType: cleanText(payload.packagingType || "Shockproof Medical Packaging", 140),
    fragileHandling: Boolean(payload.fragileHandling),
    specialHandlingInstructions: cleanText(payload.specialHandlingInstructions, 400),
    dispatchLeadTime: cleanText(payload.dispatchLeadTime || "3–5 business days", 100),
    madeToOrderLeadTime: cleanText(payload.madeToOrderLeadTime, 100),
    countryRestrictions: cleanText(payload.countryRestrictions, 240),
    shippingAvailable: payload.shippingAvailable !== false,
    exportDocsRequired: cleanText(payload.exportDocsRequired, 240),
    volumetricDivisor: divisor,
    volumetricWeight,
    chargeableWeight,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };

  const updates = {
    shippingConfig,
    ...(computedWeightGroup ? { weightGroup: computedWeightGroup } : {}),
    shippingInformation: shippingConfig.specialHandlingInstructions
      ? `${shippingConfig.packagingType} · ${shippingConfig.specialHandlingInstructions}`
      : shippingConfig.packagingType,
    updatedAt: shippingConfig.updatedAt,
    updatedBy: adminEmail
  };

  store.updateProduct(prod.id, updates);
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(PRODUCTS_COLLECTION).updateOne({ id: prod.id }, { $set: updates });
    mongoService.invalidateMongoCache();
  }
  return { success: true, productId: prod.id, shippingConfig };
}

async function updateProductMediaOrder(productId, payload = {}, adminEmail = "Admin") {
  const prods = await loadAuthoritativeProducts();
  const prod = prods.find((p) => String(p.id) === String(productId));
  if (!prod) throw new Error(`Product "${productId}" was not found.`);

  const existingUrls = Array.isArray(prod.images) ? [...prod.images] : prod.primaryImage ? [prod.primaryImage] : [];
  let nextImages = existingUrls;
  if (Array.isArray(payload.orderedImageUrls) && payload.orderedImageUrls.length > 0) {
    // Only allow reordering images ALREADY belonging to this product (strict ownership protection)
    const ownSet = new Set(existingUrls);
    const filtered = payload.orderedImageUrls.filter((u) => ownSet.has(u));
    if (filtered.length !== existingUrls.length) {
      throw new Error("Image reorder list must preserve all existing product images belonging to this product.");
    }
    nextImages = filtered;
  }

  const nowIso = new Date().toISOString();
  const updates = {
    images: nextImages,
    primaryImage: nextImages[0] || prod.primaryImage || "",
    galleryImages: nextImages.map((u, idx) => ({
      url: u,
      secure_url: u,
      order: idx,
      isPrimary: idx === 0,
      status: "SYNCED"
    })),
    mediaConfig: {
      videoUrls: Array.isArray(payload.videoUrls) ? payload.videoUrls.map((u) => cleanText(u, 400)).filter(Boolean) : prod.mediaConfig?.videoUrls || [],
      technicalDiagramUrls: Array.isArray(payload.technicalDiagramUrls)
        ? payload.technicalDiagramUrls.map((u) => cleanText(u, 400)).filter(Boolean)
        : prod.mediaConfig?.technicalDiagramUrls || [],
      brochureUrls: Array.isArray(payload.brochureUrls) ? payload.brochureUrls.map((u) => cleanText(u, 400)).filter(Boolean) : prod.mediaConfig?.brochureUrls || [],
      modelMediaMap: payload.modelMediaMap && typeof payload.modelMediaMap === "object" ? payload.modelMediaMap : prod.mediaConfig?.modelMediaMap || {}
    },
    updatedAt: nowIso,
    updatedBy: adminEmail
  };

  store.updateProduct(prod.id, updates);
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(PRODUCTS_COLLECTION).updateOne({ id: prod.id }, { $set: updates });
    mongoService.invalidateMongoCache();
  }
  return { success: true, productId: prod.id, ...updates };
}

async function updateProductSeoSettings(productId, payload = {}, adminEmail = "Admin") {
  const prods = await loadAuthoritativeProducts();
  const prod = prods.find((p) => String(p.id) === String(productId));
  if (!prod) throw new Error(`Product "${productId}" was not found.`);

  const nextSlug = payload.slug ? makeSlug(payload.slug) : prod.slug || makeSlug(prod.title || prod.id);
  if (!nextSlug) throw new Error("A valid URL slug is required.");

  const slugConflict = prods.find(
    (other) => String(other.id) !== String(prod.id) && String(other.slug || "").toLowerCase() === nextSlug
  );
  if (slugConflict) {
    throw new Error(`Slug "${nextSlug}" is already assigned to another product ("${slugConflict.title}").`);
  }

  const prevSlugs = new Set(Array.isArray(prod.previousSlugs) ? prod.previousSlugs : []);
  if (prod.slug && prod.slug !== nextSlug) prevSlugs.add(prod.slug);

  const seoTitle = cleanText(payload.seoTitle ?? prod.seoTitle ?? prod.title, 160);
  const metaDescription = cleanText(payload.metaDescription ?? prod.metaDescription ?? prod.shortDescription, 320);
  const canonicalUrl = cleanText(payload.canonicalUrl ?? prod.canonicalUrl ?? `/product/${nextSlug}`, 300);

  const updates = {
    slug: nextSlug,
    previousSlugs: Array.from(prevSlugs),
    seoTitle,
    metaTitle: seoTitle,
    metaDescription,
    seoDescription: metaDescription,
    canonicalUrl,
    searchVisible: payload.searchVisible !== undefined ? Boolean(payload.searchVisible) : prod.searchVisible !== false,
    featured: payload.featured !== undefined ? Boolean(payload.featured) : Boolean(prod.featured || prod.isFeatured),
    isFeatured: payload.featured !== undefined ? Boolean(payload.featured) : Boolean(prod.featured || prod.isFeatured),
    status: payload.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    displayOrder: payload.displayOrder !== undefined ? Number(payload.displayOrder) : (prod.displayOrder ?? 0),
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail
  };

  if (payload.category && payload.category !== prod.category) {
    const cats = store.getCategories(true);
    const cat = cats.find((c) => c.slug === payload.category || c.id === payload.category);
    if (cat) {
      updates.category = cat.slug || cat.id;
      updates.categoryName = cat.name;
    }
  }

  store.updateProduct(prod.id, updates);
  if (mongoService.isConfigured()) {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(PRODUCTS_COLLECTION).updateOne({ id: prod.id }, { $set: updates });
    mongoService.invalidateMongoCache();
  }
  return { success: true, productId: prod.id, ...updates };
}

module.exports = {
  ALLOWED_DOCUMENT_TYPES,
  ALLOWED_STOCK_STATUSES: Array.from(ALLOWED_STOCK_STATUSES),
  reorderCategories,
  updateSubcategory,
  assignProductsToCategory,
  reassignAndDeleteCategory,
  getMedicalAttributes,
  saveMedicalAttributes,
  assignProductTypesAndApplications,
  listProductModels,
  upsertProductModel,
  deleteProductModel,
  getInventoryOverview,
  getInventoryMovements,
  adjustProductStock,
  bulkAdjustStock,
  recordInventoryMovement,
  listProductDocuments,
  getPublicDocumentsForProduct,
  saveProductDocument,
  deleteProductDocument,
  updateProductWarranty,
  updateProductShippingConfig,
  updateProductMediaOrder,
  updateProductSeoSettings
};
