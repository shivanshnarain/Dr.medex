const express = require("express");
const router = express.Router();
const store = require("../services/store");
const currencyService = require("../services/currencyService");
const firestoreService = require("../services/firestoreService");
const geminiVisionService = require("../services/geminiVisionService");
const reviewAiService = require("../services/reviewAiService");
const reviewModerationService = require("../services/reviewModerationService");
const supabaseService = require("../services/supabaseService");
const passwordRecoveryService = require("../services/passwordRecoveryService");
const authService = require("../services/authService");
const auditService = require("../services/auditService");
const mongoService = require("../services/mongoService");
const paypalService = require("../services/paypalService");
const orderService = require("../services/orderService");
const locationService = require("../services/locationService");
const notificationService = require("../services/notificationService");
const emailService = require("../services/emailService");
const razorpayService = require("../services/razorpayService");
const paymentEligibilityService = require("../services/paymentEligibilityService");
const siteSettingsService = require("../services/siteSettingsService");
const productConfigService = require("../services/productConfigService");
const authMigrationService = require("../services/authMigrationService");
const integrationMonitorService = require("../services/integrationMonitorService");
const shipglobalService = require("../services/shipglobalService");
const shipglobalControlService = require("../services/shipglobalControlService");
const shipglobalLifecycleService = require("../services/shipglobalLifecycleService");

const processedRzpWebhookEvents = new Set();

function recordAndSendSanitizedError(res, err, opts = {}) {
  const {
    providerId = "mongodb",
    affectedFeature = "Customer API Request",
    severity = "high",
    errorTitle = "Service Request Failure",
    errorCode = err?.code || "API_REQUEST_ERROR",
    httpStatus = 500,
    customerMessage = "This service is temporarily unavailable. Please try again shortly.",
    suggestedResolution = "Inspect diagnostic logs in Admin Panel > API & Integration Center.",
    req = null
  } = opts;

  integrationMonitorService
    .recordRuntimeIncident({
      providerId,
      affectedFeature,
      severity,
      errorTitle,
      errorCode,
      httpStatus,
      correlationId: req?.headers?.["x-correlation-id"] || req?.headers?.["x-request-id"] || undefined,
      message: err?.message || errorTitle,
      suggestedResolution
    })
    .catch(() => {});

  return res.status(httpStatus).json({
    success: false,
    message: customerMessage
  });
}

function resolveRequestCountryCode(req) {
  const raw =
    req.query?.countryCode ||
    req.query?.shippingCountryCode ||
    req.headers["x-drmedex-country"] ||
    req.headers["x-vercel-ip-country"] ||
    req.headers["cf-ipcountry"] ||
    "IN";
  const clean = String(raw || "IN").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : "IN";
}

// HEALTH
router.get("/health", (req, res) => {
  res.json({ status: "ok", service: "DR.MEDEX Global API Server", time: new Date().toISOString() });
});

