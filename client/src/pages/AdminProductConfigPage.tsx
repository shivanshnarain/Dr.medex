import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Boxes,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Tag,
  Truck,
  X
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Product } from "../types";
import {
  fetchWithAdminCache,
  invalidateAdminCache,
  readAdminCache,
  subscribeAdminCacheKey
} from "../lib/adminDataCache";
import {
  CategoryWithCounts,
  ClinicalApplicationItem,
  GlobalProductConfig,
  ProductDocumentRecord,
  ProductModelRecord,
  ProductTypeItem
} from "../components/admin/product-config/configTypes";
import { TabCategoriesTaxonomy } from "../components/admin/product-config/TabCategoriesTaxonomy";
import { TabTypesApplications } from "../components/admin/product-config/TabTypesApplications";
import { TabModelsVariants } from "../components/admin/product-config/TabModelsVariants";
import { TabInventoryAvailability } from "../components/admin/product-config/TabInventoryAvailability";
import { TabDocumentation } from "../components/admin/product-config/TabDocumentation";
import {
  TabProductMediaConfig,
  TabSeoStorefront,
  TabShippingPackaging,
  TabWarrantyAfterSales
} from "../components/admin/product-config/TabWarrantyShippingMediaSeo";

type ConfigTabId =
  | "categories"
  | "attributes"
  | "models"
  | "inventory"
  | "documentation"
  | "warranty"
  | "shipping"
  | "media"
  | "seo";

const CONFIG_TABS: { id: ConfigTabId; label: string; icon: React.ReactNode }[] = [
  { id: "categories", label: "Categories & Subcategories", icon: <Layers size={14} /> },
  { id: "attributes", label: "Product Types & Applications", icon: <Tag size={14} /> },
  { id: "models", label: "Models & Variants", icon: <Sliders size={14} /> },
  { id: "inventory", label: "Inventory & Availability", icon: <Boxes size={14} /> },
  { id: "documentation", label: "Classification & Documentation", icon: <FileText size={14} /> },
  { id: "warranty", label: "Warranty & After-Sales", icon: <ShieldCheck size={14} /> },
  { id: "shipping", label: "Shipping & Packaging", icon: <Truck size={14} /> },
  { id: "media", label: "Product Media", icon: <ImageIcon size={14} /> },
  { id: "seo", label: "SEO & Storefront", icon: <Globe size={14} /> }
];

const DEFAULT_GLOBAL_CONFIG: GlobalProductConfig = {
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
  sitemapInclusion: "ACTIVE_AND_APPROVED_ONLY"
};

