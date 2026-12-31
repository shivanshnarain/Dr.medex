/**
 * DR.MEDEX Global — Shared Company & Market Settings Service
 * Persists global company identity/HQ/contacts and international market
 * configurations in MongoDB Atlas (`site_settings` collection) with
 * safe in-memory fallback and XSS/input sanitization.
 */

const { getClient } = require("./mongoService");
const defaultCountries = require("../data/countries");

const SETTINGS_COLLECTION = "site_settings";
const COMPANY_SETTINGS_KEY = "company_settings";
const MARKET_CONFIG_KEY = "market_config";

function sanitizeText(val, maxLen = 500) {
  if (val === undefined || val === null) return "";
  return String(val)
    .replace(/<[^>]*>?/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sanitizeEmail(val, fallback = "") {
  const clean = sanitizeText(val, 160).toLowerCase();
  if (!clean) return fallback;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(clean)) {
    throw new Error(`Invalid email address format: "${clean}"`);
  }
  return clean;
}

const DEFAULT_COMPANY_SETTINGS = {
  companyName: "DR.MEDEX",
  companyTagline: "ADVANCING HEALTHCARE GLOBALLY",
  companyDescription:
    "DR.MEDEX supplies medical equipment and healthcare technology designed to support hospitals, clinics and healthcare professionals. Our product range covers electrosurgical systems, surgical equipment, operating theatre solutions, physiotherapy devices and other essential clinical equipment. We focus on dependable products, practical technical guidance and responsive customer support to help healthcare facilities make informed equipment decisions.",
  logoUrl: "",
  addressLine: "45 Healthcare Innovation Way",
  city: "Boston",
  stateRegion: "MA",
  postalCode: "02115",
  country: "USA",
  primaryHotline: "+1 (800) 849-2041",
  secondaryHotline: "+91 98110 49200",
  salesEmail: "sales@drmedex.com",
  supportEmail: "support@drmedex.com",
  updatedAt: null,
  updatedBy: null
};

const CURRENCY_LOCALE_DEFAULTS = {
  INR: "en-IN",
  USD: "en-US",
  GBP: "en-GB",
  EUR: "de-DE",
  CAD: "en-CA",
  AUD: "en-AU",
  AED: "en-AE",
  SAR: "en-SA",
  ZAR: "en-ZA",
  NGN: "en-NG",
  SGD: "en-SG",
  JPY: "ja-JP",
  CHF: "de-CH"
};

function normalizeMarketEntry(raw = {}, fallback = {}) {
  const code = sanitizeText(raw.code || fallback.code, 4).toUpperCase();
  const currency = sanitizeText(raw.currency || fallback.currency || "USD", 4).toUpperCase();
  if (!code || code.length < 2) {
    throw new Error("Market country ISO alpha-2 code is required.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new Error(`Invalid ISO 4217 currency code "${currency}" for ${code}.`);
  }
  return {
    code,
    name: sanitizeText(raw.name || fallback.name || code, 80) || code,
    flag: sanitizeText(raw.flag || fallback.flag || "🌐", 16) || "🌐",
    currency,
    symbol: sanitizeText(raw.symbol || fallback.symbol || currency, 10) || currency,
    dialCode: sanitizeText(raw.dialCode || fallback.dialCode || "+1", 12) || "+1",
    locale: sanitizeText(raw.locale || fallback.locale || CURRENCY_LOCALE_DEFAULTS[currency] || "en-US", 20),
    postalLabel: sanitizeText(raw.postalLabel || fallback.postalLabel || "Postal Code", 40),
    stateLabel: sanitizeText(raw.stateLabel || fallback.stateLabel || "State / Region", 40),
    postalRegex: typeof (raw.postalRegex || fallback.postalRegex) === "string" ? String(raw.postalRegex || fallback.postalRegex).slice(0, 120) : "^.*$",
    defaultRate: Number(raw.defaultRate || fallback.defaultRate || 0.01156) || 0.01156,
    voltage: sanitizeText(raw.voltage || fallback.voltage || "110V–240V / 50–60Hz", 40),
    plugType: sanitizeText(raw.plugType || fallback.plugType || "Regional Standard", 40),
    leadTimeAirDays: sanitizeText(raw.leadTimeAirDays || fallback.leadTimeAirDays || "3–7 Days", 30),
    regulatoryStandards: sanitizeText(raw.regulatoryStandards || fallback.regulatoryStandards || "ISO 13485:2016 / CE", 80),
    active: raw.active !== undefined ? Boolean(raw.active) : fallback.active !== undefined ? Boolean(fallback.active) : true,
    shippingEnabled: raw.shippingEnabled !== undefined ? Boolean(raw.shippingEnabled) : fallback.shippingEnabled !== undefined ? Boolean(fallback.shippingEnabled) : true,
    roundingPolicy: sanitizeText(raw.roundingPolicy || fallback.roundingPolicy || "STANDARD", 20).toUpperCase() || "STANDARD"
  };
}

let cachedCompanySettings = { ...DEFAULT_COMPANY_SETTINGS };
let cachedCompanySettingsTime = 0;

let cachedMarkets = defaultCountries.map((c) => normalizeMarketEntry(c));
let cachedMarketsTime = 0;

function sanitizeCompanyUpdates(raw = {}, base = cachedCompanySettings) {
  const pickNonEmptyOrExisting = (key, maxLen = 400, allowEmpty = false) => {
    if (raw[key] === undefined) return base[key] || DEFAULT_COMPANY_SETTINGS[key];
    const clean = sanitizeText(raw[key], maxLen);
    if (!clean && !allowEmpty) {
      return base[key] || DEFAULT_COMPANY_SETTINGS[key];
    }
    return clean;
  };

  return {
    companyName: pickNonEmptyOrExisting("companyName", 100),
    companyTagline: pickNonEmptyOrExisting("companyTagline", 140),
    companyDescription: pickNonEmptyOrExisting("companyDescription", 1200),
    logoUrl: raw.logoUrl !== undefined ? sanitizeText(raw.logoUrl, 400) : (base.logoUrl || ""),
    addressLine: pickNonEmptyOrExisting("addressLine", 200),
    city: pickNonEmptyOrExisting("city", 100),
    stateRegion: pickNonEmptyOrExisting("stateRegion", 80),
    postalCode: pickNonEmptyOrExisting("postalCode", 30),
    country: pickNonEmptyOrExisting("country", 80),
    primaryHotline: pickNonEmptyOrExisting("primaryHotline", 50),
    secondaryHotline: pickNonEmptyOrExisting("secondaryHotline", 50, true),
    salesEmail: raw.salesEmail !== undefined
      ? sanitizeEmail(raw.salesEmail, base.salesEmail || DEFAULT_COMPANY_SETTINGS.salesEmail)
      : (base.salesEmail || DEFAULT_COMPANY_SETTINGS.salesEmail),
    supportEmail: raw.supportEmail !== undefined
      ? sanitizeEmail(raw.supportEmail, base.supportEmail || DEFAULT_COMPANY_SETTINGS.supportEmail)
      : (base.supportEmail || DEFAULT_COMPANY_SETTINGS.supportEmail),
    updatedAt: base.updatedAt || null,
    updatedBy: base.updatedBy || null
  };
}

async function getCompanySettings(forceRefresh = false) {
  if (!forceRefresh && cachedCompanySettingsTime > 0 && Date.now() - cachedCompanySettingsTime < 30000) {
    return { ...cachedCompanySettings };
  }

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: COMPANY_SETTINGS_KEY });
    if (doc && doc.config) {
      cachedCompanySettings = sanitizeCompanyUpdates(doc.config, DEFAULT_COMPANY_SETTINGS);
      cachedCompanySettingsTime = Date.now();
      return { ...cachedCompanySettings };
    }
  } catch (err) {
    // Offline/unit-test safe fallback
  }

  cachedCompanySettingsTime = Date.now();
  return { ...cachedCompanySettings };
}