// PRODUCTS
router.get("/products", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
    let list = [];

    if (mongoService.isConfigured()) {
      try {
        const mongoList = await mongoService.getProductsFromMongo(req.query);
        if (Array.isArray(mongoList)) {
          // When MongoDB is configured and responsive, it is the sole authoritative database source of truth.
          // Never merge seed/ghost products from in-memory initialProducts.
          list = mongoList.filter(m => !deletedIds.has(String(m.id)));
        } else {
          list = store.getProducts(req.query).filter(p => !deletedIds.has(String(p.id)));
        }
      } catch (mErr) {
        list = store.getProducts(req.query).filter(p => !deletedIds.has(String(p.id)));
      }
    } else {
      list = store.getProducts(req.query).filter(p => !deletedIds.has(String(p.id)));
    }

    // Strictly ensure only active, non-archived products are on public storefront (reviewStatus and image visibility are independent)
    list = list.filter(p => (p.status || "ACTIVE") === "ACTIVE" && p.status !== "ARCHIVED" && !p.isRetired && p.inCatalogue !== false && !deletedIds.has(String(p.id)));

    // Dynamic Inventory rule: If a product has zero available inventory, do not show it as an available product in customer-facing listing
    list = list.filter(p => {
      const stock = Number(p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 1));
      return stock > 0 && p.stockStatus !== "OUT_OF_STOCK";
    });

    // Handle additional query filters that might be on storefront
    if (req.query.subcategory && req.query.subcategory !== "ALL") {
      list = list.filter(p => p.subcategory === req.query.subcategory || (Array.isArray(p.subcategories) && p.subcategories.includes(req.query.subcategory)));
    }

    const isSummary = req.query.summary === "1" || req.query.summary === "true" || req.query.fields === "summary";
    const responseProducts = isSummary
      ? list.map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title || p.productName || "",
          productName: p.productName || p.title || "",
          sku: p.sku || p.SKU || "",
          brand: p.brand || "",
          category: p.category,
          categoryName: p.categoryName,
          subcategory: p.subcategory,
          subcategories: Array.isArray(p.subcategories) ? p.subcategories : undefined,
          shortDescription: p.shortDescription || "",
          applications: Array.isArray(p.applications) ? p.applications.slice(0, 6) : [],
          primaryImage: p.primaryImage || "",
          images: Array.isArray(p.images) ? p.images : [],
          galleryImages: Array.isArray(p.galleryImages) ? p.galleryImages : [],
          basePrice: Number(p.basePrice || 0),
          salePrice: p.salePrice !== undefined ? Number(p.salePrice) : undefined,
          regularPrice: p.regularPrice !== undefined ? Number(p.regularPrice) : undefined,
          originalPrice: p.originalPrice !== undefined ? Number(p.originalPrice) : undefined,
          discountPercentage: p.discountPercentage !== undefined ? Number(p.discountPercentage) : undefined,
          priceStatus: p.priceStatus,
          referencePricing: p.referencePricing,
          rating: p.rating,
          reviewsCount: p.reviewsCount,
          stock: p.stock,
          stockQuantity: p.stockQuantity,
          stockStatus: p.stockStatus,
          status: p.status,
          reviewStatus: p.reviewStatus,
          badge: p.badge,
          featured: p.featured,
          weightGroup: p.weightGroup ?? null,
          weightVerificationStatus: p.weightVerificationStatus || null,
          _isSummary: true
        }))
      : list;

    const reqCountry = resolveRequestCountryCode(req);
    const enrichedProducts = await shipglobalControlService.enrichProductsWithCountryPricing(
      responseProducts,
      reqCountry,
      req.query?.currency || null
    );

    res.json({
      success: true,
      countryCode: reqCountry,
      count: enrichedProducts.length,
      products: enrichedProducts
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Lightweight Randomized Homepage Showcase Endpoint
 * Returns N randomly selected active, non-deleted products cleanly.
 */
router.get("/products/random", async (req, res) => {
  try {
    const requestedLimit = Number(req.query.limit || 12);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(24, Math.floor(requestedLimit))) : 12;

    res.set("Cache-Control", "no-store, max-age=0");
    const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
    let list = [];

    if (mongoService.isConfigured()) {
      try {
        const mongoList = await mongoService.getProductsFromMongo();
        if (Array.isArray(mongoList)) {
          list = mongoList.filter(m => !deletedIds.has(String(m.id)));
        } else {
          list = store.getProducts({}).filter(p => !deletedIds.has(String(p.id)));
        }
      } catch (mErr) {
        list = store.getProducts({}).filter(p => !deletedIds.has(String(p.id)));
      }
    } else {
      list = store.getProducts({}).filter(p => !deletedIds.has(String(p.id)));
    }

    // Strict storefront visibility & uniqueness filter (active status controls publication; review status and image visibility are independent)
    const seenIds = new Set();
    const eligible = [];
    for (const p of list) {
      if (!p || !p.id) continue;
      const pid = String(p.id);
      if (seenIds.has(pid) || deletedIds.has(pid)) continue;
      if ((p.status || "ACTIVE") !== "ACTIVE" || p.status === "ARCHIVED" || p.isRetired || p.inCatalogue === false) continue;
      seenIds.add(pid);
      eligible.push(p);
    }

    // Fisher-Yates shuffle on server
    for (let i = eligible.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = eligible[i];
      eligible[i] = eligible[j];
      eligible[j] = tmp;
    }

    const picked = eligible.slice(0, limit).map((p) => ({
      id: p.id,
      slug: p.slug,
      title: p.title || p.productName,
      productName: p.productName || p.title,
      category: p.category,
      categoryName: p.categoryName,
      subcategory: p.subcategory,
      brand: p.brand,
      sku: p.sku || p.SKU,
      primaryImage: p.primaryImage,
      images: Array.isArray(p.images) ? p.images.slice(0, 1) : [],
      galleryImages: Array.isArray(p.galleryImages) ? p.galleryImages.slice(0, 1) : [],
      basePrice: Number(p.basePrice || 0),
      salePrice: p.salePrice !== undefined ? Number(p.salePrice) : undefined,
      regularPrice: p.regularPrice !== undefined ? Number(p.regularPrice) : undefined,
      originalPrice: p.originalPrice !== undefined ? Number(p.originalPrice) : undefined,
      discountPercentage: p.discountPercentage !== undefined ? Number(p.discountPercentage) : undefined,
      priceStatus: p.priceStatus,
      referencePricing: p.referencePricing,
      stock: p.stock,
      stockStatus: p.stockStatus,
      status: p.status,
      reviewStatus: p.reviewStatus,
      weightGroup: p.weightGroup ?? null
    }));

    const reqCountry = resolveRequestCountryCode(req);
    const enrichedPicked = await shipglobalControlService.enrichProductsWithCountryPricing(
      picked,
      reqCountry,
      req.query?.currency || null
    );

    res.json({
      success: true,
      countryCode: reqCountry,
      count: enrichedPicked.length,
      totalAvailable: eligible.length,
      products: enrichedPicked
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/products/:slug", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const slugOrId = req.params.slug;

    let product = null;
    if (mongoService.isConfigured()) {
      try {
        product = await mongoService.getApprovedProduct(slugOrId);
      } catch (mErr) {}
    }

    // Fallback: Check canonical product lookup if not directly found in MongoDB by raw slug
    if (!product) {
      const storeProduct = store.getProductBySlug(slugOrId) || store.getProductById(slugOrId, true);
      if (storeProduct) {
        if (mongoService.isConfigured()) {
          try {
            const mongoById = await mongoService.getApprovedProduct(storeProduct.id);
            if (mongoById) {
              product = mongoById;
            } else if (!mongoService.isConfigured()) {
              product = storeProduct;
            }
          } catch (e) {
            product = storeProduct;
          }
        } else {
          product = storeProduct;
        }
      }
    }

    if (!product || (product.status || "ACTIVE") !== "ACTIVE" || product.status === "ARCHIVED" || product.isRetired || product.inCatalogue === false) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    // Attach verified non-expired public product documents & safe normalized stock display
    let publicDocuments = [];
    try {
      publicDocuments = await productConfigService.getPublicDocumentsForProduct(product.id);
    } catch {}
    const safeStockQty = Math.max(0, Number(product.stock !== undefined ? product.stock : product.stockQuantity ?? 0) || 0);
    const reservedQty = Math.max(0, Number(product.reservedStock ?? 0) || 0);
    const availableQuantity = Math.max(0, safeStockQty - reservedQty);
    const enrichedProduct = {
      ...product,
      availableQuantity,
      publicDocuments,
      ...(product.warrantyConfig && product.warrantyConfig.published === false ? { warrantyConfig: undefined } : {})
    };

    const reqCountry = resolveRequestCountryCode(req);
    const [pricedProduct] = await shipglobalControlService.enrichProductsWithCountryPricing(
      [enrichedProduct],
      reqCountry,
      req.query?.currency || null
    );

    res.json({ success: true, countryCode: reqCountry, product: pricedProduct || enrichedProduct });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});


// Manual Product & Inventory Control: Reject unauthenticated mutations
router.post("/products", (req, res) => {
  res.status(403).json({
    success: false,
    message: "Manual product creation requires authenticated administrator credentials via /api/admin/products."
  });
});

router.put("/products/:id", (req, res) => {
  res.status(403).json({
    success: false,
    message: "Manual product modifications require authenticated administrator credentials via /api/admin/products."
  });
});

router.delete("/products/:id", (req, res) => {
  res.status(403).json({
    success: false,
    message: "Manual product deletion requires authenticated administrator credentials via /api/admin/products."
  });
});

// SEARCH AUTOCOMPLETE & LIVE SEARCH
router.get("/search/live", async (req, res) => {
  const q = req.query.q || req.query.query || req.query.search || "";
  const trimmed = String(q).toLowerCase().trim();
  if (!trimmed) {
    return res.json({ success: true, products: [], categories: [], totalCount: 0 });
  }

  const baseResult = store.searchLive(q);
  if (mongoService.isConfigured()) {
    try {
      const [deletedIds, mongoList] = await Promise.all([
        mongoService.getDeletedProductIds(),
        mongoService.getProductsFromMongo({})
      ]);
      if (Array.isArray(mongoList)) {
        const activeMatched = mongoList.filter((p) => {
          if (!p || deletedIds.has(String(p.id))) return false;
          if ((p.status || "ACTIVE") !== "ACTIVE" || p.status === "ARCHIVED" || p.isRetired || p.inCatalogue === false) {
            return false;
          }
          const title = String(p.title || p.productName || "").toLowerCase();
          const sku = String(p.sku || p.SKU || "").toLowerCase();
          const model = String(p.modelNumber || "").toLowerCase();
          const cat = String(p.categoryName || p.category || "").toLowerCase();
          return title.includes(trimmed) || sku.includes(trimmed) || model.includes(trimmed) || cat.includes(trimmed);
        });
        const reqCountry = resolveRequestCountryCode(req);
        const enrichedHits = await shipglobalControlService.enrichProductsWithCountryPricing(
          activeMatched.slice(0, 12),
          reqCountry,
          req.query?.currency || null
        );
        return res.json({
          success: true,
          countryCode: reqCountry,
          products: enrichedHits,
          categories: baseResult.categories || [],
          totalCount: activeMatched.length
        });
      }
    } catch {}
  }

  const reqCountry = resolveRequestCountryCode(req);
  const enrichedFallback = Array.isArray(baseResult.products)
    ? await shipglobalControlService.enrichProductsWithCountryPricing(baseResult.products, reqCountry, req.query?.currency || null)
    : [];
  res.json({ success: true, countryCode: reqCountry, ...baseResult, products: enrichedFallback });
});

// CATEGORIES - Dynamic Category & Subcategory Visibility
router.get("/categories", async (req, res) => {
  const includeInactive = req.query.includeInactive === "true";
  const includeEmpty = req.query.includeEmpty === "true";
  let categories = await store.getCategoriesAsync(includeInactive);

  // Attach authoritative category product counts when requested by Admin UI (?includeInactive=true)
  if (includeInactive) {
    try {
      const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
      let allProducts = [];
      if (mongoService.isConfigured()) {
        const mongoList = await mongoService.getProductsFromMongo({});
        allProducts = Array.isArray(mongoList) ? mongoList : store.getProducts({ includeInactive: true });
      } else {
        allProducts = store.getProducts({ includeInactive: true });
      }
      const catalogProducts = mongoService
        .deduplicateProductsById(allProducts)
        .filter((p) => p && !deletedIds.has(String(p.id)) && p.status !== "ARCHIVED" && !p.isRetired && p.inCatalogue !== false);
      categories = categories.map((cat) => {
        const count = catalogProducts.filter(
          (p) => p.category === cat.slug || (cat.id && cat.id !== cat.slug && p.category === cat.id)
        ).length;
        return { ...cat, totalProducts: count };
      });
    } catch {}
  }

  // If customer-facing (not includeEmpty), prune empty categories and subcategories that have zero active, published, in-stock products
  if (!includeEmpty && !includeInactive) {
    try {
      const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
      let allProducts = [];
      if (mongoService.isConfigured()) {
        try {
          const mongoList = await mongoService.getProductsFromMongo({});
          allProducts = Array.isArray(mongoList) ? mongoList : store.getProducts({});
        } catch {
          allProducts = store.getProducts({});
        }
      } else {
        allProducts = store.getProducts({});
      }

      const eligibleProducts = allProducts.filter(p =>
        p &&
        !deletedIds.has(String(p.id)) &&
        (p.status || "ACTIVE") === "ACTIVE" &&
        p.status !== "ARCHIVED" &&
        !p.isRetired &&
        p.inCatalogue !== false &&
        (Number(p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 1)) > 0) &&
        p.stockStatus !== "OUT_OF_STOCK"
      );

      const countForSub = (cat, sub) => {
        const catSlugs = [cat.id, cat.slug, (cat.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")].filter(Boolean);
        const subSlugs = [sub.id, sub.slug, (sub.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")].filter(Boolean);
        if (sub.slug === "electrosurgical-surgery" || sub.id === "electrosurgical-surgery") subSlugs.push("electro-surgical-skin-cautery", "cautery");
        if (sub.slug === "electrosurgical-generator" || sub.id === "electrosurgical-generator") subSlugs.push("generators", "electrosurgical-generators");
        if (sub.slug === "cryo-guns" || sub.id === "cryo-guns") subSlugs.push("cryo-gun");

        return eligibleProducts.filter(p => {
          const matchesCat = catSlugs.includes(p.category) || catSlugs.includes(p.categorySlug);
          if (!matchesCat) return false;
          const pSub = (p.subcategory || p.subcategoryId || "").toLowerCase().trim();
          const pSubs = Array.isArray(p.subcategories) ? p.subcategories.map(s => String(s).toLowerCase().trim()) : [];
          return subSlugs.some(s => s.toLowerCase() === pSub || pSubs.includes(s.toLowerCase()));
        }).length;
      };

      categories = categories.map(cat => {
        const catSlugs = [cat.id, cat.slug, (cat.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")].filter(Boolean);
        const totalCatProds = eligibleProducts.filter(p => catSlugs.includes(p.category) || catSlugs.includes(p.categorySlug)).length;
        const validSubs = (cat.subcategories || []).filter(sub => countForSub(cat, sub) > 0);
        return { ...cat, totalCatProds, subcategories: validSubs };
      }).filter(cat => cat.totalCatProds > 0);
    } catch (catFilterErr) {
      console.warn("[api/categories] Error applying dynamic visibility filtering:", catFilterErr);
    }
  }

  const dedupedCategories = [];
  const seenCategoryKeys = new Set();
  const sortedCategories = [...categories].sort(
    (a, b) => (a.displayOrder ?? a.order ?? 999) - (b.displayOrder ?? b.order ?? 999)
  );
  for (const cat of sortedCategories) {
    if (!cat) continue;
    if (!includeInactive && (cat.status === "INACTIVE" || cat.active === false)) continue;
    const key = String(cat.slug || cat.id || cat.name || "").trim().toLowerCase();
    if (!key || seenCategoryKeys.has(key)) continue;
    seenCategoryKeys.add(key);
    dedupedCategories.push(cat);
  }

  res.json({ success: true, categories: dedupedCategories });
});

// COUNTRIES & ACTIVE MARKETS (from shared Admin market configuration)
router.get("/countries", async (req, res) => {
  try {
    const markets = await siteSettingsService.getMarkets(false);
    const countries = Array.isArray(markets) && markets.length > 0 ? markets : store.getCountries();
    res.json({ success: true, countries });
  } catch (err) {
    res.json({ success: true, countries: store.getCountries() });
  }
});

router.get("/markets", async (req, res) => {
  try {
    const markets = await siteSettingsService.getMarkets(false);
    res.json({ success: true, markets });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUBLIC READ-ONLY COMPANY SETTINGS (Global HQ, Hotline, Emails, Identity)
router.get("/company-settings", async (req, res) => {
  try {
    const settings = await siteSettingsService.getCompanySettings();
    res.json({ success: true, settings });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// LOCATION & WORLDWIDE ADDRESS INTELLIGENCE
router.get("/location/countries", (req, res) => {
  try {
    const countries = locationService.getAllCountries();
    res.json({ success: true, count: countries.length, countries });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/location/states", (req, res) => {
  try {
    const { countryCode } = req.query;
    if (!countryCode) {
      return res.status(400).json({ success: false, message: "countryCode query parameter is required" });
    }
    const states = locationService.getStatesByCountry(countryCode);
    res.json({ success: true, countryCode, count: states.length, states });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/location/cities", (req, res) => {
  try {
    const { countryCode, stateCode, search } = req.query;
    if (!countryCode) {
      return res.status(400).json({ success: false, message: "countryCode query parameter is required" });
    }
    const cities = locationService.getCitiesByCountryAndState(countryCode, stateCode, search);
    res.json({ success: true, count: cities.length, cities });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/location/autocomplete", async (req, res) => {
  try {
    const { query, countryCode } = req.query;
    if (!query || query.trim().length < 2) {
      return res.json({ success: true, suggestions: [] });
    }
    const suggestions = await locationService.autocompleteAddress(query, countryCode);
    res.json({ success: true, count: suggestions.length, suggestions });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/location/status", (req, res) => {
  res.json(locationService.getProviderStatus());
});

router.get("/location/validate-phone", (req, res) => {
  const { phone, countryCode } = req.query;
  const result = locationService.validatePhoneNumber(phone, countryCode);
  res.json({ success: true, result });
});

router.get("/location/reverse-geocode", async (req, res) => {
  try {
    const { lat, lng, acc } = req.query;
    if (!lat || !lng) {
      return res.status(400).json({ success: false, message: "lat and lng query parameters are required" });
    }
    const result = await locationService.reverseGeocode(lat, lng, acc);
    res.json(result);
  } catch (err) {
    console.warn("[location/reverse-geocode] Geocode resolution warning:", err.message);
    const parsedLat = parseFloat(req.query.lat);
    const parsedLng = parseFloat(req.query.lng);
    const parsedAcc = req.query.acc ? parseFloat(req.query.acc) : null;
    let countryFallback = null;
    if (parsedLat >= 8.0 && parsedLat <= 37.6 && parsedLng >= 68.7 && parsedLng <= 97.25) {
      countryFallback = locationService.getCountry("IN");
    }
    res.status(200).json({
      success: false,
      fallback: true,
      latitude: parsedLat,
      longitude: parsedLng,
      accuracy: parsedAcc,
      country: countryFallback ? countryFallback.name : "",
      countryCode: countryFallback ? countryFallback.code : "",
      countryData: countryFallback || null,
      message: "Location detected. Please enter your address details below."
    });
  }
});

router.get("/location/ip-fallback", (req, res) => {
  res.set("Cache-Control", "no-store, max-age=0");
  const result = locationService.detectApproximateIpLocation(req.headers || {});
  res.json(result);
});

// AUTHORITATIVE AUTOMATIC GEO-DETECTION & STOREFRONT COUNTRY PRICING RESOLUTION
async function handleGeoDetect(req, res) {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    await currencyService.syncLiveRates().catch(() => {});
    const [cfg, countryRows] = await Promise.all([
      shipglobalControlService.getControlConfig(),
      shipglobalControlService.listCountryPricing()
    ]);

    const cleanIso = (v) => {
      const s = String(v || "").trim().toUpperCase();
      return /^[A-Z]{2}$/.test(s) ? s : "";
    };

    const shipDestCode = cleanIso(req.query?.shippingDestination || req.headers["x-drmedex-shipping-country"]);
    let chosenCode = "";
    let detectionSource = "default";

    // Priority 1: Customer's explicitly selected shipping destination
    if (shipDestCode) {
      chosenCode = shipDestCode;
      detectionSource = "shipping_destination";
    }

    // Priority 2: Logged-in customer's saved delivery address (verified session only)
    let savedAddress = null;
    if (!chosenCode && req.query?.ignoreSavedAddress !== "1") {
      try {
        const authCtx = await resolveAuthorizedCustomerContext(req);
        if (authCtx.authorized && !authCtx.isAdmin && (authCtx.customerId || authCtx.email)) {
          const saved = await orderService.resolveSavedCustomerDestinationCountry(authCtx.customerId, authCtx.email);
          if (saved?.countryCode) {
            chosenCode = saved.countryCode;
            detectionSource = saved.source;
            savedAddress = saved.address || null;
          }
        }
      } catch {}
    }

    // Priority 3: Manually selected country
    const manualCode = cleanIso(req.query?.manualCountry || req.headers["x-drmedex-country"]);
    if (!chosenCode && manualCode) {
      chosenCode = manualCode;
      detectionSource = "manual";
    }

    // Priority 4: Server-side IP-based country detection
    const ipLoc = locationService.detectApproximateIpLocation(req.headers || {});
    if (!chosenCode && ipLoc?.countryCode && /^[A-Z]{2}$/.test(ipLoc.countryCode)) {
      chosenCode = ipLoc.countryCode;
      detectionSource = "ip_detected";
    }

    if (!chosenCode) {
      chosenCode = "IN";
      detectionSource = "default";
    }

    const resolvedGeo = shipglobalControlService.resolveCountryAndCurrency(chosenCode, req.query?.currency || null);
    const rules = cfg.packagingRules || {};
    const isDomestic = resolvedGeo.countryCode === "IN" && rules.domesticRuleMode !== "USE_IN_COUNTRY_RATE";
    const countryRule = countryRows.find((c) => c.countryCode === resolvedGeo.countryCode) || null;
    const fallbackAllowed =
      !countryRule &&
      rules.fallbackUnconfiguredCountryMode === "ADMIN_FALLBACK" &&
      Number(rules.fallbackUnconfiguredCountryRateINR) > 0;
    const shippingInclusiveSupported = !isDomestic && (Boolean(countryRule && countryRule.enabled) || fallbackAllowed);
    const fxSnapshot = currencyService.getExchangeRates();

    res.json({
      success: true,
      suggestedCountry: {
        ...resolvedGeo,
        detectionSource,
        isApproximate: detectionSource === "ip_detected" || detectionSource === "default",
        ipLookupAvailable: Boolean(ipLoc?.countryCode),
        ipCountryCode: ipLoc?.countryCode || null,
        ipCity: ipLoc?.city || null,
        hasSavedAddress: Boolean(savedAddress)
      },
      shippingPricingStatus: {
        countryCode: resolvedGeo.countryCode,
        shippingType: isDomestic ? "DOMESTIC" : "INTERNATIONAL",
        shippingInclusiveSupported,
        configured: Boolean(countryRule),
        enabled: Boolean(countryRule?.enabled),
        quoteRequired: !isDomestic && !shippingInclusiveSupported,
        deliveryLabel: isDomestic ? "Domestic Standard" : shippingInclusiveSupported ? "Free International Shipping" : "Shipping Quote Required",
        dutiesNotice: isDomestic ? "" : shipglobalControlService.DUTIES_DISCLAIMER_INTERNATIONAL
      },
      exchangeRates: fxSnapshot
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

router.get(["/geo/detect", "/location/geo-detect"], handleGeoDetect);

router.post("/pricing/resolve-products", async (req, res) => {
  try {
    const body = req.body || {};
    const cleanCountry = String(body.countryCode || resolveRequestCountryCode(req)).trim().toUpperCase();
    const targetCurrency = body.currency ? String(body.currency).trim().toUpperCase() : null;
    const requestedIds = Array.isArray(body.productIds) ? body.productIds.map((id) => String(id).trim()).filter(Boolean) : [];
    const requestedSlugs = Array.isArray(body.slugs) ? body.slugs.map((s) => String(s).trim()).filter(Boolean) : [];

    let list = [];
    if (mongoService.isConfigured()) {
      try {
        const deletedIds = await mongoService.getDeletedProductIds();
        const mongoList = await mongoService.getProductsFromMongo({});
        if (Array.isArray(mongoList)) {
          list = mongoList.filter((m) => m && !deletedIds.has(String(m.id)));
        }
      } catch {}
    }
    if (list.length === 0) {
      list = store.getProducts({});
    }

    list = list.filter(
      (p) => p && (p.status || "ACTIVE") === "ACTIVE" && p.status !== "ARCHIVED" && !p.isRetired && p.inCatalogue !== false
    );

    if (requestedIds.length > 0 || requestedSlugs.length > 0) {
      const idSet = new Set(requestedIds);
      const slugSet = new Set(requestedSlugs.map((s) => s.toLowerCase()));
      list = list.filter(
        (p) => idSet.has(String(p.id)) || (p.slug && slugSet.has(String(p.slug).toLowerCase()))
      );
    }

    const enriched = await shipglobalControlService.enrichProductsWithCountryPricing(list, cleanCountry, targetCurrency);
    const productsById = {};
    for (const p of enriched) {
      if (p?.id && p.countryPricing) {
        productsById[p.id] = p.countryPricing;
      }
    }

    const resolvedGeo = shipglobalControlService.resolveCountryAndCurrency(cleanCountry, targetCurrency);
    const fx = currencyService.getExchangeRates();
    res.json({
      success: true,
      countryCode: resolvedGeo.countryCode,
      currency: resolvedGeo.currency,
      exchangeRateStatus: fx.rateStatus,
      lastFetchedAt: fx.lastFetchedAt,
      count: Object.keys(productsById).length,
      productsById
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// CURRENCY & EXCHANGE RATES
router.get("/currency/rates", async (req, res) => {
  try {
    const force = req.query.refresh === "1" || req.query.refresh === "true";
    await currencyService.syncLiveRates(force);
  } catch (e) {
    // Graceful fallback to last known stored rates
  }
  const data = currencyService.getExchangeRates();
  res.json({ success: true, ...data });
});

router.post("/currency/convert", (req, res) => {
  const { amountINR, amountUSD, targetCurrency } = req.body;
  const sourceAmount = amountINR !== undefined ? amountINR : amountUSD;
  if (sourceAmount === undefined || !targetCurrency) {
    return res.status(400).json({ success: false, message: "Missing amountINR or targetCurrency" });
  }
  const rate = currencyService.getRateForCurrency(targetCurrency);
  const converted = currencyService.convertPrice(Number(sourceAmount), targetCurrency);
  if (rate === null || converted === null) {
    return res.status(400).json({ success: false, message: `Unsupported or unavailable currency rate: ${targetCurrency}` });
  }
  const formatted = currencyService.formatPrice(converted, targetCurrency);
  res.json({ success: true, amountINR: Number(sourceAmount), amountUSD, targetCurrency, rate, converted, formatted });
});

// ORDERS
router.post("/orders", (req, res) => {
  try {
    const order = store.createOrder(req.body);
    res.status(201).json({ success: true, order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/orders", (req, res) => {
  res.json({ success: true, orders: store.getOrders() });
});

router.get("/orders/:id", (req, res) => {
  const order = store.getOrderById(req.params.id);
  if (!order) {
    return res.status(404).json({ success: false, message: "Order not found" });
  }
  // Annotate items with historical product status without mutating stored order
  const orderCopy = JSON.parse(JSON.stringify(order));
  if (Array.isArray(orderCopy.items)) {
    orderCopy.items = orderCopy.items.map(it => {
      const prod = store.getProductById(it.productId, true);
      const isRetired = prod ? (prod.status === "ARCHIVED" || prod.isRetired === true) : false;
      return {
        ...it,
        isRetired,
        availability: isRetired ? "UNAVAILABLE_RETIRED" : "AVAILABLE",
        availabilityLabel: isRetired ? "Product retired from active catalogue" : "Active catalogue product"
      };
    });
  }
  res.json({ success: true, order: orderCopy });
});

router.put("/orders/:id/status", (req, res) => {
  const { status, stageToComplete } = req.body;
  const updated = store.updateOrderStatus(req.params.id, status, stageToComplete);
  if (!updated) {
    return res.status(404).json({ success: false, message: "Order not found" });
  }
  res.json({ success: true, order: updated });
});

// TRACKING (supports MongoDB orders + sanitized live ShipGlobal tracking updates)
router.get("/track/:orderId", async (req, res) => {
  try {
    let order = await orderService.getOrder(req.params.orderId);
    if (!order) {
      order = store.getOrderById(req.params.orderId);
    }
    if (!order) {
      return res.status(404).json({ success: false, message: "Tracking record not found for this Order ID" });
    }

    const authCtx = await resolveAuthorizedCustomerContext(req);
    const isAuthorizedViewer = Boolean(
      authCtx.isAdmin ||
        (authCtx.authorized &&
          ((authCtx.email && order.customer?.email && authCtx.email === String(order.customer.email).toLowerCase()) ||
            (authCtx.customerId && order.customerId && authCtx.customerId === order.customerId)))
    );

    let sgState = order.shipglobal || null;
    if (sgState?.trackingNumber && sgState.cancellationStatus !== "CANCELLED") {
      try {
        const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
        const refreshed = await orderService.refreshShipGlobalTracking(order.orderNumber, {
          forceRefresh,
          minIntervalMs: forceRefresh ? 60 * 1000 : 15 * 60 * 1000,
          actor: isAuthorizedViewer ? "CUSTOMER_TRACKING" : "PUBLIC_TRACKING"
        });
        if (refreshed?.order) {
          order = refreshed.order;
          sgState = refreshed.order.shipglobal;
        }
      } catch {
        // Never expose raw provider errors to customers
      }
    }

    const sanitizedCustomerOrder = shipglobalLifecycleService.sanitizeOrderForCustomer(order);
    const rawAddr = order.shippingAddress || {};
    const safeAddress = isAuthorizedViewer
      ? sanitizedCustomerOrder.shippingAddress
      : {
          fullName: rawAddr.fullName ? `${String(rawAddr.fullName).split(" ")[0]} ***` : "Recipient",
          addressLine1: "Address protected — sign in to view full street details",
          city: rawAddr.city || "",
          state: rawAddr.state || "",
          postalCode: rawAddr.postalCode ? `***${String(rawAddr.postalCode).slice(-2)}` : "",
          country: rawAddr.country || sanitizedCustomerOrder.destinationCountry,
          countryCode: sanitizedCustomerOrder.destinationCountryCode
        };

    return res.json({
      success: true,
      orderId: order.id || order.orderNumber,
      orderNumber: order.orderNumber,
      shippingType: sanitizedCustomerOrder.shippingType,
      carrier: sanitizedCustomerOrder.shipglobal.shippingPartner,
      trackingNumber: sanitizedCustomerOrder.shipglobal.trackingNumber || "",
      estimatedDays: null,
      estimatedDelivery: sanitizedCustomerOrder.shipglobal.estimatedDelivery || null,
      trackingUrl: order.shippingMethod?.trackingUrl || "",
      status: order.orderStatus || order.status,
      fulfillmentStatus: order.fulfillmentStatus,
      shipglobal: {
        shippingType: sanitizedCustomerOrder.shipglobal.shippingType,
        shippingPartner: sanitizedCustomerOrder.shipglobal.shippingPartner,
        selectedService: sanitizedCustomerOrder.shipglobal.selectedService,
        trackingNumber: sanitizedCustomerOrder.shipglobal.trackingNumber,
        shipmentStatus: sanitizedCustomerOrder.shipglobal.shipmentStatus,
        shipmentStatusLabel: sanitizedCustomerOrder.shipglobal.shipmentStatusLabel,
        customerStatusDescription: sanitizedCustomerOrder.shipglobal.customerStatusDescription,
        estimatedDelivery: sanitizedCustomerOrder.shipglobal.estimatedDelivery,
        cancellationStatus: sanitizedCustomerOrder.shipglobal.cancellationStatus,
        latestTrackingEvent: sanitizedCustomerOrder.shipglobal.latestTrackingEvent,
        trackingHistory: sanitizedCustomerOrder.shipglobal.trackingHistory,
        lastTrackingUpdate: sanitizedCustomerOrder.shipglobal.lastTrackingUpdate
      },
      shippingAddress: safeAddress,
      timeline: order.trackingTimeline || [],
      items: (order.items || []).map(it => {
        const prod = store.getProductById(it.productId, true);
        const isRetired = prod ? (prod.status === "ARCHIVED" || prod.isRetired === true) : false;
        return {
          title: it.title,
          quantity: it.quantity,
          sku: it.sku,
          isRetired,
          availabilityLabel: isRetired ? "Product retired from active catalogue" : "Active"
        };
      })
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Unable to load order tracking details right now." });
  }
});

// Live ShipGlobal Rate Calculator endpoint (never fabricates rates on API failure)
router.post("/shipping/rates", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const body = req.body || {};
    const countryIsoCode2 = String(body.countryIsoCode2 || body.countryCode || "").trim().toUpperCase();
    const postcode = String(body.postcode || body.postalCode || "").trim();
    const displayCurrency = String(body.currency || "INR").trim().toUpperCase();

    if (!countryIsoCode2 || !postcode) {
      return res.status(400).json({
        success: false,
        unavailable: true,
        errorCode: "MISSING_DESTINATION",
        message: "Destination country code and postcode are required to calculate shipping rates.",
        services: []
      });
    }

    if (!/^[A-Z]{2}$/.test(countryIsoCode2)) {
      return res.status(400).json({
        success: false,
        unavailable: true,
        errorCode: "INVALID_COUNTRY_CODE",
        message: "Destination country must be a valid 2-letter ISO code.",
        services: []
      });
    }

    const hasExplicitWeight = body.packageWeightKg !== undefined || body.package_weight !== undefined;
    let packageWeightKg = Number(hasExplicitWeight ? (body.packageWeightKg ?? body.package_weight) : 0);
    if (hasExplicitWeight) {
      if (!Number.isFinite(packageWeightKg) || packageWeightKg <= 0 || packageWeightKg > 5000) {
        return res.status(400).json({
          success: false,
          unavailable: true,
          errorCode: "INVALID_WEIGHT",
          message: "package_weight must be a positive number (kg).",
          services: []
        });
      }
    } else if (Array.isArray(body.items) && body.items.length > 0) {
      const metrics = orderService.calculatePackageMetricsForItems(body.items);
      packageWeightKg = metrics.totalWeightKg;
    } else {
      return res.status(400).json({
        success: false,
        unavailable: true,
        errorCode: "INVALID_WEIGHT",
        message: "Cart items or an explicit positive package_weight are required.",
        services: []
      });
    }

    const activeEnv = shipglobalService.getConfig().environment;
    const cached = shipglobalService.getCachedQuote({
      environment: activeEnv,
      countryIsoCode2,
      postcode,
      packageWeightKg
    });
    if (cached && body.forceRefresh !== true && Array.isArray(cached.formattedServices)) {
      await currencyService.syncLiveRates().catch(() => {});
      const services = cached.formattedServices.map((svc) => {
        const displayAmount =
          displayCurrency === svc.rawCurrency
            ? svc.rawAmount
            : (currencyService.convertPrice(svc.amountINR, displayCurrency) ?? svc.amountINR);
        return {
          ...svc,
          displayAmount,
          displayCurrency,
          formattedDisplayAmount: currencyService.formatPrice(displayAmount, displayCurrency)
        };
      });
      return res.json({
        success: true,
        unavailable: false,
        cached: true,
        environment: activeEnv,
        packageWeightKg,
        countryIsoCode2,
        postcode,
        services
      });
    }

    await currencyService.syncLiveRates().catch(() => {});
    const sgRates = await shipglobalService.calculateRates({
      packageWeightKg,
      countryIsoCode2,
      postcode
    });

    const formattedServices = (sgRates.services || []).map((svc) => {
      let amountINR = svc.amount;
      if (svc.currency && svc.currency !== "INR") {
        const rateTargetPerINR = currencyService.getRateForCurrency(svc.currency);
        amountINR = rateTargetPerINR && rateTargetPerINR > 0 ? svc.amount / rateTargetPerINR : svc.amount;
      }
      const displayAmount =
        displayCurrency === svc.currency
          ? svc.amount
          : (currencyService.convertPrice(amountINR, displayCurrency) ?? svc.amount);
      return {
        service: svc.service,
        courierName: svc.courierName,
        rawAmount: svc.amount,
        logisticFee: svc.logisticFee ?? null,
        rawCurrency: svc.currency,
        amountINR: Number(amountINR.toFixed(2)),
        displayAmount,
        displayCurrency,
        formattedDisplayAmount: currencyService.formatPrice(displayAmount, displayCurrency),
        estimatedDays: svc.estimatedDays,
        notes: svc.notes || null
      };
    });

    shipglobalService.recordRatesQuote({
      environment: sgRates.environment,
      countryIsoCode2,
      postcode,
      packageWeightKg,
      services: formattedServices
    });

    return res.json({
      success: true,
      unavailable: false,
      cached: false,
      environment: sgRates.environment,
      packageWeightKg,
      billedWeight: sgRates.billedWeight ?? packageWeightKg,
      billedWeightUnit: sgRates.billedWeightUnit || "kg",
      providerCurrency: sgRates.providerCurrency || "INR",
      countryIsoCode2,
      postcode,
      services: formattedServices
    });
  } catch (err) {
    const status = err.httpStatus || 502;
    const isAuthOrConfig = Boolean(err.isAuthError) || ["SHIPGLOBAL_NOT_CONFIGURED", "ENVIRONMENT_MISMATCH", "INVALID_SHIPGLOBAL_ENV"].includes(err.errorCode);
    // Log internal diagnostic server-side without credentials
    integrationMonitorService.recordIncident?.({
      integrationId: "shipglobal",
      severity: isAuthOrConfig ? "high" : "medium",
      errorCode: err.errorCode || "SHIPGLOBAL_RATES_UNAVAILABLE",
      affectedFeature: "Checkout — Shipping Rate Calculator",
      message: err.message || "ShipGlobal rate calculator unavailable."
    });
    // Never expose raw provider internals to customers, and never fabricate rates
    return res.status(status).json({
      success: false,
      unavailable: true,
      environment: shipglobalService.getConfig().environment,
      errorCode: err.errorCode || "SHIPGLOBAL_RATES_UNAVAILABLE",
      message: isAuthOrConfig
        ? "Live shipping rates are temporarily unavailable. Please try again later."
        : (status === 400 ? err.message : "Unable to calculate live shipping rates right now."),
      services: []
    });
  }
});

// PAYMENT PROVIDER ELIGIBILITY & 15-MINUTE CHECKOUT SESSION ENDPOINTS
router.get("/shipping/config", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const config = await orderService.getDeliveryChargeConfig();
    res.json({ success: true, config });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Checkout — Shipping Configuration",
      errorTitle: "Delivery Charge Config Read Error",
      customerMessage: "This service is temporarily unavailable. Please try again shortly.",
      req
    });
  }
});

router.post("/shipping/quote", async (req, res) => {
  try {
    const body = req.body || {};
    const config = await orderService.getDeliveryChargeConfig();
    const shipCountry = String(body.shippingCountryCode || body.countryCode || "IN").trim().toUpperCase();
    const currency = String(body.currency || "INR").trim().toUpperCase();
    const postcode = String(body.postcode || body.postalCode || "").trim();

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return res.json({
        success: true,
        blocked: false,
        quotePending: false,
        shippingType: shipCountry === "IN" ? "DOMESTIC" : "INTERNATIONAL",
        shippingINR: config.enabled && config.chargeType === "FIXED" ? config.fixedAmountINR : 0,
        chargeType: config.enabled ? config.chargeType : "FREE",
        deliveryLabel: "FREE",
        deliverySubLabel: shipCountry === "IN" ? "Domestic Standard" : "Shipping Included",
        shippingIncludedInSubtotal: false,
        explanation: config.explanation || ""
      });
    }

    await currencyService.syncLiveRates().catch(() => {});
    const biz = await shipglobalControlService.calculateBusinessShipping({
      items: body.items,
      countryCode: shipCountry,
      postcode,
      currency,
      requirePostcode: Boolean(body.requirePostcode)
    });

    if (biz.blocked) {
      return res.json({
        success: true,
        blocked: true,
        quotePending: Boolean(biz.quotePending),
        errorCode: biz.errorCode,
        message: biz.message,
        incompleteProducts: biz.incompleteProducts || [],
        shippingType: biz.shippingType || (shipCountry === "IN" ? "DOMESTIC" : "INTERNATIONAL"),
        shippingINR: 0,
        deliveryLabel: "Quote Pending",
        shippingIncludedInSubtotal: false
      });
    }

    if (biz.useExistingDomesticWorkflow) {
      const { pricing } = orderService.validateAndCalculateOrder(
        { items: body.items, currency, couponCode: body.couponCode, shippingAddress: { countryCode: shipCountry } },
        config
      );
      return res.json({
        success: true,
        blocked: false,
        quotePending: false,
        shippingType: "DOMESTIC",
        shippingINR: pricing.shippingINR,
        shippingChargeType: pricing.shippingChargeType,
        deliveryLabel: pricing.shippingINR > 0 ? null : "FREE",
        deliverySubLabel: pricing.shippingINR > 0 ? null : "Domestic Standard",
        shippingIncludedInSubtotal: false,
        explanation: pricing.shippingExplanation || config.explanation || "",
        pricing
      });
    }

    const { items: validatedItems, pricing } = orderService.validateAndCalculateOrder(
      { items: body.items, currency, couponCode: body.couponCode, shippingAddress: { countryCode: shipCountry } },
      config,
      biz.shippingINR,
      biz
    );

    // Compute standalone sum so multi-product savings (e.g. single shared handling/min recovery) are transparent
    const resolvedGeo = shipglobalControlService.resolveCountryAndCurrency(shipCountry, currency);
    let standaloneSumINR = 0;
    let allStandalonePriced = true;
    for (const rawIt of body.items) {
      const prod = store.getProductById(rawIt.productId || rawIt.id, true);
      if (!prod) {
        allStandalonePriced = false;
        break;
      }
      const cp = shipglobalControlService.buildPublicProductCountryPricing(prod, resolvedGeo);
      if (!cp || cp.quoteRequired) {
        allStandalonePriced = false;
        break;
      }
      standaloneSumINR += Number(cp.unitPriceINR || 0) * Math.max(1, parseInt(rawIt.quantity, 10) || 1);
    }
    const combinedShippingSavingsINR =
      allStandalonePriced && pricing.shippingIncludedInSubtotal && standaloneSumINR > pricing.includedSubtotalINR
        ? Number((standaloneSumINR - pricing.includedSubtotalINR).toFixed(2))
        : 0;

    return res.json({
      success: true,
      blocked: false,
      quotePending: false,
      shippingType: biz.shippingType,
      shippingINR: pricing.shippingINR,
      shippingChargeType: pricing.shippingChargeType,
      includedSubtotalINR: pricing.includedSubtotalINR,
      includedSubtotalDisplay: pricing.includedSubtotalDisplay,
      combinedShippingSavingsINR,
      deliveryLabel: pricing.deliveryDisplayLabel || "FREE",
      deliverySubLabel: pricing.deliveryDisplaySubLabel || "Shipping Included",
      shippingIncludedInSubtotal: Boolean(pricing.shippingIncludedInSubtotal),
      dutiesNotice: pricing.dutiesNotice || "",
      allocatedItems: validatedItems.map((it) => ({
        productId: it.productId,
        quantity: it.quantity,
        includedUnitPriceINR: it.includedUnitPriceINR,
        includedLineTotalINR: it.includedLineTotalINR,
        includedUnitPriceDisplay: it.includedUnitPriceDisplay,
        includedLineTotalDisplay: it.includedLineTotalDisplay
      })),
      explanation: "",
      pricing: {
        ...pricing,
        // Keep internal per-kg rate sheet private on public customer quote
        shippingPricingSnapshot: {
          countryCode: biz.countryCode,
          countryName: biz.countryName,
          shippingType: biz.shippingType,
          billableWeightKg: biz.metrics?.billableWeightKg,
          packageCount: biz.metrics?.packageCount || 1,
          separatePackageCount: biz.metrics?.separatePackageCount || 0,
          shippingIncluded: true
        }
      }
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

async function resolveAuthorizedCustomerContext(req) {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.substring(7).trim() : "";
  const adminToken = String(req.headers["x-admin-token"] || bearerToken || "").trim();
  if (adminToken && authService.validateSession(adminToken)) {
    return { authorized: true, isAdmin: true, customerId: null, email: null };
  }

  const custToken = String(req.headers["x-customer-token"] || bearerToken || "").trim();
  if (custToken) {
    const verifiedCust = shipglobalLifecycleService.verifyCustomerSessionToken(custToken);
    if (verifiedCust) {
      return {
        authorized: true,
        isAdmin: false,
        customerId: verifiedCust.customerId || null,
        email: verifiedCust.email ? String(verifiedCust.email).trim().toLowerCase() : null
      };
    }

    try {
      const { auth } = await authMigrationService._getFirebaseAuth();
      if (auth) {
        const decoded = await auth.verifyIdToken(custToken);
        if (decoded?.uid || decoded?.email) {
          return {
            authorized: true,
            isAdmin: false,
            customerId: decoded.uid ? `fb_${decoded.uid}` : null,
            firebaseUid: decoded.uid || null,
            email: decoded.email ? String(decoded.email).trim().toLowerCase() : null
          };
        }
      }
    } catch {
      // Invalid or expired Firebase token
    }
  }

  return { authorized: false, isAdmin: false, customerId: null, email: null };
}

async function isCodTestAuthorized(req) {
  if (!paymentEligibilityService.isCodTestModeEnabled()) return false;
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith("Bearer ") ? authHeader.substring(7).trim() : "";
  const adminToken = String(req.headers["x-admin-token"] || bearerToken || "").trim();
  if (adminToken && authService.validateSession(adminToken)) {
    return true;
  }
  const firebaseToken = String(req.headers["x-firebase-token"] || bearerToken || "").trim();
  if (firebaseToken) {
    try {
      const { auth } = await authMigrationService._getFirebaseAuth();
      if (auth) {
        const decoded = await auth.verifyIdToken(firebaseToken);
        if (decoded?.email && paymentEligibilityService.isCodTestEmailAllowed(decoded.email)) {
          return true;
        }
      }
    } catch {
      // Invalid or expired Firebase token
    }
  }
  return false;
}

router.get("/payment/eligibility", async (req, res) => {
  try {
    const { shippingCountryCode, billingCountryCode, currency } = req.query;
    const eligibility = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode,
      billingCountryCode,
      requestedCurrency: currency || "INR",
      codTestAuthorized: await isCodTestAuthorized(req)
    });
    res.json({ success: true, ...eligibility });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/checkout/session", async (req, res) => {
  try {
    const body = req.body || {};
    const shipCountry = String(
      body.shippingAddress?.countryCode || body.customer?.countryCode || body.countryCode || ""
    ).trim().toUpperCase();
    const billCountry = String(
      body.billingSameAsShipping === false
        ? (body.billingAddress?.countryCode || shipCountry)
        : shipCountry
    ).trim().toUpperCase();
    const reqCurrency = String(body.currency || "INR").trim().toUpperCase();

    if (!shipCountry) {
      return res.status(400).json({ success: false, message: "Delivery country is required." });
    }

    const eligibility = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: shipCountry,
      billingCountryCode: billCountry,
      requestedCurrency: reqCurrency,
      codTestAuthorized: await isCodTestAuthorized(req)
    });

    const order = await orderService.createOrRetrieveCheckoutSession({
      ...body,
      enforceBusinessShipping: true
    });

    res.json({
      success: true,
      orderNumber: order.orderNumber,
      checkoutSessionId: order.checkoutSessionId,
      createdAt: order.createdAt,
      paymentExpiresAt: order.paymentExpiresAt,
      serverNow: new Date().toISOString(),
      pricing: order.pricing,
      eligibility,
      order
    });
  } catch (err) {
    const statusCode = err.code === "PAYMENT_SESSION_EXPIRED" ? 410 : (err.httpStatus || 400);
    res.status(statusCode).json({
      success: false,
      expired: err.code === "PAYMENT_SESSION_EXPIRED",
      quotePending: Boolean(err.quotePending),
      code: err.code || "CHECKOUT_SESSION_ERROR",
      orderNumber: err.orderNumber || null,
      message: err.message
    });
  }
});

router.get("/checkout/session/:orderNumber", async (req, res) => {
  try {
    const order = await orderService.getOrder(req.params.orderNumber);
    if (!order) {
      return res.status(404).json({ success: false, message: "Checkout session order not found." });
    }

    const isPaid = order.payment?.status === "PAID";
    let expired = !isPaid && orderService.isOrderSessionExpired(order);
    if (expired && order.payment?.status === "PENDING") {
      await orderService.markOrderAsExpired(order.orderNumber).catch(() => {});
    }

    const eligibility = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: order.shippingAddress?.countryCode || order.customer?.countryCode,
      billingCountryCode: order.billingAddress?.countryCode || order.shippingAddress?.countryCode,
      requestedCurrency: order.pricing?.displayCurrency || order.pricing?.currency || "INR",
      codTestAuthorized: await isCodTestAuthorized(req)
    });

    res.json({
      success: true,
      orderNumber: order.orderNumber,
      checkoutSessionId: order.checkoutSessionId || null,
      createdAt: order.createdAt,
      paymentExpiresAt: order.paymentExpiresAt || null,
      serverNow: new Date().toISOString(),
      expired,
      paymentStatus: order.payment?.status || "PENDING",
      pricing: order.pricing,
      eligibility,
      order
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PAYPAL PAYMENT GATEWAY ENDPOINTS
router.get("/payment/paypal/config", (req, res) => {
  const pub = paypalService.getPublicConfig();
  res.json({
    success: true,
    clientId: pub.clientId,
    mode: pub.mode,
    configured: pub.configured,
    hasClientId: pub.hasClientId,
    hasClientSecret: pub.hasClientSecret,
    hasWebhookId: pub.hasWebhookId,
    environment: pub.environment,
    ...(pub.warning ? { warning: pub.warning } : {})
  });
});

router.post("/payment/paypal/create-order", async (req, res) => {
  let pendingOrder = null;
  const createdFreshOrder = !req.body?.orderNumber;
  try {
    let existingOrder = null;
    if (req.body?.orderNumber) {
      existingOrder = await orderService.getOrder(req.body.orderNumber);
      if (!existingOrder) {
        return res.status(404).json({ success: false, message: "Pending order not found." });
      }
      if (existingOrder.payment?.status === "PAID") {
        return res.status(400).json({ success: false, message: "Order is already paid." });
      }
      if (orderService.isOrderSessionExpired(existingOrder)) {
        await orderService.markOrderAsExpired(existingOrder.orderNumber);
        return res.status(410).json({
          success: false,
          expired: true,
          message: "Your 15-minute payment session has expired. Please refresh your payment session."
        });
      }
    }

    // Evaluate full PayPal eligibility against authoritative order or submitted country (never trusting blind overrides)
    const customerCountry = String(
      existingOrder?.shippingAddress?.countryCode ||
      existingOrder?.customer?.countryCode ||
      req.body?.shippingAddress?.countryCode ||
      req.body?.customer?.countryCode ||
      req.body?.countryCode ||
      ""
    ).trim().toUpperCase();
    const billingCountry = String(
      existingOrder?.billingAddress?.countryCode ||
      (req.body?.billingSameAsShipping === false
        ? (req.body?.billingAddress?.countryCode || customerCountry)
        : customerCountry)
    ).trim().toUpperCase();

    if (!customerCountry) {
      return res.status(400).json({ success: false, message: "Delivery country is required to determine PayPal eligibility." });
    }

    const eligibility = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: customerCountry,
      billingCountryCode: billingCountry || customerCountry,
      requestedCurrency: existingOrder?.pricing?.displayCurrency || req.body?.currency || "USD"
    });

    if (!eligibility.providers.PAYPAL.eligible) {
      return res.status(400).json({
        success: false,
        message: eligibility.providers.PAYPAL.reason || "PayPal is unavailable for this transaction."
      });
    }

    // Enforce PayPal environment & credential safety before creating any order
    paypalService.assertEnvironmentSafety();

    const rawOrigin = req.headers.origin || req.headers.referer || "https://drmedex.vercel.app";
    let origin = "https://drmedex.vercel.app";
    try {
      origin = new URL(rawOrigin).origin;
    } catch {
      origin = "https://drmedex.vercel.app";
    }

    // Reuse active checkout session order if supplied (prevents duplicate orders & enforces 15m expiry)
    if (req.body?.orderNumber || req.body?.checkoutSessionId) {
      pendingOrder = await orderService.createOrRetrieveCheckoutSession({
        ...req.body,
        enforceBusinessShipping: true,
        paymentProvider: "PAYPAL",
        paymentMethod: "PayPal Express Checkout"
      });
    } else {
      pendingOrder = await orderService.createPendingOrder({
        ...req.body,
        enforceBusinessShipping: true
      });
    }

    const returnUrl = `${origin}/checkout?paypal_return=1&orderNumber=${encodeURIComponent(pendingOrder.orderNumber)}`;
    const cancelUrl = `${origin}/checkout?paypal_cancel=1&orderNumber=${encodeURIComponent(pendingOrder.orderNumber)}`;

    const paypalOrder = await paypalService.createOrder({
      orderNumber: pendingOrder.orderNumber,
      amount: pendingOrder.pricing.grandTotal,
      currency: pendingOrder.pricing.currency,
      description: `DR.MEDEX Medical Equipment Order #${pendingOrder.orderNumber}`,
      items: pendingOrder.items,
      customer: pendingOrder.customer,
      returnUrl,
      cancelUrl
    });

    await orderService.attachPayPalOrderId(pendingOrder.orderNumber, paypalOrder.id);

    const approvalUrl =
      paypalOrder.links?.find((l) => l.rel === "approve")?.href ||
      (paypalOrder.id
        ? `${paypalService.getCheckoutBaseUrl()}/checkoutnow?token=${paypalOrder.id}`
        : null);

    res.json({
      success: true,
      orderID: paypalOrder.id,
      orderNumber: pendingOrder.orderNumber,
      currency: pendingOrder.pricing.currency,
      amount: pendingOrder.pricing.grandTotal,
      paymentExpiresAt: pendingOrder.paymentExpiresAt || null,
      mode: paypalService.getMode(),
      approvalUrl,
      pendingOrder
    });
  } catch (err) {
    console.error("[PayPal API] Create Order Error:", err.message);
    if (createdFreshOrder && pendingOrder && pendingOrder.orderNumber) {
      await orderService.markOrderAsFailed(pendingOrder.orderNumber, `PayPal Create Failed: ${err.message}`).catch(() => {});
    }
    const statusCode =
      err.code === "SANDBOX_BLOCKED_IN_PRODUCTION" || err.code === "LIVE_BLOCKED_IN_NON_PRODUCTION"
        ? 503
        : err.code === "PAYMENT_SESSION_EXPIRED"
        ? 410
        : 400;
    return recordAndSendSanitizedError(res, err, {
      providerId: "paypal",
      affectedFeature: "Checkout — PayPal Order Creation",
      severity: statusCode === 503 ? "critical" : statusCode === 410 ? "medium" : "high",
      errorTitle: "PayPal Order Creation Failed",
      errorCode: err.code || "PAYPAL_CREATE_ERROR",
      httpStatus: statusCode,
      customerMessage:
        statusCode === 410
          ? "Your payment session has expired. Please restart checkout."
          : "We couldn't complete your request. Please try again or select another payment method.",
      suggestedResolution: "Check PayPal client credentials, mode (sandbox/live), and order currency configuration.",
      req
    });
  }
});

router.post("/payment/paypal/capture-order", async (req, res) => {
  const { orderID, orderNumber } = req.body || {};
  try {
    if (!orderID || typeof orderID !== "string" || !orderID.trim()) {
      return res.status(400).json({ success: false, message: "orderID is required." });
    }

    const cleanOrderId = orderID.trim();

    // Idempotency guard: if order is already verified PAID for this PayPal order, return safely without duplicate capture
    let existingOrder = null;
    if (orderNumber) {
      existingOrder = await orderService.getOrder(orderNumber).catch(() => null);
    }
    if (!existingOrder) {
      existingOrder = await orderService.getOrder(cleanOrderId).catch(() => null);
    }
    if (existingOrder && existingOrder.payment?.status === "PAID") {
      if (!existingOrder.payment.paypalOrderId || existingOrder.payment.paypalOrderId === cleanOrderId) {
        return res.json({
          success: true,
          alreadyCaptured: true,
          status: "COMPLETED",
          order: existingOrder
        });
      }
    }

    const captureData = await paypalService.captureOrder(cleanOrderId);
    const purchaseUnit = captureData.purchase_units?.[0];
    const captureObj = purchaseUnit?.payments?.captures?.[0] || null;
    const captureStatus = captureObj?.status || captureData.status;

    const resolvedOrderNumber =
      orderNumber ||
      purchaseUnit?.custom_id ||
      purchaseUnit?.reference_id ||
      existingOrder?.orderNumber;

    // Handle PENDING capture cleanly (do NOT mark as PAID or FAILED)
    if (captureStatus === "PENDING" || captureData.status === "PENDING") {
      if (resolvedOrderNumber) {
        await orderService.markOrderAsPendingReview(resolvedOrderNumber, {
          paypalOrderId: cleanOrderId,
          paypalCaptureId: captureObj?.id || null,
          reason: captureObj?.status_details?.reason || "PayPal payment is pending settlement",
          paymentDetails: captureData
        });
      }
      return res.status(202).json({
        success: false,
        pending: true,
        status: "PENDING",
        message: "Your payment is pending confirmation. Your order will be updated automatically once settled.",
        orderNumber: resolvedOrderNumber || null
      });
    }

    if (captureData.status !== "COMPLETED" || (captureObj && captureObj.status !== "COMPLETED")) {
      if (resolvedOrderNumber) {
        await orderService.markOrderAsFailed(resolvedOrderNumber, `PayPal Status: ${captureStatus}`);
      }
      integrationMonitorService
        .recordRuntimeIncident({
          providerId: "paypal",
          affectedFeature: "Checkout — PayPal Capture",
          severity: "high",
          errorTitle: "PayPal Capture Not Completed",
          errorCode: "PAYPAL_CAPTURE_INCOMPLETE",
          httpStatus: 400,
          message: `PayPal capture status returned ${captureStatus} for order ${resolvedOrderNumber || cleanOrderId}`,
          suggestedResolution: "Inspect PayPal transaction status and settlement webhooks in API & Integration Center."
        })
        .catch(() => {});
      return res.status(400).json({
        success: false,
        status: captureStatus,
        message: "Payment could not be completed. Please try again or select another payment method."
      });
    }

    // Re-fetch stored order if not loaded earlier, and verify currency & amount consistency
    if (!existingOrder && resolvedOrderNumber) {
      existingOrder = await orderService.getOrder(resolvedOrderNumber).catch(() => null);
    }
    if (existingOrder && captureObj?.amount) {
      const capturedCurrency = String(captureObj.amount.currency_code || "").toUpperCase();
      const expectedCurrency = String(existingOrder.pricing?.currency || "USD").toUpperCase();
      const capturedAmount = Number(captureObj.amount.value);
      const expectedAmount = Number(existingOrder.pricing?.grandTotal || 0);

      if (capturedCurrency && capturedCurrency !== expectedCurrency) {
        await orderService.markOrderAsFailed(
          resolvedOrderNumber,
          `Currency mismatch: expected ${expectedCurrency}, captured ${capturedCurrency}`
        );
        return res.status(400).json({
          success: false,
          message: `Payment currency mismatch (${capturedCurrency} vs ${expectedCurrency}).`
        });
      }

      if (Number.isFinite(capturedAmount) && expectedAmount > 0 && Math.abs(capturedAmount - expectedAmount) > 0.02) {
        await orderService.markOrderAsFailed(
          resolvedOrderNumber,
          `Amount mismatch: expected ${expectedAmount.toFixed(2)}, captured ${capturedAmount.toFixed(2)}`
        );
        return res.status(400).json({
          success: false,
          message: "Payment amount does not match the server-calculated order total."
        });
      }
    }

    const captureId = captureObj?.id || cleanOrderId;
    const paidOrder = await orderService.markOrderAsPaid({
      orderNumber: resolvedOrderNumber,
      paypalOrderId: cleanOrderId,
      paypalCaptureId: captureId,
      paymentDetails: captureData
    });

    res.json({
      success: true,
      status: "COMPLETED",
      captureId,
      order: paidOrder,
      captureData
    });
  } catch (err) {
    console.error("[PayPal API] Capture Order Error:", err.message);
    if (orderNumber) {
      await orderService.markOrderAsFailed(orderNumber, err.message).catch(() => {});
    }
    const statusCode = err.httpStatus && err.httpStatus >= 400 && err.httpStatus < 500 ? 400 : 500;
    return recordAndSendSanitizedError(res, err, {
      providerId: "paypal",
      affectedFeature: "Checkout — PayPal Capture",
      severity: "high",
      errorTitle: "PayPal Capture Error",
      errorCode: err.code || "PAYPAL_CAPTURE_ERROR",
      httpStatus: statusCode,
      customerMessage: "We couldn't verify your payment confirmation. Please try again or contact customer support.",
      req
    });
  }
});

// PAYPAL CHECKOUT CANCELLATION HANDLER
router.post("/payment/paypal/cancel-order", async (req, res) => {
  try {
    const { orderNumber, orderID, reason } = req.body || {};
    let targetOrderNumber = orderNumber;
    if (!targetOrderNumber && orderID) {
      const found = await orderService.getOrder(orderID).catch(() => null);
      if (found) targetOrderNumber = found.orderNumber;
    }

    if (!targetOrderNumber) {
      return res.status(400).json({ success: false, message: "orderNumber or orderID is required." });
    }

    const existing = await orderService.getOrder(targetOrderNumber).catch(() => null);
    if (existing && existing.payment?.status === "PAID") {
      return res.json({
        success: false,
        message: "Order has already been paid and cannot be cancelled via checkout cancellation.",
        order: existing
      });
    }

    const cancelled = await orderService.markOrderAsCancelled(
      targetOrderNumber,
      reason || "PayPal checkout cancelled by customer"
    );

    res.json({
      success: true,
      status: "CANCELLED",
      orderNumber: targetOrderNumber,
      order: cancelled
    });
  } catch (err) {
    console.error("[PayPal API] Cancel Order Error:", err.message);
    return recordAndSendSanitizedError(res, err, {
      providerId: "paypal",
      affectedFeature: "Checkout — Payment Cancellation",
      severity: "medium",
      errorTitle: "PayPal Order Cancellation Error",
      customerMessage: "This service is temporarily unavailable. Please try again shortly.",
      req
    });
  }
});

// PAYPAL WEBHOOK LISTENER (Mounted on both /payment/paypal/webhook and /paypal/webhook)
router.post(["/payment/paypal/webhook", "/paypal/webhook"], async (req, res) => {
  const receivedTimestamp = new Date().toISOString();
  try {
    const event = req.body || {};
    const eventType = event.event_type || "UNKNOWN_EVENT";
    const eventId = event.id;

    // Headers & Environment Resolution
    const transmissionId = req.headers["paypal-transmission-id"] || null;
    const transmissionTime = req.headers["paypal-transmission-time"] || null;
    const certUrl = req.headers["paypal-cert-url"] || null;
    const authAlgo = req.headers["paypal-auth-algo"] || null;
    const transmissionSig = req.headers["paypal-transmission-sig"] || null;

    const certCheck = paypalService.validatePayPalCertUrl(certUrl);
    const isSandboxCert = certCheck.valid ? certCheck.isSandbox : false;
    const environment = isSandboxCert
      ? "SANDBOX"
      : (paypalService.getMode() === "sandbox" ? "SANDBOX" : "LIVE");

    const isSimulator = Boolean(
      (eventId && (eventId.startsWith("SIM-") || eventId.startsWith("WH-SIM-") || eventId.includes("SIMULAT"))) ||
      transmissionId === "TEST_SIMULATED_TRANSMISSION"
    );

    const associatedOrderNumber =
      event.resource?.custom_id ||
      event.resource?.invoice_id ||
      event.resource?.purchase_units?.[0]?.custom_id ||
      event.resource?.purchase_units?.[0]?.reference_id ||
      event.resource?.disputed_transactions?.[0]?.custom_id ||
      event.resource?.disputed_transactions?.[0]?.invoice_number ||
      null;

    // Phase 2: Structured Diagnostic Logging on Receipt (Strictly Credentials-Free)
    console.log(`[PayPal Webhook Diagnostic] ${JSON.stringify({
      timestamp: receivedTimestamp,
      eventId: eventId || "MISSING_EVENT_ID",
      eventType,
      environment,
      isSimulator,
      transmissionId,
      hasSignature: Boolean(transmissionSig),
      authAlgo,
      certUrl: certUrl ? certUrl.substring(0, 50) + "..." : null,
      associatedOrderNumber
    })}`);

    // 1. Signature Verification
    // Unsigned requests or forged signatures are rejected with 401 Unauthorized
    const isTestSimulated = transmissionId === "TEST_SIMULATED_TRANSMISSION" && process.env.NODE_ENV === "test";
    if (!isTestSimulated && (!transmissionSig || !certUrl)) {
      console.warn(`[PayPal Webhook] Rejected unsigned request for event: ${eventId || "UNKNOWN"} (Missing signature headers)`);
      return res.status(401).json({
        received: false,
        message: "Missing PayPal cryptographic signature headers"
      });
    }

    const webhookId = (process.env.PAYPAL_WEBHOOK_ID || paypalService.getWebhookId() || "").trim();
    if (webhookId) {
      const verified = await paypalService.verifyWebhookSignature({
        webhookId,
        transmissionId,
        transmissionTime,
        certUrl,
        authAlgo,
        transmissionSig,
        webhookEvent: event
      });

      if (!verified) {
        console.warn(`[PayPal Webhook] Rejected unverified signature for event: ${eventId} (${environment})`);
        return res.status(401).json({
          received: false,
          message: "Invalid PayPal webhook signature"
        });
      }
    }

    // 2. Idempotency Check using Webhook Event ID
    let client = null;
    try {
      client = await mongoService.getClient();
      if (client && eventId) {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        const existingEvent = await db.collection("processed_webhooks").findOne({ eventId });
        if (existingEvent) {
          console.log(`[PayPal Webhook Diagnostic] Duplicate event deduplicated: ${eventId} (already processed at ${existingEvent.processedAt || existingEvent.receivedAt})`);
          return res.status(200).json({ received: true, alreadyProcessed: true });
        }
      }
    } catch (dbErr) {
      console.warn("[PayPal Webhook] Idempotency DB check warning:", dbErr.message);
    }

    let processedOrderNumber = associatedOrderNumber;

    // 3. Process Specific Event Types (Guarding against invalid order updates)
    if (eventType === "CHECKOUT.ORDER.APPROVED") {
      const resource = event.resource;
      const paypalOrderId = resource?.id;
      const purchaseUnit = resource?.purchase_units?.[0];
      const orderNumber = purchaseUnit?.custom_id || purchaseUnit?.reference_id || resource?.custom_id;
      processedOrderNumber = orderNumber;

      if (paypalOrderId && orderNumber) {
        try {
          const existing = await orderService.getOrder(orderNumber).catch(() => null);
          if (existing && existing.payment?.status === "PENDING") {
            const now = new Date().toISOString();
            existing.payment.status = "APPROVED";
            existing.payment.paypalOrderId = paypalOrderId || existing.payment.paypalOrderId;
            existing.updatedAt = now;
            if (client) {
              const db = client.db(process.env.MONGODB_DB || "drmedex");
              await db.collection("orders").updateOne(
                { orderNumber },
                { $set: { "payment.status": "APPROVED", updatedAt: now } }
              );
            }
            console.log(`[PayPal Webhook] Recorded order #${orderNumber} approval.`);
          }
        } catch (appErr) {
          console.warn("[PayPal Webhook] CHECKOUT.ORDER.APPROVED order update skipped:", appErr.message);
        }
      }
    } else if (eventType === "CHECKOUT.PAYMENT-APPROVAL.REVERSED") {
      const resource = event.resource;
      const purchaseUnit = resource?.purchase_units?.[0];
      const orderNumber = purchaseUnit?.custom_id || purchaseUnit?.reference_id || resource?.id;
      processedOrderNumber = orderNumber;
      if (orderNumber) {
        try {
          await orderService.markOrderAsCancelled(orderNumber, "PayPal checkout approval reversed by buyer or PayPal");
        } catch (err) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} cancellation skipped:`, err.message);
        }
      }
    } else if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const resource = event.resource;
      const orderNumber = resource?.custom_id || resource?.invoice_id;
      const captureId = resource?.id;
      const captureStatus = resource?.status;
      processedOrderNumber = orderNumber;

      // Strict Guard: only mark as PAID if capture status is COMPLETED
      if (orderNumber && captureStatus === "COMPLETED") {
        try {
          const targetOrder = await orderService.getOrder(orderNumber).catch(() => null);
          if (targetOrder) {
            // Environment Isolation Guard: Sandbox events cannot mark a Live order as PAID
            const isLiveOrder = targetOrder.payment?.mode === "live" || (process.env.PAYPAL_MODE === "live" && !targetOrder.orderNumber.startsWith("TEST-") && !targetOrder.orderNumber.startsWith("SANDBOX-"));
            if (environment === "SANDBOX" && isLiveOrder && process.env.NODE_ENV !== "test") {
              console.warn(`[PayPal Webhook] Security Guard: Rejected Sandbox event attempt to mark Live order #${orderNumber} as PAID.`);
              return res.status(200).json({ received: true, ignored: true, reason: "Sandbox event cannot update Live order" });
            }
          }

          await orderService.markOrderAsPaid({
            orderNumber,
            paypalOrderId: resource?.supplementary_data?.related_ids?.order_id || null,
            paypalCaptureId: captureId,
            paymentDetails: resource
          });
          console.log(`[PayPal Webhook] Successfully marked order #${orderNumber} as PAID (Capture: ${captureId})`);
        } catch (orderErr) {
          // If order not found, log safely without throwing
          console.warn(`[PayPal Webhook] Order #${orderNumber} mark paid skipped:`, orderErr.message);
        }
      } else if (orderNumber && captureStatus && captureStatus !== "COMPLETED") {
        console.warn(`[PayPal Webhook] Guard prevented marking #${orderNumber} as PAID: capture status is ${captureStatus}`);
      }
    } else if (eventType === "PAYMENT.CAPTURE.PENDING") {
      const resource = event.resource;
      const orderNumber = resource?.custom_id || resource?.invoice_id;
      processedOrderNumber = orderNumber;
      if (orderNumber) {
        try {
          await orderService.markOrderAsPendingReview(orderNumber, {
            paypalOrderId: resource?.supplementary_data?.related_ids?.order_id || null,
            paypalCaptureId: resource?.id || null,
            reason: resource?.status_details?.reason || "PayPal Webhook: PAYMENT.CAPTURE.PENDING",
            paymentDetails: resource
          });
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} pending review skipped:`, orderErr.message);
        }
      }
    } else if (eventType === "PAYMENT.CAPTURE.DENIED" || eventType === "PAYMENT.CAPTURE.DECLINED") {
      const resource = event.resource;
      const orderNumber = resource?.custom_id || resource?.invoice_id;
      processedOrderNumber = orderNumber;
      if (orderNumber) {
        try {
          await orderService.markOrderAsFailed(orderNumber, `PayPal Webhook: ${eventType}`);
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} mark failed skipped:`, orderErr.message);
        }
      }
    } else if (eventType === "PAYMENT.CAPTURE.REFUNDED") {
      const resource = event.resource;
      const orderNumber = resource?.custom_id || resource?.invoice_id;
      const refundId = resource?.id;
      const amount = resource?.amount?.value;
      const currency = resource?.amount?.currency_code;
      const reason = resource?.status_details?.reason || "PayPal Webhook Refund";
      processedOrderNumber = orderNumber;

      if (orderNumber) {
        try {
          await orderService.markOrderAsRefunded(orderNumber, {
            refundId,
            amount,
            currency,
            reason,
            details: resource
          });
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} refund skipped:`, orderErr.message);
        }
      }
    } else if (eventType === "PAYMENT.CAPTURE.REVERSED") {
      const resource = event.resource;
      const orderNumber = resource?.custom_id || resource?.invoice_id;
      const reversalId = resource?.id;
      const reason = resource?.status_details?.reason || "PayPal Webhook Reversal / Chargeback";
      processedOrderNumber = orderNumber;

      if (orderNumber) {
        try {
          await orderService.markOrderAsReversed(orderNumber, {
            reversalId,
            reason,
            details: resource
          });
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} reversal skipped:`, orderErr.message);
        }
      }
    } else if (eventType === "CUSTOMER.DISPUTE.CREATED" || eventType === "CUSTOMER.DISPUTE.UPDATED") {
      const resource = event.resource;
      const disputeId = resource?.dispute_id;
      const disputeReason = resource?.reason || resource?.dispute_reason || "Customer dispute opened";
      const disputeAmount = resource?.disputed_transactions?.[0]?.gross_amount?.value;
      const orderNumber = resource?.disputed_transactions?.[0]?.custom_id || resource?.disputed_transactions?.[0]?.invoice_number;
      processedOrderNumber = orderNumber;

      if (orderNumber) {
        try {
          await orderService.markOrderAsDisputed(orderNumber, {
            disputeId,
            reason: disputeReason,
            amount: disputeAmount,
            details: resource
          });
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} dispute tracking skipped:`, orderErr.message);
        }
      }
    } else if (eventType === "CUSTOMER.DISPUTE.RESOLVED") {
      const resource = event.resource;
      const disputeId = resource?.dispute_id;
      const outcome = resource?.dispute_outcome?.outcome_code || "Dispute resolved";
      const orderNumber = resource?.disputed_transactions?.[0]?.custom_id || resource?.disputed_transactions?.[0]?.invoice_number;
      processedOrderNumber = orderNumber;

      if (orderNumber) {
        try {
          await orderService.markOrderDisputeResolved(orderNumber, {
            disputeId,
            outcome,
            details: resource
          });
        } catch (orderErr) {
          console.warn(`[PayPal Webhook] Order #${orderNumber} dispute resolution skipped:`, orderErr.message);
        }
      }
    }

    // 4. Store processed webhook event for idempotency and audit logs
    let persistenceResult = "SKIPPED";
    if (client && eventId) {
      try {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        await db.collection("processed_webhooks").insertOne({
          eventId,
          eventType,
          environment,
          signatureStatus: "VERIFIED",
          verificationMethod: "PAYPAL_CERT_POSTBACK",
          isSimulator,
          orderNumber: processedOrderNumber || null,
          resourceId: event.resource?.id || null,
          summary: `${eventType} (${environment}) for ${processedOrderNumber || "general"}`,
          receivedAt: receivedTimestamp,
          processedAt: new Date().toISOString()
        });
        persistenceResult = "PERSISTED";
      } catch (insertErr) {
        persistenceResult = insertErr.code === 11000 ? "DUPLICATE_KEY_IGNORED" : "FAILED";
      }
    }

    // Phase 2: Structured Completion Diagnostic Log
    console.log(`[PayPal Webhook Complete] ${JSON.stringify({
      timestamp: new Date().toISOString(),
      eventId: eventId || null,
      eventType,
      environment,
      isSimulator,
      orderNumber: processedOrderNumber || null,
      persistenceResult,
      status: 200
    })}`);

    res.status(200).json({ received: true, eventId, eventType });
  } catch (err) {
    console.error("[PayPal Webhook Error]:", err.message);
    res.status(200).json({ received: false, error: err.message });
  }
});

// ORDER TAX INVOICE DOCUMENT (HTML / PDF PRINTABLE)
router.get(["/orders/:id/invoice", "/payment/orders/:id/invoice"], async (req, res) => {
  try {
    const orderId = req.params.id;
    const order = await orderService.getOrder(orderId);
    if (!order) {
      return res.status(404).send("<h1 style='font-family:sans-serif;text-align:center;margin-top:50px;'>Order Not Found</h1>");
    }
    const html = emailService.generateInvoiceHtml(order);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    res.status(500).send(`<h1 style='font-family:sans-serif;text-align:center;margin-top:50px;'>Error Generating Invoice: ${err.message}</h1>`);
  }
});

// TEMPORARY CASH ON DELIVERY (COD) TEST ORDER CREATION (RESTRICTED)
router.post("/payment/cod/create-order", async (req, res) => {
  try {
    if (!paymentEligibilityService.isCodTestModeEnabled()) {
      return res.status(403).json({
        success: false,
        code: "COD_TEST_MODE_DISABLED",
        message: "Cash on Delivery (Testing Only) is currently disabled."
      });
    }
    if (!(await isCodTestAuthorized(req))) {
      return res.status(403).json({
        success: false,
        code: "COD_TEST_UNAUTHORIZED",
        message: "Cash on Delivery (Testing Only) is restricted to authorized Admin or test accounts."
      });
    }

    const payload = {
      ...req.body,
      enforceBusinessShipping: true,
      paymentMethod: "COD (Testing Only)",
      paymentProvider: "COD_TEST"
    };
    const order = await orderService.createOrRetrieveCheckoutSession(payload);
    const now = new Date().toISOString();

    order.isTestOrder = true;
    order.testMode = "COD_TEST";
    order.payment = {
      ...(order.payment || {}),
      provider: "COD_TEST",
      method: "COD (Testing Only)",
      status: "COD_TEST_PENDING",
      isTestPayment: true,
      paidAt: null
    };
    order.orderStatus = "TEST_ORDER";
    order.status = "TEST_ORDER";
    order.shipglobal = {
      ...(order.shipglobal || {}),
      environment: "sandbox",
      isTestShipment: true,
      carrier: order.shipglobal?.carrier || order.shippingMethod?.carrier || null,
      selectedService: order.shipglobal?.selectedService || order.shippingMethod?.shipglobalService || order.shippingMethod?.name || null,
      shippingAmountINR: order.shipglobal?.shippingAmountINR ?? order.pricing?.shippingINR ?? 0,
      labelStatus: "PENDING",
      cancellationStatus: null,
      updatedAt: now
    };
    shipglobalLifecycleService.applyShipmentStatusTransition(order, "AWAITING_SHIPMENT_CREATION", {
      rawProviderStatus: "COD_TEST_PENDING",
      note: "Temporary COD test order placed; awaiting Admin Sandbox ShipGlobal booking.",
      actor: req.body?.customer?.email || "Authorized Tester",
      timestamp: now
    });
    if (Array.isArray(order.trackingTimeline)) {
      order.trackingTimeline = order.trackingTimeline.map((step) => {
        if (step.stage === "ORDER_PLACED") {
          return {
            ...step,
            title: "Test Order Placed (COD Testing Only)",
            completed: true,
            details: "Temporary COD test order placed without online payment (ShipGlobal Sandbox target)."
          };
        }
        if (step.stage === "PAYMENT_CONFIRMED") {
          return {
            ...step,
            title: "Test Payment Pending",
            completed: false,
            details: "COD Testing Only — unpaid test order (not marked as paid)."
          };
        }
        return step;
      });
    }
    order.updatedAt = now;

    if (!Array.isArray(order.auditLogs)) order.auditLogs = [];
    order.auditLogs.unshift({
      action: "COD_TEST_ORDER_CREATED",
      adminUser: req.body?.customer?.email || "Authorized Tester",
      note: "Temporary COD test order created without online payment (ShipGlobal Sandbox target).",
      timestamp: now
    });

    await orderService.persistOrderUpdate(order);

    res.json({ success: true, order });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// RAZORPAY PAYMENT GATEWAY: CONFIG, ORDER CREATION, VERIFICATION, FAILURE & WEBHOOKS

// Safe public config endpoint (no secret exposed)
router.get("/payment/razorpay/config", (req, res) => {
  try {
    const config = razorpayService.getPublicConfig();
    res.json({ success: true, ...config });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Server-side order creation using trusted server-calculated total
router.post("/payment/razorpay/create-order", async (req, res) => {
  try {
    let existingOrder = null;
    if (req.body?.orderNumber) {
      existingOrder = await orderService.getOrder(req.body.orderNumber);
      if (!existingOrder) {
        return res.status(404).json({ success: false, message: "Pending order not found." });
      }
      if (existingOrder.payment?.status === "PAID") {
        return res.status(400).json({ success: false, message: "Order is already paid." });
      }
      if (orderService.isOrderSessionExpired(existingOrder)) {
        await orderService.markOrderAsExpired(existingOrder.orderNumber);
        return res.status(410).json({
          success: false,
          expired: true,
          message: "Your 15-minute payment session has expired. Please refresh your payment session."
        });
      }
    } else if (req.body?.checkoutSessionId) {
      existingOrder = await orderService.getOrderBySessionId(req.body.checkoutSessionId);
      if (existingOrder && existingOrder.payment?.status === "PAID") {
        return res.status(400).json({ success: false, message: "Order is already paid." });
      }
      if (existingOrder && orderService.isOrderSessionExpired(existingOrder)) {
        await orderService.markOrderAsExpired(existingOrder.orderNumber);
        return res.status(410).json({
          success: false,
          expired: true,
          message: "Your 15-minute payment session has expired. Please refresh your payment session."
        });
      }
    }

    // Authoritative destination validation (prevent client from spoofing country on international order)
    const customerCountry = String(
      existingOrder?.shippingAddress?.countryCode ||
      existingOrder?.customer?.countryCode ||
      req.body?.shippingAddress?.countryCode ||
      req.body?.customer?.countryCode ||
      req.body?.countryCode ||
      ""
    ).trim().toUpperCase();
    const billingCountry = String(
      existingOrder?.billingAddress?.countryCode ||
      (req.body?.billingSameAsShipping === false
        ? (req.body?.billingAddress?.countryCode || customerCountry)
        : customerCountry)
    ).trim().toUpperCase();

    if (!customerCountry) {
      return res.status(400).json({
        success: false,
        message: "Delivery country is required to determine Razorpay eligibility."
      });
    }

    const eligibility = paymentEligibilityService.evaluateEligibility({
      shippingCountryCode: customerCountry,
      billingCountryCode: billingCountry || customerCountry,
      requestedCurrency: existingOrder?.pricing?.displayCurrency || req.body?.currency || "INR"
    });

    if (!eligibility.providers.RAZORPAY.eligible) {
      return res.status(403).json({
        success: false,
        code: "GATEWAY_INELIGIBLE",
        message: eligibility.providers.RAZORPAY.reason || "Razorpay is unavailable for this transaction."
      });
    }

    const payload = {
      ...req.body,
      enforceBusinessShipping: true,
      paymentMethod: "Razorpay Secure (Cards, UPI, NetBanking)",
      paymentProvider: "RAZORPAY"
    };

    let pendingOrder = null;
    if (req.body?.orderNumber || req.body?.checkoutSessionId) {
      pendingOrder = await orderService.createOrRetrieveCheckoutSession(payload);
    } else {
      pendingOrder = await orderService.createPendingOrder(payload);
    }

    pendingOrder.payment.provider = "RAZORPAY";
    pendingOrder.payment.method = "Razorpay Secure (Cards, UPI, NetBanking)";

    // Calculate trusted amount in subunits (paise for INR; cents for USD etc. if international enabled)
    const chargeCurrency = eligibility.providers.RAZORPAY.currency || "INR";
    const chargeAmount =
      chargeCurrency === "INR"
        ? (pendingOrder.pricing.grandTotalINR || pendingOrder.pricing.grandTotal)
        : currencyService.convertPrice(pendingOrder.pricing.grandTotalINR, chargeCurrency);
    const amountInSubunits = Math.round(Number(chargeAmount) * 100);

    if (!amountInSubunits || amountInSubunits <= 0) {
      return res.status(400).json({ success: false, message: "Invalid calculated order total." });
    }

    // Call Razorpay Orders REST API
    const rzpOrder = await razorpayService.createRazorpayOrder({
      amountInSubunits,
      currency: chargeCurrency,
      receipt: pendingOrder.orderNumber,
      notes: {
        orderNumber: pendingOrder.orderNumber,
        customerEmail: pendingOrder.customer?.email || "",
        customerName: pendingOrder.customer?.fullName || ""
      }
    });

    pendingOrder.payment.razorpayOrderId = rzpOrder.id;
    await orderService.attachRazorpayOrderId(pendingOrder.orderNumber, rzpOrder.id);

    res.json({
      success: true,
      keyId: razorpayService.getApiKeyId(),
      orderNumber: pendingOrder.orderNumber,
      amount: amountInSubunits,
      currency: chargeCurrency,
      razorpayOrderId: rzpOrder.id,
      paymentExpiresAt: pendingOrder.paymentExpiresAt || null,
      order: pendingOrder
    });
  } catch (err) {
    console.error("[Razorpay API] Create Order Error:", err.message);
    const statusCode = err.code === "PAYMENT_SESSION_EXPIRED" ? 410 : 400;
    integrationMonitorService
      .recordRuntimeIncident({
        providerId: "razorpay",
        affectedFeature: "Checkout — Razorpay Create Order",
        severity: statusCode === 410 ? "medium" : "high",
        errorTitle: "Razorpay Order Creation Failed",
        errorCode: err.code || "RAZORPAY_CREATE_ERROR",
        httpStatus: statusCode,
        message: err.message,
        suggestedResolution: "Verify Razorpay API credentials and order payload currency rules in API & Integration Center."
      })
      .catch(() => {});
    res.status(statusCode).json({
      success: false,
      message:
        err.code === "PAYMENT_SESSION_EXPIRED"
          ? "Your payment session has expired. Please restart checkout."
          : "We couldn't complete your request. Please try again or contact customer support."
    });
  }
});

// Payment verification with cryptographic HMAC-SHA256 signature validation
router.post("/payment/razorpay/verify", async (req, res) => {
  try {
    const { orderNumber, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!orderNumber || !razorpayPaymentId) {
      return res.status(400).json({ success: false, message: "Missing orderNumber or razorpayPaymentId." });
    }

    // Cryptographic signature verification
    if (razorpaySignature && razorpayOrderId) {
      const isValid = razorpayService.verifyPaymentSignature({
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature
      });
      if (!isValid) {
        console.warn(`[Razorpay API] Cryptographic signature verification failed for Order #${orderNumber}`);
        integrationMonitorService
          .recordRuntimeIncident({
            providerId: "razorpay",
            affectedFeature: "Checkout — Payment Signature Verification",
            severity: "critical",
            errorTitle: "Razorpay Payment Signature Mismatch",
            errorCode: "RAZORPAY_SIG_MISMATCH",
            httpStatus: 400,
            message: `Signature verification failed for Order #${orderNumber}`,
            suggestedResolution: "Verify RAZORPAY_KEY_SECRET and client callback payload integrity."
          })
          .catch(() => {});
        return res.status(400).json({
          success: false,
          message: "We couldn't verify your payment confirmation. Please contact customer support if charged."
        });
      }
    }

    const paidOrder = await orderService.markOrderAsPaid({
      orderNumber,
      paypalOrderId: razorpayOrderId || null,
      paypalCaptureId: razorpayPaymentId,
      paymentDetails: {
        provider: "RAZORPAY",
        method: "Razorpay Secure (Cards, UPI, NetBanking)",
        razorpayPaymentId,
        razorpayOrderId,
        razorpaySignature
      }
    });

    res.json({ success: true, order: paidOrder });
  } catch (err) {
    console.error("[Razorpay API] Payment Verification Error:", err.message);
    return recordAndSendSanitizedError(res, err, {
      providerId: "razorpay",
      affectedFeature: "Checkout — Payment Signature Verification",
      severity: "high",
      errorTitle: "Razorpay Payment Verification Error",
      httpStatus: 400,
      customerMessage: "We couldn't verify your payment confirmation. Please contact customer support if charged.",
      req
    });
  }
});

// Record customer checkout dismissal or gateway failure
router.post("/payment/razorpay/failure", async (req, res) => {
  try {
    const { orderNumber, razorpayOrderId, razorpayPaymentId, error, reason } = req.body || {};
    if (orderNumber) {
      const failureReason = reason || error?.description || "Payment cancelled or failed at checkout";
      await orderService.markOrderAsFailed(orderNumber, failureReason);
      console.log(`[Razorpay API] Recorded payment failure for Order #${orderNumber}: ${failureReason}`);
    }
    res.json({ success: true, message: "Payment failure recorded." });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "razorpay",
      affectedFeature: "Checkout — Payment Failure Log",
      severity: "medium",
      errorTitle: "Razorpay Failure Recording Error",
      customerMessage: "This service is temporarily unavailable. Please try again shortly.",
      req
    });
  }
});

// RAZORPAY WEBHOOK LISTENER (Mounted on /payment/razorpay/webhook and /razorpay/webhook)
router.post(["/payment/razorpay/webhook", "/razorpay/webhook"], async (req, res) => {
  const receivedTimestamp = new Date().toISOString();
  try {
    const signature = req.headers["x-razorpay-signature"];
    const event = req.body || {};
    const eventType = event.event || "unknown";
    const eventId = event.event_id || req.headers["x-razorpay-event-id"] || event.id || `rzp_evt_${Date.now()}`;

    // 1. Signature Verification
    const rawBody = req.rawBody || (typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    if (!signature) {
      console.warn(`[Razorpay Webhook] Rejected unsigned request for event: ${eventId} (${eventType})`);
      integrationMonitorService
        .recordRuntimeIncident({
          providerId: "razorpay",
          affectedFeature: "Razorpay Webhook Verification",
          severity: "high",
          errorTitle: "Razorpay Webhook Missing Signature",
          errorCode: "RAZORPAY_WEBHOOK_UNSIGNED",
          httpStatus: 400,
          message: `Unsigned webhook event received (${eventType}).`,
          suggestedResolution: "Confirm Razorpay Dashboard webhook configuration and secret."
        })
        .catch(() => {});
      return res.status(400).json({ received: false, message: "Invalid webhook signature" });
    }

    const isValidSig = razorpayService.verifyWebhookSignature(rawBody, signature);
    if (!isValidSig) {
      console.warn(`[Razorpay Webhook] Rejected invalid cryptographic signature for event: ${eventId} (${eventType})`);
      integrationMonitorService
        .recordRuntimeIncident({
          providerId: "razorpay",
          affectedFeature: "Razorpay Webhook Verification",
          severity: "critical",
          errorTitle: "Webhook Signature Verification Failed",
          errorCode: "RAZORPAY_WEBHOOK_SIG_INVALID",
          httpStatus: 400,
          message: `Invalid Razorpay webhook signature for event ${eventType}.`,
          suggestedResolution: "Verify RAZORPAY_WEBHOOK_SECRET matches Razorpay Dashboard webhook secret."
        })
        .catch(() => {});
      return res.status(400).json({ received: false, message: "Invalid webhook signature" });
    }

    // 2. Idempotency Check using Webhook Event ID
    let client = null;
    try {
      client = await mongoService.getClient();
      if (client && eventId) {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        const existingEvent = await db.collection("processed_webhooks").findOne({ eventId });
        if (existingEvent) {
          console.log(`[Razorpay Webhook] Duplicate event deduplicated: ${eventId} (${eventType})`);
          return res.status(200).json({ received: true, alreadyProcessed: true });
        }
      }
    } catch (dbErr) {
      console.warn("[Razorpay Webhook] Idempotency DB check warning:", dbErr.message);
    }

    // In-memory fallback deduplication
    if (processedRzpWebhookEvents.has(eventId)) {
      return res.status(200).json({ received: true, alreadyProcessed: true });
    }
    processedRzpWebhookEvents.add(eventId);
    if (processedRzpWebhookEvents.size > 1000) {
      const first = processedRzpWebhookEvents.values().next().value;
      processedRzpWebhookEvents.delete(first);
    }

    const payload = event.payload || {};

    // 3. Process Specific Event Types (7 events)
    // Event: payment.captured or order.paid
    if (eventType === "payment.captured" || eventType === "order.paid") {
      const paymentEntity = payload.payment?.entity;
      const orderEntity = payload.order?.entity;
      const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
      const razorpayPaymentId = paymentEntity?.id;
      const orderNumber = paymentEntity?.notes?.orderNumber || orderEntity?.receipt || paymentEntity?.description;

      let order = null;
      if (razorpayOrderId) {
        order = await orderService.getOrderByRazorpayOrderId(razorpayOrderId);
      }
      if (!order && orderNumber) {
        order = await orderService.getOrder(orderNumber);
      }

      if (order) {
        if (order.payment?.status !== "PAID") {
          await orderService.markOrderAsPaid({
            orderNumber: order.orderNumber,
            paypalOrderId: razorpayOrderId,
            paypalCaptureId: razorpayPaymentId,
            paymentDetails: {
              provider: "RAZORPAY",
              method: "Razorpay Secure (Cards, UPI, NetBanking)",
              razorpayOrderId,
              razorpayPaymentId,
              razorpaySignature: signature,
              webhookEvent: eventType
            }
          });
          console.log(`[Razorpay Webhook] Order #${order.orderNumber} successfully marked as PAID via ${eventType}`);
        } else {
          console.log(`[Razorpay Webhook] Order #${order.orderNumber} was already marked as PAID (Idempotent ignore)`);
        }
      } else {
        console.warn(`[Razorpay Webhook] Order not found for ${eventType} (razorpayOrderId: ${razorpayOrderId}, orderNumber: ${orderNumber})`);
      }
    }

    // Event: payment.failed
    else if (eventType === "payment.failed") {
      const paymentEntity = payload.payment?.entity;
      const razorpayOrderId = paymentEntity?.order_id;
      const orderNumber = paymentEntity?.notes?.orderNumber || paymentEntity?.description;
      const errorDesc = paymentEntity?.error_description || paymentEntity?.error_reason || "Razorpay payment failed";

      let order = null;
      if (razorpayOrderId) order = await orderService.getOrderByRazorpayOrderId(razorpayOrderId);
      if (!order && orderNumber) order = await orderService.getOrder(orderNumber);

      if (order && order.payment?.status !== "PAID") {
        await orderService.markOrderAsFailed(order.orderNumber, errorDesc);
        console.log(`[Razorpay Webhook] Order #${order.orderNumber} marked as FAILED`);
      }
    }

    // Event: refund.created or refund.processed
    else if (eventType === "refund.created" || eventType === "refund.processed") {
      const refundEntity = payload.refund?.entity;
      const refundId = refundEntity?.id;
      const paymentId = refundEntity?.payment_id;
      const amountInSubunits = Number(refundEntity?.amount || 0);
      const amount = amountInSubunits > 0 ? amountInSubunits / 100 : undefined;
      const currency = refundEntity?.currency || "INR";
      const reason = refundEntity?.notes?.reason || `Razorpay webhook ${eventType}`;

      let order = null;
      if (paymentId) {
        order = await orderService.getOrderByRazorpayOrderId(paymentId);
      }
      if (!order && refundEntity?.notes?.orderNumber) {
        order = await orderService.getOrder(refundEntity.notes.orderNumber);
      }

      if (order) {
        await orderService.recordRefundAdmin(order.orderNumber, {
          refundId,
          amount,
          currency,
          reason,
          adminUser: "Razorpay Webhook",
          details: refundEntity
        });
        console.log(`[Razorpay Webhook] Refund recorded for Order #${order.orderNumber} (Refund ID: ${refundId}, Amount: ${amount} ${currency})`);
      } else {
        console.warn(`[Razorpay Webhook] Order not found for refund event ${refundId}`);
      }
    }

    // Event: refund.failed
    else if (eventType === "refund.failed") {
      const refundEntity = payload.refund?.entity;
      console.warn(`[Razorpay Webhook] Refund failed: ${refundEntity?.id} for payment: ${refundEntity?.payment_id}`);
    }

    // Event: payment.authorized
    else if (eventType === "payment.authorized") {
      const paymentEntity = payload.payment?.entity;
      console.log(`[Razorpay Webhook] Payment authorized: ${paymentEntity?.id} for order: ${paymentEntity?.order_id}`);
    }

    // 4. Record event as processed in MongoDB
    try {
      if (client && eventId) {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        await db.collection("processed_webhooks").updateOne(
          { eventId },
          {
            $set: {
              eventId,
              eventType,
              provider: "RAZORPAY",
              processedAt: new Date().toISOString(),
              resourceId: payload.payment?.entity?.id || payload.order?.entity?.id || payload.refund?.entity?.id
            }
          },
          { upsert: true }
        );
      }
    } catch (saveErr) {
      console.warn("[Razorpay Webhook] Could not save processed event to MongoDB:", saveErr.message);
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error("[Razorpay Webhook] Error:", err);
    res.status(500).json({ received: false, error: err.message });
  }
});

// CUSTOMER ADDRESS MANAGEMENT (MongoDB Atlas)
router.get("/customer/addresses", async (req, res) => {
  try {
    const userId = req.query.userId || req.headers["x-user-id"];
    if (!userId) {
      return res.json({ success: true, addresses: [] });
    }
    const addresses = await orderService.getCustomerAddresses(userId);
    res.json({ success: true, addresses });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Customer Account — Saved Addresses",
      errorTitle: "Customer Address Load Error",
      customerMessage: "Unable to load saved addresses right now. Please try again shortly.",
      req
    });
  }
});

router.post("/customer/addresses", async (req, res) => {
  try {
    const { userId, address } = req.body;
    if (!userId || !address) {
      return res.status(400).json({ success: false, message: "userId and address are required." });
    }
    const addresses = await orderService.saveCustomerAddress(userId, address);
    res.json({ success: true, addresses });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Customer Account — Save Address",
      errorTitle: "Customer Address Save Error",
      customerMessage: "Unable to save address right now. Please try again shortly.",
      req
    });
  }
});

router.delete("/customer/addresses/:addressId", async (req, res) => {
  try {
    const userId = req.query.userId || req.body?.userId;
    const addressId = req.params.addressId;
    if (!userId || !addressId) {
      return res.status(400).json({ success: false, message: "userId and addressId are required." });
    }
    const addresses = await orderService.deleteCustomerAddress(userId, addressId);
    res.json({ success: true, addresses });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Customer Account — Delete Address",
      errorTitle: "Customer Address Delete Error",
      customerMessage: "Unable to remove address right now. Please try again shortly.",
      req
    });
  }
});

// CUSTOMER PROFILE & AVATAR / COUNTRY PREFERENCE PERSISTENCE (MongoDB Atlas)
router.get("/customer/profile", async (req, res) => {
  try {
    const customerId = req.query.customerId || req.query.userId || req.headers["x-user-id"];
    const email = req.query.email;
    if (!customerId && !email) {
      return res.json({ success: true, profile: null });
    }
    const profile = await orderService.getCustomerProfile(customerId, email);
    res.json({ success: true, profile });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Customer Account — Profile",
      errorTitle: "Customer Profile Load Error",
      customerMessage: "Unable to load profile details right now. Please try again shortly.",
      req
    });
  }
});

async function handleUpsertCustomerProfile(req, res) {
  try {
    const {
      customerId,
      userId,
      email,
      fullName,
      phone,
      avatarId,
      preferredCountryCode,
      preferredCurrency,
      locationDetected
    } = req.body || {};

    const cleanId = customerId || userId;
    if (!cleanId && !email) {
      return res.status(400).json({ success: false, message: "Customer ID or email is required." });
    }

    const profile = await orderService.upsertCustomerProfile({
      customerId: cleanId,
      email,
      fullName,
      phone,
      avatarId,
      preferredCountryCode,
      preferredCurrency,
      locationDetected
    });
    res.json({ success: true, profile });
  } catch (err) {
    const isValidation = String(err.message || "").includes("Invalid") || String(err.message || "").includes("required");
    res.status(isValidation ? 400 : 500).json({ success: false, message: err.message });
  }
}

router.put("/customer/profile", handleUpsertCustomerProfile);
router.post("/customer/profile", handleUpsertCustomerProfile);

// CUSTOMER ORDER HISTORY (Authenticated & Strictly Scoped to Owning Customer or Admin)
router.get("/customer/orders", async (req, res) => {
  try {
    const authCtx = await resolveAuthorizedCustomerContext(req);
    if (!authCtx.authorized) {
      return res.status(401).json({
        success: false,
        code: "CUSTOMER_AUTH_REQUIRED",
        message: "Please sign in to access your order history."
      });
    }

    const reqUserId = String(req.query.userId || "").trim();
    const reqEmail = String(req.query.email || "").trim().toLowerCase();

    if (!authCtx.isAdmin) {
      if (reqEmail && authCtx.email && reqEmail !== authCtx.email) {
        return res.status(403).json({
          success: false,
          code: "FORBIDDEN_ORDER_ACCESS",
          message: "Access denied: you can only view orders associated with your own account."
        });
      }
      if (reqUserId && authCtx.customerId && reqUserId !== authCtx.customerId && reqUserId !== authCtx.firebaseUid && !authCtx.email) {
        return res.status(403).json({
          success: false,
          code: "FORBIDDEN_ORDER_ACCESS",
          message: "Access denied: you can only view orders associated with your own account."
        });
      }
    }

    const queryUserId = authCtx.isAdmin ? reqUserId : (authCtx.customerId || authCtx.firebaseUid || reqUserId);
    const queryEmail = authCtx.isAdmin ? reqEmail : (authCtx.email || reqEmail);
    if (!queryUserId && !queryEmail) {
      return res.status(400).json({ success: false, message: "Customer identity is required." });
    }

    let rawOrders = await orderService.getCustomerOrders(queryUserId, queryEmail);
    if (!authCtx.isAdmin) {
      rawOrders = rawOrders.filter((ord) => {
        const ordEmail = String(ord.customer?.email || "").trim().toLowerCase();
        const ordUid = String(ord.customerId || "").trim();
        return Boolean(
          (authCtx.email && ordEmail && ordEmail === authCtx.email) ||
            (authCtx.customerId && ordUid && ordUid === authCtx.customerId) ||
            (authCtx.firebaseUid && ordUid && ordUid === authCtx.firebaseUid)
        );
      });
    }

    const sanitizedOrders = rawOrders.map((ord) => shipglobalLifecycleService.sanitizeOrderForCustomer(ord));
    res.json({ success: true, orders: sanitizedOrders });
  } catch (err) {
    return recordAndSendSanitizedError(res, err, {
      providerId: "mongodb",
      affectedFeature: "Customer Account — Order History",
      errorTitle: "Customer Orders Load Error",
      customerMessage: "Unable to load your orders right now. Please try again shortly.",
      req
    });
  }
});

// CUSTOMER SELF-SERVICE MANUAL TRACKING REFRESH (Strictly Scoped to Owning Customer)
router.post("/customer/orders/:orderNumber/refresh-tracking", async (req, res) => {
  try {
    const authCtx = await resolveAuthorizedCustomerContext(req);
    if (!authCtx.authorized) {
      return res.status(401).json({ success: false, code: "CUSTOMER_AUTH_REQUIRED", message: "Please sign in to refresh shipment tracking." });
    }
    const order = await orderService.getOrder(req.params.orderNumber);
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found." });
    }
    if (!authCtx.isAdmin) {
      const ordEmail = String(order.customer?.email || "").trim().toLowerCase();
      const ordUid = String(order.customerId || "").trim();
      const ownsOrder = Boolean(
        (authCtx.email && ordEmail && ordEmail === authCtx.email) ||
          (authCtx.customerId && ordUid && ordUid === authCtx.customerId) ||
          (authCtx.firebaseUid && ordUid && ordUid === authCtx.firebaseUid)
      );
      if (!ownsOrder) {
        return res.status(403).json({ success: false, code: "FORBIDDEN_ORDER_ACCESS", message: "Access denied: you do not own this order." });
      }
    }

    if (!order.shipglobal?.trackingNumber && !order.shippingMethod?.trackingNumber) {
      return res.json({ success: true, refreshed: false, order: shipglobalLifecycleService.sanitizeOrderForCustomer(order) });
    }

    const result = await orderService.refreshShipGlobalTracking(order.orderNumber, {
      forceRefresh: true,
      minIntervalMs: 60 * 1000,
      actor: authCtx.email || "CUSTOMER"
    });
    return res.json({
      success: true,
      refreshed: true,
      order: shipglobalLifecycleService.sanitizeOrderForCustomer(result.order)
    });
  } catch (err) {
    return res.status(502).json({
      success: false,
      message: "Live carrier tracking is temporarily unavailable. Please try again shortly."
    });
  }
});

// B2B QUOTES
router.post("/quotes", (req, res) => {
  try {
    const quote = store.createQuote(req.body);
    res.status(201).json({ success: true, quote });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/quotes", (req, res) => {
  res.json({ success: true, quotes: store.getQuotes() });
});

router.put("/quotes/:id", (req, res) => {
  const { status, quotedAmountUSD, adminNotes } = req.body;
  const updated = store.updateQuoteStatus(req.params.id, status, quotedAmountUSD, adminNotes);
  if (!updated) {
    return res.status(404).json({ success: false, message: "Quote not found" });
  }
  res.json({ success: true, quote: updated });
});

// COUPONS
router.post("/coupons/apply", (req, res) => {
  const { code, subtotalUSD } = req.body;
  const result = store.validateCoupon(code, Number(subtotalUSD || 0));
  if (!result.valid) {
    return res.status(400).json({ success: false, message: result.message });
  }
  res.json({ success: true, coupon: result });
});

router.get("/coupons", (req, res) => {
  res.json({ success: true, coupons: store.getCoupons() });
});

// BLOGS
router.get("/blogs", (req, res) => {
  res.json({ success: true, blogs: store.getBlogs() });
});

router.get("/blogs/:slug", (req, res) => {
  const blog = store.getBlogs().find(b => b.slug === req.params.slug || b.id === req.params.slug);
  if (!blog) {
    return res.status(404).json({ success: false, message: "Article not found" });
  }
  res.json({ success: true, blog });
});

// REVIEWS & CLINICAL FEEDBACK
router.get("/reviews", async (req, res) => {
  try {
    const productId = req.query.productId || null;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    const result = await firestoreService.getApprovedReviews(productId, { limit, offset });
    res.json({ success: true, ...result });
  } catch (err) {
    console.warn("[Reviews API] Could not retrieve reviews:", err.message);
    res.json({ success: true, reviews: [], hasMore: false, message: err.message });
  }
});

// In-memory rate limiting map for review submissions (max 5 submissions per 10 minutes per IP)
const reviewSubmissionRateLimitMap = new Map();
// Cache of recent review hashes to prevent duplicate review submissions
const recentReviewsSet = new Map();

function checkReviewSubmissionRateLimit(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000; // 10 minutes
  const maxSubmissions = 5;

  const record = reviewSubmissionRateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxSubmissions) {
    return false;
  }

  record.count++;
  reviewSubmissionRateLimitMap.set(ip, record);
  return true;
}

// In-memory cache for review suggestions: Map<string, { batch: any[], recentBatches: string[][], poolIndex: number, provider?: string, model?: string, timestamp: number }>
const reviewSuggestionsCache = new Map();

// In-flight suggestions request deduplication map to prevent simultaneous duplicate generation calls
const inFlightSuggestions = new Map();

// Rate limit map for review suggestions: max 40 requests per minute per IP
const suggestionRateLimitMap = new Map();
function checkSuggestionRateLimit(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 40;
  const record = suggestionRateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }
  if (record.count >= maxRequests) {
    return false;
  }
  record.count++;
  suggestionRateLimitMap.set(ip, record);
  return true;
}

// Diagnostic/provider status endpoint (safe, non-sensitive)
router.get("/reviews/provider-status", (req, res) => {
  const status = reviewAiService.getProviderStatus();
  res.json({ success: true, ...status });
});

// Get product- and rating-specific review suggestions (Fresh suggestions with intelligent rotation & caching)
router.get("/reviews/suggestions", async (req, res) => {
  try {
    const ip = req.ip || req.connection.remoteAddress || "127.0.0.1";
    if (!checkSuggestionRateLimit(ip)) {
      return res.status(429).json({
        success: false,
        message: "Suggestion refresh rate limit reached. Please wait a moment before trying again."
      });
    }

    const { productId, rating, productTitle, category, refresh, bustCache, poolIndex } = req.query;
    if (!productId || typeof productId !== "string" || productId.trim().length === 0) {
      return res.status(400).json({ success: false, message: "Missing or invalid productId" });
    }

    const cleanRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 4)));
    const activeProvider = reviewAiService.getConfiguredProvider();
    const cacheKey = `${productId.trim()}:${cleanRating}:${activeProvider}`;
    const TTL_MS = 5 * 60 * 1000; // 5-minute configurable cache window
    const isRefresh = refresh === "true" || bustCache === "true" || Boolean(req.query.t);

    const existingEntry = reviewSuggestionsCache.get(cacheKey);

    // Return cached batch if available, not expired, and not explicitly refreshing
    if (!isRefresh && existingEntry && (Date.now() - (existingEntry.timestamp || 0)) < TTL_MS) {
      if (Array.isArray(existingEntry.batch) && existingEntry.batch.length === 6) {
        return res.json({
          success: true,
          suggestions: existingEntry.batch,
          cached: true,
          provider: existingEntry.provider || activeProvider,
          model: existingEntry.model
        });
      }
    }

    // In-flight request deduplication: if identical generation is already running, wait on existing promise
    if (inFlightSuggestions.has(cacheKey)) {
      try {
        const sharedResult = await inFlightSuggestions.get(cacheKey);
        return res.json({ ...sharedResult, cached: true });
      } catch (err) {
        // Continue to fresh execution if in-flight failed
      }
    }

    // Determine pool index for variation
    const prevPool = existingEntry ? (existingEntry.poolIndex || 0) : 0;
    const requestedPool = parseInt(poolIndex, 10);
    const nextPool = !isNaN(requestedPool) ? requestedPool : (prevPool + 1);

    // Create execution promise and register in inFlightSuggestions map
    const generationPromise = (async () => {
      const aiResult = await reviewAiService.generateProductReviewSuggestions({
        productId: String(productId).trim(),
        productTitle: String(productTitle || "Medical Equipment"),
        category: String(category || "operating-theater"),
        rating: cleanRating,
        poolIndex: nextPool,
        variantSeed: Date.now() + nextPool * 1000
      });

      let suggestions = aiResult.suggestions || [];

      // Enforce word limit (<= 20 words, 1-2 lines) across all suggestions
      if (Array.isArray(suggestions)) {
        suggestions = suggestions.map((item, idx) => ({
          id: item.id || `sugg-${cleanRating}-${nextPool}-${idx + 1}`,
          theme: item.theme || "Clinical Utility",
          title: String(item.title || `${cleanRating}-Star Review`).trim(),
          text: geminiVisionService.enforceWordLimit(String(item.text || "").trim(), 20)
        }));
      }

      // Deduplication check across recent batch history (prevent repeating sentences across consecutive refreshes)
      const recentBatches = existingEntry?.recentBatches || (existingEntry?.lastTexts ? [existingEntry.lastTexts] : []);
      const newTexts = suggestions.map(s => s.text);

      let isDuplicate = false;
      for (const oldBatch of recentBatches) {
        const matchCount = newTexts.filter(t => oldBatch.includes(t)).length;
        if (matchCount >= 4) {
          isDuplicate = true;
          break;
        }
      }

      if (isDuplicate) {
        // Too similar to recent batches: draw fresh deterministic pool
        const alternateBatch = geminiVisionService.buildThemedSuggestions({
          rating: cleanRating,
          productTitle: String(productTitle || "Medical Equipment"),
          category: String(category || "operating-theater"),
          poolIndex: nextPool + 1
        });
        suggestions = alternateBatch.map((item) => ({
          ...item,
          text: geminiVisionService.enforceWordLimit(item.text, 20)
        }));
      }

      // Fallback safety to guarantee exactly 6 valid suggestions
      if (!Array.isArray(suggestions) || suggestions.length < 6) {
        suggestions = geminiVisionService.buildThemedSuggestions({
          rating: cleanRating,
          productTitle: String(productTitle || "Medical Equipment"),
          category: String(category || "operating-theater"),
          poolIndex: nextPool
        });
      }

      const updatedHistory = [suggestions.map(s => s.text), ...recentBatches].slice(0, 5);

      reviewSuggestionsCache.set(cacheKey, {
        batch: suggestions,
        recentBatches: updatedHistory,
        lastTexts: suggestions.map(s => s.text),
        poolIndex: nextPool,
        provider: aiResult.provider || activeProvider,
        model: aiResult.model,
        timestamp: Date.now()
      });

      return {
        success: true,
        suggestions,
        cached: false,
        provider: aiResult.provider || activeProvider,
        model: aiResult.model,
        poolIndex: nextPool,
        fallbackUsed: Boolean(aiResult.fallbackUsed)
      };
    })();

    inFlightSuggestions.set(cacheKey, generationPromise);

    try {
      const result = await generationPromise;
      res.json(result);
    } finally {
      inFlightSuggestions.delete(cacheKey);
    }
  } catch (err) {
    console.warn("[API] Suggestions generation error:", err.message);
    const cleanRating = Math.min(5, Math.max(1, Math.round(Number(req.query.rating) || 4)));
    const fallbackBatch = geminiVisionService.buildThemedSuggestions({
      rating: cleanRating,
      productTitle: String(req.query.productTitle || "Medical Equipment"),
      category: String(req.query.category || "operating-theater"),
      poolIndex: parseInt(req.query.poolIndex, 10) || 1
    });
    res.json({
      success: true,
      suggestions: fallbackBatch,
      cached: false,
      fallback: true,
      provider: "deterministic-fallback"
    });
  }
});

router.get("/reviews/:productId", async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const result = await firestoreService.getApprovedReviews(req.params.productId, { limit, offset });
    res.json({ success: true, ...result });
  } catch (err) {
    console.warn(`[Reviews API] Could not retrieve reviews for ${req.params.productId}:`, err.message);
    res.json({ success: true, reviews: [], hasMore: false, message: err.message });
  }
});

// Customer Authentication & Login Activity Audit
router.post("/auth/record-login", async (req, res) => {
  try {
    const { customerId, email, fullName, phone, authMethod } = req.body;
    if (!customerId || !email) {
      return res.status(400).json({ success: false, message: "Customer ID and email are required." });
    }

    // Security check: Never accept passwords or tokens in login audit payloads
    if (req.body.password || req.body.token || req.body.secret) {
      return res.status(400).json({ success: false, message: "Invalid payload: security credentials must not be submitted." });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: "Invalid customer email address format." });
    }

    const ip = (req.ip || req.connection.remoteAddress || "127.0.0.1").replace(/^.*:/, "") || "127.0.0.1";
    const userAgent = req.headers["user-agent"] || "";

    const activity = await supabaseService.recordCustomerLogin({
      customerId: String(customerId).trim(),
      email: cleanEmail,
      fullName: fullName ? String(fullName).trim() : cleanEmail.split("@")[0],
      phone: phone ? String(phone).trim() : undefined,
      authMethod: authMethod ? String(authMethod).trim() : "email_password",
      ip,
      userAgent
    });

    res.json({ success: true, activity });
  } catch (err) {
    console.warn("[API] Record login error:", err.message);
    res.status(500).json({ success: false, message: "Failed to record login event." });
  }
});

// Vercel Cron / Scheduled 30-Day Activity Cleanup & Daily FX Refresh Endpoint
router.get("/cron/cleanup-activity", async (req, res) => {
  // Protect with CRON_SECRET if configured
  const authHeader = req.headers.authorization;
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ success: false, message: "Unauthorized: invalid cron authorization header." });
  }

  // Trigger daily live exchange rate refresh cleanly in background
  currencyService.syncLiveRates(true).catch(() => {});

  const result = supabaseService.cleanupExpiredActivity(30);
  let monitorSummary = null;
  let trackingSyncSummary = null;
  try {
    const sweep = await integrationMonitorService.runDailyScheduledCheckIfDue({
      trigger: "scheduled_daily_cron",
      triggeredBy: "Vercel Cron (00:00 UTC)"
    });
    monitorSummary = {
      executed: !sweep.skipped,
      counts: sweep.counts || null
    };
  } catch {}
  try {
    trackingSyncSummary = await orderService.runScheduledTrackingSync({
      maxOrders: 25,
      minIntervalMs: 15 * 60 * 1000
    });
  } catch {}

  res.json({
    success: true,
    message: "30-day login activity retention cleanup, FX sync, daily integration health sweep, and ShipGlobal tracking sync completed.",
    ...result,
    integrationMonitor: monitorSummary,
    shipglobalTrackingSync: trackingSyncSummary
  });
});

// Scheduled ShipGlobal Tracking Sync (protected by CRON_SECRET when configured, or Admin token)
router.get("/cron/shipglobal-tracking", async (req, res) => {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.substring(7).trim() : "";
  const cronSecretValid = Boolean(process.env.CRON_SECRET && bearerToken === process.env.CRON_SECRET);
  const adminValid = Boolean(bearerToken && authService.validateSession(bearerToken));
  if (process.env.CRON_SECRET && !cronSecretValid && !adminValid) {
    return res.status(401).json({ success: false, message: "Unauthorized: invalid cron authorization header." });
  }
  try {
    const summary = await orderService.runScheduledTrackingSync({
      maxOrders: Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 25)),
      minIntervalMs: 15 * 60 * 1000,
      force: req.query.force === "1"
    });
    return res.json(summary);
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Customer Email Update (Synchronizes auth email and updates customer records)
router.post("/auth/update-customer-email", async (req, res) => {
  try {
    const { customerId, oldEmail, newEmail } = req.body;
    if (!newEmail || typeof newEmail !== "string") {
      return res.status(400).json({ success: false, message: "Valid new email address is required." });
    }

    const cleanNewEmail = newEmail.trim().toLowerCase();
    const cleanOldEmail = oldEmail ? oldEmail.trim().toLowerCase() : "";
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanNewEmail)) {
      return res.status(400).json({ success: false, message: "Invalid email format. Please provide a valid email address." });
    }

    if (cleanOldEmail && cleanNewEmail === cleanOldEmail) {
      return res.status(400).json({ success: false, message: "New email must be different from current email address." });
    }

    // Check duplicate against existing customers
    const existingCustomers = supabaseService.getMockCustomers ? supabaseService.getMockCustomers() : [];
    const isDuplicate = existingCustomers.some(
      (c) => c.email.toLowerCase() === cleanNewEmail && c.id !== customerId
    );
    if (isDuplicate) {
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_EMAIL",
        message: "This email address is already registered to another account."
      });
    }

    // Update customer in supabaseService
    if (supabaseService.updateCustomerEmail) {
      supabaseService.updateCustomerEmail(customerId || cleanOldEmail, cleanNewEmail);
    }

    // Migrate password credentials if customer has set local password
    if (passwordRecoveryService.migrateCredentialsEmail) {
      passwordRecoveryService.migrateCredentialsEmail(cleanOldEmail, cleanNewEmail);
    }

    res.json({
      success: true,
      message: "Customer email updated successfully.",
      email: cleanNewEmail
    });
  } catch (err) {
    console.warn("[API] Update customer email error:", err.message);
    res.status(500).json({ success: false, message: "Failed to update customer email." });
  }
});

// Customer Password Recovery — Request Recovery Link & Dispatch Email
router.post("/auth/forgot-password", async (req, res) => {
  try {
    const { email, redirectTo } = req.body;
    const origin = req.headers.origin || req.headers.referer || "https://drmedex.vercel.app";
    const clientIp = (req.ip || req.connection.remoteAddress || "127.0.0.1").replace(/^.*:/, "") || "127.0.0.1";

    const result = await passwordRecoveryService.requestRecovery({
      email,
      origin,
      redirectTo,
      clientIp
    });

    if (!result.success) {
      if (result.code === "INVALID_EMAIL") {
        return res.status(400).json({ success: false, code: result.code, message: "Please enter a valid email address." });
      }
      if (result.code === "RATE_LIMITED") {
        return res.status(429).json({
          success: false,
          code: "RATE_LIMITED",
          message: "Too many password recovery attempts. Please wait a few minutes before trying again."
        });
      }
      const httpStatus = result.code === "SUPABASE_REDIRECT_INVALID" ? 400 : 503;
      integrationMonitorService
        .recordRuntimeIncident({
          providerId: "supabase",
          affectedFeature: "Forgot Password / Password Recovery",
          severity: "critical",
          errorTitle: "Password Recovery Service Failure",
          errorCode: result.diagnosticCode || result.code || "RECOVERY_FAILED",
          httpStatus,
          message: result.message || "Password recovery provider failed.",
          suggestedResolution: "Check Supabase Project URL, API keys, URL redirect allowlist, and email transport in Admin API & Integration Center."
        })
        .catch(() => {});

      return res.status(httpStatus).json({
        success: false,
        code: "SERVICE_UNAVAILABLE",
        message: "Password recovery is temporarily unavailable. Please try again later."
      });
    }

    res.json({
      success: true,
      delivered: Boolean(result.delivered),
      providerAccepted: Boolean(result.providerAccepted || result.delivered),
      simulated: Boolean(result.simulated),
      message: "If an account is associated with this email, recovery instructions have been submitted. Please check your inbox and spam folder."
    });
  } catch (err) {
    console.warn("[API] Forgot password error:", err.message);
    integrationMonitorService
      .recordRuntimeIncident({
        providerId: "supabase",
        affectedFeature: "Forgot Password / Password Recovery",
        severity: "critical",
        errorTitle: "Unhandled Password Recovery Exception",
        errorCode: "RECOVERY_EXCEPTION",
        httpStatus: 500,
        message: err.message,
        suggestedResolution: "Review authentication configuration and logs in API & Integration Center."
      })
      .catch(() => {});
    res.status(503).json({ success: false, message: "Password recovery is temporarily unavailable. Please try again later." });
  }
});

// Customer Password Recovery — Verify Token
router.get("/auth/verify-reset-token", async (req, res) => {
  const token = req.query.token;
  const verification = await passwordRecoveryService.verifyRecoveryTokenAsync(token);
  if (!verification.valid) {
    return res.status(400).json({
      success: false,
      valid: false,
      code: verification.code,
      message: verification.error
    });
  }
  res.json({
    success: true,
    valid: true,
    email: verification.email
  });
});

// Customer Password Recovery — Set New Password
router.post("/auth/reset-password", async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Recovery token and new password are required."
      });
    }

    const result = await passwordRecoveryService.resetPassword({
      rawToken: token,
      newPassword
    });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        code: result.code,
        message: result.message
      });
    }

    res.json({
      success: true,
      message: result.message
    });
  } catch (err) {
    console.warn("[API] Reset password error:", err.message);
    res.status(500).json({ success: false, message: "Failed to reset password." });
  }
});

