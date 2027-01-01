const fs = require("fs");
const path = require("path");
const initialProducts = require("../data/products");
const initialCategories = require("../data/categories");
const initialCatalogueHierarchy = require("../data/catalogueHierarchy");
const initialCountries = require("../data/countries");
const initialBlogs = require("../data/blogs");
const currencyService = require("./currencyService");
const mongoService = require("./mongoService");

// File-backed persistence path in server/data/db.json
const DB_FILE = path.join(__dirname, "../data/db.json");
const CLIENT_SERVER_DB_FILE = path.join(__dirname, "../../client/server/data/db.json");
const TMP_DB_FILE = path.join(require("os").tmpdir(), "drmedex_db.json");

let state = {
  products: [...initialProducts],
  categories: [...initialCategories],
  catalogueHierarchy: JSON.parse(JSON.stringify(initialCatalogueHierarchy)),
  countries: [...initialCountries],
  blogs: [...initialBlogs],
  orders: [
    {
      id: "MC-84920",
      orderNumber: "MC-84920",
      customer: {
        fullName: "Dr. Jonathan Reyes",
        email: "jreyes@mayoortho.com",
        phone: "+1 415-555-0192",
        country: "United States",
        countryCode: "US"
      },
      shippingAddress: {
        addressLine1: "742 Medical Center Blvd, Suite 400",
        city: "San Francisco",
        state: "California",
        postalCode: "94143",
        country: "United States",
        countryCode: "US"
      },
      billingAddress: {
        addressLine1: "742 Medical Center Blvd, Suite 400",
        city: "San Francisco",
        state: "California",
        postalCode: "94143",
        country: "United States",
        countryCode: "US"
      },
      items: [
        {
          productId: "prod-phy-01",
          title: "DR.MEDEX UltraSound Pro 1000 | Dual Frequency (1 & 3 MHz) Clinical Physiotherapy System",
          sku: "MC-PHY-US1000",
          quantity: 1,
          basePriceUSD: 1450.00,
          convertedUnitPrice: 1450.00,
          currency: "USD",
          image: "https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1000&q=80"
        }
      ],
      pricing: {
        baseSubtotalUSD: 1450.00,
        subtotal: 1450.00,
        discount: 145.00,
        shipping: 120.00,
        tax: 0.00,
        grandTotal: 1425.00,
        currency: "USD",
        exchangeRateUsed: 1.0,
        rateTimestamp: "2026-09-18T10:00:00.000Z",
        couponApplied: "DRMEDEX10"
      },
      shippingMethod: {
        id: "dhl-air-express",
        name: "DHL Express Medical Air Cargo",
        carrier: "DHL Express",
        estimatedDays: "3–5 Days",
        trackingNumber: "DHL-MED-994827110",
        trackingUrl: "https://www.dhl.com/en/express/tracking.html?AWB=994827110"
      },
      payment: {
        method: "Stripe International Credit Card",
        transactionId: "ch_3N19M4K2819aZ",
        status: "PAID",
        paidAt: "2026-09-18T10:05:22.000Z"
      },
      fulfillmentStatus: "IN_TRANSIT",
      status: "SHIPPED",
      createdAt: "2026-09-18T10:00:00.000Z",
      trackingTimeline: [
        { stage: "ORDER_PLACED", title: "Order Placed", timestamp: "2026-09-18T10:00:00.000Z", completed: true, details: "Electronic purchase order validated." },
        { stage: "PAYMENT_CONFIRMED", title: "Payment Confirmed", timestamp: "2026-09-18T10:05:22.000Z", completed: true, details: "Verified payment via International Gateway." },
        { stage: "PROCESSING", title: "Calibration & Processing", timestamp: "2026-09-18T14:30:00.000Z", completed: true, details: "Medical unit pulled from climate storage and calibrated." },
        { stage: "QC_INSPECTED", title: "9-Stage Quality Passed", timestamp: "2026-09-19T08:15:00.000Z", completed: true, details: "Electrical safety & acoustic output certified." },
        { stage: "PACKED", title: "Export Crate Packed", timestamp: "2026-09-19T11:00:00.000Z", completed: true, details: "Packaged in shockproof export wooden crating." },
        { stage: "SHIPPED", title: "Shipped / In Transit", timestamp: "2026-09-19T13:45:00.000Z", completed: true, details: "Handed to DHL Express. AWB: DHL-MED-994827110." },
        { stage: "DELIVERED", title: "Delivered", timestamp: null, completed: false, details: "Estimated delivery: Sept 22, 2026." }
      ]
    }
  ],
  quotes: [
    {
      id: "RFQ-2026-0104",
      quoteNumber: "RFQ-2026-0104",
      fullName: "Dr. Alistair Finch",
      companyName: "St. Jude Metropolitan Surgical Hospital",
      email: "afinch@stjudehospital.co.uk",
      phone: "+44 20 7946 0912",
      country: "United Kingdom",
      productName: "DR.MEDEX Lumina 700+500 Dual Dome OT Light",
      sku: "MC-OT-LUM750",
      quantity: 4,
      targetTimeline: "Within 30 Days (Tender Phase)",
      message: "Requesting official proforma quote for 4 complete dual-dome OT light suites including low-ceiling ceiling columns and installation support in London.",
      status: "QUOTED",
      quotedAmountUSD: 8900.00,
      adminNotes: "Offered institutional 12% bulk discount with included UKCA compliance documentation and regional export freight.",
      createdAt: "2026-09-17T14:20:00.000Z"
    }
  ],
  coupons: [
    { code: "DRMEDEX10", discountPercent: 10, maxDiscountUSD: 500, minOrderUSD: 1000, description: "10% Off Clinical Orders over $1,000" },
    { code: "GLOBALCARE", discountAmountUSD: 200, minOrderUSD: 2000, description: "$200 Off International Hospital Shipments" },
    { code: "SURGICAL5", discountPercent: 5, maxDiscountUSD: 300, minOrderUSD: 500, description: "5% Off Surgical & OT Illumination" }
  ],
  reviews: [], // Reviews are persisted exclusively in Cloud Firestore (drmedex project) via firestoreService
  auditLogs: [],
  policies: {
    announcementBar: "GLOBAL AIR FREIGHT DELIVERY AVAILABLE | 24/7 BIOMEDICAL TECHNICAL SUPPORT | ISO 13485:2016 & CE CERTIFIED",
    supportEmail: "support@drmedex.com",
    salesEmail: "sales@drmedex.com",
    hotline: "+1 (800) 849-2041",
    whatsapp: "+91 98110 49200",
    headquarters: "DR.MEDEX Global MedTech Tower, 45 Healthcare Innovation Way, Boston, MA 02115, USA & International Logistics Hub, Dubai Healthcare City, UAE"
  }
};

function ensureUniqueProductIds(products) {
  if (!Array.isArray(products)) return;
  const seen = new Set();
  for (const p of products) {
    if (seen.has(p.id)) {
      p.id = `prod-${p.slug || Math.random().toString(36).substring(2, 8)}`;
    }
    seen.add(p.id);
  }
}

let lastMtime = 0;
let dirtyPersist = false;
let persistTimer = null;
let persistInFlight = false;
let persistAgain = false;

function checkReload() {
  if (dirtyPersist || persistInFlight) return;
  try {
    // Check writable TMP_DB_FILE first (has latest runtime updates in serverless)
    if (fs.existsSync(TMP_DB_FILE)) {
      const stat = fs.statSync(TMP_DB_FILE);
      if (stat.mtimeMs > lastMtime) {
        lastMtime = stat.mtimeMs;
        const raw = fs.readFileSync(TMP_DB_FILE, "utf-8");
        const loaded = JSON.parse(raw);
        if (loaded && loaded.products && loaded.products.length > 0) {
          state.products = loaded.products;
          if (loaded.orders) state.orders = loaded.orders;
          if (loaded.quotes) state.quotes = loaded.quotes;
          if (loaded.coupons) state.coupons = loaded.coupons;
          if (loaded.policies) state.policies = loaded.policies;
          if (Array.isArray(loaded.auditLogs)) state.auditLogs = loaded.auditLogs;
          if (loaded.catalogueHierarchy && (!state.catalogueHierarchy || !mongoService.isConfigured())) {
            state.catalogueHierarchy = JSON.parse(JSON.stringify(loaded.catalogueHierarchy));
          }
          if (Array.isArray(loaded.categories) && (!state.categories || state.categories.length === 0 || !mongoService.isConfigured())) {
            state.categories = loaded.categories;
          }
          ensureUniqueProductIds(state.products);
          return;
        }
      }
    }

    if (fs.existsSync(DB_FILE)) {
      const stat = fs.statSync(DB_FILE);
      if (stat.mtimeMs > lastMtime) {
        lastMtime = stat.mtimeMs;
        const raw = fs.readFileSync(DB_FILE, "utf-8");
        const loaded = JSON.parse(raw);
        if (loaded && loaded.products && loaded.products.length > 0) {
          state.products = loaded.products;
          if (loaded.orders) state.orders = loaded.orders;
          if (loaded.quotes) state.quotes = loaded.quotes;
          if (loaded.coupons) state.coupons = loaded.coupons;
          if (loaded.policies) state.policies = loaded.policies;
          if (Array.isArray(loaded.auditLogs)) state.auditLogs = loaded.auditLogs;
          if (loaded.catalogueHierarchy && (!state.catalogueHierarchy || !mongoService.isConfigured())) {
            state.catalogueHierarchy = JSON.parse(JSON.stringify(loaded.catalogueHierarchy));
          }
          if (Array.isArray(loaded.categories) && (!state.categories || state.categories.length === 0 || !mongoService.isConfigured())) {
            state.categories = loaded.categories;
          }
          ensureUniqueProductIds(state.products);
        }
      }
    }
  } catch (e) {}
}