export const AdminProductConfigPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as ConfigTabId | null;
  const activeTab: ConfigTabId = CONFIG_TABS.some((t) => t.id === rawTab) ? (rawTab as ConfigTabId) : "categories";

  const [globalConfig, setGlobalConfig] = useState<GlobalProductConfig>(() => ({
    ...DEFAULT_GLOBAL_CONFIG,
    ...(readAdminCache<GlobalProductConfig>("product_config") || {})
  }));
  const [categories, setCategories] = useState<CategoryWithCounts[]>(
    () => readAdminCache<CategoryWithCounts[]>("categories_admin_stats") || []
  );
  const [hierarchy, setHierarchy] = useState<Record<string, any>>(
    () => readAdminCache<Record<string, any>>("catalogue_hierarchy") || {}
  );
  const [products, setProducts] = useState<Product[]>(
    () => readAdminCache<any>("products_all")?.products || []
  );
  const [productTypes, setProductTypes] = useState<ProductTypeItem[]>([]);
  const [applications, setApplications] = useState<ClinicalApplicationItem[]>([]);
  const [models, setModels] = useState<ProductModelRecord[]>([]);
  const [documents, setDocuments] = useState<ProductDocumentRecord[]>([]);
  const [documentTypes, setDocumentTypes] = useState<string[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const showNotice = (type: "success" | "error", text: string) => {
    setNotice({ type, text });
  };

  const loadAllConfigData = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        invalidateAdminCache("product_config");
        invalidateAdminCache("categories_admin_stats");
        invalidateAdminCache("catalogue_hierarchy");
      }
      setIsLoading(true);
      try {
        const [cfgRes, catStats, hierRes, prodData, attrRes, modRes, docRes] = await Promise.all([
          fetchWithAdminCache(
            "product_config",
            async () => {
              const r = await adminFetch("/api/admin/product-configuration");
              const j = await r.json().catch(() => null);
              return j?.success && j.config ? j.config : DEFAULT_GLOBAL_CONFIG;
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "categories_admin_stats",
            async () => {
              const r = await adminFetch("/api/admin/categories");
              const j = await r.json().catch(() => null);
              return j?.success && Array.isArray(j.categories) ? j.categories : [];
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "catalogue_hierarchy",
            async () => {
              const r = await adminFetch("/api/admin/catalogue/hierarchy");
              const j = await r.json().catch(() => null);
              return j?.success && j.hierarchy ? j.hierarchy : {};
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "products_all",
            async () => {
              const r = await adminFetch("/api/admin/products?limit=1000");
              const j = await r.json().catch(() => null);
              return j?.success && Array.isArray(j.products) ? j : { success: true, products: [] };
            },
            { forceRefresh }
          ),
          adminFetch(`/api/admin/product-config/attributes${forceRefresh ? "?refresh=1" : ""}`)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          adminFetch("/api/admin/product-config/models")
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          adminFetch("/api/admin/product-config/documents")
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        ]);

        if (cfgRes) setGlobalConfig((p) => ({ ...p, ...cfgRes }));
        if (Array.isArray(catStats)) setCategories(catStats);
        if (hierRes) setHierarchy(hierRes);
        if (Array.isArray(prodData?.products)) setProducts(prodData.products);
        if (attrRes?.success) {
          setProductTypes(attrRes.productTypes || []);
          setApplications(attrRes.applications || []);
        }
        if (modRes?.success) setModels(modRes.models || []);
        if (docRes?.success) {
          setDocuments(docRes.documents || []);
          setDocumentTypes(docRes.documentTypes || []);
        }
      } finally {
        setIsLoading(false);
      }
    },
    [adminFetch]
  );

  useEffect(() => {
    loadAllConfigData(false);
    const u1 = subscribeAdminCacheKey("product_config", () => {
      const f = readAdminCache<GlobalProductConfig>("product_config");
      if (f) setGlobalConfig((p) => ({ ...p, ...f }));
    });
    const u2 = subscribeAdminCacheKey("categories_admin_stats", () => {
      const f = readAdminCache<CategoryWithCounts[]>("categories_admin_stats");
      if (Array.isArray(f)) setCategories(f);
    });
    const u3 = subscribeAdminCacheKey("products_all", () => {
      const f = readAdminCache<any>("products_all");
      if (Array.isArray(f?.products)) setProducts(f.products);
    });
    return () => {
      u1();
      u2();
      u3();
    };
  }, [loadAllConfigData]);

  return (
    <AdminLayout
      title="Product Configuration"
      titleClassName="text-[#2D5A4A]"
      subtitle="Medical equipment taxonomy, models & variants, centralized inventory, compliance documentation, warranty, packaging & SEO"
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Products", href: "/admin/products" }, { label: "Product Configuration" }]}
      actions={
        <button
          type="button"
          onClick={() => loadAllConfigData(true)}
          disabled={isLoading}
          className="flex items-center gap-2 px-4 py-2 border border-neutral-300 hover:border-[#2D5A4A] rounded-lg text-xs font-bold text-black bg-white cursor-pointer"
        >
          <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
          <span>{isLoading ? "Syncing..." : "Refresh Configuration"}</span>
        </button>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {notice && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              notice.type === "success"
                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer" aria-label="Dismiss alert">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Horizontal 9-Tab Navigation (ADRIZO organizational clarity in DR.MEDEX Green/White palette) */}
        <div className="border-b border-neutral-200 overflow-x-auto">
          <nav aria-label="Product Configuration Sections" className="flex items-center gap-1 min-w-max">
            {CONFIG_TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSearchParams({ tab: t.id })}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-bold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    active
                      ? "border-[#2D5A4A] text-[#2D5A4A] bg-[#F3F8EE]/60"
                      : "border-transparent text-neutral-600 hover:text-black hover:bg-neutral-50"
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Active Tab Workspace */}
        <div>
          {activeTab === "categories" && (
            <TabCategoriesTaxonomy
              categories={categories}
              hierarchy={hierarchy}
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "attributes" && (
            <TabTypesApplications
              productTypes={productTypes}
              applications={applications}
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "models" && (
            <TabModelsVariants
              models={models}
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "inventory" && (
            <TabInventoryAvailability
              categories={categories}
              adminFetch={adminFetch}
              onNotify={showNotice}
            />
          )}
          {activeTab === "documentation" && (
            <TabDocumentation
              documents={documents}
              documentTypes={documentTypes}
              products={products}
              models={models}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "warranty" && (
            <TabWarrantyAfterSales
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "shipping" && (
            <TabShippingPackaging
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "media" && (
            <TabProductMediaConfig
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
          {activeTab === "seo" && (
            <TabSeoStorefront
              globalConfig={globalConfig}
              categories={categories}
              products={products}
              adminFetch={adminFetch}
              onNotify={showNotice}
              onRefresh={() => loadAllConfigData(true)}
            />
          )}
        </div>
      </div>
    </AdminLayout>
  );
};