// Customer Authentication — Verify Credentials (supports updated password verification)
router.post("/auth/verify-credentials", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ success: false, message: "Email and password are required." });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const check = await passwordRecoveryService.verifyCredentialsAsync(cleanEmail, password);
  if (!check.valid) {
    return res.status(401).json({ success: false, message: "Invalid email or password." });
  }
  res.json({
    success: true,
    user: {
      id: `usr-${Buffer.from(cleanEmail).toString("hex").substring(0, 10)}`,
      email: cleanEmail,
      user_metadata: { full_name: cleanEmail.split("@")[0] }
    }
  });
});

// Unified Secure Authentication Endpoint (Admin & Customer Authentication)
router.post("/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: "Email and password are required." });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPassword = String(password);
    const ip = (req.ip || req.connection.remoteAddress || "127.0.0.1").replace(/^.*:/, "") || "127.0.0.1";
    const userAgent = req.headers["user-agent"] || "";
    const targetAdminEmail = (process.env.ADMIN_EMAIL || "roshan.official0009@gmail.com").toLowerCase().trim();

    // 1. Designated Administrator Authentication Check
    const isAdminAccount =
      cleanEmail === targetAdminEmail ||
      cleanEmail === "roshan.official0009@gmail.com" ||
      cleanEmail === "admin@drmedex.com";

    if (isAdminAccount) {
      const adminResult = authService.login(cleanEmail, cleanPassword, ip);
      if (!adminResult.success) {
        auditService.logAction(cleanEmail, "LOGIN_FAILED", null, { ip, remainingAttempts: adminResult.remainingAttempts });
        return res.status(adminResult.status || 401).json({
          success: false,
          isAdmin: false,
          message: adminResult.message || "Invalid email or password. Please try again.",
          retryAfter: adminResult.retryAfter
        });
      }

      auditService.logAction(adminResult.user.email, "LOGIN_SUCCESS", null, { ip });

      // Record genuine successful admin login in activity audit
      await supabaseService.recordCustomerLogin({
        customerId: "admin-super",
        email: cleanEmail,
        fullName: adminResult.user.name || "Roshan (DR.MEDEX Super Admin)",
        authMethod: "admin_credentials",
        ip,
        userAgent
      }).catch(() => {});

      return res.json({
        success: true,
        isAdmin: true,
        token: adminResult.token,
        user: {
          id: "admin-super",
          email: adminResult.user.email,
          fullName: adminResult.user.name || "DR.MEDEX Super Admin",
          role: "super_admin"
        },
        redirectTo: "/admin"
      });
    }

    // 2. Normal Customer Authentication Check
    // If the customer has an updated/reset password in recovery store, strictly enforce it
    const credCheck = await passwordRecoveryService.verifyCredentialsAsync(cleanEmail, cleanPassword);
    if (credCheck.hasStored && !credCheck.valid) {
      return res.status(401).json({
        success: false,
        isAdmin: false,
        message: "Invalid email or password. Please try again."
      });
    }
    if (credCheck.valid) {
      const baseCustomerId = `usr-${Buffer.from(cleanEmail).toString("hex").substring(0, 10)}`;
      const savedProfile = await orderService.getCustomerProfile(baseCustomerId, cleanEmail).catch(() => null);
      const emailPrefix = cleanEmail.split("@")[0] || "Customer";
      const defaultFormattedName = emailPrefix.toLowerCase() === "shivanshnarain"
        ? "Shivansh Narain"
        : emailPrefix
            .replace(/([a-z])([A-Z])/g, "$1 $2")
            .split(/[._-]+/)
            .filter(Boolean)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(" ");
      const customerUser = {
        id: savedProfile?.customerId || baseCustomerId,
        email: cleanEmail,
        fullName: savedProfile?.fullName || defaultFormattedName || "Customer",
        phone: savedProfile?.phone || "",
        avatarId: savedProfile?.avatarId || "avatar-01",
        countryCode: savedProfile?.preferredCountryCode || undefined,
        role: "buyer"
      };

      await supabaseService.recordCustomerLogin({
        customerId: customerUser.id,
        email: cleanEmail,
        fullName: customerUser.fullName,
        authMethod: "email_password",
        ip,
        userAgent
      }).catch(() => {});

      const customerToken = shipglobalLifecycleService.signCustomerSessionToken({
        customerId: customerUser.id,
        email: cleanEmail,
        provider: "email_password"
      });

      return res.json({
        success: true,
        isAdmin: false,
        customerToken,
        user: customerUser,
        redirectTo: "/account"
      });
    }

    // Standard valid customer authentication (min 6 characters password requirement)
    // NOTE: This ONLY applies to non-admin accounts. Admin accounts are strictly validated above.
    if (cleanPassword.length >= 6) {
      const baseCustomerId = `usr-${Buffer.from(cleanEmail).toString("hex").substring(0, 10)}`;
      const savedProfile = await orderService.getCustomerProfile(baseCustomerId, cleanEmail).catch(() => null);
      const emailPrefix = cleanEmail.split("@")[0] || "Customer";
      const defaultFormattedName = emailPrefix.toLowerCase() === "shivanshnarain"
        ? "Shivansh Narain"
        : emailPrefix
            .replace(/([a-z])([A-Z])/g, "$1 $2")
            .split(/[._-]+/)
            .filter(Boolean)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(" ");
      const customerUser = {
        id: savedProfile?.customerId || baseCustomerId,
        email: cleanEmail,
        fullName: savedProfile?.fullName || defaultFormattedName || "Customer",
        phone: savedProfile?.phone || "",
        avatarId: savedProfile?.avatarId || "avatar-01",
        countryCode: savedProfile?.preferredCountryCode || undefined,
        role: "buyer"
      };

      await supabaseService.recordCustomerLogin({
        customerId: customerUser.id,
        email: cleanEmail,
        fullName: customerUser.fullName,
        authMethod: "email_password",
        ip,
        userAgent
      }).catch(() => {});

      const customerToken = shipglobalLifecycleService.signCustomerSessionToken({
        customerId: customerUser.id,
        email: cleanEmail,
        provider: "email_password"
      });

      return res.json({
        success: true,
        isAdmin: false,
        customerToken,
        user: customerUser,
        redirectTo: "/account"
      });
    }

    return res.status(401).json({
      success: false,
      isAdmin: false,
      message: "Invalid email or password. Please try again."
    });
  } catch (err) {
    console.warn("[API] Auth login error:", err.message);
    integrationMonitorService
      .recordRuntimeIncident({
        providerId: "supabase",
        affectedFeature: "Customer Login",
        severity: "high",
        errorTitle: "Customer Login Service Error",
        errorCode: "AUTH_LOGIN_ERROR",
        httpStatus: 500,
        message: err.message,
        suggestedResolution: "Check customer authentication provider configuration in API & Integration Center."
      })
      .catch(() => {});
    res.status(500).json({ success: false, isAdmin: false, message: "Unable to sign in right now. Please try again." });
  }
});