async function updateCompanySettings(updates = {}, adminEmail = "Admin") {
  const current = await getCompanySettings(true);
  const next = sanitizeCompanyUpdates(updates, current);
  next.updatedAt = new Date().toISOString();
  next.updatedBy = sanitizeText(adminEmail, 120) || "Admin";
  cachedCompanySettings = next;
  cachedCompanySettingsTime = Date.now();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: COMPANY_SETTINGS_KEY },
      { $set: { key: COMPANY_SETTINGS_KEY, config: next, updatedAt: next.updatedAt } },
      { upsert: true }
    );
  } catch (err) {
    // Graceful fallback
  }

  return { ...next };
}

async function getMarkets(includeInactive = false, forceRefresh = false) {
  if (!forceRefresh && cachedMarketsTime > 0 && Date.now() - cachedMarketsTime < 30000) {
    return (includeInactive ? cachedMarkets : cachedMarkets.filter((m) => m.active !== false)).map((m) => ({ ...m }));
  }

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: MARKET_CONFIG_KEY });
    if (doc && Array.isArray(doc.markets) && doc.markets.length > 0) {
      cachedMarkets = doc.markets.map((m) => normalizeMarketEntry(m));
      cachedMarketsTime = Date.now();
      return (includeInactive ? cachedMarkets : cachedMarkets.filter((m) => m.active !== false)).map((m) => ({ ...m }));
    }
  } catch (err) {
    // Offline fallback
  }

  cachedMarketsTime = Date.now();
  return (includeInactive ? cachedMarkets : cachedMarkets.filter((m) => m.active !== false)).map((m) => ({ ...m }));
}

