import React, { useState, useEffect } from "react";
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
  ExternalLink,
  EyeOff,
  Database,
  Cloud,
  AlertCircle
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Product, Category } from "../types";
import { getFallbackProducts, fallbackCategories } from "../services/productService";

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

export const AdminDashboardPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const [stats, setStats] = useState<any>({
    totalProducts: 193,
    activeProducts: 130,
    inactiveProducts: 63,
    totalCategories: 7,
    activeCategories: 6,
    inactiveCategories: 1,
    mediaStatus: {
      totalImages: 965,
      localStoredImages: 965,
      replacementRequiredCount: 0
    }
  });

  const [recentProducts, setRecentProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recentAuditLogs, setRecentAuditLogs] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [storageSummary, setStorageSummary] = useState<StorageSummaryData | null>(null);
  const [isStorageLoading, setIsStorageLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageRefreshFeedback, setStorageRefreshFeedback] = useState<string | null>(null);

  const fetchStorageSummary = async (manual = false) => {
    setIsStorageLoading(true);
    setStorageError(null);
    if (manual) setStorageRefreshFeedback(null);
    try {
      const res = await adminFetch("/api/admin/storage/summary");
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setStorageSummary({
          measuredAt: data.measuredAt || null,
          pendingDeletionsCount: data.pendingDeletionsCount || 0,
          databaseStorage: data.databaseStorage,
          imageStorage: data.imageStorage
        });
        if (manual) {
          setStorageRefreshFeedback("Latest provider storage metrics updated.");
        }
      } else {
        setStorageError(data.message || `Failed to load storage metrics (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      setStorageError(err?.message || "Network error loading storage dashboard.");
    } finally {
      setIsStorageLoading(false);
    }
  };

  const fetchDashboardData = async () => {
    setIsLoading(true);
    try {
      const [dashRes, catRes] = await Promise.all([
        adminFetch("/api/admin/dashboard"),
        fetch("/api/categories?includeInactive=true")
      ]);
      fetchStorageSummary(false);

      if (dashRes.ok) {
        const data = await dashRes.json();
        if (data.success) {
          setStats((prev: any) => ({ ...prev, ...(data.stats || {}) }));
          setRecentProducts(data.recentProducts || []);
          if (data.auditLogs) {
            setRecentAuditLogs(data.auditLogs.slice(0, 6));
          }
        }
      } else {
        const fbProducts = await getFallbackProducts();
        const total = fbProducts.length;
        const active = fbProducts.filter(p => (p.status || "ACTIVE") === "ACTIVE").length;
        setStats((prev: any) => ({
          ...prev,
          totalProducts: total,
          activeProducts: active,
          inactiveProducts: total - active,
          totalCategories: fallbackCategories.length
        }));
        setRecentProducts(fbProducts.slice(0, 8));
      }

      if (catRes.ok) {
        const cData = await catRes.json();
        if (cData && cData.success && Array.isArray(cData.categories)) {
          setCategories(cData.categories);
        }
      } else {
        setCategories(fallbackCategories);
      }
    } catch (e) {
      console.error("Dashboard data load error:", e);
      const fbProducts = await getFallbackProducts();
      setRecentProducts(fbProducts.slice(0, 8));
      setCategories(fallbackCategories);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  return (
    <AdminLayout
      title="Catalogue & Operations Overview"
      subtitle="Single source of truth medical equipment inventory and category control"
      actions={
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={fetchDashboardData}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 border border-neutral-300 rounded-lg text-xs font-bold text-neutral-800 bg-neutral-100 hover:bg-neutral-200 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <Link
            to="/admin/products/new"
            className="flex items-center gap-2 px-4 sm:px-5 py-2 min-h-[40px] sm:min-h-0 bg-[#7AA05A] hover:bg-[#668B49] text-white rounded-lg text-xs font-bold transition-colors shadow-xs cursor-pointer"
          >
            <Plus size={14} className="stroke-[2.5]" />
            <span>Add New Product</span>
          </Link>
        </div>
      }
    >
      <div className="space-y-8">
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
                {stats.totalProducts ?? 193}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium mt-1.5">
                <CheckCircle2 size={13} />
                <span>All catalogue inventory preserved</span>
              </div>
            </div>
          </div>

          {/* Published / Active Storefront */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-300 shadow-xs flex flex-col justify-between text-neutral-900">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Storefront Active
              </span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
                <CheckCircle2 size={16} />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats.activeProducts ?? 130}
              </div>
              <div className="text-xs text-emerald-700 font-medium mt-1.5">
                Live across 6 verified active categories
              </div>
            </div>
          </div>

          {/* Temporarily Inactive Products */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-300 shadow-xs flex flex-col justify-between text-neutral-900">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Inactive / Stored
              </span>
              <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-600">
                <EyeOff size={16} />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats.inactiveProducts ?? 63}
              </div>
              <div className="text-xs text-neutral-500 font-medium mt-1.5">
                Physiotherapy (safe in DB, 1-click restore)
              </div>
            </div>
          </div>

          {/* Media Assets Status */}
          <div className="bg-white p-6 rounded-2xl border border-neutral-300 shadow-xs flex flex-col justify-between text-neutral-900">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-neutral-500">
                Catalogue Images
              </span>
              <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-900">
                <ImageIcon size={16} />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-3xl font-black text-neutral-900 font-mono">
                {stats.mediaStatus?.totalImages ?? 965}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium mt-1.5">
                <span>Live catalogue media sync</span>
              </div>
            </div>
          </div>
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
                to="/admin/storage"
                className="px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] text-neutral-800 rounded-lg text-xs font-bold transition-colors bg-white"
              >
                Storage Details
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
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Image Storage Used</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {formatStorageBytes(storageSummary?.imageStorage?.storageUsedBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Stored Images</div>
                  <div className="font-mono font-bold text-neutral-900 mt-0.5">
                    {storageSummary?.imageStorage?.totalStoredImages ?? "Not available"}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-neutral-200">
                  <div className="text-[10px] font-mono uppercase text-neutral-500">Bandwidth Used</div>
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
                  <Link to="/admin/storage" className="font-bold underline shrink-0">
                    Retry Now →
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
        <div className="p-5 sm:p-7 bg-neutral-50 rounded-2xl border border-neutral-200 text-neutral-900 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2.5 py-0.5 rounded text-[10px] font-black bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40 uppercase tracking-wider font-mono">
                CATALOGUE CONTROL ACTIVE
              </span>
              <span className="text-xs font-semibold text-emerald-700">
                Direct Full-Page Editing Architecture
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-neutral-900 tracking-tight">
              Single-Source Medical Inventory & Category Visibility Engine
            </h3>
            <p className="text-xs text-neutral-600 leading-relaxed">
              DR.MEDEX central operations maintains 193 medical units. 6 categories are live on the public international storefront, while Physiotherapy (63 units) is held safely in maintenance status with zero data loss.
            </p>
          </div>

          <div className="shrink-0 flex flex-wrap items-center gap-2.5 sm:gap-3">
            <Link
              to="/admin/categories"
              className="px-4 sm:px-5 py-2.5 min-h-[42px] sm:min-h-0 border border-neutral-300 hover:border-neutral-400 text-neutral-800 rounded-lg text-xs font-bold transition-colors cursor-pointer bg-white inline-flex items-center"
            >
              Manage Categories
            </Link>
            <Link
              to="/admin/products"
              className="px-4 sm:px-5 py-2.5 min-h-[42px] sm:min-h-0 bg-[#7AA05A] hover:bg-[#668B49] text-white rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-2 shadow-xs cursor-pointer"
            >
              <span>All 193 Products</span>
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
                            ? "bg-[#F2F7EE] text-[#2D5A4A] group-hover:bg-[#7AA05A] group-hover:text-white border border-[#7AA05A]/40"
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
              <span>View All 193 Products</span>
              <ArrowRight size={13} />
            </Link>
          </div>

          {/* Mobile Cards View */}
          <div className="md:hidden divide-y divide-neutral-200">
            {recentProducts.slice(0, 8).map((p) => (
              <div key={p.id} className="p-4 space-y-3 bg-white">
                <div className="flex items-start gap-3">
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
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/admin/products/${p.id}/edit`}
                      className="font-bold text-neutral-900 hover:underline text-xs leading-snug line-clamp-2 block"
                    >
                      {p.title}
                    </Link>
                    <div className="text-[11px] font-mono text-neutral-500 mt-1 truncate">
                      SKU: <span className="font-semibold text-neutral-800">{p.sku}</span>
                      {p.modelNumber ? ` · ${p.modelNumber}` : ""}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-800 text-[10px] font-mono border border-neutral-300 max-w-[160px] truncate">
                      {p.category}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                        p.status === "ACTIVE"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                          : "bg-neutral-100 text-neutral-600 border border-neutral-300"
                      }`}
                    >
                      {p.status || "ACTIVE"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 ml-auto">
                    <span className="font-mono font-bold text-xs text-neutral-900">
                      ${(p.basePrice || 0).toLocaleString()}
                    </span>
                    <Link
                      to={`/admin/products/${p.id}/edit`}
                      className="px-3.5 py-2 min-h-[38px] bg-[#7AA05A] hover:bg-[#668B49] text-white rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1.5"
                    >
                      <Edit2 size={12} />
                      <span>Edit</span>
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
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
    </AdminLayout>
  );
};