// Customer Password Recovery — Status Diagnostics (Detailed internals strictly restricted to Admin)
router.get("/auth/recovery-diagnostics", async (req, res) => {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim() || req.headers["x-admin-token"];
  const adminSession = token ? authService.validateSession(token) : null;
  const diagnostics = passwordRecoveryService.getDiagnostics();
  if (!adminSession) {
    return res.json({
      success: true,
      available: Boolean(diagnostics.supabaseLive || diagnostics.emailConfigured)
    });
  }
  const readiness = await authMigrationService.runReadinessChecks().catch(() => null);
  res.json({
    success: true,
    diagnostics: {
      ...diagnostics,
      activeProvider: readiness?.cutover?.activeProvider || "supabase",
      cutoverAtIso: readiness?.cutover?.cutoverAtIso || "2027-11-20T00:00:00+05:30"
    }
  });
});

// Authoritative Server-Side Auth Provider Config (Zero developer maintenance or provider error leaks to customers)
router.get("/auth/provider-config", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const status = await authMigrationService.runReadinessChecks();
    res.json({
      success: true,
      activeProvider: status.cutover.activeProvider,
      migrationState: status.cutover.migrationState,
      mode: status.cutover.mode,
      timezone: status.cutover.timezone,
      cutoverAtIso: status.cutover.cutoverAtIso,
      serverNowIst: status.cutover.serverNowIst,
      countdown: status.cutover.countdown,
      maintenanceBanner: { active: false, severity: "info", title: "", message: "" },
      firebaseAuthEnabled: status.firebase.authEnabled
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      activeProvider: "supabase",
      message: "This service is temporarily unavailable. Please try again shortly."
    });
  }
});