async function upsertMarket(marketInput = {}, adminEmail = "Admin") {
  const currentList = await getMarkets(true, true);
  const upperCode = sanitizeText(marketInput.code, 4).toUpperCase();
  const existingIdx = currentList.findIndex((m) => m.code === upperCode);
  const baseEntry = existingIdx >= 0 ? currentList[existingIdx] : {};
  const normalized = normalizeMarketEntry(marketInput, baseEntry);

  const nextList = [...currentList];
  if (existingIdx >= 0) {
    nextList[existingIdx] = normalized;
  } else {
    nextList.push(normalized);
  }

  await saveMarkets(nextList, adminEmail);
  return { market: normalized, markets: nextList };
}

async function saveMarkets(marketsList = [], adminEmail = "Admin") {
  if (!Array.isArray(marketsList) || marketsList.length === 0) {
    throw new Error("Markets configuration list must contain at least one country.");
  }
  const dedupedMap = new Map();
  for (const item of marketsList) {
    const norm = normalizeMarketEntry(item);
    dedupedMap.set(norm.code, norm);
  }
  const sanitizedList = Array.from(dedupedMap.values());
  const now = new Date().toISOString();
  cachedMarkets = sanitizedList;
  cachedMarketsTime = Date.now();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: MARKET_CONFIG_KEY },
      {
        $set: {
          key: MARKET_CONFIG_KEY,
          markets: sanitizedList,
          updatedAt: now,
          updatedBy: sanitizeText(adminEmail, 120) || "Admin"
        }
      },
      { upsert: true }
    );
  } catch (err) {
    // Offline fallback
  }

  return sanitizedList;
}

const DEFAULT_PRODUCT_CONFIG = {
  defaultSortOrder: "newest",
  productsPerPage: 24,
  showOutOfStockProducts: true,
  defaultStockStatus: "IN_STOCK",
  outOfStockBehavior: "SHOW_BADGE",
  defaultProductVisibility: "ACTIVE",
  categoryVisibility: "ACTIVE_WITH_PRODUCTS",
  searchBehavior: "TITLE_SKU_MODEL_APP",
  enforceSkuUniqueness: true,
  requireDescriptionsAndSpecs: true,
  enforceMediaDimensions: true,
  showFeaturedBadges: true,
  showBestsellerBadges: true,
  seoTitleSuffix: " | DR.MEDEX Medical Equipment",
  defaultMetaDescription:
    "Clinical-grade medical, surgical, physiotherapy, and hospital equipment supplied globally by DR.MEDEX.",
  sitemapInclusion: "ACTIVE_AND_APPROVED_ONLY",
  updatedAt: null,
  updatedBy: null
};

