import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Cloud,
  Edit2,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  AlertCircle
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Category } from "../types";
import { readAdminCache, writeAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";
import { readOriginalImageDimensions } from "../lib/imageUtils";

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
  isVerifiedCorrect: boolean;
  cloudinarySyncStatus: string;
  hasMissingOrFailed: boolean;
  imageCount: number;
  cloudinaryHostedCount: number;
  primaryThumbnail: string;
  images: GalleryImageAsset[];
  cloudinaryLastSyncedAt?: string | null;
  updatedAt?: string | null;
}

interface CatalogueMetrics {
  verifiedProducts: number;
  verifiedOriginalImages: number;
  verifiedCloudinaryAssets: number;
  pendingVerificationProducts: number;
  pendingVerificationImages: number;
  failedSyncCount: number;
  totalProductImageReferences: number;
  lastSyncedAt: string | null;
}

interface CloudinaryAccountMetrics {
  measuredAt?: string | null;
  plan?: string | null;
  totalAccountObjects: number | null;
  totalOriginalAssets: number | null;
  derivedTransformAssets: number | null;
  transformationsUsage: number | null;
  verifiedProductImages: number;
  storageBytes: number | null;
  bandwidthBytes: number | null;
  creditsUsed: number | null;
  creditsLimit: number | null;
}