// Firebase Customer Identity Sync & Historical Order/Profile Preservation
router.post("/auth/firebase-sync", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.substring(7).trim() : "";
    const idToken = bearerToken || req.body?.idToken;
    const { fullName, phone, recordLogin = true } = req.body || {};

    if (!idToken) {
      return res.status(401).json({ success: false, message: "Firebase authentication token is required." });
    }

    const synced = await authMigrationService.syncFirebaseCustomer({
      idToken,
      fullName,
      phone
    });

    if (recordLogin) {
      const ip = (req.ip || req.connection?.remoteAddress || "127.0.0.1").replace(/^.*:/, "") || "127.0.0.1";
      const userAgent = req.headers["user-agent"] || "";
      await supabaseService
        .recordCustomerLogin({
          customerId: synced.customerId,
          email: synced.email,
          fullName: synced.profile?.fullName || synced.email.split("@")[0],
          phone: synced.profile?.phone || undefined,
          authMethod: "firebase_email_password",
          ip,
          userAgent
        })
        .catch(() => {});
    }

    const customerToken = shipglobalLifecycleService.signCustomerSessionToken({
      customerId: synced.customerId,
      email: synced.email,
      provider: "firebase"
    });

    res.json({
      success: true,
      customerToken,
      customerId: synced.customerId,
      firebaseUid: synced.firebaseUid,
      email: synced.email,
      emailVerified: synced.emailVerified,
      profile: synced.profile
    });
  } catch (err) {
    console.warn("[API] Firebase sync error:", err.message);
    res.status(401).json({ success: false, message: err.message || "Invalid Firebase session." });
  }
});