const DEFAULT_POLICY_PAGES = [
  {
    slug: "about",
    title: "About DR.MEDEX",
    subtitle: "Institutional Medical Equipment & Clinical Solutions",
    routePath: "/about",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "privacy-policy",
    title: "Privacy & Data Protection Policy",
    subtitle: "Compliance with Data Protection & Facility Confidentiality Protocols",
    routePath: "/privacy-policy",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "terms-conditions",
    title: "Terms & Conditions of Commercial Sale",
    subtitle: "Standard International Terms for Medical Technology Procurement",
    routePath: "/terms-conditions",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "shipping-policy",
    title: "International Air Freight & Shipping Policy",
    subtitle: "Export Packaging Standards, Air Freight Lead Times & Customs Documentation",
    routePath: "/shipping-policy",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "warranty-policy",
    title: "Warranty & Clinical Support Policy",
    subtitle: "OEM Manufacturer Coverage for Clinical Instruments",
    routePath: "/warranty-policy",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "payment-policy",
    title: "International Payment & Wire Policy",
    subtitle: "Payment Gateways, Currency Conversion & Remittance Guidelines",
    routePath: "/payment-policy",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "cookie-policy",
    title: "Cookie & Session Compliance Policy",
    subtitle: "Essential Storefront Cart, Currency & Authentication Storage",
    routePath: "/cookie-policy",
    status: "published",
    requiresBusinessApproval: false,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "returns-refund",
    title: "Returns & Refund Policy",
    subtitle: "Inspection & Return Authorization Guidelines (Requires Business Approval)",
    routePath: "/warranty-policy",
    status: "draft",
    requiresBusinessApproval: true,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "cancellation-policy",
    title: "Order Cancellation Policy",
    subtitle: "Pre-Dispatch Cancellation & Refund Rules (Requires Business Approval)",
    routePath: "/terms-conditions",
    status: "draft",
    requiresBusinessApproval: true,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "disclaimer",
    title: "Medical & Regulatory Disclaimer",
    subtitle: "Clinical Operator Responsibility & Regulatory Notice (Requires Business Approval)",
    routePath: "/terms-conditions",
    status: "draft",
    requiresBusinessApproval: true,
    content: "",
    updatedAt: null,
    updatedBy: null
  },
  {
    slug: "faq",
    title: "Hospital & Clinic Procurement FAQ",
    subtitle: "Frequently Asked Procurement, Shipping & Service Questions (Draft)",
    routePath: "/about",
    status: "draft",
    requiresBusinessApproval: true,
    content: "",
    updatedAt: null,
    updatedBy: null
  }
];

let cachedProductConfig = { ...DEFAULT_PRODUCT_CONFIG };
let cachedProductConfigTime = 0;

let cachedPolicyPages = DEFAULT_POLICY_PAGES.map((p) => ({ ...p }));
let cachedPolicyPagesTime = 0;

