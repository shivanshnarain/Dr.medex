import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Sliders,
  Layers,
  FileText,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
  Search,
  Save,
  ShieldCheck,
  ArrowRight,
  Plus,
  CreditCard,
  Lock,
  Eye,
  X
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Category, Country } from "../types";
import { DEFAULT_COMPANY_SETTINGS, CompanySettings } from "../context/CompanySettingsContext";
import { REQUIRED_PRODUCT_IMAGE_WIDTH, REQUIRED_PRODUCT_IMAGE_HEIGHT } from "../lib/imageUtils";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface ProductConfigSettings {
  defaultSortOrder: "newest" | "price_asc" | "price_desc" | "featured";
  productsPerPage: number;
  showOutOfStockProducts: boolean;
  defaultStockStatus: "IN_STOCK" | "MADE_TO_ORDER" | "OUT_OF_STOCK";
  outOfStockBehavior: "SHOW_BADGE" | "HIDE_FROM_LISTING" | "CONTACT_TO_ORDER";
  enforceSkuUniqueness: boolean;
  requireDescriptionsAndSpecs: boolean;
  enforceMediaDimensions: boolean;
  showFeaturedBadges: boolean;
  showBestsellerBadges: boolean;
  seoTitleSuffix: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

const DEFAULT_PRODUCT_CONFIG: ProductConfigSettings = {
  defaultSortOrder: "newest",
  productsPerPage: 24,
  showOutOfStockProducts: true,
  defaultStockStatus: "IN_STOCK",
  outOfStockBehavior: "SHOW_BADGE",
  enforceSkuUniqueness: true,
  requireDescriptionsAndSpecs: true,
  enforceMediaDimensions: true,
  showFeaturedBadges: true,
  showBestsellerBadges: true,
  seoTitleSuffix: " | DR.MEDEX Medical Equipment"
};

/* ============================================================================
 * 1. PRODUCT CONFIGURATION (/admin/product-configuration)
 * ==========================================================================*/
export const AdminProductConfigPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const cachedConfig = readAdminCache<ProductConfigSettings>("product_config");
  const cachedHier = readAdminCache<Record<string, any>>("catalogue_hierarchy");
  const cachedCats = readAdminCache<Category[]>("categories_all");

  const [config, setConfig] = useState<ProductConfigSettings>(() => ({
    ...DEFAULT_PRODUCT_CONFIG,
    ...(cachedConfig || {})
  }));
  const [hierarchy, setHierarchy] = useState<Record<string, any>>(cachedHier || {});
  const [categories, setCategories] = useState<Category[]>(cachedCats || []);
  const [isLoading, setIsLoading] = useState(!cachedConfig);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [sampleCat, setSampleCat] = useState("ot-lights");
  const [sampleSub, setSampleSub] = useState("");
  const [sampleName, setSampleName] = useState("Surgical Lumina Pro");
  const [generatedSku, setGeneratedSku] = useState<string>("");
  const [isGeneratingSku, setIsGeneratingSku] = useState(false);

  const loadConfigData = useCallback(
    async (forceRefresh = false) => {
      if (!cachedConfig) setIsLoading(true);
      try {
        const [cfgRes, hierData, catData] = await Promise.all([
          fetchWithAdminCache(
            "product_config",
            async () => {
              const res = await adminFetch("/api/admin/product-configuration");
              if (!res.ok) return null;
              const j = await res.json();
              return j?.success && j.config ? j.config : null;
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "catalogue_hierarchy",
            async () => {
              const res = await adminFetch("/api/admin/catalogue/hierarchy");
              if (!res.ok) return null;
              const j = await res.json();
              return j?.success && j.hierarchy ? j.hierarchy : {};
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "categories_all",
            async () => {
              const res = await fetch("/api/categories?includeInactive=true");
              if (!res.ok) return null;
              const j = await res.json();
              return j?.success && Array.isArray(j.categories) ? j.categories : [];
            },
            { forceRefresh }
          )
        ]);
        if (cfgRes) setConfig((prev) => ({ ...prev, ...cfgRes }));
        if (hierData) setHierarchy(hierData);
        if (Array.isArray(catData)) setCategories(catData);
      } catch (e) {
        console.error("Failed to load product configuration:", e);
      } finally {
        setIsLoading(false);
      }
    },
    [adminFetch, cachedConfig]
  );

  useEffect(() => {
    loadConfigData(false);
  }, [loadConfigData]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (config.productsPerPage < 8 || config.productsPerPage > 60) {
      setNotice({ type: "error", text: "Products per page must be between 8 and 60." });
      return;
    }
    setIsSaving(true);
    setNotice(null);
    try {
      const res = await adminFetch("/api/admin/product-configuration", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && json.config) {
        setConfig((prev) => ({ ...prev, ...json.config }));
        invalidateAdminCache("product_config");
        setNotice({ type: "success", text: "Product & storefront rules saved persistently to MongoDB Atlas." });
      } else {
        setNotice({ type: "error", text: json?.message || "Failed to save product configuration." });
      }
    } catch (err: any) {
      setNotice({ type: "error", text: err?.message || "Network error saving configuration." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestSku = async () => {
    setIsGeneratingSku(true);
    try {
      const res = await adminFetch(
        `/api/admin/products/generate-sku?category=${encodeURIComponent(sampleCat)}&subcategory=${encodeURIComponent(sampleSub)}&productName=${encodeURIComponent(sampleName)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.sku) setGeneratedSku(data.sku);
      }
    } finally {
      setIsGeneratingSku(false);
    }
  };

  const hierarchyEntries = useMemo(() => Object.entries(hierarchy || {}), [hierarchy]);
  const selectedSubcategories = useMemo(() => hierarchy[sampleCat]?.subcategories || [], [hierarchy, sampleCat]);

  return (
    <AdminLayout
      title="Product Configuration"
      titleClassName="text-[#2D5A4A]"
      subtitle="Configure product display behaviour, SKU/media validation rules, inventory status defaults, and storefront defaults."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Products", href: "/admin/products" }, { label: "Product Configuration" }]}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadConfigData(true)}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] rounded-lg text-xs font-bold text-black bg-white cursor-pointer"
          >
            <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <Link
            to="/admin/categories"
            className="flex items-center gap-2 px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white rounded-lg text-xs font-bold"
          >
            <Layers size={13} />
            <span>Manage Categories</span>
          </Link>
        </div>
      }
    >
      <div className="space-y-6 bg-white text-black">
        {notice && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              notice.type === "success"
                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        <form onSubmit={handleSaveConfig} className="space-y-5">
          {/* 1. Product Display Configuration */}
          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
            <div className="border-b border-neutral-200 pb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-black">1. Product Display &amp; Storefront Configuration</h2>
                <p className="text-xs text-neutral-600">Controls default storefront listing order, pagination, badges, and SEO title formatting.</p>
              </div>
              <span className="text-[11px] font-mono text-neutral-500">
                {categories.length || hierarchyEntries.length} categories active
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-bold mb-1">Default Product Sorting</label>
                <select
                  value={config.defaultSortOrder}
                  onChange={(e) => setConfig((c) => ({ ...c, defaultSortOrder: e.target.value as any }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="newest">Newest Arrivals First</option>
                  <option value="featured">Featured / Clinical Priority</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                </select>
              </div>

              <div>
                <label className="block font-bold mb-1">Products Per Storefront Page (8–60)</label>
                <input
                  type="number"
                  min={8}
                  max={60}
                  value={config.productsPerPage}
                  onChange={(e) => setConfig((c) => ({ ...c, productsPerPage: Number(e.target.value) || 24 }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-bold mb-1">SEO Title Suffix</label>
                <input
                  type="text"
                  maxLength={100}
                  value={config.seoTitleSuffix}
                  onChange={(e) => setConfig((c) => ({ ...c, seoTitleSuffix: e.target.value }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-xs">
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showFeaturedBadges}
                  onChange={(e) => setConfig((c) => ({ ...c, showFeaturedBadges: e.target.checked }))}
                  className="accent-[#2D5A4A]"
                />
                <span>Display Featured Equipment Badges</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showBestsellerBadges}
                  onChange={(e) => setConfig((c) => ({ ...c, showBestsellerBadges: e.target.checked }))}
                  className="accent-[#2D5A4A]"
                />
                <span>Display Bestseller Badges</span>
              </label>
            </div>
          </section>

          {/* 2. Product Information & Media Rules */}
          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
            <div className="border-b border-neutral-200 pb-3">
              <h2 className="text-sm font-extrabold text-black">2. Product Information &amp; Validation Rules</h2>
              <p className="text-xs text-neutral-600">
                Enforces unique SKUs, technical specifications, and {REQUIRED_PRODUCT_IMAGE_WIDTH}×{REQUIRED_PRODUCT_IMAGE_HEIGHT}px gallery integrity.
              </p>
            </div>

            <div className="flex flex-wrap gap-5 text-xs">
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enforceSkuUniqueness}
                  onChange={(e) => setConfig((c) => ({ ...c, enforceSkuUniqueness: e.target.checked }))}
                  className="accent-[#2D5A4A]"
                />
                <span>Enforce Unique SKU &amp; Model Numbers</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.requireDescriptionsAndSpecs}
                  onChange={(e) => setConfig((c) => ({ ...c, requireDescriptionsAndSpecs: e.target.checked }))}
                  className="accent-[#2D5A4A]"
                />
                <span>Require Clinical Descriptions &amp; Specifications</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enforceMediaDimensions}
                  onChange={(e) => setConfig((c) => ({ ...c, enforceMediaDimensions: e.target.checked }))}
                  className="accent-[#2D5A4A]"
                />
                <span>Enforce {REQUIRED_PRODUCT_IMAGE_WIDTH}×{REQUIRED_PRODUCT_IMAGE_HEIGHT} Product Media Check</span>
              </label>
            </div>
          </section>

          {/* 3. Inventory Configuration */}
          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
            <div className="border-b border-neutral-200 pb-3">
              <h2 className="text-sm font-extrabold text-black">3. Inventory Configuration</h2>
              <p className="text-xs text-neutral-600">Default availability and storefront handling for out-of-stock equipment.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-bold mb-1">Default Stock Status for New Products</label>
                <select
                  value={config.defaultStockStatus}
                  onChange={(e) => setConfig((c) => ({ ...c, defaultStockStatus: e.target.value as any }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="IN_STOCK">In Stock (Immediate Dispatch)</option>
                  <option value="MADE_TO_ORDER">Made to Order (Lead Time)</option>
                  <option value="OUT_OF_STOCK">Out of Stock</option>
                </select>
              </div>

              <div>
                <label className="block font-bold mb-1">Out-of-Stock Storefront Behaviour</label>
                <select
                  value={config.outOfStockBehavior}
                  onChange={(e) => setConfig((c) => ({ ...c, outOfStockBehavior: e.target.value as any }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="SHOW_BADGE">Show Out-of-Stock Badge</option>
                  <option value="CONTACT_TO_ORDER">Show Request Quote / Lead Time</option>
                  <option value="HIDE_FROM_LISTING">Hide From Public Listing</option>
                </select>
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showOutOfStockProducts}
                    onChange={(e) => setConfig((c) => ({ ...c, showOutOfStockProducts: e.target.checked }))}
                    className="accent-[#2D5A4A]"
                  />
                  <span>Keep Out-of-Stock Products Visible</span>
                </label>
              </div>
            </div>

            <div className="pt-3 border-t border-neutral-200 flex items-center justify-between flex-wrap gap-2">
              <span className="text-[11px] text-neutral-500">
                {config.updatedAt ? `Last saved: ${new Date(config.updatedAt).toLocaleString()} by ${config.updatedBy || "Admin"}` : "Using standard platform defaults"}
              </span>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Save size={14} />
                <span>{isSaving ? "Saving..." : "Save Product Configuration"}</span>
              </button>
            </div>
          </section>
        </form>

        {/* Live SKU Pattern Tester */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
                <Sliders size={15} className="text-[#2D5A4A]" />
                <span>SKU Generator &amp; Taxonomy Preview</span>
              </h2>
              <p className="text-xs text-neutral-600 mt-0.5">Verify canonical SKU generation across active categories.</p>
            </div>
            <Link to="/admin/products/new" className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2D5A4A] hover:underline">
              <Plus size={13} />
              <span>Add Product</span>
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">Primary Category</label>
              <select
                value={sampleCat}
                onChange={(e) => {
                  setSampleCat(e.target.value);
                  setSampleSub("");
                }}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
              >
                {hierarchyEntries.map(([key, val]) => (
                  <option key={key} value={key}>
                    {val.name || key} ({val.code || key.slice(0, 3).toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Subcategory</label>
              <select
                value={sampleSub}
                onChange={(e) => setSampleSub(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
              >
                <option value="">General (GEN)</option>
                {selectedSubcategories.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Sample Name</label>
              <input
                type="text"
                value={sampleName}
                onChange={(e) => setSampleName(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleTestSku}
                disabled={isGeneratingSku}
                className="w-full px-4 py-2 bg-neutral-900 hover:bg-black text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
              >
                {isGeneratingSku ? "Generating..." : "Test SKU Pattern"}
              </button>
            </div>
          </div>

          {generatedSku && (
            <div className="p-3 rounded-lg bg-[#F3F8EE] border border-[#7AA05A] flex items-center justify-between text-xs text-[#2D5A4A]">
              <span>
                Generated SKU: <strong className="font-mono text-sm ml-1">{generatedSku}</strong>
              </span>
              <CheckCircle2 size={15} />
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
};

/* ============================================================================
 * 2. WEBSITE CONTENT (/admin/website-content)
 * ==========================================================================*/
interface PolicyPageRecord {
  slug: string;
  title: string;
  subtitle: string;
  routePath: string;
  status: "published" | "draft";
  requiresBusinessApproval?: boolean;
  content: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export const AdminWebsiteContentPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const cachedWeb = readAdminCache<any>("website_content_overview");

  const [companySettings, setCompanySettings] = useState<CompanySettings>(() => ({
    ...DEFAULT_COMPANY_SETTINGS,
    ...(cachedWeb?.companySettings || {})
  }));
  const [policies, setPolicies] = useState<{
    announcementBar: string;
    supportEmail: string;
    salesEmail: string;
    hotline: string;
    whatsapp: string;
    headquarters: string;
  }>(() => ({
    announcementBar: "",
    supportEmail: "",
    salesEmail: "",
    hotline: "",
    whatsapp: "",
    headquarters: "",
    ...(cachedWeb?.policies || {})
  }));
  const [policyPages, setPolicyPages] = useState<PolicyPageRecord[]>(() => cachedWeb?.policyPages || []);
  const [editingSlug, setEditingSlug] = useState<string>(() => cachedWeb?.policyPages?.[0]?.slug || "");
  const [previewOpen, setPreviewOpen] = useState(false);

  const [isLoading, setIsLoading] = useState(!cachedWeb);
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [isSavingPolicies, setIsSavingPolicies] = useState(false);
  const [isSavingPage, setIsSavingPage] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadContent = useCallback(
    async (forceRefresh = false) => {
      if (!readAdminCache("website_content_overview")) setIsLoading(true);
      try {
        const data = await fetchWithAdminCache(
          "website_content_overview",
          async () => {
            const [companyRes, polRes, pagesRes] = await Promise.all([
              adminFetch("/api/admin/company-settings").catch(() => null),
              fetch("/api/policies").catch(() => null),
              adminFetch("/api/admin/policy-pages").catch(() => null)
            ]);
            const cData = companyRes && companyRes.ok ? await companyRes.json().catch(() => null) : null;
            const pData = polRes && polRes.ok ? await polRes.json().catch(() => null) : null;
            const pgData = pagesRes && pagesRes.ok ? await pagesRes.json().catch(() => null) : null;
            return {
              companySettings: cData?.success && cData.settings ? cData.settings : null,
              policies: pData?.success && pData.policies ? pData.policies : null,
              policyPages: pgData?.success && Array.isArray(pgData.pages) ? pgData.pages : []
            };
          },
          { forceRefresh }
        );
        if (data?.companySettings) setCompanySettings((prev) => ({ ...prev, ...data.companySettings }));
        if (data?.policies) setPolicies((prev) => ({ ...prev, ...data.policies }));
        if (Array.isArray(data?.policyPages)) {
          setPolicyPages(data.policyPages);
          setEditingSlug((prev) => prev || data.policyPages[0]?.slug || "");
        }
      } finally {
        setIsLoading(false);
      }
    },
    [adminFetch]
  );

  useEffect(() => {
    loadContent(false);
    return subscribeAdminCacheKey("website_content_overview", () => {
      const fresh = readAdminCache<any>("website_content_overview");
      if (fresh) {
        if (fresh.companySettings) setCompanySettings((prev) => ({ ...prev, ...fresh.companySettings }));
        if (fresh.policies) setPolicies((prev) => ({ ...prev, ...fresh.policies }));
        if (Array.isArray(fresh.policyPages)) {
          setPolicyPages(fresh.policyPages);
          setEditingSlug((prev) => prev || fresh.policyPages[0]?.slug || "");
        }
        setIsLoading(false);
      }
    });
  }, [loadContent]);

  const activePolicyPage = useMemo(
    () => policyPages.find((p) => p.slug === editingSlug) || null,
    [policyPages, editingSlug]
  );

  const updateActivePageField = (patch: Partial<PolicyPageRecord>) => {
    setPolicyPages((prev) => prev.map((p) => (p.slug === editingSlug ? { ...p, ...patch } : p)));
  };

  const handleSaveCompanySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companySettings.companyName.trim() || !companySettings.supportEmail.trim()) {
      setFeedback({ type: "error", text: "Company name and support email are required." });
      return;
    }
    setIsSavingCompany(true);
    setFeedback(null);
    try {
      const res = await adminFetch("/api/admin/company-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(companySettings)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data.settings) {
        setCompanySettings((prev) => ({ ...prev, ...data.settings }));
        invalidateAdminCache("website_content");
        window.dispatchEvent(new CustomEvent("drmedex_company_settings_updated", { detail: data.settings }));
        setFeedback({ type: "success", text: "Company information saved and synchronized to storefront footer." });
      } else {
        setFeedback({ type: "error", text: data?.message || "Failed to save company information." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Network error saving company information." });
    } finally {
      setIsSavingCompany(false);
    }
  };

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingPolicies(true);
    setFeedback(null);
    try {
      const res = await adminFetch("/api/admin/policies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(policies)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setPolicies((prev) => ({ ...prev, ...(data.policies || {}) }));
        setFeedback({ type: "success", text: "Announcement bar & storefront contact details updated." });
      } else {
        setFeedback({ type: "error", text: data.message || "Failed to update storefront banner." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Network error saving banner." });
    } finally {
      setIsSavingPolicies(false);
    }
  };

  const handleSavePolicyPage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePolicyPage || !activePolicyPage.title.trim()) {
      setFeedback({ type: "error", text: "Policy page title cannot be empty." });
      return;
    }
    setIsSavingPage(true);
    setFeedback(null);
    try {
      const res = await adminFetch(`/api/admin/policy-pages/${encodeURIComponent(activePolicyPage.slug)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: activePolicyPage.title,
          subtitle: activePolicyPage.subtitle,
          content: activePolicyPage.content,
          status: activePolicyPage.status
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data.page) {
        setPolicyPages((prev) => prev.map((p) => (p.slug === data.page.slug ? data.page : p)));
        setFeedback({ type: "success", text: `"${data.page.title}" saved (${data.page.status}). Live storefront synced.` });
      } else {
        setFeedback({ type: "error", text: data?.message || "Failed to save policy page." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Network error saving policy page." });
    } finally {
      setIsSavingPage(false);
    }
  };

  return (
    <AdminLayout
      title="Website Content"
      titleClassName="text-[#2D5A4A]"
      subtitle="Manage company identity, announcements, contact info, and legal/policy pages."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Website Content" }]}
      actions={
        <button
          type="button"
          onClick={() => loadContent(true)}
          disabled={isLoading}
          className="flex items-center gap-2 px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] rounded-lg text-xs font-bold text-black bg-white cursor-pointer"
        >
          <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="space-y-6 bg-white text-black">
        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              feedback.type === "success" ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* 1. Company Information */}
        <form onSubmit={handleSaveCompanySettings} className="bg-white rounded-xl border border-neutral-200 p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-neutral-200 pb-3 flex-wrap gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-black">1. Company Information</h2>
              <p className="text-neutral-600 mt-0.5">Saved to MongoDB Atlas and rendered on footer &amp; customer invoices.</p>
            </div>
            <button
              type="submit"
              disabled={isSavingCompany}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
            >
              <Save size={13} />
              <span>{isSavingCompany ? "Saving..." : "Save Company Info"}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-bold mb-1">Company Name *</label>
              <input
                type="text"
                required
                value={companySettings.companyName}
                onChange={(e) => setCompanySettings((s) => ({ ...s, companyName: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Tagline *</label>
              <input
                type="text"
                required
                value={companySettings.companyTagline}
                onChange={(e) => setCompanySettings((s) => ({ ...s, companyTagline: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-bold mb-1">Logo URL (leave blank for default wordmark)</label>
              <input
                type="text"
                value={companySettings.logoUrl || ""}
                onChange={(e) => setCompanySettings((s) => ({ ...s, logoUrl: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-bold mb-1">Company Overview</label>
              <textarea
                rows={3}
                value={companySettings.companyDescription}
                onChange={(e) => setCompanySettings((s) => ({ ...s, companyDescription: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-bold mb-1">Address *</label>
              <input
                type="text"
                required
                value={companySettings.addressLine}
                onChange={(e) => setCompanySettings((s) => ({ ...s, addressLine: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Country *</label>
              <input
                type="text"
                required
                value={companySettings.country}
                onChange={(e) => setCompanySettings((s) => ({ ...s, country: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Primary Hotline *</label>
              <input
                type="text"
                required
                value={companySettings.primaryHotline}
                onChange={(e) => setCompanySettings((s) => ({ ...s, primaryHotline: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Sales Email *</label>
              <input
                type="email"
                required
                value={companySettings.salesEmail}
                onChange={(e) => setCompanySettings((s) => ({ ...s, salesEmail: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Support Email *</label>
              <input
                type="email"
                required
                value={companySettings.supportEmail}
                onChange={(e) => setCompanySettings((s) => ({ ...s, supportEmail: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
          </div>
        </form>

        {/* 2. Storefront Announcement & Contact Bar */}
        <form onSubmit={handleSaveBanner} className="bg-white rounded-xl border border-neutral-200 p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-black">2. Announcements &amp; Support Channels</h2>
              <p className="text-neutral-600 mt-0.5">Live announcement bar text and public contact links.</p>
            </div>
            <button
              type="submit"
              disabled={isSavingPolicies}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
            >
              <Save size={13} />
              <span>{isSavingPolicies ? "Saving..." : "Save Banner"}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block font-bold mb-1">Announcement Bar Message</label>
              <input
                type="text"
                value={policies.announcementBar}
                onChange={(e) => setPolicies((p) => ({ ...p, announcementBar: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">WhatsApp Support</label>
              <input
                type="text"
                value={policies.whatsapp}
                onChange={(e) => setPolicies((p) => ({ ...p, whatsapp: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Support Email (Public Policies)</label>
              <input
                type="email"
                value={policies.supportEmail}
                onChange={(e) => setPolicies((p) => ({ ...p, supportEmail: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>
          </div>
        </form>

        {/* 3. Website & Legal Policy Pages Editor */}
        <section className="bg-white rounded-xl border border-neutral-200 p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
                <FileText size={16} className="text-[#2D5A4A]" />
                <span>3. Website Pages &amp; Legal Compliance Editor</span>
              </h2>
              <p className="text-neutral-600 mt-0.5">
                Edit titles, legal notices, and published states without fabricating unverified claims.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Page List */}
            <div className="lg:col-span-4 border border-neutral-200 rounded-xl divide-y divide-neutral-200 overflow-hidden">
              {policyPages.map((pg) => (
                <button
                  key={pg.slug}
                  type="button"
                  onClick={() => {
                    setEditingSlug(pg.slug);
                    setPreviewOpen(false);
                  }}
                  className={`w-full text-left p-3 flex items-center justify-between gap-2 cursor-pointer transition ${
                    editingSlug === pg.slug ? "bg-[#F3F8EE]" : "bg-white hover:bg-neutral-50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-black truncate">{pg.title}</div>
                    <div className="text-[10px] font-mono text-neutral-500">{pg.routePath}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 border ${
                      pg.status === "published"
                        ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                        : "bg-amber-50 text-amber-800 border-amber-300"
                    }`}
                  >
                    {pg.status}
                  </span>
                </button>
              ))}
            </div>

            {/* Active Editor */}
            {activePolicyPage && (
              <form onSubmit={handleSavePolicyPage} className="lg:col-span-8 border border-neutral-200 rounded-xl p-4 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-200">
                  <div>
                    <strong className="text-sm text-black">{activePolicyPage.title}</strong>
                    <div className="text-[11px] text-neutral-500">
                      Route: <code>{activePolicyPage.routePath}</code> · Updated:{" "}
                      {activePolicyPage.updatedAt ? new Date(activePolicyPage.updatedAt).toLocaleString() : "Standard Default"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewOpen((v) => !v)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 border border-neutral-300 rounded-lg font-bold hover:border-[#2D5A4A] cursor-pointer"
                    >
                      <Eye size={13} />
                      <span>{previewOpen ? "Edit Mode" : "Preview"}</span>
                    </button>
                    <a
                      href={activePolicyPage.routePath}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 border border-neutral-300 rounded-lg font-bold hover:border-[#2D5A4A]"
                    >
                      <span>Open Page</span>
                      <ExternalLink size={12} />
                    </a>
                  </div>
                </div>

                {activePolicyPage.requiresBusinessApproval && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold">
                    Draft notice: Ensure business/legal approval before changing status to Published.
                  </div>
                )}

                {previewOpen ? (
                  <div className="p-4 border border-neutral-200 rounded-lg bg-neutral-50 space-y-2 min-h-[200px]">
                    <h3 className="text-base font-extrabold text-black">{activePolicyPage.title}</h3>
                    {activePolicyPage.subtitle && <p className="text-neutral-600">{activePolicyPage.subtitle}</p>}
                    <div className="whitespace-pre-wrap text-neutral-800 leading-relaxed pt-2">
                      {activePolicyPage.content.trim() || "Uses approved live storefront default text unless custom text is entered above."}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block font-bold mb-1">Page Title *</label>
                        <input
                          type="text"
                          required
                          value={activePolicyPage.title}
                          onChange={(e) => updateActivePageField({ title: e.target.value })}
                          className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block font-bold mb-1">Publication Status</label>
                        <select
                          value={activePolicyPage.status}
                          onChange={(e) => updateActivePageField({ status: e.target.value as any })}
                          className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                        >
                          <option value="published">Published</option>
                          <option value="draft">Draft</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold mb-1">Subtitle</label>
                      <input
                        type="text"
                        value={activePolicyPage.subtitle}
                        onChange={(e) => updateActivePageField({ subtitle: e.target.value })}
                        className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">
                        Custom Policy Content (leave blank to retain verified storefront default copy)
                      </label>
                      <textarea
                        rows={7}
                        value={activePolicyPage.content}
                        onChange={(e) => updateActivePageField({ content: e.target.value })}
                        placeholder="Enter section text separated by blank lines..."
                        className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-sans"
                      />
                    </div>
                  </>
                )}

                <div className="flex justify-end pt-2 border-t border-neutral-200">
                  <button
                    type="submit"
                    disabled={isSavingPage}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Save size={13} />
                    <span>{isSavingPage ? "Saving Page..." : "Save Policy Page"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
};

/* ============================================================================
 * 3. PLATFORM SETTINGS (/admin/settings)
 * ==========================================================================*/
export const AdminSettingsPage: React.FC = () => {
  const { adminFetch, adminUser } = useAdminAuth();
  const cachedShip = readAdminCache<any>("settings_shipping");
  const cachedMkts = readAdminCache<Country[]>("settings_markets");

  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [fxTimestamp, setFxTimestamp] = useState<string>("");
  const [shippingConfig, setShippingConfig] = useState({
    enabled: false,
    chargeType: "FREE" as "FREE" | "FIXED" | "WEIGHT_BASED" | "DIMENSION_BASED",
    fixedAmountINR: 0,
    weightBaseChargeINR: 0,
    weightThresholdKg: 5,
    weightAdditionalPerUnitINR: 0,
    weightUnitKg: 1,
    dimensionBaseChargeINR: 0,
    dimensionDivisor: 5000,
    dimensionRatePerUnitINR: 0,
    explanation: "",
    ...(cachedShip || {})
  });
  const [isSavingShipping, setIsSavingShipping] = useState(false);
  const [shippingSaveNotice, setShippingSaveNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [markets, setMarkets] = useState<Country[]>(cachedMkts || []);
  const [newMarket, setNewMarket] = useState({
    code: "",
    name: "",
    flag: "🌐",
    currency: "USD",
    symbol: "$",
    locale: "en-US",
    dialCode: "+1",
    active: true,
    shippingEnabled: true
  });
  const [isSavingMarket, setIsSavingMarket] = useState(false);
  const [marketNotice, setMarketNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(!cachedShip && !cachedMkts);

  const loadSettings = useCallback(
    async (forceRefresh = false) => {
      if (!cachedShip && !cachedMkts) setIsLoading(true);
      try {
        const [fxData, shipData, mktsData] = await Promise.all([
          fetchWithAdminCache(
            "settings_fx",
            async () => {
              const res = await fetch("/api/currency/rates");
              return res.ok ? res.json() : null;
            },
            { forceRefresh }
          ).catch(() => null),
          fetchWithAdminCache(
            "settings_shipping",
            async () => {
              const res = await adminFetch("/api/admin/shipping-config");
              const j = res.ok ? await res.json().catch(() => null) : null;
              return j?.config || null;
            },
            { forceRefresh }
          ).catch(() => null),
          fetchWithAdminCache(
            "settings_markets",
            async () => {
              const res = await adminFetch("/api/admin/markets");
              const j = res.ok ? await res.json().catch(() => null) : null;
              return j?.success && Array.isArray(j.markets) ? j.markets : [];
            },
            { forceRefresh }
          ).catch(() => [])
        ]);
        if (fxData?.rates) setFxRates(fxData.rates);
        if (fxData?.lastFetchedAt) setFxTimestamp(fxData.lastFetchedAt);
        if (shipData) setShippingConfig((prev: any) => ({ ...prev, ...shipData }));
        if (Array.isArray(mktsData) && mktsData.length > 0) setMarkets(mktsData);
      } finally {
        setIsLoading(false);
      }
    },
    [adminFetch, cachedShip, cachedMkts]
  );

  useEffect(() => {
    loadSettings(false);
  }, [loadSettings]);

  const handleSaveMarketEntry = async (marketPayload: Partial<Country>) => {
    setIsSavingMarket(true);
    setMarketNotice(null);
    try {
      const res = await adminFetch("/api/admin/markets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ market: marketPayload })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && Array.isArray(data.markets)) {
        setMarkets(data.markets);
        invalidateAdminCache("settings_markets");
        setMarketNotice(`Saved market configuration for ${marketPayload.code}.`);
        window.dispatchEvent(new CustomEvent("drmedex_markets_updated"));
      } else {
        setMarketNotice(data?.message || "Failed to save market configuration.");
      }
    } catch {
      setMarketNotice("Network error updating market configuration.");
    } finally {
      setIsSavingMarket(false);
    }
  };

  const handleSaveShippingConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingShipping(true);
    setShippingSaveNotice(null);
    try {
      const res = await adminFetch("/api/admin/shipping-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(shippingConfig)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data.config) {
        setShippingConfig((prev: any) => ({ ...prev, ...data.config }));
        invalidateAdminCache("settings_shipping");
        setShippingSaveNotice({ type: "success", text: "Delivery charge rules saved successfully." });
      } else {
        setShippingSaveNotice({ type: "error", text: data?.message || "Failed to update shipping rules." });
      }
    } catch {
      setShippingSaveNotice({ type: "error", text: "Network error saving delivery charge settings." });
    } finally {
      setIsSavingShipping(false);
    }
  };

  const rateEntries = useMemo(() => Object.entries(fxRates || {}), [fxRates]);

  return (
    <AdminLayout
      title="Settings"
      titleClassName="text-[#2D5A4A]"
      subtitle="General storefront preferences, delivery fees, international markets, payments, and security."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Settings" }]}
      actions={
        <button
          type="button"
          onClick={() => loadSettings(true)}
          disabled={isLoading}
          className="flex items-center gap-2 px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] rounded-lg text-xs font-bold text-black bg-white cursor-pointer"
        >
          <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="space-y-6 bg-white text-black text-xs">
        {/* 1. General Settings & 5. Security */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
            <h2 className="text-sm font-extrabold text-black">General Settings</h2>
            <p className="text-neutral-600">
              Website identity, HQ address, hotlines, and customer-facing brand content are centrally managed inside Website Content.
            </p>
            <div className="pt-1 flex flex-wrap gap-2">
              <Link
                to="/admin/website-content"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold"
              >
                <span>Edit Company Information</span>
                <ArrowRight size={13} />
              </Link>
              <Link
                to="/admin/product-configuration"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold"
              >
                <span>Product Rules</span>
              </Link>
            </div>
          </section>

          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
            <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
              <Lock size={15} className="text-[#2D5A4A]" />
              <span>Security &amp; Access Controls</span>
            </h2>
            <div className="border border-neutral-200 rounded-lg p-3 bg-neutral-50 space-y-1">
              <div>
                Signed in as: <strong>{adminUser?.name || "Admin"}</strong> ({adminUser?.email})
              </div>
              <div>
                Role: <strong className="font-mono text-[#2D5A4A]">{adminUser?.role || "SUPER_ADMIN"}</strong> · Token-authenticated Admin session
              </div>
            </div>
            <p className="text-neutral-500">
              All API credentials and recovery diagnostics are isolated inside API &amp; Integration Center.
            </p>
          </section>
        </div>

        {/* 2. Shipping Settings */}
        <form onSubmit={handleSaveShippingConfig} className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
          <div className="px-5 py-4 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-black">Shipping Settings</h2>
              <p className="text-neutral-600 mt-0.5">Server-enforced delivery fee rules in base INR.</p>
            </div>
            <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={shippingConfig.enabled}
                onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, enabled: e.target.checked }))}
                className="w-4 h-4 accent-[#2D5A4A]"
              />
              <span>{shippingConfig.enabled ? "Delivery Charge Enabled" : "Free Delivery"}</span>
            </label>
          </div>

          <div className="p-5 space-y-4">
            {shippingSaveNotice && (
              <div
                className={`p-3 rounded-lg border font-semibold ${
                  shippingSaveNotice.type === "success"
                    ? "bg-[#F3F8EE] border-[#7AA05A] text-[#2D5A4A]"
                    : "bg-red-50 border-red-300 text-red-800"
                }`}
              >
                {shippingSaveNotice.text}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold mb-1">Delivery Charge Type</label>
                <select
                  value={shippingConfig.chargeType}
                  onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, chargeType: e.target.value as any }))}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="FREE">Free Delivery</option>
                  <option value="FIXED">Fixed Delivery Charge</option>
                  <option value="WEIGHT_BASED">Weight-Based Delivery Charge</option>
                  <option value="DIMENSION_BASED">Dimension-Based Delivery Charge</option>
                </select>
              </div>
              {shippingConfig.chargeType === "FIXED" && (
                <div>
                  <label className="block font-bold mb-1">Fixed Charge Amount (INR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={shippingConfig.fixedAmountINR}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, fixedAmountINR: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                  />
                </div>
              )}
            </div>

            {shippingConfig.chargeType === "WEIGHT_BASED" && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-neutral-50 border border-neutral-200">
                <div>
                  <label className="block font-bold mb-1">Base Charge (INR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={shippingConfig.weightBaseChargeINR}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, weightBaseChargeINR: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Threshold (kg)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={shippingConfig.weightThresholdKg}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, weightThresholdKg: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Unit Size (kg)</label>
                  <input
                    type="number"
                    min={0.1}
                    step="0.1"
                    value={shippingConfig.weightUnitKg}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, weightUnitKg: Number(e.target.value) || 1 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Extra / Unit (INR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={shippingConfig.weightAdditionalPerUnitINR}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, weightAdditionalPerUnitINR: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            )}

            {shippingConfig.chargeType === "DIMENSION_BASED" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-neutral-50 border border-neutral-200">
                <div>
                  <label className="block font-bold mb-1">Base Charge (INR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={shippingConfig.dimensionBaseChargeINR}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, dimensionBaseChargeINR: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Divisor (cm³/kg)</label>
                  <input
                    type="number"
                    min={100}
                    step="100"
                    value={shippingConfig.dimensionDivisor}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, dimensionDivisor: Number(e.target.value) || 5000 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Rate / Unit (INR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={shippingConfig.dimensionRatePerUnitINR}
                    onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, dimensionRatePerUnitINR: Number(e.target.value) || 0 }))}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block font-bold mb-1">Checkout Explanation</label>
              <input
                type="text"
                maxLength={400}
                value={shippingConfig.explanation}
                onChange={(e) => setShippingConfig((prev: any) => ({ ...prev, explanation: e.target.value }))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSavingShipping}
                className="px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {isSavingShipping ? "Saving..." : "Save Shipping Settings"}
              </button>
            </div>
          </div>
        </form>

        {/* 3. International Settings */}
        <section className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
          <div className="px-5 py-4 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-black">International Settings</h2>
              <p className="text-neutral-600 mt-0.5">Active destination markets, currencies, and live INR conversion rates.</p>
            </div>
            <span className="font-mono font-bold text-[#2D5A4A]">
              {markets.filter((m) => m.active !== false).length} Active Markets
            </span>
          </div>

          <div className="p-5 space-y-4">
            {marketNotice && (
              <div className="p-3 rounded-lg bg-[#F3F8EE] border border-[#7AA05A] text-[#2D5A4A] font-semibold">
                {marketNotice}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newMarket.code || !newMarket.name) return;
                await handleSaveMarketEntry(newMarket);
                setNewMarket({ code: "", name: "", flag: "🌐", currency: "USD", symbol: "$", locale: "en-US", dialCode: "+1", active: true, shippingEnabled: true });
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 items-end"
            >
              <div>
                <label className="block text-[10px] font-bold mb-1">ISO Code *</label>
                <input
                  type="text"
                  maxLength={3}
                  required
                  placeholder="SE"
                  value={newMarket.code}
                  onChange={(e) => setNewMarket((m) => ({ ...m, code: e.target.value.toUpperCase() }))}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded-lg bg-white font-mono uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold mb-1">Country *</label>
                <input
                  type="text"
                  required
                  placeholder="Sweden"
                  value={newMarket.name}
                  onChange={(e) => setNewMarket((m) => ({ ...m, name: e.target.value }))}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold mb-1">Flag</label>
                <input
                  type="text"
                  value={newMarket.flag}
                  onChange={(e) => setNewMarket((m) => ({ ...m, flag: e.target.value }))}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold mb-1">Currency *</label>
                <input
                  type="text"
                  required
                  value={newMarket.currency}
                  onChange={(e) => setNewMarket((m) => ({ ...m, currency: e.target.value.toUpperCase() }))}
                  className="w-full px-2.5 py-2 border border-neutral-300 rounded-lg bg-white font-mono uppercase"
                />
              </div>
              <div>
                <button type="submit" disabled={isSavingMarket} className="w-full px-3 py-2 bg-[#2D5A4A] text-white font-bold rounded-lg cursor-pointer">
                  + Save Market
                </button>
              </div>
            </form>

            {markets.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {markets.map((m) => (
                  <div key={m.code} className="p-3 rounded-lg border border-neutral-200 flex items-center justify-between gap-2 bg-white">
                    <div className="min-w-0">
                      <div className="font-bold text-black truncate">
                        {m.flag} {m.name} ({m.code})
                      </div>
                      <div className="text-[11px] font-mono text-neutral-500">{m.currency} ({m.symbol})</div>
                    </div>
                    <button
                      type="button"
                      disabled={isSavingMarket}
                      onClick={() => handleSaveMarketEntry({ ...m, active: m.active === false })}
                      className={`px-2.5 py-1 rounded text-[10px] font-bold cursor-pointer ${
                        m.active !== false ? "bg-[#F3F8EE] text-[#2D5A4A]" : "bg-neutral-100 text-neutral-600"
                      }`}
                    >
                      {m.active !== false ? "Active" : "Inactive"}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {rateEntries.length > 0 && (
              <div className="pt-2 border-t border-neutral-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-neutral-700">Live FX Conversion Snapshot (Base INR)</span>
                  <span className="font-mono text-[11px] text-neutral-500">
                    {fxTimestamp ? `Updated: ${new Date(fxTimestamp).toLocaleString()}` : "Base INR"}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {rateEntries.slice(0, 12).map(([code, rate]) => (
                    <div key={code} className="p-2 rounded border border-neutral-200 bg-neutral-50 font-mono text-[11px]">
                      <strong>{code}</strong>: {Number(rate).toFixed(4)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 4. Payment Settings & 6. System Information */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
            <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
              <CreditCard size={15} className="text-[#2D5A4A]" />
              <span>Payment Settings &amp; Routing</span>
            </h2>
            <p className="text-neutral-600">
              Domestic India (INR) routes through Razorpay; International multi-currency orders route through PayPal Commerce. Credentials are isolated server-side.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link
                to="/admin/paypal-health"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold"
              >
                <span>Open PayPal Health</span>
                <ArrowRight size={13} />
              </Link>
              <Link
                to="/admin/integrations/razorpay"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold"
              >
                <span>Inspect Razorpay</span>
              </Link>
            </div>
          </section>

          <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
            <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
              <ShieldCheck size={15} className="text-[#2D5A4A]" />
              <span>System Information</span>
            </h2>
            <p className="text-neutral-600">
              Platform health checks, MongoDB/Cloudinary quotas, auth cutover diagnostics, and incident error logs live in API &amp; Integration Center.
            </p>
            <div className="pt-1">
              <Link
                to="/admin/integrations"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#2D5A4A] text-[#2D5A4A] hover:bg-[#F3F8EE] font-bold"
              >
                <span>Open API &amp; Integration Center</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </AdminLayout>
  );
};