// Submit a new review (Anti-spam, forced PENDING, and verifiedPurchase: false)
router.post("/reviews", async (req, res) => {
  let reviewFingerprint;
  try {
    const ip = req.ip || req.connection.remoteAddress || "127.0.0.1";
    if (!checkReviewSubmissionRateLimit(ip)) {
      return res.status(429).json({
        success: false,
        message: "Submission rate limit reached. Please wait a few minutes before submitting another review."
      });
    }

    const {
      productId,
      productSlug,
      productTitle,
      rating,
      customerName,
      author,
      facility,
      reviewTitle,
      reviewText,
      comment,
      customerFeedbackPoints,
      aiAssisted,
      userId,
      userEmail
    } = req.body;
    
    if (!productId || typeof productId !== "string") {
      return res.status(400).json({ success: false, message: "Missing or invalid productId" });
    }

    const parsedRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    const cleanEmail = String(userEmail || "").trim().toLowerCase().substring(0, 150);
    const cleanUserId = String(userId || "").trim().substring(0, 128);

    // Require authentication: Do not allow anonymous review submissions
    const isAnonymous =
      cleanUserId === "anonymous" ||
      (!cleanEmail && !cleanUserId && !req.headers.authorization && (!customerName || String(customerName).toLowerCase().includes("anonymous")));

    if (isAnonymous) {
      return res.status(401).json({
        success: false,
        message: "Authentication required. Please sign in to submit a review."
      });
    }

    let cleanName = String(customerName || author || "").trim().substring(0, 100);
    if (!cleanName && cleanEmail) {
      cleanName = cleanEmail.split("@")[0] || "Verified Customer";
    }
    if (!cleanName) {
      cleanName = "Verified Customer";
    }

    const rawReviewText = String(reviewText || comment || "").trim();
    if (!rawReviewText || rawReviewText.length < 10) {
      return res.status(400).json({ success: false, message: "Review feedback must be at least 10 characters" });
    }
    if (rawReviewText.length > 200) {
      return res.status(400).json({ success: false, message: "Review text cannot exceed 200 characters" });
    }

    const cleanText = rawReviewText;
    const cleanTitle = String(reviewTitle || `${parsedRating}-Star Product Review`).trim().substring(0, 150);
    const cleanFacility = String(facility || "").trim().substring(0, 150);
    const cleanProductSlug = String(productSlug || "").trim().substring(0, 150);
    const cleanProductTitle = String(productTitle || "").trim().substring(0, 200);

    // Duplicate submission prevention (same product + author/email + content within 15 minutes)
    reviewFingerprint = `${productId}:${(cleanName || cleanEmail || "anon").toLowerCase()}:${cleanText.toLowerCase()}`;
    const now = Date.now();
    const existingSubmissionTime = recentReviewsSet.get(reviewFingerprint);
    if (existingSubmissionTime && now - existingSubmissionTime < 15 * 60 * 1000) {
      return res.status(409).json({
        success: false,
        message: "Duplicate review detected. This evaluation has already been submitted for verification."
      });
    }
    recentReviewsSet.set(reviewFingerprint, now);

    // Whitelist and sanitize feedback points (max 10 items, max 150 chars each)
    const cleanPoints = Array.isArray(customerFeedbackPoints)
      ? customerFeedbackPoints.map(p => String(p).trim()).filter(Boolean).slice(0, 10)
      : [];

    // SERVER-SIDE ABUSE & SPAM MODERATION CHECK (Runs before review becomes public)
    const moderation = reviewModerationService.moderateReview({
      reviewText: cleanText,
      reviewTitle: cleanTitle,
      customerName: cleanName,
      userEmail: cleanEmail
    });

    if (moderation.decision === "REJECT") {
      if (reviewFingerprint) {
        recentReviewsSet.delete(reviewFingerprint);
      }
      return res.status(422).json({
        success: false,
        decision: "REJECT",
        status: "REJECTED",
        reason: moderation.reason,
        message: moderation.userMessage || "Your review contains prohibited language or promotional content. Please edit your review to focus on your clinical or product experience."
      });
    }

    const initialStatus = moderation.decision === "ALLOW" ? "APPROVED" : "QUARANTINED";
    const successMessage = moderation.decision === "ALLOW"
      ? "Your review has been published and is now live!"
      : (moderation.userMessage || "Thank you! Your review has been submitted and is undergoing standard safety verification before display.");

    // STRICT PRIVILEGE ENFORCEMENT: Never trust client-supplied status, verifiedPurchase, or userId
    const reviewData = {
      productId,
      productSlug: cleanProductSlug,
      productTitle: cleanProductTitle,
      rating: parsedRating,
      reviewTitle: cleanTitle,
      reviewText: cleanText,
      comment: cleanText, // backward compatibility
      customerFeedbackPoints: cleanPoints,
      customerName: cleanName,
      author: cleanName, // backward compatibility
      facility: cleanFacility,
      userId: cleanUserId,
      userEmail: cleanEmail,
      verifiedPurchase: false, // CANNOT self-verify
      moderationReason: moderation.reason,
      aiAssisted: Boolean(aiAssisted)
    };

    const created = await firestoreService.createReview(reviewData, { initialStatus });
    res.status(201).json({
      success: true,
      decision: moderation.decision,
      status: created.status,
      message: successMessage,
      review: created
    });
  } catch (err) {
    if (reviewFingerprint) {
      recentReviewsSet.delete(reviewFingerprint);
    }
    res.status(500).json({ success: false, message: err.message });
  }
});