function sanitizeProductConfig(raw = {}, base = cachedProductConfig) {
  const validSorts = ["newest", "price_asc", "price_desc", "featured"];
  const validStock = ["IN_STOCK", "MADE_TO_ORDER", "OUT_OF_STOCK"];
  const validOos = ["SHOW_BADGE", "HIDE_FROM_LISTING", "CONTACT_TO_ORDER"];

  const perPageNum = Number(raw.productsPerPage ?? base.productsPerPage ?? 24);
  return {
    defaultSortOrder: validSorts.includes(raw.defaultSortOrder) ? raw.defaultSortOrder : base.defaultSortOrder || "newest",
    productsPerPage: Number.isFinite(perPageNum) ? Math.min(60, Math.max(8, Math.round(perPageNum))) : 24,
    showOutOfStockProducts:
      raw.showOutOfStockProducts !== undefined ? Boolean(raw.showOutOfStockProducts) : Boolean(base.showOutOfStockProducts),
    defaultStockStatus: validStock.includes(raw.defaultStockStatus) ? raw.defaultStockStatus : base.defaultStockStatus || "IN_STOCK",
    outOfStockBehavior: validOos.includes(raw.outOfStockBehavior) ? raw.outOfStockBehavior : base.outOfStockBehavior || "SHOW_BADGE",
    enforceSkuUniqueness:
      raw.enforceSkuUniqueness !== undefined ? Boolean(raw.enforceSkuUniqueness) : Boolean(base.enforceSkuUniqueness),
    requireDescriptionsAndSpecs:
      raw.requireDescriptionsAndSpecs !== undefined
        ? Boolean(raw.requireDescriptionsAndSpecs)
        : Boolean(base.requireDescriptionsAndSpecs),
    enforceMediaDimensions:
      raw.enforceMediaDimensions !== undefined ? Boolean(raw.enforceMediaDimensions) : Boolean(base.enforceMediaDimensions),
    showFeaturedBadges:
      raw.showFeaturedBadges !== undefined ? Boolean(raw.showFeaturedBadges) : Boolean(base.showFeaturedBadges),
    showBestsellerBadges:
      raw.showBestsellerBadges !== undefined ? Boolean(raw.showBestsellerBadges) : Boolean(base.showBestsellerBadges),
    defaultProductVisibility:
      raw.defaultProductVisibility === "INACTIVE" ? "INACTIVE" : base.defaultProductVisibility || "ACTIVE",
    categoryVisibility: ["ALL_ACTIVE", "ACTIVE_WITH_PRODUCTS"].includes(raw.categoryVisibility)
      ? raw.categoryVisibility
      : base.categoryVisibility || "ACTIVE_WITH_PRODUCTS",
    searchBehavior: ["TITLE_ONLY", "TITLE_SKU", "TITLE_SKU_MODEL_APP"].includes(raw.searchBehavior)
      ? raw.searchBehavior
      : base.searchBehavior || "TITLE_SKU_MODEL_APP",
    seoTitleSuffix: sanitizeText(raw.seoTitleSuffix ?? base.seoTitleSuffix ?? "", 100),
    defaultMetaDescription: sanitizeText(raw.defaultMetaDescription ?? base.defaultMetaDescription ?? "", 320),
    sitemapInclusion: ["ACTIVE_AND_APPROVED_ONLY", "ALL_ACTIVE"].includes(raw.sitemapInclusion)
      ? raw.sitemapInclusion
      : base.sitemapInclusion || "ACTIVE_AND_APPROVED_ONLY",
    updatedAt: base.updatedAt || null,
    updatedBy: base.updatedBy || null
  };
}

async function getProductConfig(forceRefresh = false) {
  if (!forceRefresh && cachedProductConfigTime > 0 && Date.now() - cachedProductConfigTime < 30000) {
    return { ...cachedProductConfig };
  }
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: "product_configuration" });
    if (doc && doc.config) {
      cachedProductConfig = sanitizeProductConfig(doc.config, DEFAULT_PRODUCT_CONFIG);
      cachedProductConfigTime = Date.now();
      return { ...cachedProductConfig };
    }
  } catch {}
  cachedProductConfigTime = Date.now();
  return { ...cachedProductConfig };
}

async function updateProductConfig(updates = {}, adminEmail = "Admin") {
  const current = await getProductConfig(true);
  const next = sanitizeProductConfig(updates, current);
  next.updatedAt = new Date().toISOString();
  next.updatedBy = sanitizeText(adminEmail, 120) || "Admin";
  cachedProductConfig = next;
  cachedProductConfigTime = Date.now();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: "product_configuration" },
      { $set: { key: "product_configuration", config: next, updatedAt: next.updatedAt } },
      { upsert: true }
    );
  } catch {}

  return { ...next };
}