// Initial load
ensureUniqueProductIds(state.products);
checkReload();

let lastTaxonomySyncTime = 0;
let taxonomySyncInFlight = null;
let taxonomySaveInFlight = null;
let taxonomySaveQueued = false;
let lastTaxonomyAdminEmail = "ADMIN";
const TAXONOMY_SYNC_TTL = 3000;

function saveTaxonomyToMongoAsync(adminEmail = "ADMIN") {
  if (!mongoService.isConfigured()) return Promise.resolve();
  lastTaxonomyAdminEmail = adminEmail;
  if (taxonomySaveInFlight) {
    taxonomySaveQueued = true;
    return taxonomySaveInFlight;
  }

  taxonomySaveInFlight = (async () => {
    try {
      do {
        taxonomySaveQueued = false;
        const hierSnapshot = JSON.parse(JSON.stringify(state.catalogueHierarchy || {}));
        const catsSnapshot = JSON.parse(JSON.stringify(state.categories || []));
        await Promise.all([
          mongoService.saveCatalogueHierarchyToMongo(hierSnapshot, lastTaxonomyAdminEmail),
          mongoService.saveCategoriesToMongo(catsSnapshot, lastAdminEmailSafe())
        ]);
      } while (taxonomySaveQueued);
    } catch (err) {
      console.warn("[store] saveTaxonomyToMongoAsync error:", err.message);
    } finally {
      taxonomySaveInFlight = null;
    }
  })();

  return taxonomySaveInFlight;
}

function lastAdminEmailSafe() {
  return lastTaxonomyAdminEmail || "ADMIN";
}

async function syncTaxonomyFromMongo(force = false) {
  if (!mongoService.isConfigured()) return;
  if (taxonomySaveInFlight) {
    try {
      await taxonomySaveInFlight;
    } catch (e) {}
  }

  // If a sync is already running, wait for it to complete
  if (taxonomySyncInFlight) {
    try {
      await taxonomySyncInFlight;
    } catch (e) {}
    // If not a forced refresh, the result from that sync is fresh enough
    if (!force) return;
  }

  const now = Date.now();
  if (!force && now - lastTaxonomySyncTime < TAXONOMY_SYNC_TTL) return;

  taxonomySyncInFlight = (async () => {
    try {
      const [mongoHier, mongoCats, tombstones] = await Promise.all([
        mongoService.getCatalogueHierarchyFromMongo(force),
        mongoService.getCategoriesFromMongo(force),
        mongoService.getDeletedTaxonomies(force)
      ]);

      if (mongoHier && Object.keys(mongoHier).length > 0) {
        state.catalogueHierarchy = mongoHier;
        for (const k of Object.keys(initialCatalogueHierarchy)) {
          delete initialCatalogueHierarchy[k];
        }
        Object.assign(initialCatalogueHierarchy, mongoHier);
      } else if (state.catalogueHierarchy && Object.keys(state.catalogueHierarchy).length > 0) {
        await mongoService.saveCatalogueHierarchyToMongo(state.catalogueHierarchy, "SYSTEM_SEED");
      }

      if (Array.isArray(mongoCats) && mongoCats.length > 0) {
        state.categories = mongoCats;
      } else if (Array.isArray(state.categories) && state.categories.length > 0) {
        await mongoService.saveCategoriesToMongo(state.categories, "SYSTEM_SEED");
      }

      if (Array.isArray(tombstones) && tombstones.length > 0) {
        mongoService.applyTaxonomyTombstones(state.catalogueHierarchy, state.categories, tombstones);
      }

      lastTaxonomySyncTime = Date.now();
    } catch (err) {
      console.warn("[store] MongoDB taxonomy sync notice:", err.message);
    } finally {
      taxonomySyncInFlight = null;
    }
  })();

  return taxonomySyncInFlight;
}

// Initial sync on module startup
if (mongoService.isConfigured()) {
  syncTaxonomyFromMongo().catch(() => {});
}

let currentWriteVersion = 0;

async function flushPersistAsync() {
  if (persistInFlight) {
    persistAgain = true;
    return;
  }
  persistInFlight = true;
  dirtyPersist = false;
  const writeVersion = ++currentWriteVersion;
  if (!state || !Array.isArray(state.products) || state.products.length === 0) {
    persistInFlight = false;
    return;
  }
  const isTestEnv = process.env.NODE_ENV === "test";
  const serialized = JSON.stringify(state);
  const clientSerialized = JSON.stringify(state, null, 2);
  try {
    await fs.promises.writeFile(DB_FILE, serialized, "utf-8");
    if (writeVersion === currentWriteVersion) {
      const stat = await fs.promises.stat(DB_FILE).catch(() => null);
      if (stat) lastMtime = stat.mtimeMs;
      if (!isTestEnv && fs.existsSync(path.dirname(CLIENT_SERVER_DB_FILE))) {
        await fs.promises.writeFile(CLIENT_SERVER_DB_FILE, clientSerialized, "utf-8").catch(() => {});
      }
    } else {
      persistAgain = true;
    }
  } catch (e) {
    try {
      await fs.promises.writeFile(TMP_DB_FILE, serialized, "utf-8");
      if (writeVersion === currentWriteVersion) {
        const stat = await fs.promises.stat(TMP_DB_FILE).catch(() => null);
        if (stat) lastMtime = stat.mtimeMs;
      }
    } catch (tmpErr) {}
  } finally {
    persistInFlight = false;
    if (persistAgain) {
      persistAgain = false;
      setImmediate(flushPersistAsync);
    }
  }
}

function flushPersistSync() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!dirtyPersist) return;
  dirtyPersist = false;
  persistAgain = false;
  const writeVersion = ++currentWriteVersion;
  if (!state || !Array.isArray(state.products) || state.products.length === 0) {
    return;
  }
  const isTestEnv = process.env.NODE_ENV === "test";
  const serialized = JSON.stringify(state);
  const clientSerialized = JSON.stringify(state, null, 2);
  try {
    fs.writeFileSync(DB_FILE, serialized, "utf-8");
    if (fs.existsSync(DB_FILE)) {
      lastMtime = fs.statSync(DB_FILE).mtimeMs;
    }
    if (!isTestEnv && fs.existsSync(path.dirname(CLIENT_SERVER_DB_FILE))) {
      try {
        fs.writeFileSync(CLIENT_SERVER_DB_FILE, clientSerialized, "utf-8");
      } catch (clientErr) {}
    }
  } catch (e) {
    try {
      fs.writeFileSync(TMP_DB_FILE, serialized, "utf-8");
      if (fs.existsSync(TMP_DB_FILE)) {
        lastMtime = fs.statSync(TMP_DB_FILE).mtimeMs;
      }
    } catch (tmpErr) {}
  }
}

function persist() {
  dirtyPersist = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushPersistAsync();
  }, 50);
  if (typeof persistTimer.unref === "function") {
    persistTimer.unref();
  }
}

function persistTaxonomySync() {
  dirtyPersist = true;
  flushPersistSync();
}

process.on("beforeExit", flushPersistSync);