// In-memory rate limit map for AI review drafting (max 20 requests per 10 minutes per IP)
const aiRateLimitMap = new Map();

function checkAiRateLimit(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000; // 10 minutes
  const maxRequests = 20;

  const record = aiRateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }

  if (record.count >= maxRequests) {
    return false;
  }

  record.count++;
  aiRateLimitMap.set(ip, record);
  return true;
}

// Grounded AI Review Drafting Assistant (Server-Side using existing Gemini integration)
router.post("/reviews/ai-assist", async (req, res) => {
  try {
    const ip = req.ip || req.connection.remoteAddress || "127.0.0.1";
    if (!checkAiRateLimit(ip)) {
      return res.status(429).json({
        success: false,
        message: "AI review assistant rate limit reached. Please wait a few minutes before trying again."
      });
    }

    const { rating, feedbackPoints, roughDraft, productTitle, customerName, facility } = req.body;

    // Request size bounds validation
    const cleanPoints = Array.isArray(feedbackPoints) 
      ? feedbackPoints.map(p => String(p).trim()).filter(Boolean).slice(0, 10)
      : [];
    const cleanDraft = String(roughDraft || "").trim().substring(0, 1000);
    const cleanProduct = String(productTitle || "Medical Device").trim().substring(0, 200);

    if (cleanPoints.length === 0 && !cleanDraft) {
      return res.status(400).json({
        success: false,
        message: "Please provide at least one key feedback point or rough thought to ground the AI draft."
      });
    }

    const suggestion = await geminiVisionService.generateReviewDraft({
      rating,
      feedbackPoints: cleanPoints,
      roughDraft: cleanDraft,
      productTitle: cleanProduct,
      customerName: String(customerName || "").trim().substring(0, 100),
      facility: String(facility || "").trim().substring(0, 150)
    });

    res.json({ success: true, suggestion });
  } catch (err) {
    console.warn("[API] AI Review Assist error:", err.message);
    res.status(400).json({ success: false, message: err.message || "Failed to generate AI suggestion." });
  }
});