function sanitizePolicyContent(val, maxLen = 12000) {
  if (val === undefined || val === null) return "";
  return String(val)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .trim()
    .slice(0, maxLen);
}

async function getPolicyPages(includeDrafts = true, forceRefresh = false) {
  if (!forceRefresh && cachedPolicyPagesTime > 0 && Date.now() - cachedPolicyPagesTime < 30000) {
    return (includeDrafts ? cachedPolicyPages : cachedPolicyPages.filter((p) => p.status === "published")).map((p) => ({ ...p }));
  }
  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: "policy_pages" });
    if (doc && Array.isArray(doc.pages) && doc.pages.length > 0) {
      const bySlug = new Map(doc.pages.map((p) => [p.slug, p]));
      cachedPolicyPages = DEFAULT_POLICY_PAGES.map((def) => {
        const saved = bySlug.get(def.slug);
        return saved
          ? {
              ...def,
              title: sanitizeText(saved.title || def.title, 160) || def.title,
              subtitle: sanitizeText(saved.subtitle ?? def.subtitle, 240),
              content: sanitizePolicyContent(saved.content ?? def.content),
              status: saved.status === "published" ? "published" : saved.status === "draft" ? "draft" : def.status,
              updatedAt: saved.updatedAt || null,
              updatedBy: saved.updatedBy || null
            }
          : { ...def };
      });
      cachedPolicyPagesTime = Date.now();
      return (includeDrafts ? cachedPolicyPages : cachedPolicyPages.filter((p) => p.status === "published")).map((p) => ({ ...p }));
    }
  } catch {}
  cachedPolicyPagesTime = Date.now();
  return (includeDrafts ? cachedPolicyPages : cachedPolicyPages.filter((p) => p.status === "published")).map((p) => ({ ...p }));
}

async function updatePolicyPage(slug, updates = {}, adminEmail = "Admin") {
  const cleanSlug = sanitizeText(slug, 60).toLowerCase();
  const currentList = await getPolicyPages(true, true);
  const idx = currentList.findIndex((p) => p.slug === cleanSlug);
  if (idx === -1) {
    throw new Error(`Policy page "${cleanSlug}" was not found.`);
  }
  const base = currentList[idx];
  const nextTitle = sanitizeText(updates.title ?? base.title, 160);
  if (!nextTitle) {
    throw new Error("Policy page title cannot be empty.");
  }
  const nextStatus = updates.status === "published" || updates.status === "draft" ? updates.status : base.status;
  const nextPage = {
    ...base,
    title: nextTitle,
    subtitle: sanitizeText(updates.subtitle ?? base.subtitle, 240),
    content: sanitizePolicyContent(updates.content !== undefined ? updates.content : base.content),
    status: nextStatus,
    requiresBusinessApproval: nextStatus === "draft" ? base.requiresBusinessApproval : false,
    updatedAt: new Date().toISOString(),
    updatedBy: sanitizeText(adminEmail, 120) || "Admin"
  };

  const nextList = [...currentList];
  nextList[idx] = nextPage;
  cachedPolicyPages = nextList;
  cachedPolicyPagesTime = Date.now();

  try {
    const client = await getClient();
    const db = client.db(process.env.MONGODB_DB || "drmedex");
    await db.collection(SETTINGS_COLLECTION).updateOne(
      { key: "policy_pages" },
      { $set: { key: "policy_pages", pages: nextList, updatedAt: nextPage.updatedAt } },
      { upsert: true }
    );
  } catch {}

  return nextPage;
}

module.exports = {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_PRODUCT_CONFIG,
  sanitizeText,
  sanitizeEmail,
  sanitizeCompanyUpdates,
  normalizeMarketEntry,
  getCompanySettings,
  updateCompanySettings,
  getMarkets,
  upsertMarket,
  saveMarkets,
  getProductConfig,
  updateProductConfig,
  getPolicyPages,
  updatePolicyPage
};