interface StagedUploadFile {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  dataUrl: string;
}

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "Not available";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif"
]);
const MAX_BATCH_FILES = 10;
const MAX_PRODUCT_TOTAL_IMAGES = 20;
const MAX_FILE_BYTES = 15 * 1024 * 1024;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const AdminCatalogueImagesPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const cachedCats = readAdminCache<Category[]>("categories_all") || [];
  const cachedFirst = readAdminCache<any>("catalogue_images_initial");

  const [categories, setCategories] = useState<Category[]>(cachedCats);
  const [items, setItems] = useState<CatalogueGalleryProduct[]>(() => cachedFirst?.items || []);
  const [catalogueMetrics, setCatalogueMetrics] = useState<CatalogueMetrics | null>(
    () => cachedFirst?.catalogueMetrics || null
  );
  const [cloudinaryAccount, setCloudinaryAccount] = useState<CloudinaryAccountMetrics | null>(
    () => cachedFirst?.cloudinaryAccount || null
  );
  const [totalFiltered, setTotalFiltered] = useState<number>(() => cachedFirst?.totals?.totalFiltered || 0);
  const [hasMore, setHasMore] = useState<boolean>(() => Boolean(cachedFirst?.totals?.hasMore));

  // Search & Filter Controls
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [reviewStatus, setReviewStatus] = useState("CORRECT");
  const [imageStatus, setImageStatus] = useState("all");
  const [syncStatus, setSyncStatus] = useState("all");

  const [loadingInitial, setLoadingInitial] = useState(!cachedFirst);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Lightbox preview for any thumbnail
  const [lightboxAsset, setLightboxAsset] = useState<{
    productTitle: string;
    sku: string;
    asset: GalleryImageAsset;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  // Simple Two-Action Popup & Dedicated Inline Sub-modals
  const [actionMenuProduct, setActionMenuProduct] = useState<CatalogueGalleryProduct | null>(null);
  const [uploadTargetProduct, setUploadTargetProduct] = useState<CatalogueGalleryProduct | null>(null);
  const [stagedFiles, setStagedFiles] = useState<StagedUploadFile[]>([]);
  const [uploadValidationError, setUploadValidationError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const [deleteTargetProduct, setDeleteTargetProduct] = useState<CatalogueGalleryProduct | null>(null);
  const [selectedDeleteUrls, setSelectedDeleteUrls] = useState<Set<string>>(new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const itemsLengthRef = useRef<number>(items.length);
  itemsLengthRef.current = items.length;

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  };

  useEffect(() => {
    if (categories.length === 0) {
      fetch("/api/categories?includeInactive=true")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.categories && Array.isArray(d.categories)) {
            setCategories(d.categories);
            writeAdminCache("categories_all", d.categories);
          }
        })
        .catch(() => {});
    }
  }, [categories.length]);

  const fetchBatch = useCallback(
    async (
      offset: number,
      append: boolean,
      opts?: {
        forceRefresh?: boolean;
        search?: string;
        category?: string;
        reviewStatus?: string;
        imageStatus?: string;
        syncStatus?: string;
      }
    ) => {
      const qSearch = opts?.search !== undefined ? opts.search : search;
      const qCat = opts?.category !== undefined ? opts.category : category;
      const qRev = opts?.reviewStatus !== undefined ? opts.reviewStatus : reviewStatus;
      const qImg = opts?.imageStatus !== undefined ? opts.imageStatus : imageStatus;
      const qSync = opts?.syncStatus !== undefined ? opts.syncStatus : syncStatus;

      const isDefaultInitialQuery =
        offset === 0 &&
        !append &&
        !opts?.forceRefresh &&
        !qSearch &&
        qCat === "ALL" &&
        qRev === "CORRECT" &&
        qImg === "all" &&
        qSync === "all";

      if (isDefaultInitialQuery) {
        const memInitial = readAdminCache<any>("catalogue_images_initial");
        if (memInitial && Array.isArray(memInitial.items)) {
          setItems(memInitial.items);
          if (memInitial.catalogueMetrics) setCatalogueMetrics(memInitial.catalogueMetrics);
          if (memInitial.cloudinaryAccount) setCloudinaryAccount(memInitial.cloudinaryAccount);
          setTotalFiltered(Number(memInitial.totals?.totalFiltered ?? memInitial.items.length));
          setHasMore(Boolean(memInitial.totals?.hasMore));
          setLoadingInitial(false);
          return;
        }
      }

      try {
        setErrorBanner(null);
        if (append) setLoadingMore(true);
        else if (opts?.forceRefresh) setIsRefreshing(true);
        else if (itemsLengthRef.current === 0) setLoadingInitial(true);

        const qs = new URLSearchParams({
          search: qSearch,
          category: qCat,
          reviewStatus: qRev,
          imageStatus: qImg,
          filter: qSync,
          offset: String(offset),
          limit: "16",
          includeUsage: offset === 0 ? "1" : "0",
          ...(opts?.forceRefresh ? { refresh: "1" } : {})
        });

        const res = await adminFetch(`/api/admin/catalogue-images?${qs.toString()}`);
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.message || `Failed to load catalogue images (HTTP ${res.status})`);
        }

        const nextItems: CatalogueGalleryProduct[] = Array.isArray(json.items) ? json.items : [];
        if (append) {
          setItems((prev) => {
            const existingIds = new Set(prev.map((x) => x.id));
            return [...prev, ...nextItems.filter((x) => !existingIds.has(x.id))];
          });
        } else {
          setItems(nextItems);
          if (
            offset === 0 &&
            !qSearch &&
            qCat === "ALL" &&
            qRev === "CORRECT" &&
            qImg === "all" &&
            qSync === "all"
          ) {
            writeAdminCache("catalogue_images_initial", {
              items: nextItems,
              catalogueMetrics: json.catalogueMetrics,
              cloudinaryAccount: json.cloudinaryAccount,
              totals: json.totals
            });
          }
        }

        if (json.catalogueMetrics) setCatalogueMetrics(json.catalogueMetrics);
        if (json.cloudinaryAccount) setCloudinaryAccount(json.cloudinaryAccount);
        setTotalFiltered(Number(json.totals?.totalFiltered ?? nextItems.length));
        setHasMore(Boolean(json.totals?.hasMore));
      } catch (err: any) {
        setErrorBanner(err?.message || "Failed to load catalogue images.");
      } finally {
        setLoadingInitial(false);
        setLoadingMore(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch, search, category, reviewStatus, imageStatus, syncStatus]
  );

  // Subscribe to session startup sync updates for default view (Zero redundant network calls)
  useEffect(() => {
    const applyCachedInitial = () => {
      if (search || category !== "ALL" || reviewStatus !== "CORRECT" || imageStatus !== "all" || syncStatus !== "all") {
        return;
      }
      const memInitial = readAdminCache<any>("catalogue_images_initial");
      if (memInitial && Array.isArray(memInitial.items)) {
        setItems(memInitial.items);
        if (memInitial.catalogueMetrics) setCatalogueMetrics(memInitial.catalogueMetrics);
        if (memInitial.cloudinaryAccount) setCloudinaryAccount(memInitial.cloudinaryAccount);
        setTotalFiltered(Number(memInitial.totals?.totalFiltered ?? memInitial.items.length));
        setHasMore(Boolean(memInitial.totals?.hasMore));
        setLoadingInitial(false);
      }
    };
    const u1 = subscribeAdminCacheKey("catalogue_images_initial", applyCachedInitial);
    const u2 = subscribeAdminCacheKey("storage_summary", applyCachedInitial);
    return () => {
      u1();
      u2();
    };
  }, [search, category, reviewStatus, imageStatus, syncStatus]);

  // Reload from offset 0 when filters change or initial load without cache
  useEffect(() => {
    const isDefault =
      !search && category === "ALL" && reviewStatus === "CORRECT" && imageStatus === "all" && syncStatus === "all";
    if (isDefault && readAdminCache<any>("catalogue_images_initial")) {
      return;
    }
    const timer = setTimeout(() => {
      fetchBatch(0, false);
    }, 120);
    return () => clearTimeout(timer);
  }, [fetchBatch, search, category, reviewStatus, imageStatus, syncStatus]);

  // Continuous infinite scrolling via IntersectionObserver (No Previous/Next pagination)
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || loadingMore || loadingInitial) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingMore) {
          fetchBatch(itemsLengthRef.current, true);
        }
      },
      { rootMargin: "320px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadingInitial, fetchBatch]);

  // Upload handlers scoped strictly to selected product ID & SKU
  const openUploadForProduct = (prod: CatalogueGalleryProduct) => {
    setActionMenuProduct(null);
    setUploadTargetProduct(prod);
    setStagedFiles([]);
    setUploadValidationError(null);
  };

  const handleSelectUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || !uploadTargetProduct) return;
    setUploadValidationError(null);
    const chosen = Array.from(fileList);

    if (chosen.length === 0) return;
    if (chosen.length > MAX_BATCH_FILES) {
      setUploadValidationError(`Select at most ${MAX_BATCH_FILES} images per upload batch.`);
      return;
    }
    if (uploadTargetProduct.imageCount + chosen.length > MAX_PRODUCT_TOTAL_IMAGES) {
      setUploadValidationError(
        `This product already has ${uploadTargetProduct.imageCount} image(s). Maximum allowed per product is ${MAX_PRODUCT_TOTAL_IMAGES}.`
      );
      return;
    }

    const validated: StagedUploadFile[] = [];
    for (const f of chosen) {
      if (!ALLOWED_IMAGE_MIMES.has((f.type || "").toLowerCase())) {
        setUploadValidationError(`Unsupported file type "${f.name}". Allowed: PNG, JPEG, WebP, GIF, AVIF.`);
        return;
      }
      if (f.size <= 0 || f.size > MAX_FILE_BYTES) {
        setUploadValidationError(`"${f.name}" size (${formatBytes(f.size)}) exceeds the 15 MB limit.`);
        return;
      }
      const dims = await readOriginalImageDimensions(f);
      if (!dims || dims.width <= 0 || dims.height <= 0) {
        setUploadValidationError(`"${f.name}" failed image readability verification.`);
        return;
      }
      const dataUrl = await fileToDataUrl(f);
      validated.push({
        id: `${f.name}:${f.size}:${f.lastModified}`,
        filename: f.name,
        mimeType: f.type,
        sizeBytes: f.size,
        width: dims.width,
        height: dims.height,
        dataUrl
      });
    }
    setStagedFiles(validated);
  };

  const handleExecuteUpload = async () => {
    if (!uploadTargetProduct || stagedFiles.length === 0) return;
    setIsUploading(true);
    setUploadValidationError(null);

    try {
      const idempotencyKey = `${uploadTargetProduct.id}:${stagedFiles.map((f) => f.id).sort().join("|")}`;
      const res = await adminFetch(
        `/api/admin/catalogue-images/products/${encodeURIComponent(uploadTargetProduct.id)}/upload`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: uploadTargetProduct.id,
            sku: uploadTargetProduct.sku,
            idempotencyKey,
            items: stagedFiles.map((f) => ({
              filename: f.filename,
              mimeType: f.mimeType,
              imageBase64: f.dataUrl
            }))
          })
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Direct product upload failed.");
      }

      const prevCount = uploadTargetProduct.imageCount;
      const updatedProd = json.product;
      const addedDelta = Math.max(0, Number(updatedProd.imageCount) - prevCount);

      setItems((prev) =>
        prev.map((p) =>
          p.id === uploadTargetProduct.id
            ? {
                ...p,
                images: updatedProd.images,
                imageCount: updatedProd.imageCount,
                primaryThumbnail: updatedProd.primaryThumbnail,
                cloudinarySyncStatus: updatedProd.cloudinarySyncStatus || "SYNCED",
                hasMissingOrFailed: false,
                updatedAt: updatedProd.updatedAt
              }
            : p
        )
      );

      if (uploadTargetProduct.isVerifiedCorrect && addedDelta > 0) {
        setCatalogueMetrics((m) =>
          m
            ? {
                ...m,
                verifiedOriginalImages: m.verifiedOriginalImages + addedDelta,
                verifiedCloudinaryAssets: m.verifiedCloudinaryAssets + addedDelta,
                totalProductImageReferences: m.totalProductImageReferences + addedDelta,
                lastSyncedAt: updatedProd.updatedAt || new Date().toISOString()
              }
            : m
        );
      }

      invalidateAdminCache("catalogue_images_initial");
      invalidateAdminCache("dashboard_overview");
      invalidateAdminCache("products_all");
      setUploadTargetProduct(null);
      setStagedFiles([]);
      showNotice(
        json.idempotentReplay
          ? `Idempotent replay prevented duplicate upload for ${uploadTargetProduct.sku}.`
          : `Uploaded ${json.uploadedCount} image(s) to ${uploadTargetProduct.title} (${uploadTargetProduct.sku}).`
      );
    } catch (err: any) {
      setUploadValidationError(err?.message || "Upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  // Safe Selective Delete Handlers
  const openDeleteForProduct = (prod: CatalogueGalleryProduct) => {
    setActionMenuProduct(null);
    setDeleteTargetProduct(prod);
    setSelectedDeleteUrls(new Set());
    setConfirmDeleteOpen(false);
    setDeleteFeedback(null);
  };

  const toggleDeleteUrl = (url: string) => {
    setConfirmDeleteOpen(false);
    setSelectedDeleteUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetProduct || selectedDeleteUrls.size === 0) return;
    setIsDeleting(true);
    setDeleteFeedback(null);

    try {
      const urls = Array.from(selectedDeleteUrls);
      const publicIds = deleteTargetProduct.images
        .filter((img) => selectedDeleteUrls.has(img.fullUrl) && img.publicId)
        .map((img) => String(img.publicId));

      const res = await adminFetch(
        `/api/admin/catalogue-images/products/${encodeURIComponent(deleteTargetProduct.id)}/images`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: deleteTargetProduct.id,
            sku: deleteTargetProduct.sku,
            urls,
            publicIds,
            confirmed: true
          })
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Safe image deletion failed.");
      }

      const prevCount = deleteTargetProduct.imageCount;
      const updatedProd = json.product;
      const removedDelta = Math.max(0, prevCount - Number(updatedProd.imageCount));

      setItems((prev) =>
        prev.map((p) =>
          p.id === deleteTargetProduct.id
            ? {
                ...p,
                images: updatedProd.images,
                imageCount: updatedProd.imageCount,
                primaryThumbnail: updatedProd.primaryThumbnail,
                updatedAt: updatedProd.updatedAt
              }
            : p
        )
      );

      if (deleteTargetProduct.isVerifiedCorrect && removedDelta > 0) {
        setCatalogueMetrics((m) =>
          m
            ? {
                ...m,
                verifiedOriginalImages: Math.max(0, m.verifiedOriginalImages - removedDelta),
                verifiedCloudinaryAssets: Math.max(
                  0,
                  m.verifiedCloudinaryAssets - (json.deletedFromCloudinary?.length || 0)
                ),
                totalProductImageReferences: Math.max(0, m.totalProductImageReferences - removedDelta)
              }
            : m
        );
      }

      invalidateAdminCache("catalogue_images_initial");
      invalidateAdminCache("dashboard_overview");
      invalidateAdminCache("products_all");
      const sharedNote =
        Array.isArray(json.preservedSharedAssets) && json.preservedSharedAssets.length > 0
          ? ` (${json.preservedSharedAssets.length} shared/order asset preserved in Cloudinary)`
          : "";
      setDeleteTargetProduct(null);
      setConfirmDeleteOpen(false);
      setSelectedDeleteUrls(new Set());
      showNotice(
        `Removed ${json.removedCount} image reference(s) from ${deleteTargetProduct.sku}${sharedNote}.`
      );
    } catch (err: any) {
      setDeleteFeedback(err?.message || "Image deletion failed.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AdminLayout
      title="Verified Catalogue Images"
      titleClassName="text-[#2D5A4A]"
      subtitle="Full-page continuous visual image management, per-product uploads, and accurate Cloudinary metrics"
      mainClassName="bg-white"
      breadcrumbs={[
        { label: "Dashboard", href: "/admin" },
        { label: "Verified Catalogue Images" }
      ]}
      actions={
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/admin"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black transition"
          >
            <ArrowLeft size={14} />
            <span>Back to Dashboard</span>
          </Link>
          <button
            type="button"
            onClick={() => fetchBatch(0, false, { forceRefresh: true })}
            disabled={isRefreshing || loadingInitial}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh Gallery"}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6 bg-white text-black">
        {errorBanner && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-2">
              <AlertCircle size={15} /> {errorBanner}
            </span>
            <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {toast && (
          <div className="p-3.5 rounded-xl bg-[#F3F8EE] border border-[#7AA05A] text-xs text-[#2D5A4A] flex items-center justify-between gap-2 font-semibold">
            <span className="flex items-center gap-2">
              <CheckCircle2 size={15} /> {toast}
            </span>
            <button type="button" onClick={() => setToast(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Separated Catalogue Metrics vs Cloudinary Account Metrics */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <section className="border border-neutral-200 rounded-xl p-4 bg-[#F3F8EE]/50 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#2D5A4A] flex items-center gap-1.5">
                <Layers size={14} /> Catalogue Metrics (MongoDB Source of Truth)
              </h2>
              {catalogueMetrics?.lastSyncedAt && (
                <span className="text-[11px] font-mono text-neutral-500">
                  Last Sync: {new Date(catalogueMetrics.lastSyncedAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Verified Images</span>
                <strong className="text-base font-mono font-black text-[#2D5A4A]">
                  {catalogueMetrics?.verifiedOriginalImages ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Verified Products</span>
                <strong className="text-base font-mono font-black text-black">
                  {catalogueMetrics?.verifiedProducts ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Cloudinary Verified</span>
                <strong className="text-base font-mono font-black text-black">
                  {catalogueMetrics?.verifiedCloudinaryAssets ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Pending Verification</span>
                <strong className="text-base font-mono font-black text-amber-700">
                  {catalogueMetrics?.pendingVerificationImages ?? 0}
                </strong>
              </div>
            </div>
          </section>

          <section className="border border-neutral-200 rounded-xl p-4 bg-neutral-50/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-neutral-800 flex items-center gap-1.5">
                <Cloud size={14} className="text-[#2D5A4A]" /> Cloudinary Account Metrics (Provider API)
              </h2>
              {cloudinaryAccount?.measuredAt && (
                <span className="text-[11px] font-mono text-neutral-500">
                  Measured: {new Date(cloudinaryAccount.measuredAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Original Assets</span>
                <strong className="text-base font-mono font-black text-black">
                  {cloudinaryAccount?.totalOriginalAssets ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Total Account Objects</span>
                <strong className="text-base font-mono font-black text-black">
                  {cloudinaryAccount?.totalAccountObjects ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Derived / Transforms</span>
                <strong className="text-base font-mono font-black text-black">
                  {cloudinaryAccount?.derivedTransformAssets ?? "—"} /{" "}
                  {cloudinaryAccount?.transformationsUsage ?? "—"}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Account Storage</span>
                <strong className="text-sm font-mono font-black text-[#2D5A4A]">
                  {formatBytes(cloudinaryAccount?.storageBytes)}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Account Bandwidth</span>
                <strong className="text-sm font-mono font-black text-black">
                  {formatBytes(cloudinaryAccount?.bandwidthBytes)}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white border border-neutral-200">
                <span className="text-[10px] uppercase text-neutral-500 block">Plan &amp; Credits</span>
                <strong className="text-sm font-mono font-black text-black">
                  {cloudinaryAccount?.plan || "Free"}{" "}
                  {cloudinaryAccount?.creditsUsed != null && cloudinaryAccount?.creditsLimit != null
                    ? `(${cloudinaryAccount.creditsUsed}/${cloudinaryAccount.creditsLimit})`
                    : ""}
                </strong>
              </div>
            </div>
          </section>
        </div>

        {/* Search & Multi-Facet Database Filters */}
        <div className="p-4 border border-neutral-200 rounded-xl bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by product name, SKU, or ID..."
              aria-label="Search by product name or SKU"
              className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs focus:border-[#2D5A4A] focus:outline-none"
            />
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by category"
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
            value={reviewStatus}
            onChange={(e) => setReviewStatus(e.target.value)}
            aria-label="Filter by product review status"
            className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
          >
            <option value="CORRECT">Review: Correct ({catalogueMetrics?.verifiedProducts ?? 0})</option>
            <option value="ALL">Review: All Statuses</option>
            <option value="NEEDS_EDITING">Review: Needs Editing</option>
            <option value="PENDING">Review: Not Yet Reviewed</option>
          </select>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={imageStatus}
              onChange={(e) => setImageStatus(e.target.value)}
              aria-label="Filter by image status"
              className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="all">Images: All</option>
              <option value="has_images">Has Images</option>
              <option value="no_images">No Images</option>
              <option value="cloudinary_only">Cloudinary</option>
              <option value="local_only">Local Only</option>
            </select>
            <select
              value={syncStatus}
              onChange={(e) => setSyncStatus(e.target.value)}
              aria-label="Filter by Cloudinary sync status"
              className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="all">Sync: All</option>
              <option value="verified">Synced Only</option>
              <option value="missing_failed">Issues Only</option>
            </select>
          </div>
        </div>

        {/* Continuous Vertical Scroll Product-Image Groups */}
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-neutral-600">
            <span>
              Showing <strong className="text-black">{items.length}</strong> of{" "}
              <strong className="text-black">{totalFiltered}</strong> matching product groups (continuous scroll)
            </span>
          </div>

          {loadingInitial && items.length === 0 ? (
            <div className="py-16 text-center text-xs text-neutral-500 flex items-center justify-center gap-2 border border-neutral-200 rounded-xl">
              <Loader2 size={16} className="animate-spin text-[#2D5A4A]" />
              <span>Loading verified product image groups...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center text-xs text-neutral-500 border border-neutral-200 rounded-xl">
              No matching product image groups found.
            </div>
          ) : (
            <div className="space-y-4">
              {items.map((prod, prodIdx) => {
                const isAboveFold = prodIdx < 2;
                return (
                  <article
                    key={prod.id}
                    data-product-id={prod.id}
                    data-sku={prod.sku}
                    className={`${
                      isAboveFold ? "" : "catalogue-group-card "
                    }border border-neutral-200 rounded-xl p-4 sm:p-5 bg-white space-y-3.5 shadow-2xs`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-100 pb-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-lg bg-neutral-100 border border-neutral-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {prod.primaryThumbnail ? (
                            <img
                              src={prod.primaryThumbnail}
                              alt={prod.title}
                              width={48}
                              height={48}
                              loading={isAboveFold ? "eager" : "lazy"}
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Package size={18} className="text-neutral-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-black truncate">{prod.title}</h3>
                          <div className="text-[11px] font-mono text-neutral-600 flex flex-wrap items-center gap-2 mt-0.5">
                            <span>
                              SKU: <strong className="text-black">{prod.sku}</strong>
                            </span>
                            <span>·</span>
                            <span>{prod.categoryName || prod.category}</span>
                            <span>·</span>
                            <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-[10px] font-bold">
                              {prod.reviewStatus}
                            </span>
                            <span>·</span>
                            <strong className="text-[#2D5A4A]">
                              {prod.imageCount} image{prod.imageCount === 1 ? "" : "s"}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            prod.hasMissingOrFailed
                              ? "bg-amber-50 text-amber-900 border-amber-300"
                              : "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                          }`}
                        >
                          {prod.cloudinarySyncStatus}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActionMenuProduct(prod)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black transition cursor-pointer"
                        >
                          <Edit2 size={12} />
                          <span>Edit</span>
                        </button>
                      </div>
                    </div>

                    {prod.images.length === 0 ? (
                      <div className="py-6 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 rounded-lg bg-neutral-50">
                        No images currently attached to {prod.sku}. Click Edit → Edit / Upload Image to add photos.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
                        {prod.images.map((asset, idx) => (
                          <button
                            key={`${prod.id}-img-${asset.publicId || idx}`}
                            type="button"
                            onClick={() =>
                              setLightboxAsset({ productTitle: prod.title, sku: prod.sku, asset })
                            }
                            className="group relative border border-neutral-200 hover:border-[#2D5A4A] rounded-lg overflow-hidden bg-neutral-50 aspect-[2/3] flex items-center justify-center cursor-pointer"
                            title={`${prod.sku} — Image #${idx + 1}`}
                          >
                            <img
                              src={asset.thumbnailUrl}
                              alt={`${prod.title} (${idx + 1})`}
                              width={180}
                              height={270}
                              loading={isAboveFold ? "eager" : "lazy"}
                              decoding="async"
                              className="w-full h-full object-contain p-1"
                            />
                            <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono">
                              #{idx + 1}
                              {asset.isPrimary ? " ★" : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Continuous Scroll Sentinel */}
          <div ref={sentinelRef} className="py-4 text-center text-xs text-neutral-500">
            {loadingMore && (
              <span className="inline-flex items-center gap-2 font-semibold text-[#2D5A4A]">
                <Loader2 size={14} className="animate-spin" /> Loading next product groups...
              </span>
            )}
            {!hasMore && items.length > 0 && (
              <span>End of matching catalogue ({items.length} product groups loaded)</span>
            )}
          </div>
        </div>
      </div>

      {/* 1. Simple Two-Action Popup (ONLY: Edit / Upload Image, Delete Image) */}
      {actionMenuProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl text-black">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold truncate">{actionMenuProduct.title}</h3>
                <p className="text-[11px] font-mono text-neutral-500">SKU: {actionMenuProduct.sku}</p>
              </div>
              <button
                type="button"
                onClick={() => setActionMenuProduct(null)}
                aria-label="Close actions popup"
                className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => openUploadForProduct(actionMenuProduct)}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold transition cursor-pointer"
              >
                <Upload size={15} />
                <span>Edit / Upload Image</span>
              </button>

              <button
                type="button"
                onClick={() => openDeleteForProduct(actionMenuProduct)}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold transition cursor-pointer"
              >
                <Trash2 size={15} />
                <span>Delete Image</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2A. Direct Per-Product Image Upload Interface */}
      {uploadTargetProduct && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 shadow-2xl text-black">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <ImageIcon size={16} className="text-[#2D5A4A]" />
                  <span>Edit / Upload Image</span>
                </h3>
                <p className="text-xs font-mono text-neutral-600 mt-0.5 truncate">
                  {uploadTargetProduct.title} · ID: {uploadTargetProduct.id} · SKU: {uploadTargetProduct.sku}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadTargetProduct(null)}
                aria-label="Close upload dialog"
                className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {uploadValidationError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                {uploadValidationError}
              </div>
            )}

            <label className="block border-2 border-dashed border-neutral-300 hover:border-[#2D5A4A] rounded-xl p-6 text-center cursor-pointer transition bg-neutral-50">
              <Upload size={22} className="mx-auto text-[#2D5A4A] mb-2" />
              <span className="block text-xs font-bold text-black">
                Select one or multiple images (PNG, JPEG, WebP, GIF, AVIF · max 15 MB each)
              </span>
              <span className="block text-[11px] text-neutral-500 mt-1">
                Uploads directly to {uploadTargetProduct.sku} and saves Cloudinary public ID &amp; secure URL in MongoDB.
              </span>
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                onChange={(e) => handleSelectUploadFiles(e.target.files)}
                className="hidden"
              />
            </label>

            {stagedFiles.length > 0 && (
              <div className="space-y-2 max-h-48 overflow-y-auto border border-neutral-200 rounded-lg p-3 bg-white">
                {stagedFiles.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img src={f.dataUrl} alt={f.filename} className="w-9 h-9 rounded object-cover border border-neutral-200" />
                      <div className="min-w-0">
                        <div className="font-bold truncate">{f.filename}</div>
                        <div className="text-[11px] font-mono text-neutral-500">
                          {f.width}×{f.height} · {formatBytes(f.sizeBytes)}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-neutral-200">
              <button
                type="button"
                onClick={() => setUploadTargetProduct(null)}
                className="px-4 py-2 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteUpload}
                disabled={isUploading || stagedFiles.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isUploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                <span>{isUploading ? "Uploading & Verifying..." : `Upload ${stagedFiles.length || ""} Image(s)`}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2B. Selective Per-Product Image Delete with Confirmation */}
      {deleteTargetProduct && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col p-5 sm:p-6 space-y-4 shadow-2xl text-black">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-red-700 flex items-center gap-2">
                  <Trash2 size={16} />
                  <span>Delete Specific Product Image(s)</span>
                </h3>
                <p className="text-xs font-mono text-neutral-600 mt-0.5 truncate">
                  {deleteTargetProduct.title} · ID: {deleteTargetProduct.id} · SKU: {deleteTargetProduct.sku}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTargetProduct(null)}
                aria-label="Close delete dialog"
                className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {deleteFeedback && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                {deleteFeedback}
              </div>
            )}

            <div className="overflow-y-auto flex-1 space-y-3">
              {deleteTargetProduct.images.length === 0 ? (
                <p className="text-xs text-neutral-600 py-8 text-center">No images left on this product.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {deleteTargetProduct.images.map((img, idx) => {
                    const selected = selectedDeleteUrls.has(img.fullUrl);
                    return (
                      <button
                        key={img.fullUrl}
                        type="button"
                        onClick={() => toggleDeleteUrl(img.fullUrl)}
                        className={`relative rounded-xl p-1.5 border-2 text-left transition cursor-pointer ${
                          selected
                            ? "border-red-600 bg-red-50"
                            : "border-neutral-200 hover:border-neutral-400 bg-white"
                        }`}
                      >
                        <div className="aspect-[2/3] rounded-lg overflow-hidden bg-neutral-50 flex items-center justify-center">
                          <img
                            src={img.thumbnailUrl}
                            alt={`${deleteTargetProduct.title} #${idx + 1}`}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono">
                          <span>#{idx + 1}{img.isPrimary ? " ★" : ""}</span>
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center border ${
                              selected ? "bg-red-600 border-red-600 text-white" : "border-neutral-300 bg-white"
                            }`}
                          >
                            {selected && <Check size={11} />}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {confirmDeleteOpen && selectedDeleteUrls.size > 0 && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-xs text-red-900 space-y-1">
                <div className="font-bold">
                  Confirm permanent removal of {selectedDeleteUrls.size} selected image(s) from{" "}
                  {deleteTargetProduct.sku}?
                </div>
                <div>
                  Other images on this product and any assets shared with other products or orders will remain untouched.
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200">
              <span className="text-xs font-mono text-neutral-600">
                Selected: <strong>{selectedDeleteUrls.size}</strong> of {deleteTargetProduct.images.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteTargetProduct(null)}
                  className="px-4 py-2 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                {!confirmDeleteOpen ? (
                  <button
                    type="button"
                    disabled={selectedDeleteUrls.size === 0}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                  >
                    Review &amp; Delete ({selectedDeleteUrls.size})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleConfirmDelete}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    <span>{isDeleting ? "Deleting..." : `Confirm Delete (${selectedDeleteUrls.size})`}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Image Detail Lightbox */}
      {lightboxAsset && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-5 space-y-3 shadow-2xl text-neutral-900">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold truncate">{lightboxAsset.productTitle}</h4>
                <p className="text-xs font-mono text-neutral-500">
                  SKU: {lightboxAsset.sku} · Image #{lightboxAsset.asset.order + 1}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxAsset(null)}
                className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                aria-label="Close image preview"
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