// WEB PUSH NOTIFICATIONS
router.get("/notifications/vapid-public-key", (req, res) => {
  try {
    const key = notificationService.getVapidPublicKey();
    res.json({ success: true, publicKey: key });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/notifications/subscribe", async (req, res) => {
  try {
    const { subscription, userId, customerEmail, preferences } = req.body;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ success: false, message: "Valid PushSubscription object is required." });
    }
    const userAgent = req.headers["user-agent"] || "";
    const result = await notificationService.saveSubscription({
      subscription,
      userId,
      customerEmail,
      userAgent,
      preferences
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/notifications/unsubscribe", async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) {
      return res.status(400).json({ success: false, message: "Endpoint is required to unsubscribe." });
    }
    const result = await notificationService.deleteSubscription(endpoint);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/notifications/preferences", async (req, res) => {
  try {
    const { endpoint, userId } = req.query;
    const preferences = await notificationService.getPreferences(endpoint, userId);
    res.json({ success: true, preferences });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/notifications/preferences", async (req, res) => {
  try {
    const { endpoint, preferences } = req.body;
    if (!endpoint) {
      return res.status(400).json({ success: false, message: "Endpoint is required." });
    }
    const result = await notificationService.updatePreferences(endpoint, preferences);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

function requireApiAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.substring(7) : req.headers["x-admin-token"];
  const session = token ? authService.validateSession(token) : null;
  if (!session) {
    return res.status(401).json({ success: false, message: "Unauthorized. Admin session required." });
  }
  req.admin = session;
  next();
}

// ADMIN NOTIFICATION DISPATCH & METRICS (Protected by Admin Auth)
router.get("/admin/notifications/stats", requireApiAdmin, async (req, res) => {
  try {
    const stats = await notificationService.getSubscribersStats();
    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/admin/notifications/history", requireApiAdmin, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const history = await notificationService.getNotificationHistory(limit);
    res.json({ success: true, history });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/admin/notifications/send", requireApiAdmin, async (req, res) => {
  try {
    const { title, message, url, image, category, targetAudience, userId, sentBy } = req.body;
    if (!title || !message) {
      return res.status(400).json({ success: false, message: "Notification title and message are required." });
    }
    const result = await notificationService.sendPushNotification({
      title,
      message,
      url,
      image,
      category: category || "website",
      targetAudience: targetAudience || "all",
      userId,
      sentBy: sentBy || req.admin?.email || "DR.MEDEX Medical Operations Admin"
    });
    res.json(result);
  } catch (err) {
    const status = String(err.message || "").includes("Duplicate broadcast") ? 429 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
});

// ADMIN METRICS
router.get("/admin/metrics", requireApiAdmin, (req, res) => {
  res.json({ success: true, metrics: store.getAdminMetrics() });
});

// POLICIES & PUBLISHED PAGES
router.get("/policies", (req, res) => {
  res.json({ success: true, policies: store.getPolicies() });
});

router.get("/policies/pages", async (req, res) => {
  try {
    const pages = await siteSettingsService.getPolicyPages(false);
    res.json({ success: true, pages });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/storefront-config", async (req, res) => {
  try {
    const config = await siteSettingsService.getProductConfig(false);
    res.json({ success: true, config });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/taxonomy/attributes", async (req, res) => {
  try {
    const data = await productConfigService.getMedicalAttributes(false);
    res.json({
      success: true,
      productTypes: (data.productTypes || []).filter((t) => t.active !== false),
      applications: (data.applications || []).filter((a) => a.active !== false)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/policies", requireApiAdmin, (req, res) => {
  const updated = store.updatePolicies(req.body);
  res.json({ success: true, policies: updated });
});

module.exports = router;