module.exports = {
  flushPersistSync,
  syncTaxonomyFromMongo,
  flushTaxonomyAsync: saveTaxonomyToMongoAsync,
  reloadFromDisk: () => {
    lastMtime = 0;
    checkReload();
    return state;
  },
  getProducts: (filters = {}) => {
    checkReload();
    let list = [...state.products];
    if (!filters.includeInactive) {
      list = list.filter(p => (p.status || "ACTIVE") === "ACTIVE" && p.status !== "ARCHIVED" && !p.isRetired && p.inCatalogue !== false);
      // Hide products whose category is inactive; reviewStatus and image visibility remain independent
      list = list.filter(p => {
        const cat = state.categories.find(c => c.id === p.category || c.slug === p.category);
        if (cat && (cat.status === "INACTIVE" || cat.active === false)) return false;
        return true;
      });
    }
    if (filters.reviewStatus && filters.reviewStatus !== "ALL" && filters.reviewStatus !== "all") {
      const normReview = String(filters.reviewStatus).toUpperCase();
      if (normReview === "CORRECT") {
        list = list.filter(p => p.reviewStatus === "CORRECT");
      } else if (normReview === "NEEDS_EDITING") {
        list = list.filter(p => p.reviewStatus === "NEEDS_EDITING");
      } else if (normReview === "PENDING" || normReview === "NOT_REVIEWED" || normReview === "NOT_YET_REVIEWED") {
        list = list.filter(p => !p.reviewStatus || p.reviewStatus === "PENDING" || p.reviewStatus === "NOT_YET_REVIEWED" || p.reviewStatus === "NOT_REVIEWED");
      }
    }
    if (filters.category && filters.category !== "ALL") {
      const cleanCat = filters.category;
      const isSub = state.categories.some(c => (c.subcategories || []).some(s => s.id === cleanCat || s.slug === cleanCat));
      if (isSub) {
        list = list.filter(p => p.subcategory === cleanCat || (Array.isArray(p.subcategories) && p.subcategories.includes(cleanCat)));
      } else {
        list = list.filter(p => p.category === cleanCat);
      }
    }
    if (filters.subcategory && filters.subcategory !== "ALL") {
      list = list.filter(p => p.subcategory === filters.subcategory || (Array.isArray(p.subcategories) && p.subcategories.includes(filters.subcategory)));
    }
    if (filters.search) {
      const q = filters.search.toLowerCase().trim();
      const tokens = q.split(/\s+/).filter(Boolean);
      
      list = list
        .map(p => {
          let score = 0;
          const title = (p.title || p.productName || "").toLowerCase();
          const sku = (p.sku || p.SKU || "").toLowerCase();
          const model = (p.modelNumber || "").toLowerCase();
          const cat = (p.category || "").toLowerCase();
          const catName = (p.categoryName || "").toLowerCase();
          const subcat = (p.subcategory || "").toLowerCase();
          const subcatName = (p.subcategoryName || "").toLowerCase();
          const type = (p.productType || "").toLowerCase();
          const desc = (p.shortDescription || p.fullDescription || p.overview || "").toLowerCase();
          const apps = (p.applications || []).join(" ").toLowerCase();
          const specs = Object.values(p.technicalSpecifications || p.specifications || {}).join(" ").toLowerCase();
          const tags = (p.tags || p.keywords || []).join(" ").toLowerCase();

          // Exact or startsWith matches
          if (title === q || sku === q || model === q) score += 100;
          if (title.startsWith(q)) score += 50;
          if (title.includes(q)) score += 30;
          if (sku.includes(q) || model.includes(q)) score += 40;
          if (cat.includes(q) || catName.includes(q)) score += 25;
          if (subcat.includes(q) || subcatName.includes(q)) score += 20;
          if (type.includes(q)) score += 15;
          if (tags.includes(q) || apps.includes(q)) score += 15;
          if (specs.includes(q)) score += 10;
          if (desc.includes(q)) score += 8;

          // Token matches
          for (const token of tokens) {
            if (title.includes(token)) score += 10;
            if (sku.includes(token)) score += 10;
            if (cat.includes(token) || catName.includes(token)) score += 8;
            if (subcat.includes(token) || subcatName.includes(token)) score += 6;
            if (desc.includes(token)) score += 3;
          }

          return { product: p, score };
        })
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(item => item.product);
    }
    if (filters.featured === "true" || filters.featured === true) {
      list = list.filter(p => p.featured || p.isFeatured);
    }
    if (filters.bestSeller === "true" || filters.bestSeller === true) {
      list = list.filter(p => p.bestseller || p.isBestSeller);
    }
    if (filters.sort) {
      if (filters.sort === "price-low") list.sort((a, b) => a.basePrice - b.basePrice);
      if (filters.sort === "price-high") list.sort((a, b) => b.basePrice - a.basePrice);
      if (filters.sort === "rating") list.sort((a, b) => (b.rating || b.averageRating || 0) - (a.rating || a.averageRating || 0));
      if (filters.sort === "newest" || filters.sort === "updated_desc") {
        list.sort((a, b) => {
          const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
          const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
          return dateB - dateA;
        });
      }
    }
    return list;
  },
  searchLive: (query) => {
    if (!query || !query.trim()) {
      return { products: [], categories: [], totalCount: 0 };
    }
    const q = query.toLowerCase().trim();
    // Fetch ranked products (respects category active state)
    const matchedProducts = module.exports.getProducts({ search: q });

    // Match categories & subcategories (only active categories)
    const matchedCategories = [];
    const seenCatSlugs = new Set();

    for (const cat of state.categories) {
      if (cat.status === "INACTIVE" || cat.active === false) continue;
      const catMatch = (cat.name || "").toLowerCase().includes(q) || (cat.slug || "").toLowerCase().includes(q);
      if (catMatch && !seenCatSlugs.has(cat.slug)) {
        seenCatSlugs.add(cat.slug);
        matchedCategories.push({
          id: cat.id,
          name: cat.name,
          slug: cat.slug,
          isSubcategory: false,
          link: `/shop-all?category=${cat.slug}`
        });
      }

      if (cat.subcategories) {
        for (const sub of cat.subcategories) {
          const subMatch = (sub.name || "").toLowerCase().includes(q) || (sub.slug || "").toLowerCase().includes(q);
          if (subMatch && !seenCatSlugs.has(sub.slug)) {
            seenCatSlugs.add(sub.slug);
            matchedCategories.push({
              id: sub.id,
              name: sub.name,
              slug: sub.slug,
              parentCategory: cat.name,
              isSubcategory: true,
              link: `/shop-all?category=${cat.slug}&subcategory=${sub.slug}`
            });
          }
        }
      }
    }

    return {
      products: matchedProducts.slice(0, 6),
      categories: matchedCategories.slice(0, 5),
      totalCount: matchedProducts.length
    };
  },
  getProductById: (id, includeInactive = false) => {
    checkReload();
    const p = state.products.find(prod => prod.id === id || prod.slug === id);
    if (!p) return null;
    if (!includeInactive) {
      const cat = state.categories.find(c => c.id === p.category || c.slug === p.category);
      if (cat && (cat.status === "INACTIVE" || cat.active === false)) return null;
      if ((p.status || "ACTIVE") !== "ACTIVE" || p.status === "ARCHIVED" || p.isRetired || p.inCatalogue === false) return null;
    }
    return p;
  },
  getProductBySlug: (slug, includeInactive = false) => {
    checkReload();
    if (!slug) return null;
    const raw = String(slug).trim().replace(/\/+$/, "").replace(/\.html$/i, "");
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw).trim();
    } catch {}
    const lower = decoded.toLowerCase();

    // 1. Direct match on slug, id, or canonicalSlug
    let p = state.products.find(
      prod =>
        prod.slug === raw ||
        prod.slug === decoded ||
        prod.slug?.toLowerCase() === lower ||
        prod.id === raw ||
        prod.id === decoded ||
        prod.id?.toLowerCase() === lower ||
        (prod._id && (prod._id === raw || String(prod._id) === raw || String(prod._id) === decoded)) ||
        prod.canonicalSlug === raw ||
        prod.canonicalSlug === decoded ||
        prod.canonicalSlug?.toLowerCase() === lower
    );

    // 2. Normalize hyphens and underscores
    if (!p) {
      const normalizedSlug = lower.replace(/[\s_]+/g, "-");
      p = state.products.find(
        prod =>
          prod.slug?.toLowerCase() === normalizedSlug ||
          prod.canonicalSlug?.toLowerCase() === normalizedSlug
      );
    }

    // 3. Typo and phonetic alias tolerance (e.g. dematologist -> dermatologist)
    if (!p) {
      if (lower.includes("dematologist")) {
        const fixed = lower.replace(/dematologist/g, "dermatologist");
        p = state.products.find(
          prod =>
            prod.slug?.toLowerCase() === fixed ||
            prod.canonicalSlug?.toLowerCase() === fixed
        );
      }
    }

    // 4. Alphanumeric match ignoring punctuation/apostrophes
    if (!p && lower.length > 5) {
      const cleanLower = lower.replace(/[^a-z0-9]/g, "");
      p = state.products.find(prod => {
        if (!prod.slug) return false;
        const cleanProd = prod.slug.toLowerCase().replace(/[^a-z0-9]/g, "");
        return cleanProd === cleanLower;
      });
    }

    // 5. Fuzzy match for long slugs with small edit distance (<= 3 edits)
    if (!p && lower.length > 12) {
      p = state.products.find(prod => {
        if (!prod.slug) return false;
        const prodSlug = prod.slug.toLowerCase();
        if (Math.abs(prodSlug.length - lower.length) > 3) return false;
        let diff = 0;
        let i = 0, j = 0;
        while (i < prodSlug.length && j < lower.length) {
          if (prodSlug[i] !== lower[j]) {
            diff++;
            if (prodSlug.length > lower.length) i++;
            else if (lower.length > prodSlug.length) j++;
            else { i++; j++; }
          } else {
            i++;
            j++;
          }
          if (diff > 3) return false;
        }
        return diff <= 3;
      });
    }

    if (!p) return null;
    if (!includeInactive) {
      const cat = state.categories.find(c => c.id === p.category || c.slug === p.category);
      if (cat && (cat.status === "INACTIVE" || cat.active === false)) return null;
      if ((p.status || "ACTIVE") !== "ACTIVE" || p.status === "ARCHIVED" || p.isRetired || p.inCatalogue === false) return null;
    }
    return p;
  },
  addProduct: (productData) => {
    const assignedId = (productData && productData.id) ? productData.id : "prod-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
    const now = new Date().toISOString();
    const exactStock = (productData && productData.stock !== undefined && productData.stock !== null && !isNaN(Number(productData.stock)))
      ? Number(productData.stock)
      : ((productData && productData.stockQuantity !== undefined && productData.stockQuantity !== null && !isNaN(Number(productData.stockQuantity)))
          ? Number(productData.stockQuantity)
          : 0);

    const newProduct = {
      stock: exactStock,
      stockQuantity: exactStock,
      stockStatus: (productData && productData.stockStatus) || (exactStock > 0 ? (exactStock <= 5 ? "LOW_STOCK" : "IN_STOCK") : "OUT_OF_STOCK"),
      rating: 5.0,
      reviewCount: 0,
      images: [
        "https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1000&q=80"
      ],
      createdAt: (productData && productData.createdAt) || now,
      updatedAt: now,
      status: (productData && productData.status) || "ACTIVE",
      ...productData,
      stock: exactStock,
      stockQuantity: exactStock,
      id: assignedId,
      slug: (productData && productData.slug) || (productData && productData.title ? productData.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") : assignedId)
    };
    state.products.unshift(newProduct);
    persist();
    return newProduct;
  },
  updateProduct: (id, updates) => {
    checkReload();
    const cleanId = id ? String(id).trim() : "";
    const idx = state.products.findIndex(p =>
      p.id === id ||
      p.slug === id ||
      (cleanId && (p.id === cleanId || p.slug === cleanId)) ||
      (p._id && (p._id === id || String(p._id) === id || String(p._id) === cleanId))
    );
    const now = new Date().toISOString();
    const validStatuses = ["ACTIVE", "INACTIVE", "DRAFT", "ARCHIVED"];

    if (idx !== -1) {
      const current = state.products[idx];

      // Sanitize status so partial updates, omitted fields, undefined/null/empty/invalid status NEVER overwrite existing status
      let safeStatus = current.status || "ACTIVE";
      if (updates && updates.status !== undefined && updates.status !== null && updates.status !== "") {
        const candidate = String(updates.status).toUpperCase().trim();
        if (validStatuses.includes(candidate)) {
          safeStatus = candidate;
        }
      }

      // Preserve exact inventory quantities
      let exactStock = current.stock !== undefined ? Number(current.stock) : (current.stockQuantity !== undefined ? Number(current.stockQuantity) : 0);
      if (updates && (updates.stock !== undefined || updates.stockQuantity !== undefined)) {
        exactStock = (updates.stock !== undefined && updates.stock !== null && !isNaN(Number(updates.stock)))
          ? Number(updates.stock)
          : ((updates.stockQuantity !== undefined && updates.stockQuantity !== null && !isNaN(Number(updates.stockQuantity)))
              ? Number(updates.stockQuantity)
              : 0);
      }

      const updated = {
        ...current,
        ...updates,
        stock: exactStock,
        stockQuantity: exactStock,
        status: safeStatus,
        updatedAt: (updates && updates.updatedAt) || now
      };
      // Shift updated product to beginning of array so recently updated product appears first
      state.products.splice(idx, 1);
      state.products.unshift(updated);
      persist();
      return updated;
    } else if (updates) {
      // Product was fetched from MongoDB Atlas or external and not yet in memory store, persist into store
      let safeStatus = "ACTIVE";
      if (updates.status !== undefined && updates.status !== null && updates.status !== "") {
        const candidate = String(updates.status).toUpperCase().trim();
        if (validStatuses.includes(candidate)) {
          safeStatus = candidate;
        }
      }
      const exactStock = (updates && updates.stock !== undefined && updates.stock !== null && !isNaN(Number(updates.stock)))
        ? Number(updates.stock)
        : ((updates && updates.stockQuantity !== undefined && updates.stockQuantity !== null && !isNaN(Number(updates.stockQuantity)))
            ? Number(updates.stockQuantity)
            : 0);
      const updated = {
        id: (updates && updates.id) || id || cleanId,
        ...updates,
        stock: exactStock,
        stockQuantity: exactStock,
        status: safeStatus,
        updatedAt: (updates && updates.updatedAt) || now
      };
      state.products.unshift(updated);
      persist();
      return updated;
    }
    return null;
  },
  deleteProduct: (id) => {
    checkReload();
    if (!id) return null;
    const cleanId = String(id).trim();
    let removed = null;
    const initialLen = state.products.length;
    state.products = state.products.filter(p => {
      if (p.id === cleanId || p.slug === cleanId || (p._id && String(p._id) === cleanId)) {
        if (!removed) removed = p;
        return false;
      }
      return true;
    });
    if (state.products.length < initialLen) {
      persist();
      return removed;
    }
    return null;
  },
  getCategories: (includeInactive = false) => {
    checkReload();
    const cats = state.categories || [];
    if (includeInactive) return cats;
    return cats.filter(c => c && c.status !== "INACTIVE" && c.active !== false);
  },
  getCategoriesAsync: async (includeInactive = false) => {
    await syncTaxonomyFromMongo();
    return module.exports.getCategories(includeInactive);
  },
  getAllCategories: () => {
    checkReload();
    return state.categories || [];
  },
  updateCategory: (id, updates) => {
    checkReload();
    const idx = state.categories.findIndex(c => c.id === id || c.slug === id);
    if (idx !== -1) {
      const current = state.categories[idx];
      if (updates.name && typeof updates.name === "string") {
        const cleanLower = updates.name.trim().toLowerCase();
        const dup = state.categories.find(
          (c, i) => i !== idx && (c.name || "").trim().toLowerCase() === cleanLower
        );
        if (dup) {
          throw new Error(`Category "${updates.name.trim()}" already exists.`);
        }
      }
      state.categories[idx] = { ...current, ...updates };
      if (!state.catalogueHierarchy) {
        state.catalogueHierarchy = JSON.parse(JSON.stringify(initialCatalogueHierarchy));
      }
      const hierKey = current.slug || current.id;
      if (state.catalogueHierarchy[hierKey]) {
        if (updates.name) state.catalogueHierarchy[hierKey].name = updates.name.trim();
        if (updates.code) state.catalogueHierarchy[hierKey].code = String(updates.code).trim().toUpperCase();
        if (updates.status !== undefined) state.catalogueHierarchy[hierKey].status = updates.status;
      }
      persistTaxonomySync();
      if (mongoService.isConfigured()) {
        saveTaxonomyToMongoAsync();
      }
      return state.categories[idx];
    }
    return null;
  },
  getCatalogueHierarchy: () => {
    checkReload();
    if (!state.catalogueHierarchy) {
      state.catalogueHierarchy = JSON.parse(JSON.stringify(initialCatalogueHierarchy));
    }
    return state.catalogueHierarchy;
  },
  getCatalogueHierarchyAsync: async () => {
    await syncTaxonomyFromMongo();
    return module.exports.getCatalogueHierarchy();
  },
  addPrimaryCategory: ({ name, code, shortDescription }) => {
    checkReload();
    if (!name || typeof name !== "string" || !name.trim()) {
      throw new Error("Category name is required.");
    }
    const cleanName = name.trim();
    const cleanLower = cleanName.toLowerCase();
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    if (!slug) {
      throw new Error("Invalid category name.");
    }

    if (!state.catalogueHierarchy) {
      state.catalogueHierarchy = JSON.parse(JSON.stringify(initialCatalogueHierarchy));
    }

    // Duplicate check
    const existingCat = state.categories.find(
      c => c.name.toLowerCase() === cleanLower || c.slug === slug || c.id === slug
    );
    const existingHierarchy = state.catalogueHierarchy[slug] || Object.values(state.catalogueHierarchy).find(
      c => (c.name || "").toLowerCase() === cleanLower
    );

    if (existingCat || existingHierarchy) {
      throw new Error(`Primary category "${cleanName}" already exists.`);
    }

    const catCode = (code && String(code).trim().replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase()) ||
      cleanName.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase() ||
      "MED";

    const newCategory = {
      id: slug,
      slug: slug,
      name: cleanName,
      status: "ACTIVE",
      active: true,
      shortDescription: shortDescription || `${cleanName} medical equipment and clinical solutions.`,
      icon: "Package",
      featuredImage: "https://images.unsplash.com/photo-1516549655169-df83a0774514?auto=format&fit=crop&w=800&q=80",
      subcategories: []
    };

    state.categories.push(newCategory);
    state.catalogueHierarchy[slug] = {
      id: slug,
      name: cleanName,
      code: catCode,
      status: "ACTIVE",
      subcategories: []
    };

    Object.assign(initialCatalogueHierarchy, state.catalogueHierarchy);
    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.removeDeletedTaxonomyTombstone({ type: "primary", id: slug }).catch(() => {});
    }
    return { category: newCategory, hierarchyItem: state.catalogueHierarchy[slug] };
  },
  addSubcategory: ({ parentCategory, name, shortDescription, description, displayOrder, order }) => {
    checkReload();
    if (!parentCategory || typeof parentCategory !== "string" || !parentCategory.trim()) {
      throw new Error("Parent primary category is required.");
    }
    if (!name || typeof name !== "string" || !name.trim()) {
      throw new Error("Subcategory name is required.");
    }
    const cleanName = name.trim();
    const cleanLower = cleanName.toLowerCase();
    const cleanParent = parentCategory.trim().toLowerCase();

    if (!state.catalogueHierarchy) {
      state.catalogueHierarchy = JSON.parse(JSON.stringify(initialCatalogueHierarchy));
    }

    const cat = state.categories.find(
      c => c.id.toLowerCase() === cleanParent || c.slug.toLowerCase() === cleanParent || c.name.toLowerCase() === cleanParent
    );
    const hierParentKey = Object.keys(state.catalogueHierarchy).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k].name || "").toLowerCase() === cleanParent
    );
    const hierParent = hierParentKey ? state.catalogueHierarchy[hierParentKey] : null;

    if (!cat && !hierParent) {
      throw new Error(`Parent category "${parentCategory}" was not found.`);
    }

    const parentSlug = (cat && (cat.slug || cat.id)) || hierParentKey;

    const subcatsInCat = (cat && Array.isArray(cat.subcategories)) ? cat.subcategories : [];
    const subcatsInHier = (hierParent && Array.isArray(hierParent.subcategories)) ? hierParent.subcategories : [];

    const isDupCat = subcatsInCat.some(s => (s.name || "").toLowerCase() === cleanLower);
    const isDupHier = subcatsInHier.some(s => (s.name || "").toLowerCase() === cleanLower);

    if (isDupCat || isDupHier) {
      throw new Error(`Subcategory "${cleanName}" already exists under "${hierParent?.name || cat?.name || parentCategory}".`);
    }

    const subSlug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    const desc = (shortDescription || description || "").trim();
    const subOrder = typeof displayOrder === "number" ? displayOrder : (typeof order === "number" ? order : undefined);

    const newSubItem = {
      id: subSlug,
      slug: subSlug,
      name: cleanName,
      ...(desc ? { description: desc, shortDescription: desc } : {}),
      ...(subOrder !== undefined ? { order: subOrder } : {})
    };

    if (cat) {
      if (!Array.isArray(cat.subcategories)) cat.subcategories = [];
      cat.subcategories.push(newSubItem);
      if (subOrder !== undefined) {
        cat.subcategories.sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    }

    if (hierParent) {
      if (!Array.isArray(hierParent.subcategories)) hierParent.subcategories = [];
      hierParent.subcategories.push({
        id: subSlug,
        name: cleanName,
        ...(desc ? { description: desc } : {}),
        ...(subOrder !== undefined ? { order: subOrder } : {}),
        equipmentTypes: []
      });
      if (subOrder !== undefined) {
        hierParent.subcategories.sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    }

    Object.assign(initialCatalogueHierarchy, state.catalogueHierarchy);
    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.removeDeletedTaxonomyTombstone({ type: "subcategory", id: subSlug, parentCategory: parentSlug }).catch(() => {});
    }
    return { subcategory: newSubItem, parentCategory: parentSlug };
  },
  addEquipmentType: ({ parentCategory, subcategory, name, skuPrefix }) => {
    checkReload();
    if (!parentCategory || typeof parentCategory !== "string" || !parentCategory.trim()) {
      throw new Error("Primary category is required.");
    }
    if (!subcategory || typeof subcategory !== "string" || !subcategory.trim()) {
      throw new Error("Subcategory is required.");
    }
    if (!name || typeof name !== "string" || !name.trim()) {
      throw new Error("Equipment type name is required.");
    }

    const cleanName = name.trim();
    const cleanLower = cleanName.toLowerCase();
    const cleanParent = parentCategory.trim().toLowerCase();
    const cleanSub = subcategory.trim().toLowerCase();

    if (!state.catalogueHierarchy) {
      state.catalogueHierarchy = JSON.parse(JSON.stringify(initialCatalogueHierarchy));
    }

    const hierParentKey = Object.keys(state.catalogueHierarchy).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k].name || "").toLowerCase() === cleanParent
    );
    const hierParent = hierParentKey ? state.catalogueHierarchy[hierParentKey] : null;

    if (!hierParent) {
      throw new Error(`Primary category "${parentCategory}" was not found.`);
    }

    const sub = (hierParent.subcategories || []).find(
      s => s.id.toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub
    );

    if (!sub) {
      throw new Error(`Subcategory "${subcategory}" was not found under "${hierParent.name}".`);
    }

    if (!Array.isArray(sub.equipmentTypes)) {
      sub.equipmentTypes = [];
    }

    const isDup = sub.equipmentTypes.some(
      eq => (eq.name || "").toLowerCase() === cleanLower
    );
    if (isDup) {
      throw new Error(`Equipment type "${cleanName}" already exists under "${sub.name}".`);
    }

    const eqId = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    const words = cleanName.split(/[\s-]+/).filter(Boolean);
    const defaultCode = words.length >= 2
      ? words.map(w => w[0]).join("").toUpperCase().slice(0, 3)
      : cleanName.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 3) || "EQP";

    const cleanPrefix = (skuPrefix && String(skuPrefix).trim().replace(/[^a-zA-Z0-9-]/g, "").slice(0, 10).toUpperCase()) || defaultCode;

    const newEq = {
      id: eqId,
      name: cleanName,
      defaultCode,
      skuPrefix: cleanPrefix
    };

    sub.equipmentTypes.push(newEq);

    Object.assign(initialCatalogueHierarchy, state.catalogueHierarchy);
    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.removeDeletedTaxonomyTombstone({ type: "equipment", id: eqId, parentCategory: hierParentKey }).catch(() => {});
    }
    return { equipmentType: newEq, parentCategory: hierParentKey, subcategory: sub.id };
  },
  deletePrimaryCategory: (id, cascadeProducts = false) => {
    checkReload();
    const cleanId = (id || "").trim().toLowerCase();
    let cat = (state.categories || []).find(
      c => (c.id || "").toLowerCase() === cleanId || ((c.slug || "").toLowerCase() === cleanId) || (c.name || "").toLowerCase() === cleanId
    );
    let hierKey = Object.keys(state.catalogueHierarchy || {}).find(
      k => k.toLowerCase() === cleanId || ((state.catalogueHierarchy[k]?.name || "").toLowerCase() === cleanId) || ((state.catalogueHierarchy[k]?.id || "").toLowerCase() === cleanId)
    );
    let hier = hierKey ? state.catalogueHierarchy[hierKey] : null;

    const catName = (cat && cat.name) || (hier && hier.name) || id;
    const catSlug = (cat && (cat.slug || cat.id)) || hierKey || cleanId;
    const catIdentList = Array.from(new Set([
      cleanId,
      (cat?.id || "").toLowerCase(),
      (cat?.slug || "").toLowerCase(),
      (cat?.name || "").toLowerCase(),
      (hierKey || "").toLowerCase(),
      (hier?.id || "").toLowerCase(),
      (hier?.slug || "").toLowerCase(),
      (hier?.name || "").toLowerCase()
    ])).filter(Boolean);

    // Collect child subcategories to detach from products
    const subcats = [];
    if (cat && Array.isArray(cat.subcategories)) subcats.push(...cat.subcategories);
    if (hier && Array.isArray(hier.subcategories)) subcats.push(...hier.subcategories);
    const subcatSlugs = subcats.flatMap(s => [s.id, s.slug, s.name].filter(Boolean).map(x => x.toLowerCase()));

    // Safe product detachment in store.products (NEVER delete products!)
    let detachedCount = 0;
    (state.products || []).forEach(p => {
      const pCat = (p.category || "").toLowerCase();
      const pSub = (p.subcategory || "").toLowerCase();
      const isMatch = catIdentList.includes(pCat) || (pSub && subcatSlugs.includes(pSub));
      if (isMatch) {
        if (catIdentList.includes(pCat)) p.category = "";
        if (pSub && subcatSlugs.includes(pSub)) {
          p.subcategory = "";
          p.equipmentType = "";
        }
        if (Array.isArray(p.subcategories)) {
          p.subcategories = p.subcategories.filter(s => {
            const sl = String(s).toLowerCase();
            return !catIdentList.includes(sl) && !subcatSlugs.includes(sl);
          });
        }
        p.updatedAt = new Date().toISOString();
        detachedCount++;
      }
    });

    // Safe deletion from state.categories (filter by id, slug, and name)
    if (Array.isArray(state.categories)) {
      state.categories = state.categories.filter(c => {
        const cid = (c.id || "").toLowerCase();
        const cslug = (c.slug || "").toLowerCase();
        const cname = (c.name || "").toLowerCase();
        return !catIdentList.includes(cid) && !catIdentList.includes(cslug) && !catIdentList.includes(cname);
      });
    }

    // Safe deletion from state.catalogueHierarchy
    if (state.catalogueHierarchy && typeof state.catalogueHierarchy === "object") {
      Object.keys(state.catalogueHierarchy).forEach(k => {
        if (catIdentList.includes(k.toLowerCase()) || catIdentList.includes((state.catalogueHierarchy[k]?.name || "").toLowerCase()) || catIdentList.includes((state.catalogueHierarchy[k]?.id || "").toLowerCase())) {
          delete state.catalogueHierarchy[k];
        }
      });
    }
    if (initialCatalogueHierarchy && typeof initialCatalogueHierarchy === "object") {
      Object.keys(initialCatalogueHierarchy).forEach(k => {
        if (catIdentList.includes(k.toLowerCase()) || catIdentList.includes((initialCatalogueHierarchy[k]?.name || "").toLowerCase()) || catIdentList.includes((initialCatalogueHierarchy[k]?.id || "").toLowerCase())) {
          delete initialCatalogueHierarchy[k];
        }
      });
    }

    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.recordDeletedTaxonomy({ type: "primary", id: cleanId, name: catName, slug: catSlug, aliases: catIdentList }).catch(() => {});
      mongoService.detachProductsFromTaxonomy("primary", cleanId, { aliases: catIdentList }).catch(() => {});
    }
    return {
      success: true,
      message: `Primary category "${catName}" deleted successfully. ${detachedCount} product(s) safely detached.`,
      detachedCount
    };
  },
  deleteSubcategory: (parentCategory, subId, cascadeProducts = false) => {
    checkReload();
    const cleanParent = (parentCategory || "").trim().toLowerCase();
    const cleanSub = (subId || "").trim().toLowerCase();

    let hierKey = cleanParent ? Object.keys(state.catalogueHierarchy || {}).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.name || "").toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.id || "").toLowerCase() === cleanParent
    ) : null;
    let hier = hierKey ? state.catalogueHierarchy[hierKey] : null;
    let cat = cleanParent ? state.categories.find(c => c.id.toLowerCase() === cleanParent || (c.slug && c.slug.toLowerCase() === cleanParent) || c.name.toLowerCase() === cleanParent) : null;

    let subHier = hier && Array.isArray(hier.subcategories)
      ? hier.subcategories.find(s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub)
      : null;
    let subCat = cat && Array.isArray(cat.subcategories)
      ? cat.subcategories.find(s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub)
      : null;

    // Fallback: If not found under specified parent, scan ALL categories in hierarchy and categories array
    if (!subHier || !subCat) {
      for (const [k, h] of Object.entries(state.catalogueHierarchy || {})) {
        if (Array.isArray(h.subcategories)) {
          const match = h.subcategories.find(s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub);
          if (match) {
            if (!hier) {
              hierKey = k;
              hier = h;
            }
            if (!subHier) subHier = match;
            break;
          }
        }
      }
      for (const c of (state.categories || [])) {
        if (Array.isArray(c.subcategories)) {
          const match = c.subcategories.find(s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub);
          if (match) {
            if (!cat) cat = c;
            if (!subCat) subCat = match;
            break;
          }
        }
      }
    }

    const subName = subHier?.name || subCat?.name || subId;
    const subSlug = subHier?.slug || subCat?.slug || cleanSub;
    const subIdentList = Array.from(new Set([
      cleanSub,
      (subHier?.id || "").toLowerCase(),
      (subHier?.slug || "").toLowerCase(),
      (subHier?.name || "").toLowerCase(),
      (subCat?.id || "").toLowerCase(),
      (subCat?.slug || "").toLowerCase(),
      (subCat?.name || "").toLowerCase()
    ])).filter(Boolean);

    // Collect child equipment types under this subcategory
    const eqTypes = subHier && Array.isArray(subHier.equipmentTypes) ? subHier.equipmentTypes : [];
    const eqIdentList = eqTypes.flatMap(e => [e.id, (e.id || "").toLowerCase(), (e.slug || "").toLowerCase(), (e.name || "").toLowerCase(), (e.code || "").toLowerCase()].filter(Boolean));

    // Safe product detachment in store.products (NEVER delete products!)
    let detachedCount = 0;
    (state.products || []).forEach(p => {
      const pSub = (p.subcategory || "").toLowerCase();
      const pEq = (p.equipmentType || "").toLowerCase();
      const isSubMatch = subIdentList.includes(pSub) ||
        (Array.isArray(p.subcategories) && p.subcategories.some(s => subIdentList.includes((s || "").toLowerCase())));
      const isEqMatch = pEq && eqIdentList.includes(pEq);

      if (isSubMatch || isEqMatch) {
        if (isSubMatch) p.subcategory = "";
        if (isEqMatch) p.equipmentType = "";
        if (Array.isArray(p.subcategories)) {
          p.subcategories = p.subcategories.filter(s => !subIdentList.includes((s || "").toLowerCase()));
        }
        p.updatedAt = new Date().toISOString();
        detachedCount++;
      }
    });

    // Helper matcher function for subcategory record deletion
    const isSubcategoryRecordMatch = (s) => {
      if (!s) return false;
      const sid = (s.id || "").toLowerCase();
      const sslug = (s.slug || "").toLowerCase();
      const sname = (s.name || "").toLowerCase();
      return subIdentList.includes(sid) || subIdentList.includes(sslug) || subIdentList.includes(sname);
    };

    // Safe taxonomy deletion: clean targeted parent
    if (hier && Array.isArray(hier.subcategories)) {
      hier.subcategories = hier.subcategories.filter(s => !isSubcategoryRecordMatch(s));
      if (initialCatalogueHierarchy[hierKey]?.subcategories) {
        initialCatalogueHierarchy[hierKey].subcategories = hier.subcategories;
      }
    }
    if (cat && Array.isArray(cat.subcategories)) {
      cat.subcategories = cat.subcategories.filter(s => !isSubcategoryRecordMatch(s));
    }

    // Comprehensive scan: clean across ALL categories in hierarchy and categories to purge duplicate/orphaned records
    if (state.catalogueHierarchy && typeof state.catalogueHierarchy === "object") {
      for (const [k, h] of Object.entries(state.catalogueHierarchy)) {
        if (Array.isArray(h.subcategories)) {
          h.subcategories = h.subcategories.filter(s => !isSubcategoryRecordMatch(s));
        }
      }
    }
    if (initialCatalogueHierarchy && typeof initialCatalogueHierarchy === "object") {
      for (const [k, h] of Object.entries(initialCatalogueHierarchy)) {
        if (Array.isArray(h.subcategories)) {
          h.subcategories = h.subcategories.filter(s => !isSubcategoryRecordMatch(s));
        }
      }
    }
    if (Array.isArray(state.categories)) {
      state.categories.forEach(c => {
        if (Array.isArray(c.subcategories)) {
          c.subcategories = c.subcategories.filter(s => !isSubcategoryRecordMatch(s));
        }
      });
    }

    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.recordDeletedTaxonomy({ type: "subcategory", id: cleanSub, name: subName, slug: subSlug, aliases: subIdentList, parentCategory: hierKey || cleanParent }).catch(() => {});
      mongoService.detachProductsFromTaxonomy("subcategory", cleanSub, { parentCategory: hierKey || cleanParent, aliases: subIdentList }).catch(() => {});
    }
    return {
      success: true,
      message: `Subcategory "${subName}" deleted successfully. ${detachedCount} product(s) safely detached.`,
      detachedCount
    };
  },
  deleteEquipmentType: (parentCategory, subcategory, eqId) => {
    checkReload();
    const cleanParent = (parentCategory || "").trim().toLowerCase();
    const cleanSub = (subcategory || "").trim().toLowerCase();
    const cleanEq = (eqId || "").trim().toLowerCase();

    let hierKey = cleanParent ? Object.keys(state.catalogueHierarchy || {}).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.name || "").toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.id || "").toLowerCase() === cleanParent
    ) : null;
    let hier = hierKey ? state.catalogueHierarchy[hierKey] : null;

    let sub = null;
    if (hier && Array.isArray(hier.subcategories)) {
      sub = hier.subcategories.find(
        s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub || (s.slug || "").toLowerCase() === cleanSub
      );
    }

    // Fallback: If parent or subcategory not matched by parameter, scan full hierarchy for this equipment type
    let foundEq = null;
    if (sub && Array.isArray(sub.equipmentTypes)) {
      foundEq = sub.equipmentTypes.find(e => (e.id || "").toLowerCase() === cleanEq || (e.name || "").toLowerCase() === cleanEq || (e.code || "").toLowerCase() === cleanEq);
    }
    if (!foundEq) {
      for (const [k, h] of Object.entries(state.catalogueHierarchy || {})) {
        if (Array.isArray(h.subcategories)) {
          for (const s of h.subcategories) {
            if (Array.isArray(s.equipmentTypes)) {
              const eq = s.equipmentTypes.find(e => (e.id || "").toLowerCase() === cleanEq || (e.name || "").toLowerCase() === cleanEq || (e.code || "").toLowerCase() === cleanEq);
              if (eq) {
                hierKey = k;
                hier = h;
                sub = s;
                foundEq = eq;
                break;
              }
            }
          }
        }
        if (foundEq) break;
      }
    }

    const eqName = foundEq?.name || eqId;
    const eqIdentList = Array.from(new Set([
      cleanEq,
      (foundEq?.id || "").toLowerCase(),
      (foundEq?.name || "").toLowerCase(),
      (foundEq?.code || "").toLowerCase()
    ])).filter(Boolean);

    // Safe product detachment in store.products
    let detachedCount = 0;
    (state.products || []).forEach(p => {
      const pEq = (p.equipmentType || "").toLowerCase();
      if (eqIdentList.includes(pEq)) {
        p.equipmentType = "";
        p.updatedAt = new Date().toISOString();
        detachedCount++;
      }
    });

    // Safe deletion: remove across all matching subcategories in hierarchy
    if (state.catalogueHierarchy && typeof state.catalogueHierarchy === "object") {
      for (const [k, h] of Object.entries(state.catalogueHierarchy)) {
        if (Array.isArray(h.subcategories)) {
          h.subcategories.forEach(s => {
            if (Array.isArray(s.equipmentTypes)) {
              s.equipmentTypes = s.equipmentTypes.filter(e => {
                const eid = (e.id || "").toLowerCase();
                const ename = (e.name || "").toLowerCase();
                const ecode = (e.code || "").toLowerCase();
                return !eqIdentList.includes(eid) && !eqIdentList.includes(ename) && !eqIdentList.includes(ecode);
              });
            }
          });
        }
      }
    }
    if (initialCatalogueHierarchy && typeof initialCatalogueHierarchy === "object") {
      for (const [k, h] of Object.entries(initialCatalogueHierarchy)) {
        if (Array.isArray(h.subcategories)) {
          h.subcategories.forEach(s => {
            if (Array.isArray(s.equipmentTypes)) {
              s.equipmentTypes = s.equipmentTypes.filter(e => {
                const eid = (e.id || "").toLowerCase();
                const ename = (e.name || "").toLowerCase();
                const ecode = (e.code || "").toLowerCase();
                return !eqIdentList.includes(eid) && !eqIdentList.includes(ename) && !eqIdentList.includes(ecode);
              });
            }
          });
        }
      }
    }

    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      saveTaxonomyToMongoAsync();
      mongoService.recordDeletedTaxonomy({ type: "equipment", id: cleanEq, name: eqName, aliases: eqIdentList, parentCategory: hierKey || cleanParent, parentSubcategory: cleanSub }).catch(() => {});
      mongoService.detachProductsFromTaxonomy("equipment", cleanEq, { parentCategory: hierKey || cleanParent, parentSubcategory: cleanSub, aliases: eqIdentList }).catch(() => {});
    }
    return {
      success: true,
      message: `Verified equipment type "${eqName}" deleted successfully. ${detachedCount} product(s) safely detached.`,
      detachedCount
    };
  },
  updateSubcategory: (parentCategory, subId, { name, description, shortDescription, displayOrder, order }) => {
    checkReload();
    const cleanParent = (parentCategory || "").trim().toLowerCase();
    const cleanSub = (subId || "").trim().toLowerCase();
    const cleanName = (name || "").trim();
    if (!cleanName) throw new Error("Subcategory name is required.");

    const cat = state.categories.find(c => c.id.toLowerCase() === cleanParent || (c.slug && c.slug.toLowerCase() === cleanParent) || c.name.toLowerCase() === cleanParent);
    const hierKey = Object.keys(state.catalogueHierarchy || {}).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.name || "").toLowerCase() === cleanParent
    );
    const hier = hierKey ? state.catalogueHierarchy[hierKey] : null;

    const desc = (shortDescription !== undefined || description !== undefined) ? (shortDescription || description || "").trim() : undefined;
    const subOrder = typeof displayOrder === "number" ? displayOrder : (typeof order === "number" ? order : undefined);

    if (hier && Array.isArray(hier.subcategories)) {
      const s = hier.subcategories.find(x => (x.id || "").toLowerCase() === cleanSub || (x.slug || "").toLowerCase() === cleanSub || (x.name || "").toLowerCase() === cleanSub);
      if (s) {
        s.name = cleanName;
        if (desc !== undefined) s.description = desc;
        if (subOrder !== undefined) s.order = subOrder;
      }
      if (subOrder !== undefined) {
        hier.subcategories.sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    }
    if (cat && Array.isArray(cat.subcategories)) {
      const s = cat.subcategories.find(x => (x.id || "").toLowerCase() === cleanSub || (x.slug || "").toLowerCase() === cleanSub || (x.name || "").toLowerCase() === cleanSub);
      if (s) {
        s.name = cleanName;
        if (desc !== undefined) {
          s.description = desc;
          s.shortDescription = desc;
        }
        if (subOrder !== undefined) s.order = subOrder;
      }
      if (subOrder !== undefined) {
        cat.subcategories.sort((a, b) => (a.order || 0) - (b.order || 0));
      }
    }

    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      mongoService.saveCatalogueHierarchyToMongo(state.catalogueHierarchy);
      mongoService.saveCategoriesToMongo(state.categories);
    }
    return { success: true, message: `Subcategory updated to "${cleanName}".` };
  },
  updateEquipmentType: (parentCategory, subcategory, eqId, { name, code }) => {
    checkReload();
    const cleanParent = (parentCategory || "").trim().toLowerCase();
    const cleanSub = (subcategory || "").trim().toLowerCase();
    const cleanEq = (eqId || "").trim().toLowerCase();
    const cleanName = (name || "").trim();
    if (!cleanName) throw new Error("Equipment type name is required.");

    const hierKey = Object.keys(state.catalogueHierarchy || {}).find(
      k => k.toLowerCase() === cleanParent || (state.catalogueHierarchy[k]?.name || "").toLowerCase() === cleanParent
    );
    const hier = hierKey ? state.catalogueHierarchy[hierKey] : null;
    if (!hier) throw new Error("Parent category not found.");

    const sub = (hier.subcategories || []).find(
      s => (s.id || "").toLowerCase() === cleanSub || (s.name || "").toLowerCase() === cleanSub
    );
    if (!sub) throw new Error("Subcategory not found.");

    const eq = (sub.equipmentTypes || []).find(
      e => (e.id || "").toLowerCase() === cleanEq || (e.name || "").toLowerCase() === cleanEq
    );
    if (!eq) throw new Error("Equipment type not found.");

    eq.name = cleanName;
    if (code) eq.defaultCode = String(code).trim().toUpperCase();

    persistTaxonomySync();
    if (mongoService.isConfigured()) {
      mongoService.saveCatalogueHierarchyToMongo(state.catalogueHierarchy);
    }
    return { success: true, message: `Equipment type updated to "${cleanName}".` };
  },
  getCountries: () => state.countries,
  getBlogs: () => state.blogs,
  getOrders: () => state.orders,
  getOrderById: (orderId) => {
    const clean = (orderId || "").toUpperCase().trim();
    return state.orders.find(o => 
      o.id.toUpperCase() === clean || 
      o.orderNumber.toUpperCase() === clean
    );
  },
  createOrder: (orderPayload) => {
    checkReload();

    if (!orderPayload || !Array.isArray(orderPayload.items) || orderPayload.items.length === 0) {
      throw new Error("Order must contain at least one item.");
    }

    // 1. Idempotency check: Prevent duplicate deduction if transaction was already processed
    const incomingTx = orderPayload.transactionId || (orderPayload.payment && orderPayload.payment.transactionId);
    if (incomingTx) {
      const existing = state.orders.find(o => 
        (o.transactionId && o.transactionId === incomingTx) ||
        (o.payment && o.payment.transactionId === incomingTx)
      );
      if (existing) {
        return existing;
      }
    }

    // 2. Validate inventory availability before accepting order
    for (const it of orderPayload.items) {
      const p = state.products.find(prod => prod.id === it.productId);
      if (!p) {
        throw new Error(`Product not found in catalogue: ${it.productId}`);
      }
      const qty = it.quantity || 1;
      const currentStock = p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 0);
      if (currentStock < qty) {
        throw new Error(`Insufficient inventory for "${p.title || p.productName || p.id}". Requested: ${qty}, Available: ${currentStock}`);
      }
    }

    const orderNumber = "MC-" + Math.floor(10000 + Math.random() * 90000);
    const targetCurrency = orderPayload.currency || "INR";
    const exchangeRateUsed = currencyService.getRateForCurrency(targetCurrency);
    const now = new Date().toISOString();
    const resolvedTxId = incomingTx || ("TXN_" + Math.random().toString(36).substring(2, 12).toUpperCase());

    const newOrder = {
      id: orderNumber,
      orderNumber,
      transactionId: resolvedTxId,
      customer: orderPayload.customer,
      shippingAddress: orderPayload.shippingAddress,
      billingAddress: orderPayload.billingAddress || orderPayload.shippingAddress,
      deliveryInstructions: orderPayload.deliveryInstructions || "",
      items: orderPayload.items.map(item => {
        const prod = state.products.find(p => p.id === item.productId) || {};
        const baseINR = item.basePriceINR || item.basePriceUSD || prod.basePrice || 1000;
        return {
          productId: item.productId,
          title: item.title || prod.title,
          sku: item.sku || prod.sku,
          quantity: item.quantity || 1,
          originalINRPrice: baseINR,
          basePriceINR: baseINR,
          convertedUnitPrice: currencyService.convertPrice(baseINR, targetCurrency),
          currency: targetCurrency,
          image: item.image || (prod.images && prod.images[0]) || ""
        };
      }),
      pricing: {
        originalINRPrice: orderPayload.baseSubtotalINR || orderPayload.baseSubtotalUSD || 0,
        subtotal: orderPayload.subtotal || 0,
        discount: orderPayload.discount || 0,
        shipping: orderPayload.shipping || 0,
        tax: orderPayload.tax || 0,
        grandTotal: orderPayload.grandTotal || 0,
        finalOrderAmount: orderPayload.grandTotal || 0,
        currency: targetCurrency,
        selectedCurrency: targetCurrency,
        exchangeRateUsed,
        rateTimestamp: now,
        couponApplied: orderPayload.couponApplied || null
      },
      shippingMethod: orderPayload.shippingMethod || {
        id: "dhl-air-express",
        name: "DHL Express Medical Air Cargo",
        carrier: "DHL Express",
        estimatedDays: "3–6 Business Days",
        trackingNumber: "DHL-" + Math.floor(100000000 + Math.random() * 900000000),
        trackingUrl: "https://www.dhl.com/en/express/tracking.html"
      },
      payment: {
        method: orderPayload.paymentMethod || "International Credit Card",
        transactionId: resolvedTxId,
        status: "PAID",
        paidAt: now
      },
      fulfillmentStatus: "CONFIRMED",
      status: "PROCESSING",
      stockRestored: false,
      createdAt: now,
      trackingTimeline: [
        { stage: "ORDER_PLACED", title: "Order Placed", timestamp: now, completed: true, details: "Order validated and registered in central medical database." },
        { stage: "PAYMENT_CONFIRMED", title: "Payment Confirmed", timestamp: now, completed: true, details: "Verified payment via International Secure Gateway." },
        { stage: "PROCESSING", title: "Calibration & Processing", timestamp: null, completed: false, details: "Equipment pending biomedical bench inspection." },
        { stage: "QC_INSPECTED", title: "9-Stage Quality Passed", timestamp: null, completed: false, details: "Burn-in testing and electrical leakage audit." },
        { stage: "PACKED", title: "Export Crate Packed", timestamp: null, completed: false, details: "High-density foam protective crating." },
        { stage: "SHIPPED", title: "Shipped / In Transit", timestamp: null, completed: false, details: "AWB will be assigned upon carrier dispatch." },
        { stage: "DELIVERED", title: "Delivered", timestamp: null, completed: false, details: "Final receipt sign-off." }
      ]
    };

    // 3. Atomically deduct inventory by purchased quantity
    newOrder.items.forEach(it => {
      const p = state.products.find(prod => prod.id === it.productId);
      if (p) {
        const qty = it.quantity || 1;
        const currentStock = p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 0);
        p.stock = Math.max(0, currentStock - qty);
        p.stockQuantity = p.stock;
        p.stockStatus = p.stock <= 0 ? "OUT_OF_STOCK" : (p.stock <= (p.lowStockThreshold || 3) ? "LOW_STOCK" : "IN_STOCK");
        p.updatedAt = new Date().toISOString();
      }
    });

    state.orders.unshift(newOrder);
    persist();
    return newOrder;
  },
  updateOrderStatus: (orderId, status, stageToComplete = null) => {
    checkReload();
    const order = state.orders.find(o => o.id === orderId);
    if (!order) return null;
    const oldStatus = order.status;
    order.status = status;
    if (stageToComplete && order.trackingTimeline) {
      const st = order.trackingTimeline.find(t => t.stage === stageToComplete);
      if (st) {
        st.completed = true;
        st.timestamp = new Date().toISOString();
      }
    }

    // 4. Restore inventory when order is cancelled or refunded (idempotent)
    if (!order.stockRestored && (status === "CANCELLED" || status === "REFUNDED") && oldStatus !== "CANCELLED" && oldStatus !== "REFUNDED") {
      (order.items || []).forEach(it => {
        const p = state.products.find(prod => prod.id === it.productId);
        if (p) {
          const qty = it.quantity || 1;
          const currentStock = p.stock !== undefined ? p.stock : (p.stockQuantity || 0);
          p.stock = currentStock + qty;
          p.stockQuantity = p.stock;
          p.stockStatus = p.stock <= 0 ? "OUT_OF_STOCK" : (p.stock <= (p.lowStockThreshold || 3) ? "LOW_STOCK" : "IN_STOCK");
          p.updatedAt = new Date().toISOString();
        }
      });
      order.stockRestored = true;
    }

    persist();
    return order;
  },
  getQuotes: () => state.quotes,
  createQuote: (quoteData) => {
    const quoteNumber = "RFQ-2026-" + Math.floor(1000 + Math.random() * 9000);
    const newQuote = {
      id: quoteNumber,
      quoteNumber,
      ...quoteData,
      status: "NEW",
      createdAt: new Date().toISOString()
    };
    state.quotes.unshift(newQuote);
    persist();
    return newQuote;
  },
  updateQuoteStatus: (id, status, quotedAmountUSD = null, adminNotes = "") => {
    const q = state.quotes.find(item => item.id === id);
    if (!q) return null;
    q.status = status;
    if (quotedAmountUSD !== null) q.quotedAmountUSD = Number(quotedAmountUSD);
    if (adminNotes) q.adminNotes = adminNotes;
    persist();
    return q;
  },
  getCoupons: () => state.coupons,
  validateCoupon: (code, subtotalUSD) => {
    if (!code) return { valid: false, message: "No coupon provided" };
    const c = state.coupons.find(coup => coup.code.toUpperCase() === code.trim().toUpperCase());
    if (!c) return { valid: false, message: "Invalid promo code" };
    if (subtotalUSD < c.minOrderUSD) {
      return { 
        valid: false, 
        message: `Minimum order of $${c.minOrderUSD} required for code ${c.code}` 
      };
    }
    let discountUSD = 0;
    if (c.discountPercent) {
      discountUSD = (subtotalUSD * c.discountPercent) / 100;
      if (c.maxDiscountUSD && discountUSD > c.maxDiscountUSD) {
        discountUSD = c.maxDiscountUSD;
      }
    } else if (c.discountAmountUSD) {
      discountUSD = c.discountAmountUSD;
    }
    return {
      valid: true,
      code: c.code,
      discountUSD,
      description: c.description
    };
  },
  getReviews: () => {
    // Deprecated: Reviews are persisted exclusively in Cloud Firestore (drmedex project).
    // All queries must use firestoreService.getApprovedReviews or firestoreService.getAdminReviews.
    return [];
  },
  addReview: () => {
    // Deprecated: Reviews are persisted exclusively in Cloud Firestore (drmedex project).
    // All submissions must use firestoreService.createReview.
    throw new Error("Local review creation deprecated: Reviews must be saved to Cloud Firestore via firestoreService.createReview");
  },
  persist: () => persist(),
  getPolicies: () => state.policies,
  updatePolicies: (updates) => {
    state.policies = { ...state.policies, ...updates };
    persist();
    return state.policies;
  },
  getAdminMetrics: () => {
    const totalOrders = state.orders.length;
    const totalRevenueUSD = state.orders.reduce((sum, o) => sum + (o.pricing.baseSubtotalUSD || 0), 0);
    const pendingQuotes = state.quotes.filter(q => q.status === "NEW" || q.status === "REVIEWING").length;
    const lowStockItems = state.products.filter(p => p.stock < 10).length;
    const activeProducts = state.products.length;

    return {
      totalRevenueUSD,
      totalOrders,
      pendingQuotes,
      lowStockItems,
      activeProducts,
      conversionRate: "3.42%",
      recentOrders: state.orders.slice(0, 5),
      recentQuotes: state.quotes.slice(0, 5)
    };
  }
};
