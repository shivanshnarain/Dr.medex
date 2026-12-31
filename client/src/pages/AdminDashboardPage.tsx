import React, { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  Package,
  Layers,
  CheckCircle2,
  Plus,
  ArrowRight,
  ShieldCheck,
  Image as ImageIcon,
  RefreshCw,
  Edit2,
  EyeOff,
  Database,
  Cloud,
  AlertCircle,
  Search,
  X,
  Check
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Product, Category } from "../types";
import { getFallbackProducts, fallbackCategories, invalidateProductCaches } from "../services/productService";
import { readAdminCache, fetchWithAdminCache, writeAdminCache } from "../lib/adminDataCache";

interface InspectedProductRow {
  id: string;
  slug?: string;
  title: string;
  sku: string;
  modelNumber?: string;
  category: string;
  categoryName?: string;
  status: string;
  reviewStatus: string;
  basePrice?: number;
  primaryImage?: string;
  imageCount: number;
  updatedAt?: string | null;
}

function formatStorageBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    return "Not available";
  }
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

interface StorageSummaryData {
  measuredAt: string | null;
  pendingDeletionsCount?: number;
  databaseStorage: {
    provider: string;
    configured: boolean;
    connected: boolean;
    databaseName: string;
    storageSizeBytes: number | null;
    dataSizeBytes: number | null;
    indexSizeBytes: number | null;
    collections: number | null;
    objects: number | null;
    quotaBytes: number | null;
    usagePercent: number | null;
    error: string | null;
  };
  imageStorage: {
    provider: string;
    configured: boolean;
    connected: boolean;
    plan: string | null;
    storageUsedBytes: number | null;
    totalStoredImages: number | null;
    totalOriginalAssets?: number | null;
    derivedTransformAssets?: number | null;
    bandwidthUsedBytes: number | null;
    transformationsUsed: number | null;
    creditsUsed: number | null;
    creditsLimit: number | null;
    creditsUsedPercent: number | null;
    quotaBytes: number | null;
    usagePercent: number | null;
    error: string | null;
  };
}

interface GalleryImageAsset {
  order: number;
  isPrimary: boolean;
  fullUrl: string;
  thumbnailUrl: string;
  publicId: string | null;
  isCloudinaryHosted: boolean;
}

interface CatalogueGalleryProduct {
  id: string;
  slug?: string;
  title: string;
  sku: string;
  category: string;
  categoryName?: string;
  status: string;
  reviewStatus: string;
  cloudinarySyncStatus: string;
  hasMissingOrFailed: boolean;
  imageCount: number;
  primaryThumbnail: string;
  images: GalleryImageAsset[];
  updatedAt?: string | null;
}

export const AdminDashboardPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const initialDash = useMemo(() => readAdminCache<any>("dashboard_overview"), []);
  const [stats, setStats] = useState<any>(() => initialDash?.stats || null);
  const [dashMetadata, setDashMetadata] = useState<{ dataSource?: string; authoritative?: boolean; syncedAt?: string | null } | null>(() => initialDash?.metadata || null);
  const [storefrontActiveProducts, setStorefrontActiveProducts] = useState<InspectedProductRow[]>(() => initialDash?.storefrontActiveProducts || []);
  const [inactiveStoredProducts, setInactiveStoredProducts] = useState<InspectedProductRow[]>(() => initialDash?.inactiveStoredProducts || []);
  const [inspectModalMode, setInspectModalMode] = useState<"storefrontActive" | "inactiveStored" | null>(null);
  const [inspectSearch, setInspectSearch] = useState("");
  const [inspectCategory, setInspectCategory] = useState("ALL");
  const [inspectPage, setInspectPage] = useState(1);
  const [togglingInspectId, setTogglingInspectId] = useState<string | null>(null);
  const [inspectToast, setInspectToast] = useState<string | null>(null);

  const [recentProducts, setRecentProducts] = useState<Product[]>(() => initialDash?.recentProducts || []);
  const [categories, setCategories] = useState<Category[]>(() => initialDash?.categories || []);
  const [recentAuditLogs, setRecentAuditLogs] = useState<any[]>(() => (initialDash?.auditLogs || []).slice(0, 6));
  const [isLoading, setIsLoading] = useState(!initialDash);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummaryData | null>(() => readAdminCache<StorageSummaryData>("storage_summary"));
  const [isStorageLoading, setIsStorageLoading] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageRefreshFeedback, setStorageRefreshFeedback] = useState<string | null>(null);

  const fetchStorageSummary = async (manual = false) => {
    setIsStorageLoading(true);
    setStorageError(null);
    if (manual) setStorageRefreshFeedback(null);
    try {
      const data = await fetchWithAdminCache(
        "storage_summary",
        async () => {
          const res = await adminFetch("/api/admin/storage/summary");
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json.success) {
            throw new Error(json.message || `Failed to load storage metrics (HTTP ${res.status}).`);
          }
          return {
            measuredAt: json.measuredAt || null,
            pendingDeletionsCount: json.pendingDeletionsCount || 0,
            databaseStorage: json.databaseStorage,
            imageStorage: json.imageStorage
          } as StorageSummaryData;
        },
        { forceRefresh: manual }
      );
      setStorageSummary(data);
      if (manual) {
        setStorageRefreshFeedback("Latest provider storage metrics updated.");
      }
    } catch (err: any) {
      setStorageError(err?.message || "Network error loading storage dashboard.");
    } finally {
      setIsStorageLoading(false);
    }
  };

  const fetchDashboardData = async (manual = false) => {
    if (!stats) setIsLoading(true);
    if (manual) setIsRefreshing(true);
    setDashError(null);
    try {
      const [data, catData] = await Promise.all([
        fetchWithAdminCache(
          "dashboard_overview",
          async () => {
            const qs = manual ? `?refresh=1&_t=${Date.now()}` : "";
            const res = await adminFetch(`/api/admin/dashboard${qs}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            if (!json.success) throw new Error(json.message || "Dashboard load failed");
            return json;
          },
          { forceRefresh: manual }
        ).catch((err) => ({ success: false, error: err?.message })),
        fetchWithAdminCache(
          "categories_all",
          async () => {
            const cRes = await fetch("/api/categories?includeInactive=true");
            if (!cRes.ok) return null;
            const cJson = await cRes.json();
            return cJson?.success && Array.isArray(cJson.categories) ? cJson.categories : null;
          },
          { forceRefresh: manual }
        ).catch(() => null)
      ]);
      fetchStorageSummary(manual);

      if (data && data.success) {
        setStats(data.stats || null);
        setDashMetadata(data.metadata || null);
        setStorefrontActiveProducts(Array.isArray(data.storefrontActiveProducts) ? data.storefrontActiveProducts : []);
        setInactiveStoredProducts(Array.isArray(data.inactiveStoredProducts) ? data.inactiveStoredProducts : []);
        setRecentProducts(data.recentProducts || []);
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setCategories(data.categories);
          writeAdminCache("categories_all", data.categories);
        }
        if (data.auditLogs) {
          setRecentAuditLogs(data.auditLogs.slice(0, 6));
        }
      } else if (!stats) {
        setDashError(`Dashboard synchronization (${data?.error || "pending"}). Displaying fallback snapshot.`);
        const fbProducts = await getFallbackProducts();
        const correctFb = fbProducts.filter((p) => String(p.reviewStatus || "").toUpperCase() === "CORRECT");
        const correctAct = correctFb.filter((p) => (p.status || "ACTIVE") === "ACTIVE");
        const correctInact = correctFb.filter((p) => (p.status || "ACTIVE") !== "ACTIVE");
        setStats({
          totalProducts: fbProducts.length,
          storefrontActiveCount: correctAct.length,
          inactiveStoredCount: correctInact.length,
          activeProducts: correctAct.length,
          inactiveProducts: correctInact.length,
          totalCategories: fallbackCategories.length,
          activeCategories: fallbackCategories.filter((c) => c.status === "ACTIVE").length,
          mediaStatus: {
            totalImages: 0,
            correctCatalogueImages: 0,
            verificationComplete: false,
            verificationStatus: "Offline fallback — image count unverified"
          }
        });
        setRecentProducts(fbProducts.slice(0, 8));
      }

      if (Array.isArray(catData) && catData.length > 0) {
        setCategories(catData);
      } else if (categories.length === 0) {
        setCategories(fallbackCategories);
      }
    } catch (e: any) {
      console.error("Dashboard data load error:", e);
      setDashError(e?.message || "Synchronizing dashboard telemetry...");
      if (!stats) {
        const fbProducts = await getFallbackProducts();
        setRecentProducts(fbProducts.slice(0, 8));
        setCategories(fallbackCategories);
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchDashboardData(false);
  }, []);

  const handleToggleInspectedProductStatus = async (row: InspectedProductRow) => {
    if (togglingInspectId === row.id) return;
    const nextStatus = (row.status || "ACTIVE") === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    setTogglingInspectId(row.id);
    setInspectToast(null);
    try {
      const res = await adminFetch(`/api/admin/products/${encodeURIComponent(row.id)}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Failed to update product status.");
      }
      invalidateProductCaches();
      setInspectToast(`"${row.title}" status set to ${nextStatus} (Review Status: Correct preserved).`);
      await fetchDashboardData(true);
    } catch (err: any) {
      setInspectToast(err?.message || "Error updating product status.");
    } finally {
      setTogglingInspectId(null);
    }
  };

  const inspectList = inspectModalMode === "storefrontActive" ? storefrontActiveProducts : inactiveStoredProducts;
  const filteredInspectList = inspectList.filter((row) => {
    if (inspectCategory !== "ALL" && row.category !== inspectCategory) return false;
    if (inspectSearch.trim()) {
      const q = inspectSearch.toLowerCase().trim();
      const hay = `${row.title} ${row.sku} ${row.modelNumber || ""} ${row.categoryName || row.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const inspectPerPage = 12;
  const inspectTotalPages = Math.max(1, Math.ceil(filteredInspectList.length / inspectPerPage));
  const paginatedInspectList = filteredInspectList.slice((inspectPage - 1) * inspectPerPage, inspectPage * inspectPerPage);

  const openInspectModal = (mode: "storefrontActive" | "inactiveStored") => {
    setInspectModalMode(mode);
    setInspectSearch("");
    setInspectCategory("ALL");
    setInspectPage(1);
    setInspectToast(null);
  };

  // Clickable Catalogue Images Visual Gallery State
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [gallerySearch, setGallerySearch] = useState("");
  const [galleryCategory, setGalleryCategory] = useState("ALL");
  const [galleryFilter, setGalleryFilter] = useState<"all" | "verified" | "missing_failed">("all");
  const [galleryPage, setGalleryPage] = useState(1);
  const [galleryItems, setGalleryItems] = useState<CatalogueGalleryProduct[]>([]);
  const [galleryTotals, setGalleryTotals] = useState<any>(null);
  const [galleryCloudinary, setGalleryCloudinary] = useState<any>(null);
  const [lightboxAsset, setLightboxAsset] = useState<{
    productTitle: string;
    sku: string;
    asset: GalleryImageAsset;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const fetchCatalogueGallery = async (opts?: {
    search?: string;
    category?: string;
    filter?: "all" | "verified" | "missing_failed";
    page?: number;
  }) => {
    const qSearch = opts?.search !== undefined ? opts.search : gallerySearch;
    const qCategory = opts?.category !== undefined ? opts.category : galleryCategory;
    const qFilter = opts?.filter !== undefined ? opts.filter : galleryFilter;
    const qPage = opts?.page !== undefined ? opts.page : galleryPage;

    setGalleryLoading(true);
    setGalleryError(null);
    try {
      const qs = new URLSearchParams({
        search: qSearch,
        category: qCategory,
        filter: qFilter,
        page: String(qPage),
        limit: "8"
      });
      const res = await adminFetch(`/api/admin/catalogue-images?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || `Failed to load catalogue images (HTTP ${res.status}).`);
      }
      setGalleryItems(Array.isArray(json.items) ? json.items : []);
      setGalleryTotals(json.totals || null);
      setGalleryCloudinary(json.cloudinaryAccount || null);
    } catch (err: any) {
      setGalleryError(err?.message || "Failed to load visual catalogue images gallery.");
    } finally {
      setGalleryLoading(false);
    }
  };

  const openCatalogueGallery = () => {
    setGalleryOpen(true);
    setGallerySearch("");
    setGalleryCategory("ALL");
    setGalleryFilter("all");
    setGalleryPage(1);
    setLightboxAsset(null);
    fetchCatalogueGallery({ search: "", category: "ALL", filter: "all", page: 1 });
  };

  return (
    <AdminLayout
      title="Catalogue & Operations Overview"
      subtitle="Single source of truth medical equipment inventory and category control"
      actions={
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fetchDashboardData(true)}
            disabled={isRefreshing}
            className="flex items-center gap-2 px-4 py-2 border border-neutral-300 rounded-lg text-xs font-bold text-neutral-800 bg-neutral-100 hover:bg-neutral-200 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
          <Link
            to="/admin/products/new"
            className="flex items-center gap-2 px-5 py-2 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg text-xs font-bold transition-colors shadow-xs cursor-pointer"
          >
            <Plus size={14} className="stroke-[2.5]" />
            <span>Add New Product</span>
          </Link>
        </div>
      }
    >
      <div className="space-y-8">
        {dashError && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-center justify-between gap-3">
            <span className="font-semibold">{dashError}</span>
            <button
              type="button"
              onClick={() => fetchDashboardData(true)}
              className="px-3 py-1 rounded bg-white border border-amber-300 font-bold hover:bg-amber-100 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Metric Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* Total Products */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-300 shadow-xs flex flex-col justify-between text-neutral-900">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Total Products
              </span>
              <div className="w-8 h-8 rounded-lg bg-neutral-100 flex items-center justify-center text-neutral-900 border border-neutral-200">
                <Package size={16} />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats ? stats.totalProducts : "—"}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium mt-1.5">
                <CheckCircle2 size={13} />
                <span>All unique catalogue inventory</span>
              </div>
            </div>
          </div>

          {/* Published / Storefront Active (Clickable Details) */}
          <button
            type="button"
            onClick={() => openInspectModal("storefrontActive")}
            className="text-left bg-white p-6 rounded-2xl border border-neutral-300 hover:border-[#2D5A4A] shadow-xs flex flex-col justify-between text-neutral-900 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between w-full">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Storefront Active
              </span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
                <CheckCircle2 size={16} />
              </div>
            </div>
            <div className="mt-4 w-full">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats ? (stats.storefrontActiveCount ?? stats.activeProducts ?? 0) : "—"}
              </div>
              <div className="text-xs text-emerald-700 font-medium mt-1.5 flex items-center justify-between gap-2">
                <span>Approved &amp; Active ({stats?.activeCategories ?? categories.length} active categories)</span>
                <span className="font-bold group-hover:translate-x-0.5 transition-transform">Inspect →</span>
              </div>
            </div>
          </button>

          {/* Inactive / Stored Approved Products (Clickable Details) */}
          <button
            type="button"
            onClick={() => openInspectModal("inactiveStored")}
            className="text-left bg-white p-6 rounded-2xl border border-neutral-300 hover:border-[#2D5A4A] shadow-xs flex flex-col justify-between text-neutral-900 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between w-full">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Inactive / Stored
              </span>
              <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-600">
                <EyeOff size={16} />
              </div>
            </div>
            <div className="mt-4 w-full">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats ? (stats.inactiveStoredCount ?? stats.inactiveProducts ?? 0) : "—"}
              </div>
              <div className="text-xs text-neutral-600 font-medium mt-1.5 flex items-center justify-between gap-2">
                <span>Correct &amp; Inactive (click to inspect)</span>
                <span className="font-bold text-[#2D5A4A] group-hover:translate-x-0.5 transition-transform">View →</span>
              </div>
            </div>
          </button>

          {/* Catalogue Images (Clickable Visual Gallery Trigger) */}
          <button
            type="button"
            onClick={openCatalogueGallery}
            className="text-left bg-white p-6 rounded-2xl border border-neutral-300 hover:border-[#2D5A4A] shadow-xs flex flex-col justify-between text-neutral-900 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between w-full">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Catalogue Images
              </span>
              <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-900">
                <ImageIcon size={16} />
              </div>
            </div>
            <div className="mt-4 w-full">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats ? (stats.mediaStatus?.correctCatalogueImages ?? stats.mediaStatus?.totalImages ?? 0) : "—"}
              </div>
              <div className={`flex items-center justify-between gap-2 text-xs font-medium mt-1.5 ${stats?.mediaStatus?.verificationComplete === false ? "text-amber-700" : "text-emerald-700"}`}>
                <span className="truncate">{stats?.mediaStatus?.verificationStatus || "Valid assets across Correct products"}</span>
                <span className="font-bold text-[#2D5A4A] shrink-0 group-hover:translate-x-0.5 transition-transform">Gallery →</span>
              </div>
            </div>
          </button>
        </div>

        {/* Storage Dashboard Section: Separate Database Text/Data Storage & Image Storage */}
        <section
          aria-label="Storage Overview"
          className="bg-white p-6 sm:p-7 rounded-2xl border border-neutral-300 shadow-xs text-neutral-900 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-neutral-200">
            <div>
              <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-tight font-mono">
                Storage Overview (Live Provider Metrics)
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Separate measurements from MongoDB database statistics and Cloudinary Usage API.
                {storageSummary?.measuredAt && (
                  <span className="ml-1.5 font-mono text-neutral-600">
                    · Last measured:{" "}
                    {new Date(storageSummary.measuredAt).toLocaleString()}
                  </span>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/admin/integrations/cloudinary"
                className="px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] text-neutral-800 rounded-lg text-xs font-bold transition-colors bg-white"
              >
                Inspect in Integration Center →
              </Link>
              <button
                type="button"
                onClick={() => fetchStorageSummary(true)}
                disabled={isStorageLoading}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-[#2D5A4A] hover:bg-[#23463a] text-white rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={12} className={isStorageLoading ? "animate-spin" : ""} />
                <span>{isStorageLoading ? "Measuring..." : "Refresh Storage"}</span>
              </button>
            </div>
          </div>

          {storageError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{storageError}</span>
            </div>
          )}

          {storageRefreshFeedback && !storageError && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{storageRefreshFeedback}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 1. Database Storage Card — MongoDB Text & Structured Data */}
            <div className="p-5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#EAF5EF] border border-[#7AA05A]/40 text-[#2D5A4A] flex items-center justify-center shrink-0">
                    <Database size={18} />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-neutral-900">
                      Database Storage (Text &amp; Structured Data)
                    </h4>
                    <span className="text-[11px] font-mono text-neutral-500">
                      {storageSummary?.databaseStorage?.provider || "MongoDB Atlas"} · DB:{" "}
                      {storageSummary?.databaseStorage?.databaseName || "Not available"}
                    </span>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                    storageSummary?.databaseStorage?.connected
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                      : "bg-red-50 text-red-700 border border-red-200"
                  }`}
                >
                  {isStorageLoading && !storageSummary
                    ? "Loading..."
                    : storageSummary?.databaseStorage?.connected
                    ? "Connected"
                    : "Unavailable"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Total Storage Used</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.databaseStorage?.storageSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Data Size</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.databaseStorage?.dataSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Index Size</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.databaseStorage?.indexSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Collections / Docs</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.databaseStorage?.collections ?? "Not available"} /{" "}
                    {storageSummary?.databaseStorage?.objects ?? "Not available"}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Storage Quota</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.databaseStorage?.quotaBytes !== null &&
                    storageSummary?.databaseStorage?.quotaBytes !== undefined
                      ? formatStorageBytes(storageSummary.databaseStorage.quotaBytes)
                      : "Not available"}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Usage %</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.databaseStorage?.usagePercent !== null &&
                    storageSummary?.databaseStorage?.usagePercent !== undefined
                      ? `${storageSummary.databaseStorage.usagePercent}%`
                      : "Not available"}
                  </div>
                </div>
              </div>
              {storageSummary?.databaseStorage?.error && (
                <p className="text-[11px] text-red-600">{storageSummary.databaseStorage.error}</p>
              )}
            </div>

            {/* 2. Image Storage Card — Product Media Assets */}
            <div className="p-5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#EAF5EF] border border-[#7AA05A]/40 text-[#2D5A4A] flex items-center justify-center shrink-0">
                    <Cloud size={18} />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-neutral-900">
                      Image Storage (Product Media)
                    </h4>
                    <span className="text-[11px] font-mono text-neutral-500">
                      Provider: {storageSummary?.imageStorage?.provider || "Cloudinary"}
                      {storageSummary?.imageStorage?.plan ? ` · Plan: ${storageSummary.imageStorage.plan}` : ""}
                    </span>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                    storageSummary?.imageStorage?.connected
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                      : "bg-red-50 text-red-700 border border-red-200"
                  }`}
                >
                  {isStorageLoading && !storageSummary
                    ? "Loading..."
                    : storageSummary?.imageStorage?.connected
                    ? "Connected"
                    : "Unavailable"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Account Storage Used (All Assets)</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.imageStorage?.storageUsedBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Originals / Total Objects</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.imageStorage?.totalOriginalAssets ?? "—"} orig /{" "}
                    {storageSummary?.imageStorage?.totalStoredImages ?? "Not available"} obj
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Account Bandwidth Used</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.imageStorage?.bandwidthUsedBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Transformations</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.imageStorage?.transformationsUsed ?? "Not available"}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Plan Credit Quota</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.imageStorage?.creditsUsed !== null &&
                    storageSummary?.imageStorage?.creditsLimit !== null &&
                    storageSummary?.imageStorage?.creditsUsed !== undefined
                      ? `${storageSummary.imageStorage.creditsUsed} / ${storageSummary.imageStorage.creditsLimit}`
                      : "Not available"}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Quota Usage %</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.imageStorage?.usagePercent !== null &&
                    storageSummary?.imageStorage?.usagePercent !== undefined
                      ? `${storageSummary.imageStorage.usagePercent}%`
                      : "Not available"}
                  </div>
                </div>
              </div>

              {(storageSummary?.pendingDeletionsCount ?? 0) > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800 flex items-center justify-between gap-2">
                  <span>
                    {storageSummary?.pendingDeletionsCount} failed/pending asset deletion(s) logged for recovery.
                  </span>
                  <Link to="/admin/integrations/cloudinary" className="font-bold underline shrink-0">
                    Inspect in Integration Center →
                  </Link>
                </div>
              )}

              {storageSummary?.imageStorage?.error && (
                <p className="text-[11px] text-red-600">{storageSummary.imageStorage.error}</p>
              )}
            </div>
          </div>
        </section>

        {/* System Architecture Callout */}
        <div className="p-7 bg-neutral-50 rounded-2xl border border-neutral-300 text-neutral-900 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-0.5 rounded text-[10px] font-black bg-[#FFD400] text-black uppercase tracking-wider font-mono">
                CATALOGUE CONTROL ACTIVE
              </span>
              <span className="text-xs font-semibold text-emerald-700">
                Direct Full-Page Editing Architecture
              </span>
            </div>
            <h3 className="text-lg font-bold text-neutral-900 tracking-tight">
              Single-Source Medical Inventory & Category Visibility Engine
            </h3>
            <p className="text-xs text-neutral-600 leading-relaxed">
              DR.MEDEX central operations maintains {stats?.totalProducts ?? 0} verified medical units across {stats?.totalCategories ?? categories.length} categories
              {dashMetadata?.syncedAt ? ` · Last synced ${new Date(dashMetadata.syncedAt).toLocaleString()} (${dashMetadata.dataSource === "mongodb" ? "Authoritative MongoDB" : "Fallback Cache"})` : ""}.
            </p>
          </div>

          <div className="shrink-0 flex items-center gap-3">
            <Link
              to="/admin/categories"
              className="px-5 py-2.5 border border-neutral-300 hover:border-black text-neutral-800 rounded-lg text-xs font-bold transition-colors cursor-pointer bg-white"
            >
              Manage Categories
            </Link>
            <Link
              to="/admin/products"
              className="px-5 py-2.5 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg text-xs font-bold transition-colors flex items-center gap-2 shadow-xs cursor-pointer"
            >
              <span>All {stats?.totalProducts ?? ""} Products</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>

        {/* Category Hierarchy & Operations Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Category distribution */}
          <div className="bg-white p-7 rounded-2xl border border-neutral-300 shadow-xs lg:col-span-2 text-neutral-900">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 tracking-tight uppercase font-mono">
                  Catalogue Category Hierarchy
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Live storefront category controls & product quotas
                </p>
              </div>
              <Link
                to="/admin/categories"
                className="text-xs font-bold text-neutral-900 hover:underline flex items-center gap-1 transition-colors"
              >
                <span>Category Settings</span>
                <ArrowRight size={13} />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {categories.map((cat) => {
                const isCatActive = cat.status === "ACTIVE" || cat.active === true;
                return (
                  <Link
                    key={cat.id}
                    to={`/admin/products?category=${cat.id}`}
                    className={`p-4 rounded-xl border transition-all flex items-center justify-between group ${
                      isCatActive
                        ? "border-neutral-200 hover:border-black bg-neutral-50 hover:bg-white shadow-2xs"
                        : "border-dashed border-neutral-300 bg-neutral-100 hover:bg-neutral-50"
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          isCatActive
                            ? "bg-neutral-100 text-neutral-900 group-hover:bg-[#FFD400] group-hover:text-black border border-neutral-200"
                            : "bg-neutral-200 text-neutral-500"
                        }`}
                      >
                        <Layers size={17} />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-neutral-900 truncate">
                          {cat.name}
                        </h4>
                        <div className="text-[10px] text-neutral-500 font-mono mt-0.5">
                          {cat.totalProducts ?? 0} units
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded font-bold shrink-0 ${
                        isCatActive
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                          : "bg-neutral-200 text-neutral-600 border border-neutral-300"
                      }`}
                    >
                      {isCatActive ? "Active" : "Inactive"}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Operational Audit Preview */}
          <div className="bg-white p-7 rounded-2xl border border-neutral-300 shadow-xs text-neutral-900">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-tight font-mono">
                  Audit Activity
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Latest system operations
                </p>
              </div>
              <ShieldCheck size={18} className="text-neutral-900" />
            </div>

            <div className="space-y-2.5">
              {recentAuditLogs.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-500">
                  No recent audit events recorded.
                </div>
              ) : (
                recentAuditLogs.map((log: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-neutral-900">{log.action}</span>
                      <span className="text-[10px] font-mono text-neutral-500">
                        {new Date(log.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit"
                        })}
                      </span>
                    </div>
                    <div className="text-[10px] text-neutral-500 font-mono truncate">
                      {log.adminEmail || "SYSTEM_OPERATOR"}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Recent Catalogue Products Table */}
        <div className="bg-white rounded-2xl border border-neutral-300 shadow-xs overflow-hidden text-neutral-900">
          <div className="p-6 sm:p-7 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-neutral-50">
            <div>
              <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-tight font-mono">
                Recently Managed Medical Products
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Full-page editing directly connected to repository database
              </p>
            </div>
            <Link
              to="/admin/products"
              className="px-4 py-2 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors shadow-xs"
            >
              <span>View All {stats?.totalProducts ?? ""} Products</span>
              <ArrowRight size={13} />
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse text-neutral-900">
              <thead>
                <tr className="bg-neutral-100 border-b border-neutral-200 text-neutral-600 font-bold uppercase text-[10px] tracking-wider font-mono">
                  <th className="p-4 sm:p-5">Product Details</th>
                  <th className="p-4 sm:p-5">SKU / Model</th>
                  <th className="p-4 sm:p-5">Category</th>
                  <th className="p-4 sm:p-5">Base USD Price</th>
                  <th className="p-4 sm:p-5">Status</th>
                  <th className="p-4 sm:p-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-neutral-900">
                {recentProducts.slice(0, 8).map((p) => (
                  <tr key={p.id} className="hover:bg-neutral-50 transition-colors">
                    <td className="p-4 sm:p-5">
                      <div className="flex items-center gap-3.5">
                        <div className="w-12 h-12 rounded-lg bg-neutral-100 overflow-hidden shrink-0 border border-neutral-200 flex items-center justify-center">
                          {p.images?.[0] || p.primaryImage ? (
                            <img
                              src={p.images?.[0] || p.primaryImage}
                              alt={p.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Package size={18} className="text-neutral-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <Link
                            to={`/admin/products/${p.id}/edit`}
                            className="font-bold text-neutral-900 hover:underline truncate block max-w-xs sm:max-w-md"
                          >
                            {p.title}
                          </Link>
                          <span className="text-[10px] text-neutral-500 font-mono">
                            ID: {p.id}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="p-4 sm:p-5 font-mono text-xs">
                      <div className="font-bold text-neutral-900">{p.sku}</div>
                      <div className="text-neutral-500 text-[11px]">{p.modelNumber || "—"}</div>
                    </td>
                    <td className="p-4 sm:p-5">
                      <span className="px-2.5 py-1 rounded bg-neutral-100 text-neutral-800 text-[10px] font-mono border border-neutral-300">
                        {p.category}
                      </span>
                    </td>
                    <td className="p-4 sm:p-5 font-mono font-bold text-neutral-900">
                      ${(p.basePrice || 0).toLocaleString()}
                    </td>
                    <td className="p-4 sm:p-5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                          p.status === "ACTIVE"
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                            : "bg-neutral-100 text-neutral-600 border border-neutral-300"
                        }`}
                      >
                        {p.status || "ACTIVE"}
                      </span>
                    </td>
                    <td className="p-4 sm:p-5 text-right">
                      <Link
                        to={`/admin/products/${p.id}/edit`}
                        className="px-3 py-1.5 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 shadow-2xs"
                      >
                        <Edit2 size={12} />
                        <span>Edit</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Storefront Active & Inactive / Stored Clickable Inspection Modal */}
      {inspectModalMode && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white border border-neutral-300 rounded-2xl w-full max-w-5xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden text-neutral-900">
            <div className="p-4 sm:p-5 border-b border-neutral-200 flex items-center justify-between gap-3 bg-neutral-50">
              <div>
                <h3 className="text-base font-extrabold text-neutral-900">
                  {inspectModalMode === "storefrontActive"
                    ? `Storefront Active Products (${storefrontActiveProducts.length})`
                    : `Inactive / Stored Approved Products (${inactiveStoredProducts.length})`}
                </h3>
                <p className="text-xs text-neutral-600 mt-0.5">
                  {inspectModalMode === "storefrontActive"
                    ? "Products marked Review Status = Correct and Product Status = Active (visible on public storefront)."
                    : "Approved products (Review Status = Correct) safely stored with Product Status = Inactive. Use Activate below when ready to publish."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectModalMode(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-200 cursor-pointer"
                aria-label="Close inspection modal"
              >
                <X size={18} />
              </button>
            </div>

            {inspectToast && (
              <div className="mx-4 mt-3 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2 font-semibold">
                <Check size={14} />
                <span>{inspectToast}</span>
              </div>
            )}

            <div className="p-4 border-b border-neutral-200 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={inspectSearch}
                  onChange={(e) => {
                    setInspectSearch(e.target.value);
                    setInspectPage(1);
                  }}
                  placeholder="Search by product name, SKU, or category..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs"
                />
              </div>
              <select
                value={inspectCategory}
                onChange={(e) => {
                  setInspectCategory(e.target.value);
                  setInspectPage(1);
                }}
                aria-label="Filter approved products by category"
                className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
              >
                <option value="ALL">All Categories ({inspectList.length})</option>
                {categories.map((cat) => (
                  <option key={cat.slug || cat.id} value={cat.slug || cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="overflow-auto flex-1">
              {paginatedInspectList.length === 0 ? (
                <div className="p-10 text-center text-xs text-neutral-500">
                  {inspectModalMode === "inactiveStored" && inactiveStoredProducts.length === 0
                    ? "0 approved (Correct) products are currently Inactive / Stored."
                    : "No products match your search or category filter."}
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-neutral-100 border-b border-neutral-200 text-neutral-600 font-bold uppercase text-[10px] font-mono">
                      <th className="p-3.5">Product</th>
                      <th className="p-3.5">SKU / Category</th>
                      <th className="p-3.5 text-center">Images</th>
                      <th className="p-3.5 text-center">Product Status</th>
                      <th className="p-3.5 text-center">Review Status</th>
                      <th className="p-3.5">Last Updated</th>
                      <th className="p-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {paginatedInspectList.map((row) => {
                      const isRowActive = (row.status || "ACTIVE") === "ACTIVE";
                      return (
                        <tr key={row.id} className="hover:bg-neutral-50">
                          <td className="p-3.5">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-lg bg-neutral-100 border border-neutral-200 overflow-hidden shrink-0 flex items-center justify-center">
                                {row.primaryImage ? (
                                  <img src={row.primaryImage} alt={row.title} className="w-full h-full object-cover" />
                                ) : (
                                  <Package size={14} className="text-neutral-400" />
                                )}
                              </div>
                              <span className="font-bold text-neutral-900 line-clamp-2 max-w-[240px]">
                                {row.title}
                              </span>
                            </div>
                          </td>
                          <td className="p-3.5 font-mono text-[11px]">
                            <div className="font-bold text-neutral-900">{row.sku}</div>
                            <div className="text-neutral-500">{row.categoryName || row.category}</div>
                          </td>
                          <td className="p-3.5 text-center font-mono font-bold text-neutral-900">
                            {row.imageCount}
                          </td>
                          <td className="p-3.5 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                isRowActive
                                  ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                                  : "bg-neutral-200 text-neutral-700 border border-neutral-300"
                              }`}
                            >
                              {isRowActive ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td className="p-3.5 text-center">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-[#15803D] border border-[#15803D]">
                              Correct
                            </span>
                          </td>
                          <td className="p-3.5 text-[11px] text-neutral-600">
                            {row.updatedAt ? new Date(row.updatedAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—"}
                          </td>
                          <td className="p-3.5 text-right whitespace-nowrap space-x-2">
                            <Link
                              to={`/admin/products/${row.id}/edit`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 text-[11px] font-bold text-neutral-800 hover:border-black"
                            >
                              <Edit2 size={11} /> Edit
                            </Link>
                            <button
                              type="button"
                              disabled={togglingInspectId === row.id}
                              onClick={() => handleToggleInspectedProductStatus(row)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                                isRowActive
                                  ? "bg-neutral-200 hover:bg-neutral-300 text-neutral-800"
                                  : "bg-[#15803D] hover:bg-[#166534] text-white"
                              }`}
                            >
                              {togglingInspectId === row.id
                                ? "Updating..."
                                : isRowActive
                                ? "Set Inactive"
                                : "Activate"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {inspectTotalPages > 1 && (
              <div className="p-3.5 border-t border-neutral-200 flex items-center justify-between text-xs bg-neutral-50">
                <span className="text-neutral-600">
                  Page {inspectPage} of {inspectTotalPages} ({filteredInspectList.length} products)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={inspectPage <= 1}
                    onClick={() => setInspectPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={inspectPage >= inspectTotalPages}
                    onClick={() => setInspectPage((p) => Math.min(inspectTotalPages, p + 1))}
                    className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Clickable Verified Catalogue Images Visual Gallery Modal */}
      {galleryOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-neutral-300 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-neutral-900">
            <div className="p-4 sm:p-5 border-b border-neutral-200 flex items-start justify-between gap-3 bg-neutral-50">
              <div>
                <h3 className="text-base sm:text-lg font-extrabold text-neutral-900 flex items-center gap-2">
                  <ImageIcon size={18} className="text-[#2D5A4A]" />
                  <span>Verified Catalogue Images Gallery ({galleryTotals?.totalVerifiedImages ?? stats?.mediaStatus?.correctCatalogueImages ?? 0})</span>
                </h3>
                <p className="text-xs text-neutral-600 mt-0.5">
                  All verified product images belonging to products with Review Status = Correct ({galleryTotals?.totalCorrectProducts ?? stats?.reviewCounts?.correct ?? 0} products).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGalleryOpen(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-200 cursor-pointer"
                aria-label="Close catalogue images gallery"
              >
                <X size={18} />
              </button>
            </div>

            {/* Honest Account-Wide vs Correct-Product Cloudinary Breakdown */}
            {galleryCloudinary && (
              <div className="px-4 sm:px-5 py-3 bg-[#F3F8EE] border-b border-[#7AA05A]/30 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div>
                  <span className="text-[10px] uppercase text-neutral-600 block">Verified Product Images</span>
                  <strong className="font-mono text-[#2D5A4A]">{galleryCloudinary.verifiedProductImages}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-neutral-600 block">Cloudinary Original Assets</span>
                  <strong className="font-mono text-neutral-900">{galleryCloudinary.totalOriginalAssets ?? "Not available"}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-neutral-600 block">Unrelated Website / Other</span>
                  <strong className="font-mono text-neutral-900">
                    {typeof galleryCloudinary.totalOriginalAssets === "number"
                      ? Math.max(0, galleryCloudinary.totalOriginalAssets - Number(galleryCloudinary.verifiedProductImages || 0))
                      : "Not available"}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-neutral-600 block">Account-Wide Storage</span>
                  <strong className="font-mono text-neutral-900">{formatStorageBytes(galleryCloudinary.storageBytes)}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-neutral-600 block">Account-Wide Bandwidth</span>
                  <strong className="font-mono text-neutral-900">{formatStorageBytes(galleryCloudinary.bandwidthBytes)}</strong>
                </div>
              </div>
            )}

            {/* Gallery Search, Category & Missing/Failed Filters */}
            <div className="p-4 border-b border-neutral-200 flex flex-col md:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={gallerySearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGallerySearch(val);
                    setGalleryPage(1);
                    fetchCatalogueGallery({ search: val, page: 1 });
                  }}
                  placeholder="Search Correct products by name or SKU..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs"
                />
              </div>
              <select
                value={galleryCategory}
                onChange={(e) => {
                  const val = e.target.value;
                  setGalleryCategory(val);
                  setGalleryPage(1);
                  fetchCatalogueGallery({ category: val, page: 1 });
                }}
                aria-label="Filter gallery by category"
                className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
              >
                <option value="ALL">All Categories</option>
                {categories.map((c) => (
                  <option key={c.slug || c.id} value={c.slug || c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={galleryFilter}
                onChange={(e) => {
                  const val = e.target.value as "all" | "verified" | "missing_failed";
                  setGalleryFilter(val);
                  setGalleryPage(1);
                  fetchCatalogueGallery({ filter: val, page: 1 });
                }}
                aria-label="Filter gallery by Cloudinary sync status"
                className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
              >
                <option value="all">All Approved Products ({galleryTotals?.totalCorrectProducts ?? 0})</option>
                <option value="verified">Synced on Cloudinary Only</option>
                <option value="missing_failed">Missing / Failed Sync ({galleryTotals?.totalIssueProducts ?? 0})</option>
              </select>
            </div>

            {galleryError && (
              <div className="mx-4 mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {galleryError}
              </div>
            )}

            {/* Gallery Product Rows — Shows ALL Verified Images Per Product with Lazy Responsive Thumbnails */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
              {galleryLoading ? (
                <div className="py-12 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                  <RefreshCw size={15} className="animate-spin text-[#2D5A4A]" />
                  <span>Loading paginated verified product image gallery...</span>
                </div>
              ) : galleryItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-neutral-500">
                  No matching Correct products found in this view.
                </div>
              ) : (
                galleryItems.map((prod) => (
                  <div key={prod.id} className="border border-neutral-200 rounded-xl p-4 space-y-3 bg-white">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-neutral-100 pb-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-lg bg-neutral-100 border border-neutral-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {prod.primaryThumbnail ? (
                            <img src={prod.primaryThumbnail} alt={prod.title} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                          ) : (
                            <Package size={16} className="text-neutral-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-xs sm:text-sm font-bold text-neutral-900 truncate">{prod.title}</h4>
                          <div className="text-[11px] font-mono text-neutral-500 flex flex-wrap items-center gap-2 mt-0.5">
                            <span>SKU: <strong className="text-neutral-800">{prod.sku}</strong></span>
                            <span>·</span>
                            <span>{prod.categoryName || prod.category}</span>
                            <span>·</span>
                            <strong className="text-[#2D5A4A]">{prod.imageCount} image(s)</strong>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            prod.hasMissingOrFailed
                              ? "bg-amber-50 text-amber-900 border-amber-300"
                              : "bg-emerald-50 text-emerald-800 border-emerald-300"
                          }`}
                        >
                          {prod.cloudinarySyncStatus}
                        </span>
                        <Link
                          to={`/admin/products/${prod.id}/edit`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 text-[11px] font-bold text-neutral-800 hover:border-black"
                        >
                          <Edit2 size={11} /> Edit
                        </Link>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                      {prod.images.map((asset, idx) => (
                        <button
                          key={`${prod.id}-img-${idx}`}
                          type="button"
                          onClick={() => setLightboxAsset({ productTitle: prod.title, sku: prod.sku, asset })}
                          className="group relative border border-neutral-200 hover:border-[#2D5A4A] rounded-lg overflow-hidden bg-neutral-50 aspect-square flex items-center justify-center cursor-pointer"
                          title="Click to inspect full-resolution image & Cloudinary details"
                        >
                          <img
                            src={asset.thumbnailUrl}
                            alt={`${prod.title} (${idx + 1})`}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain p-1"
                          />
                          <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-mono">
                            #{idx + 1}{asset.isPrimary ? " ★" : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>

            {galleryTotals && (
              <div className="p-3.5 border-t border-neutral-200 flex items-center justify-between text-xs bg-neutral-50">
                <span className="text-neutral-600">
                  Page {galleryTotals.page} of {galleryTotals.totalPages} ({galleryTotals.totalFiltered} matching Correct products)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={galleryTotals.page <= 1 || galleryLoading}
                    onClick={() => {
                      const next = Math.max(1, galleryTotals.page - 1);
                      setGalleryPage(next);
                      fetchCatalogueGallery({ page: next });
                    }}
                    className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={galleryTotals.page >= galleryTotals.totalPages || galleryLoading}
                    onClick={() => {
                      const next = Math.min(galleryTotals.totalPages, galleryTotals.page + 1);
                      setGalleryPage(next);
                      fetchCatalogueGallery({ page: next });
                    }}
                    className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full-Resolution Asset Lightbox inside Gallery */}
      {lightboxAsset && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-5 space-y-3 shadow-2xl text-neutral-900">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold truncate">{lightboxAsset.productTitle}</h4>
                <p className="text-xs font-mono text-neutral-500">
                  SKU: {lightboxAsset.sku} · Slot #{lightboxAsset.asset.order + 1}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxAsset(null)}
                className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                aria-label="Close full resolution image"
              >
                <X size={18} />
              </button>
            </div>
            <div className="bg-neutral-100 border border-neutral-200 rounded-xl p-3 flex items-center justify-center max-h-[55vh] overflow-hidden">
              <img
                src={lightboxAsset.asset.fullUrl}
                alt={lightboxAsset.productTitle}
                className="max-h-[50vh] w-auto object-contain"
              />
            </div>
            <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3 text-xs space-y-1.5 font-mono">
              <div className="break-all">
                <strong className="text-neutral-600">URL: </strong>
                <span className="text-neutral-900">{lightboxAsset.asset.fullUrl}</span>
              </div>
              {lightboxAsset.asset.publicId && (
                <div className="break-all">
                  <strong className="text-neutral-600">Public ID: </strong>
                  <span className="text-[#2D5A4A]">{lightboxAsset.asset.publicId}</span>
                </div>
              )}
              <div className="pt-1 flex items-center gap-2 font-sans">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(lightboxAsset.asset.fullUrl);
                      setCopiedUrl(lightboxAsset.asset.fullUrl);
                      setTimeout(() => setCopiedUrl(null), 2000);
                    } catch {}
                  }}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white text-xs font-bold cursor-pointer"
                >
                  {copiedUrl === lightboxAsset.asset.fullUrl ? "Copied URL" : "Copy Full URL"}
                </button>
                <a
                  href={lightboxAsset.asset.fullUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-[#2D5A4A] text-white text-xs font-bold"
                >
                  Open Original Tab
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
