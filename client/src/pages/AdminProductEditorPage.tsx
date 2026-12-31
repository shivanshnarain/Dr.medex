import React, { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useNavigate, Link, useLocation } from "react-router-dom";
import {
  Save,
  ArrowLeft,
  Upload,
  Image as ImageIcon,
  Trash2,
  Plus,
  Copy,
  Check,
  AlertCircle,
  Sparkles,
  ExternalLink,
  RefreshCw,
  Eye,
  CheckCircle2,
  MoveLeft,
  MoveRight,
  Camera,
  AlertTriangle,
  RotateCcw,
  ImageOff,
  ArrowUp,
  ArrowDown,
  Globe,
  ShieldCheck,
  Clock,
  X
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Category } from "../types";
import { getFallbackProducts } from "../services/productService";
import {
  REQUIRED_PRODUCT_IMAGE_WIDTH,
  REQUIRED_PRODUCT_IMAGE_HEIGHT,
  validateProductImageDimensions
} from "../lib/imageUtils";

export interface ProductImageSlot {
  id: string;
  url: string;
  previewUrl?: string;
  file?: File;
  status: "persisted" | "uploading" | "failed";
  errorMessage?: string;
  hasLoadError?: boolean;
  publicId?: string;
  storageProvider?: string;
}

export interface PackageItem {
  id: string;
  name: string;
  item?: string;
  type: "standard" | "optional" | "confirmation";
}

export interface DuplicateProductRecord {
  id: string;
  _id?: string;
  title?: string;
  productName?: string;
  storefrontProductTitle?: string;
  name?: string;
  sku?: string;
  modelNumber?: string;
  category?: string;
  slug?: string;
}

function getDuplicateRecordId(dup?: DuplicateProductRecord | null): string | null {
  if (!dup) return null;
  const raw = dup.id || dup._id;
  if (!raw) return null;
  const cleaned = String(raw).trim();
  if (!cleaned || cleaned === "undefined" || cleaned === "null") return null;
  return cleaned;
}

function getDuplicateDisplayName(dup?: DuplicateProductRecord | null): string {
  if (!dup) return "";
  return String(
    dup.title ||
    dup.productName ||
    dup.storefrontProductTitle ||
    dup.name ||
    ""
  ).trim();
}

function findInitialProduct(productId?: string, locationState?: any): any {
  if (!productId || productId === "new") return null;
  // 1. Direct pass-through from All Products table
  if (
    locationState &&
    locationState.product &&
    (locationState.product.id === productId ||
      locationState.product._id === productId ||
      locationState.product.slug === productId)
  ) {
    return locationState.product;
  }
  // 2. Verified local catalogue cache (prefer exact id/_id match before slug/sku)
  try {
    const cached = localStorage.getItem("drmedex_admin_products_cache");
    if (cached) {
      const list = JSON.parse(cached);
      if (Array.isArray(list)) {
        const exact = list.find((p: any) => p.id === productId || p._id === productId);
        if (exact) return exact;
        const found = list.find((p: any) => p.slug === productId || p.sku === productId);
        if (found) return found;
      }
    }
  } catch {}
  return null;
}

function parseInitialSpecs(p: any) {
  if (!p) return [];
  if (Array.isArray(p.technicalSpecifications)) {
    return p.technicalSpecifications.map((s: any) => ({
      key: s.parameter || s.key || "",
      value: s.specification || s.value || "",
      unit: s.unit || "",
      note: s.note || ""
    }));
  } else if (typeof p.technicalSpecifications === "object" && p.technicalSpecifications !== null) {
    return Object.entries(p.technicalSpecifications).map(([k, v]) => ({
      key: k,
      value: typeof v === "object" ? JSON.stringify(v) : String(v),
      unit: "",
      note: ""
    }));
  } else if (typeof p.specifications === "object" && p.specifications !== null) {
    return Object.entries(p.specifications).map(([k, v]) => ({
      key: k,
      value: typeof v === "object" ? JSON.stringify(v) : String(v),
      unit: "",
      note: ""
    }));
  }
  return [];
}

function parseInitialPackageItems(p: any): PackageItem[] {
  if (!p) return [];
  if (Array.isArray(p.packageItems) && p.packageItems.length > 0) {
    return p.packageItems.map((item: any, idx: number) => ({
      id: item.id || `saved-pkg-${idx}`,
      name: item.name || item.item || String(item),
      type: (item.type?.toLowerCase() === "optional" || item.type?.toLowerCase() === "confirmation")
        ? item.type.toLowerCase() as any
        : "standard"
    }));
  } else if (Array.isArray(p.packageContents) && p.packageContents.length > 0) {
    return p.packageContents.map((name: string, idx: number) => ({
      id: `saved-pkg-${idx}`,
      name: String(name),
      type: "standard"
    }));
  }
  return [];
}

function parseInitialImageSlots(p: any): ProductImageSlot[] {
  if (!p) return [];
  let rawList: any[] = [];
  if (Array.isArray(p.images)) {
    rawList = p.images;
  } else if (Array.isArray(p.galleryImages) && p.galleryImages.length > 0) {
    rawList = p.galleryImages;
  } else if (p.primaryImage) {
    rawList = [p.primaryImage];
  }

  const loadedImgs: string[] = rawList
    .map((item) => (typeof item === "string" ? item : (item?.url || item?.secureUrl || item?.src || "")).trim())
    .filter((u) => Boolean(u) && !u.startsWith("blob:") && !u.startsWith("data:"));

  const managedMap = new Map<string, string>();
  if (Array.isArray(p.managedCloudinaryImages)) {
    p.managedCloudinaryImages.forEach((m: any) => {
      const u = m?.secureUrl || m?.secure_url || m?.url;
      const pid = m?.publicId || m?.public_id;
      if (u && pid) managedMap.set(u, pid);
    });
  }
  return loadedImgs.map((u: string, i: number) => ({
    id: `saved-${i}-${Date.now()}`,
    url: u,
    status: "persisted" as const,
    publicId: managedMap.get(u),
    storageProvider: managedMap.has(u) ? "cloudinary" : undefined
  }));
}

async function detectClientImageFormat(file: File): Promise<{
  isValid: boolean;
  mimeType: string;
  ext: string;
}> {
  if (!file || file.size === 0) {
    return { isValid: false, mimeType: "", ext: "" };
  }

  try {
    const slice = await file.slice(0, 32).arrayBuffer();
    const bytes = new Uint8Array(slice);

    // 1. JPEG: FF D8 FF
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
      return { isValid: true, mimeType: "image/jpeg", ext: "jpg" };
    }

    // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4E &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0D &&
      bytes[5] === 0x0A &&
      bytes[6] === 0x1A &&
      bytes[7] === 0x0A
    ) {
      return { isValid: true, mimeType: "image/png", ext: "png" };
    }

    // 3. WebP: RIFF (bytes 0-3) and WEBP (bytes 8-11)
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x42 && bytes[10] === 0x45 && bytes[11] === 0x50
    ) {
      return { isValid: true, mimeType: "image/webp", ext: "webp" };
    }

    // 4. GIF: GIF87a or GIF89a
    if (
      bytes.length >= 6 &&
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
      bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
    ) {
      return { isValid: true, mimeType: "image/gif", ext: "gif" };
    }

    // 5. SVG: check text snippet
    const decoder = new TextDecoder("utf-8");
    const snippet = decoder.decode(bytes).toLowerCase().trim();
    if (snippet.startsWith("<svg") || snippet.startsWith("<?xml")) {
      return { isValid: true, mimeType: "image/svg+xml", ext: "svg" };
    }

    // 6. AVIF: offset 4 ftyp, offset 8 avif/avis/heic/mif1
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    ) {
      return { isValid: true, mimeType: "image/avif", ext: "avif" };
    }

    // 7. BMP: BM (0x42, 0x4D)
    if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4D) {
      return { isValid: true, mimeType: "image/bmp", ext: "bmp" };
    }

    // 8. TIFF: II*. or MM.*
    if (
      bytes.length >= 4 &&
      ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2A && bytes[3] === 0x00) ||
       (bytes[0] === 0x4D && bytes[1] === 0x4D && bytes[2] === 0x00 && bytes[3] === 0x2A))
    ) {
      return { isValid: true, mimeType: "image/tiff", ext: "tiff" };
    }

    // Fallback: If browser already recognized valid image mime type
    if (file.type && file.type.startsWith("image/")) {
      const sub = file.type.split("/")[1] || "jpg";
      return { isValid: true, mimeType: file.type, ext: sub === "jpeg" ? "jpg" : sub };
    }
  } catch {
    if (file.type && file.type.startsWith("image/")) {
      return { isValid: true, mimeType: file.type, ext: "jpg" };
    }
  }

  return { isValid: false, mimeType: "", ext: "" };
}

async function normalizeImageFile(file: File): Promise<{
  normalizedFile: File;
  cleanName: string;
  mimeType: string;
  isValid: boolean;
}> {
  const detected = await detectClientImageFormat(file);

  let name = (file.name || "product_image.jpg").trim();
  let type = detected.mimeType || (file.type || "").toLowerCase().trim();

  // 1. Remove duplicate or chained extensions (e.g. .jpg.jpeg -> .jpg, .jpeg.jpeg -> .jpeg, .png.png -> .png)
  name = name.replace(/\.(jpg|jpeg|png|webp)\.(jpg|jpeg|png|webp)$/i, ".$1");
  name = name.replace(/(\.(jpg|jpeg|png|webp))+$/i, (match) => {
    const parts = match.split(".").filter(Boolean);
    return parts.length > 0 ? `.${parts[0]}` : match;
  });

  // 2. Extract clean extension and base name
  const extMatch = name.match(/\.([a-zA-Z0-9]+)$/);
  let ext = extMatch ? extMatch[1].toLowerCase() : (detected.ext || "jpg");
  if (ext === "jpeg") ext = "jpg";

  const baseName = extMatch ? name.replace(/\.[a-zA-Z0-9]+$/, "") : name;
  const cleanBase = baseName.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").slice(0, 80);
  const cleanName = `${cleanBase || "product_image"}.${detected.ext || ext}`;

  // 3. Normalize MIME type
  let mimeType = type;
  if (!mimeType || mimeType === "application/octet-stream") {
    if (ext === "png") mimeType = "image/png";
    else if (ext === "webp") mimeType = "image/webp";
    else if (ext === "svg") mimeType = "image/svg+xml";
    else if (ext === "gif") mimeType = "image/gif";
    else if (ext === "avif") mimeType = "image/avif";
    else mimeType = "image/jpeg";
  } else if (mimeType === "image/jpg" || mimeType === "image/pjpeg") {
    mimeType = "image/jpeg";
  } else if (mimeType === "image/x-png") {
    mimeType = "image/png";
  }

  let normalizedFile: File;
  try {
    normalizedFile = new File([file], cleanName, { type: mimeType, lastModified: file.lastModified || Date.now() });
  } catch {
    normalizedFile = file;
  }

  return { normalizedFile, cleanName, mimeType, isValid: detected.isValid };
}

async function prepareImageBase64(file: File): Promise<{ base64: string; size: number }> {
  const MAX_ENCODED_CHARS = 3.2 * 1024 * 1024; // Stay safely under Vercel 4.5MB serverless body limit

  // If the file is reasonably sized (<= 1.8MB), read directly at full original fidelity
  if (file.size <= 1.8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ base64: reader.result as string, size: file.size });
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  // For larger images (> 1.8MB), optimize via Canvas so JSON payload stays within serverless limits
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        let { width, height } = img;
        const maxDim = 1920;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          const reader = new FileReader();
          reader.onload = () => resolve({ base64: reader.result as string, size: file.size });
          reader.onerror = () => resolve({ base64: "", size: 0 });
          reader.readAsDataURL(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outputMime = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
        let base64 = canvas.toDataURL(outputMime, 0.88);
        if (base64.length > MAX_ENCODED_CHARS) {
          base64 = canvas.toDataURL("image/jpeg", 0.82);
        }
        resolve({ base64, size: Math.round((base64.length * 3) / 4) });
      } catch {
        const reader = new FileReader();
        reader.onload = () => resolve({ base64: reader.result as string, size: file.size });
        reader.onerror = () => resolve({ base64: "", size: 0 });
        reader.readAsDataURL(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const reader = new FileReader();
      reader.onload = () => resolve({ base64: reader.result as string, size: file.size });
      reader.onerror = () => resolve({ base64: "", size: 0 });
      reader.readAsDataURL(file);
    };
    img.src = url;
  });
}

export const AdminProductEditorPage: React.FC = () => {
  const { productId } = useParams<{ productId?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { adminFetch } = useAdminAuth();

  const isEditMode = Boolean(productId && productId !== "new");
  const initialProduct = useMemo(() => findInitialProduct(productId, location.state), [productId]);
  const hasInitialProduct = Boolean(initialProduct);
  const resolvedProductRef = useRef<any>(initialProduct || null);

  // Loading & submission state - ONLY true if editing an existing product whose details are NOT available locally
  const [isLoading, setIsLoading] = useState(isEditMode && !hasInitialProduct);
  const [isSaving, setIsSaving] = useState(false);
  const [isGeneratingIdentity, setIsGeneratingIdentity] = useState(false);
  const [isCheckingSku, setIsCheckingSku] = useState(false);
  const [skuError, setSkuError] = useState<string | null>(null);
  const [copiedSku, setCopiedSku] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error" | "warning";
    text: string;
    duplicateProduct?: DuplicateProductRecord;
    duplicateProducts?: DuplicateProductRecord[];
    loginRequired?: boolean;
  } | null>(null);
  const [missingProductError, setMissingProductError] = useState<string | null>(null);

  // Active step & selected card state
  const [activeStep, setActiveStep] = useState<number>(1);
  const [selectedCard, setSelectedCard] = useState<string>("step-1");

  // Minimal White & Black Palette with Preserved Yellow & Controlled Accents
  const getCardStyle = (cardId: string) => {
    const isSelected = selectedCard === cardId;
    return isSelected
      ? "bg-white border-[#FFD400] ring-1 ring-[#FFD400]/50 shadow-xs text-neutral-900"
      : "bg-white border-neutral-200 shadow-xs text-neutral-900";
  };

  // Categories & Catalogue Hierarchy
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [catalogueHierarchy, setCatalogueHierarchy] = useState<Record<string, any>>({});

  // Step 2 Classification Add Modal & Menu State
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [addModalType, setAddModalType] = useState<"primary" | "subcategory" | "equipment-type" | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);
  const [addModalError, setAddModalError] = useState<string | null>(null);

  // Form fields for Add modals
  const [newPrimaryName, setNewPrimaryName] = useState("");
  const [newPrimaryCode, setNewPrimaryCode] = useState("");
  const [newSubParentCat, setNewSubParentCat] = useState("");
  const [newSubName, setNewSubName] = useState("");
  const [newEqParentCat, setNewEqParentCat] = useState("");
  const [newEqSubcat, setNewEqSubcat] = useState("");
  const [newEqName, setNewEqName] = useState("");

  const initialClassificationRef = useRef<{ category: string; subcategory: string } | null>(null);

  // Duplicate product detection state
  const [duplicateInfo, setDuplicateInfo] = useState<{
    isDuplicate: boolean;
    duplicateProduct?: DuplicateProductRecord | null;
    duplicateProducts?: DuplicateProductRecord[];
  }>({ isDuplicate: false, duplicateProduct: null, duplicateProducts: [] });
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const prevRouteKeyRef = useRef<string>(productId || "new");

  // Exchange rates for live currency preview
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({
    USD: 0.010379,
    EUR: 0.009228,
    GBP: 0.007854,
    AED: 0.038116
  });
  const [rateTimestamp, setRateTimestamp] = useState<string | null>(null);

  // ==========================================
  // STEP 1: PRODUCT IMAGES
  // ==========================================
  const [imageSlots, setImageSlots] = useState<ProductImageSlot[]>(() => parseInitialImageSlots(initialProduct));
  const imageSlotsRef = useRef<ProductImageSlot[]>(imageSlots);
  useEffect(() => {
    imageSlotsRef.current = imageSlots;
  }, [imageSlots]);

  const initialPrimaryIdx = useMemo(() => {
    if (!initialProduct) return 0;
    const imgs: string[] = Array.isArray(initialProduct.images)
      ? initialProduct.images
      : (Array.isArray(initialProduct.galleryImages) && initialProduct.galleryImages.length > 0
        ? initialProduct.galleryImages
        : (initialProduct.primaryImage ? [initialProduct.primaryImage] : []));
    const pIdx = initialProduct.primaryImage ? imgs.indexOf(initialProduct.primaryImage) : 0;
    return pIdx >= 0 ? pIdx : 0;
  }, [initialProduct]);

  const [primaryImageIndex, setPrimaryImageIndex] = useState(initialPrimaryIdx);
  const objectUrlsRef = useRef<string[]>([]);
  const images = useMemo(() => imageSlots.map((s) => s.url), [imageSlots]);

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((u) => {
        try { URL.revokeObjectURL(u); } catch {}
      });
    };
  }, []);

  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dimensionErrorModal, setDimensionErrorModal] = useState<{
    rejectedFiles: Array<{ filename: string; width: number | null; height: number | null; reason?: string }>;
    acceptedCount: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const [replaceTargetIndex, setReplaceTargetIndex] = useState<number | null>(null);

  // AI Assistant Analysis State
  const [isAiIdentifying, setIsAiIdentifying] = useState(false);
  const [aiIdentifyError, setAiIdentifyError] = useState<string | null>(null);
  const [manuallyEditedFields, setManuallyEditedFields] = useState<Set<string>>(new Set());
  const activeAnalysisIdRef = useRef<number>(0);

  // Enlarged photo preview modal state & double-click isolation
  const [enlargedImage, setEnlargedImage] = useState<{ url: string; title: string; index: number } | null>(null);
  const clickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (enlargedImage) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          setEnlargedImage(null);
        }
      };

      window.addEventListener("keydown", handleKeyDown);
      return () => {
        document.body.style.overflow = originalOverflow;
        window.removeEventListener("keydown", handleKeyDown);
      };
    }
  }, [enlargedImage]);

  useEffect(() => {
    return () => {
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
      }
    };
  }, []);

  const handleThumbnailClick = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
    }
    // Delay single-click primary assignment slightly to allow double-click cancellation
    clickTimeoutRef.current = setTimeout(() => {
      setPrimaryImageIndex(idx);
      setHasUnsavedChanges(true);
    }, 250);
  };

  const handleThumbnailDoubleClick = (e: React.MouseEvent, slot: ProductImageSlot, idx: number) => {
    e.stopPropagation();
    e.preventDefault();
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
    }
    setEnlargedImage({
      url: slot.previewUrl || slot.url,
      title: `Product Photograph ${idx + 1}`,
      index: idx
    });
  };

  const markFieldEdited = (fieldName: string) => {
    setManuallyEditedFields((prev) => {
      const updated = new Set(prev);
      updated.add(fieldName);
      return updated;
    });
  };
  const manuallyEditedFieldsRef = useRef<Set<string>>(manuallyEditedFields);
  useEffect(() => {
    manuallyEditedFieldsRef.current = manuallyEditedFields;
  }, [manuallyEditedFields]);

  const queryParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const paramCategory = queryParams.get("category");
  const paramSubcategory = queryParams.get("subcategory");

  // ==========================================
  // STEP 2: PRODUCT CLASSIFICATION
  // ==========================================
  const [category, setCategory] = useState(
    (!isEditMode && paramCategory) ? paramCategory : (initialProduct?.category || "ot-lights")
  );
  const [subcategory, setSubcategory] = useState(
    (!isEditMode && paramSubcategory) ? paramSubcategory : (initialProduct?.subcategory || "")
  );
  const [equipmentType, setEquipmentType] = useState(initialProduct?.equipmentType || "");
  const [dynamicProductTypes, setDynamicProductTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [dynamicClinicalApps, setDynamicClinicalApps] = useState<Array<{ id: string; name: string }>>([]);

  // ==========================================
  // STEP 3: PRODUCT IDENTITY (EXACTLY 3 FIELDS)
  // ==========================================
  const [productName, setProductName] = useState(initialProduct?.productName || initialProduct?.title || "");
  const [manufacturerModel, setManufacturerModel] = useState(initialProduct?.modelNumber || "");
  const [sku, setSku] = useState(initialProduct?.sku || initialProduct?.SKU || "");
  const [slug, setSlug] = useState(initialProduct?.slug || "");
  const [brand] = useState("DR.MEDEX"); // Internal constant brand

  // ==========================================
  // STEP 4: PRODUCT DESCRIPTION
  // ==========================================
  const initDesc = initialProduct?.description || initialProduct?.fullDescription || initialProduct?.shortDescription || initialProduct?.overview || "";
  const [description, setDescription] = useState(initDesc);
  const [fullDescription, setFullDescription] = useState(initialProduct?.fullDescription || initDesc);
  const [shortDescription, setShortDescription] = useState(initialProduct?.shortDescription || initDesc.slice(0, 180));
  const [isRegeneratingDescription, setIsRegeneratingDescription] = useState(false);

  // ==========================================
  // STEP 5: TECHNICAL SPECIFICATIONS (4 INDEPENDENT FIELDS)
  // ==========================================
  const [powerSupply, setPowerSupply] = useState(initialProduct?.powerSupply || initialProduct?.powerRequirements || "");
  const [qualityStandards, setQualityStandards] = useState(initialProduct?.qualityStandards || "");
  const [regulatoryStatus, setRegulatoryStatus] = useState(initialProduct?.regulatoryStatus || initialProduct?.regulatoryClassification || "");
  const [warranty, setWarranty] = useState(initialProduct?.warranty || "2-Year Comprehensive Clinical Warranty");

  // Optional detailed technical specs table
  const [specList, setSpecList] = useState<{ key: string; value: string; unit?: string; note?: string }[]>(() => parseInitialSpecs(initialProduct));
  const [newSpecKey, setNewSpecKey] = useState("");
  const [newSpecVal, setNewSpecVal] = useState("");
  const [newSpecUnit, setNewSpecUnit] = useState("");
  const [showDetailedSpecsTable, setShowDetailedSpecsTable] = useState(Boolean(initialProduct && parseInitialSpecs(initialProduct).length > 0));

  // ==========================================
  // STEP 6: CLINICAL INDICATIONS & SPECIALTY PROCEDURES
  // ==========================================
  const initIndications = Array.isArray(initialProduct?.clinicalIndications) && initialProduct.clinicalIndications.length > 0
    ? initialProduct.clinicalIndications
    : (Array.isArray(initialProduct?.applications) ? initialProduct.applications : []);
  const [clinicalIndications, setClinicalIndications] = useState<string[]>(initIndications);
  const [newIndicationText, setNewIndicationText] = useState("");
  const [isRegeneratingIndications, setIsRegeneratingIndications] = useState(false);

  // ==========================================
  // STEP 7: KEY FACTORS & ENGINEERING HIGHLIGHTS
  // ==========================================
  const initHighlights = Array.isArray(initialProduct?.engineeringHighlights) && initialProduct.engineeringHighlights.length > 0
    ? initialProduct.engineeringHighlights
    : (Array.isArray(initialProduct?.keyFeatures) && initialProduct.keyFeatures.length > 0
      ? initialProduct.keyFeatures
      : (Array.isArray(initialProduct?.features) ? initialProduct.features : []));
  const [engineeringHighlights, setEngineeringHighlights] = useState<string[]>(initHighlights);
  const [newHighlightText, setNewHighlightText] = useState("");
  const [isRegeneratingHighlights, setIsRegeneratingHighlights] = useState(false);

  // ==========================================
  // STEP 8: STANDARD INCLUDED PACKAGE CONTENTS
  // ==========================================
  const [packageItems, setPackageItems] = useState<PackageItem[]>(() => parseInitialPackageItems(initialProduct));
  const [newPackageItemName, setNewPackageItemName] = useState("");
  const [newPackageItemType, setNewPackageItemType] = useState<"standard" | "optional" | "confirmation">("standard");
  const [isRegeneratingPackage, setIsRegeneratingPackage] = useState(false);

  // ==========================================
  // STEP 9: PRICING & INVENTORY
  // ==========================================
  const [originalPrice, setOriginalPrice] = useState<number>(initialProduct?.originalPrice || initialProduct?.regularPrice || initialProduct?.basePrice || 0);
  const [basePrice, setBasePrice] = useState<number>(initialProduct?.basePrice || initialProduct?.salePrice || 0);
  const initStock = initialProduct?.stock !== undefined ? initialProduct.stock : (initialProduct?.stockQuantity !== undefined ? initialProduct.stockQuantity : 0);
  const [stock, setStock] = useState<number>(initStock);
  const [stockStatus, setStockStatus] = useState<"IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK">(
    initialProduct?.stockStatus || (initStock > 0 ? (initStock <= 5 ? "LOW_STOCK" : "IN_STOCK") : "OUT_OF_STOCK")
  );
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(initialProduct?.lowStockThreshold || 3);
  const [minOrderQuantity, setMinOrderQuantity] = useState<number>(initialProduct?.moq || 1);
  const [leadTimeWeeks, setLeadTimeWeeks] = useState(initialProduct?.leadTimeWeeks || "1–2 Weeks");
  const [shippingInformation, setShippingInformation] = useState(initialProduct?.shippingInformation || "Express Air Cargo Dispatch with Shockproof Wooden Crating");

  const { discountPercentage, calculatedSavings, discountFormatted } = useMemo(() => {
    if (originalPrice > 0 && basePrice > 0 && originalPrice > basePrice) {
      const rawPct = ((originalPrice - basePrice) / originalPrice) * 100;
      const formatted = (Math.round(rawPct * 100) / 100).toFixed(2).replace(/\.00$/, "");
      const savings = originalPrice - basePrice;
      return { discountPercentage: rawPct, calculatedSavings: savings, discountFormatted: formatted };
    }
    return { discountPercentage: 0, calculatedSavings: 0, discountFormatted: "0" };
  }, [originalPrice, basePrice]);

  // ==========================================
  // SETTINGS & METADATA — FINAL SECTION
  // ==========================================
  const [status, setStatus] = useState<"ACTIVE" | "INACTIVE" | "DRAFT" | "ARCHIVED">(initialProduct?.status || "ACTIVE");
  const originalStatusRef = useRef<string>(initialProduct?.status || "ACTIVE");
  const [isFeatured, setIsFeatured] = useState(Boolean(initialProduct?.featured || initialProduct?.isFeatured));
  const [isBestSeller, setIsBestSeller] = useState(Boolean(initialProduct?.bestseller || initialProduct?.isBestSeller));
  const [categoryGridVisible, setCategoryGridVisible] = useState(initialProduct?.categoryGridVisible !== false);
  const [metaTitle, setMetaTitle] = useState(initialProduct?.metaTitle !== undefined ? initialProduct.metaTitle : (initialProduct?.seoTitle !== undefined ? initialProduct.seoTitle : ""));
  const [metaDescription, setMetaDescription] = useState(initialProduct?.metaDescription !== undefined ? initialProduct.metaDescription : (initialProduct?.seoDescription !== undefined ? initialProduct.seoDescription : ""));

  // Review Status & Audit State
  const [reviewStatus, setReviewStatus] = useState<"CORRECT" | "NEEDS_EDITING" | "PENDING">(() => {
    const raw = initialProduct?.reviewStatus;
    if (raw === "CORRECT") return "CORRECT";
    if (raw === "NEEDS_EDITING") return "NEEDS_EDITING";
    return "PENDING";
  });
  const [reviewNote, setReviewNote] = useState<string>(initialProduct?.reviewNote || "");

  // Legacy compatibility fields
  const [regulatoryClass, setRegulatoryClass] = useState(initialProduct?.regulatoryClassification || "Class IIa (MDR 2017/745)");
  const [certificationStatus, setCertificationStatus] = useState(initialProduct?.certificationStatus || "Claimed");
  const [certificateNumber, setCertificateNumber] = useState(initialProduct?.certificateNumber || "");
  const [issuingOrg, setIssuingOrg] = useState(initialProduct?.issuingOrg || "");
  const [certifications, setCertifications] = useState<string[]>(initialProduct?.certifications || []);
  const [manualUrl, setManualUrl] = useState(initialProduct?.manualUrl || "");
  const [datasheetUrl, setDatasheetUrl] = useState(initialProduct?.datasheetUrl || "");

  // Populate helper used when loading from scratch (uncached)
  const populateProductFields = (p: any) => {
    setCategory(p.category || "ot-lights");
    setSubcategory(p.subcategory || "");
    setEquipmentType(p.equipmentType || "");
    setProductName(p.productName || p.title || "");
    setManufacturerModel(p.modelNumber || "");
    setSku(p.sku || p.SKU || "");
    setSlug(p.slug || "");

    initialClassificationRef.current = {
      category: p.category || "ot-lights",
      subcategory: p.subcategory || ""
    };

    const mainDesc = p.description || p.fullDescription || p.shortDescription || p.overview || "";
    setDescription(mainDesc);
    setFullDescription(mainDesc);
    setShortDescription(p.shortDescription || mainDesc.slice(0, 180));

    setPowerSupply(p.powerSupply || p.powerRequirements || "");
    setQualityStandards(p.qualityStandards || "");
    setRegulatoryStatus(p.regulatoryStatus || p.regulatoryClassification || "");
    if (p.warranty) setWarranty(p.warranty);

    const loadedIndications = Array.isArray(p.clinicalIndications) && p.clinicalIndications.length > 0
      ? p.clinicalIndications
      : (Array.isArray(p.applications) ? p.applications : []);
    setClinicalIndications(loadedIndications);

    const loadedHighlights = Array.isArray(p.engineeringHighlights) && p.engineeringHighlights.length > 0
      ? p.engineeringHighlights
      : (Array.isArray(p.keyFeatures) && p.keyFeatures.length > 0
        ? p.keyFeatures
        : (Array.isArray(p.features) ? p.features : []));
    setEngineeringHighlights(loadedHighlights);

    setPackageItems(parseInitialPackageItems(p));

    setOriginalPrice(p.originalPrice || p.regularPrice || p.basePrice || 0);
    setBasePrice(p.basePrice || p.salePrice || 0);
    const pStock = p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 0);
    setStock(pStock);
    setLowStockThreshold(p.lowStockThreshold || 3);
    setStockStatus(p.stockStatus || (pStock > 0 ? (pStock <= 5 ? "LOW_STOCK" : "IN_STOCK") : "OUT_OF_STOCK"));
    setMinOrderQuantity(p.moq || 1);
    setLeadTimeWeeks(p.leadTimeWeeks || "1–2 Weeks");
    if (p.shippingInformation) setShippingInformation(p.shippingInformation);

    const loadedSlots = parseInitialImageSlots(p);
    setImageSlots(loadedSlots);

    const loadedImgs = Array.isArray(p.images)
      ? p.images
      : (Array.isArray(p.galleryImages) && p.galleryImages.length > 0
        ? p.galleryImages
        : (p.primaryImage ? [p.primaryImage] : []));
    const pIdx = p.primaryImage ? loadedImgs.indexOf(p.primaryImage) : 0;
    setPrimaryImageIndex(pIdx >= 0 ? pIdx : 0);

    setSpecList(parseInitialSpecs(p));

    setRegulatoryClass(p.regulatoryClassification || "Class IIa (MDR 2017/745)");
    setCertificationStatus(p.certificationStatus || "Claimed");
    setCertificateNumber(p.certificateNumber || "");
    setIssuingOrg(p.issuingOrg || "");
    originalStatusRef.current = p.status || "ACTIVE";
    setStatus(p.status || "ACTIVE");
    const rawRS = p.reviewStatus;
    setReviewStatus(rawRS === "CORRECT" ? "CORRECT" : rawRS === "NEEDS_EDITING" ? "NEEDS_EDITING" : "PENDING");
    setReviewNote(p.reviewNote || "");
    setCertifications(p.certifications || []);
    setManualUrl(p.manualUrl || "");
    setDatasheetUrl(p.datasheetUrl || "");
    setMetaTitle(p.metaTitle !== undefined ? p.metaTitle : (p.seoTitle !== undefined ? p.seoTitle : ""));
    setMetaDescription(p.metaDescription !== undefined ? p.metaDescription : (p.seoDescription !== undefined ? p.seoDescription : ""));
    setIsFeatured(Boolean(p.featured || p.isFeatured));
    setIsBestSeller(Boolean(p.bestseller || p.isBestSeller));
    setCategoryGridVisible(p.categoryGridVisible !== false);
    resolvedProductRef.current = p;
  };

  // Reconcile background fetched fields without overwriting unsaved edits
  const reconcileProductFields = (fresh: any) => {
    if (!fresh) return;
    resolvedProductRef.current = { ...(resolvedProductRef.current || {}), ...fresh };
    const edited = manuallyEditedFieldsRef.current;

    // Preserve status unless admin explicitly edited it
    if (fresh.status) {
      originalStatusRef.current = fresh.status;
      if (!edited.has("status")) {
        setStatus(fresh.status);
      }
    }

    if (!edited.has("reviewStatus") && fresh.reviewStatus !== undefined) {
      const freshRS = fresh.reviewStatus;
      setReviewStatus(freshRS === "CORRECT" ? "CORRECT" : freshRS === "NEEDS_EDITING" ? "NEEDS_EDITING" : "PENDING");
    }
    if (!edited.has("reviewNote") && fresh.reviewNote !== undefined) {
      setReviewNote(fresh.reviewNote || "");
    }

    if (!edited.has("category") && fresh.category) setCategory(fresh.category);
    if (!edited.has("subcategory") && fresh.subcategory !== undefined) setSubcategory(fresh.subcategory);
    if (!edited.has("equipmentType") && fresh.equipmentType !== undefined) setEquipmentType(fresh.equipmentType);
    if (!edited.has("productName") && (fresh.productName || fresh.title)) setProductName(fresh.productName || fresh.title);
    if (!edited.has("manufacturerModel") && fresh.modelNumber !== undefined) setManufacturerModel(fresh.modelNumber);
    if (!edited.has("sku") && (fresh.sku || fresh.SKU)) setSku(fresh.sku || fresh.SKU);
    if (!edited.has("slug") && fresh.slug) setSlug(fresh.slug);

    const freshDesc = fresh.description || fresh.fullDescription || fresh.shortDescription || fresh.overview || "";
    if (!edited.has("description") && freshDesc) {
      setDescription(freshDesc);
      setFullDescription(freshDesc);
      setShortDescription(fresh.shortDescription || freshDesc.slice(0, 180));
    }

    if (!edited.has("powerSupply") && (fresh.powerSupply || fresh.powerRequirements)) {
      setPowerSupply(fresh.powerSupply || fresh.powerRequirements);
    }
    if (!edited.has("qualityStandards") && fresh.qualityStandards) {
      setQualityStandards(fresh.qualityStandards);
    }
    if (!edited.has("regulatoryStatus") && (fresh.regulatoryStatus || fresh.regulatoryClassification)) {
      setRegulatoryStatus(fresh.regulatoryStatus || fresh.regulatoryClassification);
    }
    if (!edited.has("warranty") && fresh.warranty) {
      setWarranty(fresh.warranty);
    }

    if (!edited.has("clinicalIndications") && (fresh.clinicalIndications || fresh.applications)) {
      const inds = Array.isArray(fresh.clinicalIndications) && fresh.clinicalIndications.length > 0
        ? fresh.clinicalIndications
        : (Array.isArray(fresh.applications) ? fresh.applications : []);
      if (inds.length > 0) setClinicalIndications(inds);
    }

    if (!edited.has("engineeringHighlights") && (fresh.engineeringHighlights || fresh.keyFeatures || fresh.features)) {
      const hls = Array.isArray(fresh.engineeringHighlights) && fresh.engineeringHighlights.length > 0
        ? fresh.engineeringHighlights
        : (Array.isArray(fresh.keyFeatures) && fresh.keyFeatures.length > 0
          ? fresh.keyFeatures
          : (Array.isArray(fresh.features) ? fresh.features : []));
      if (hls.length > 0) setEngineeringHighlights(hls);
    }

    if (!edited.has("packageItems") && (fresh.packageItems || fresh.packageContents)) {
      const items = parseInitialPackageItems(fresh);
      if (items.length > 0) setPackageItems(items);
    }

    if (!edited.has("basePrice") && fresh.basePrice !== undefined) {
      setBasePrice(fresh.basePrice);
    }
    if (!edited.has("originalPrice") && (fresh.originalPrice || fresh.regularPrice)) {
      setOriginalPrice(fresh.originalPrice || fresh.regularPrice);
    }
    if (!edited.has("stock") && fresh.stock !== undefined) {
      setStock(fresh.stock);
    }

    // Authoritatively synchronize image slots from live product unless admin manually edited images in this session
    if (!edited.has("images")) {
      const freshSlots = parseInitialImageSlots(fresh);
      setImageSlots(freshSlots);
      if (fresh.primaryImage && freshSlots.length > 0) {
        const pIdx = freshSlots.findIndex(s => s.url === fresh.primaryImage || (s.publicId && fresh.primaryImage.includes(s.publicId)));
        setPrimaryImageIndex(pIdx >= 0 ? pIdx : 0);
      } else {
        setPrimaryImageIndex(0);
      }
    }
  };

  // Fetch initial hierarchy, rates, and product details in PARALLEL
  useEffect(() => {
    let isCancelled = false;
    const currentRouteKey = productId || "new";
    const routeChanged = prevRouteKeyRef.current !== currentRouteKey;

    if (routeChanged) {
      prevRouteKeyRef.current = currentRouteKey;
      manuallyEditedFieldsRef.current = new Set();
      setManuallyEditedFields(new Set());
      setStatusBanner(null);
      setMissingProductError(null);
      setSkuError(null);
      setDuplicateInfo({ isDuplicate: false, duplicateProduct: null, duplicateProducts: [] });
      setAllowDuplicateOverride(false);
      setHasUnsavedChanges(false);
      resolvedProductRef.current = initialProduct || null;

      if (isEditMode) {
        if (initialProduct) {
          populateProductFields(initialProduct);
          setIsLoading(false);
        } else {
          setIsLoading(true);
        }
      } else {
        let restoredDraft: any = null;
        try {
          const rawDraft = sessionStorage.getItem("drmedex_editor_draft_new");
          if (rawDraft) restoredDraft = JSON.parse(rawDraft);
        } catch {}
        if (restoredDraft) {
          populateProductFields({
            category: restoredDraft.category || "ot-lights",
            subcategory: restoredDraft.subcategory || "",
            equipmentType: restoredDraft.equipmentType || "",
            productName: restoredDraft.productName || "",
            modelNumber: restoredDraft.manufacturerModel || "",
            sku: restoredDraft.sku || "",
            description: restoredDraft.description || "",
            basePrice: restoredDraft.basePrice || 0,
            originalPrice: restoredDraft.originalPrice || 0,
            stock: restoredDraft.stock || 0
          });
        } else {
          populateProductFields({});
        }
        setIsLoading(false);
      }
    }

    async function initData() {
      try {
        const [catRes, hierRes, attrRes, rateRes, prodRes] = await Promise.all([
          fetch("/api/categories?includeInactive=true").catch(() => null),
          adminFetch("/api/admin/catalogue/hierarchy").catch(() => null),
          fetch("/api/taxonomy/attributes").catch(() => null),
          fetch("/api/currency/rates").catch(() => null),
          isEditMode && productId ? adminFetch(`/api/admin/products/${encodeURIComponent(productId)}`).catch(() => null) : Promise.resolve(null)
        ]);

        if (isCancelled) return;

        if (catRes && catRes.ok) {
          const catData = await catRes.json().catch(() => null);
          if (catData && catData.success && Array.isArray(catData.categories)) {
            setAllCategories(catData.categories);
          }
        }

        if (hierRes && hierRes.ok) {
          const hData = await hierRes.json().catch(() => null);
          if (hData && hData.success && hData.hierarchy) {
            setCatalogueHierarchy(hData.hierarchy);
          }
        }

        if (attrRes && attrRes.ok) {
          const aData = await attrRes.json().catch(() => null);
          if (aData?.success) {
            if (Array.isArray(aData.productTypes)) {
              setDynamicProductTypes(
                aData.productTypes.filter((t: any) => t?.active !== false).map((t: any) => ({ id: String(t.id || t.name), name: String(t.name) }))
              );
            }
            const rawApps = Array.isArray(aData.applications) ? aData.applications : (Array.isArray(aData.clinicalApplications) ? aData.clinicalApplications : []);
            if (rawApps.length > 0) {
              setDynamicClinicalApps(
                rawApps.filter((a: any) => a?.active !== false).map((a: any) => ({ id: String(a.id || a.name), name: String(a.name) }))
              );
            }
          }
        }

        if (rateRes && rateRes.ok) {
          const rData = await rateRes.json().catch(() => null);
          if (rData && rData.success && rData.rates) {
            setExchangeRates(rData.rates);
            if (rData.lastFetchedAt) setRateTimestamp(rData.lastFetchedAt);
          }
        }

        if (isEditMode && productId) {
          if (prodRes && prodRes.status === 404) {
            resolvedProductRef.current = null;
            setMissingProductError(`Existing product record "${productId}" was not found or may have been deleted.`);
            setIsLoading(false);
            return;
          }

          let liveProduct: any = null;
          if (prodRes && prodRes.ok) {
            try {
              const pData = await prodRes.json();
              if (pData && pData.success && pData.product) {
                liveProduct = pData.product;
              }
            } catch {}
          }

          if (isCancelled) return;

          if (liveProduct) {
            if (!hasInitialProduct || routeChanged) {
              populateProductFields(liveProduct);
            } else {
              reconcileProductFields(liveProduct);
            }
          } else if (!hasInitialProduct) {
            // Fallback lookup if live request failed due to offline/transient error and no initial product
            let fallbackP: any = null;
            try {
              const cached = localStorage.getItem("drmedex_admin_products_cache");
              if (cached) {
                const list = JSON.parse(cached);
                fallbackP = list.find((p: any) => p.id === productId || p._id === productId || p.slug === productId || p.sku === productId);
              }
            } catch {}
            if (!fallbackP) {
              const fbProducts = await getFallbackProducts();
              fallbackP = fbProducts.find((p: any) => p.id === productId || p._id === productId || p.slug === productId || p.sku === productId);
            }
            if (fallbackP) {
              populateProductFields(fallbackP);
              setMissingProductError(null);
              setStatusBanner({
                type: "warning",
                text: "Product details loaded from verified local catalogue."
              });
            } else {
              setMissingProductError(`Product record "${productId}" was not found or may have been deleted.`);
            }
          } else {
            setMissingProductError(null);
          }
          setIsLoading(false);
        } else {
          // New product mode: automatically generate initial SKU if blank
          if (!routeChanged || !sessionStorage.getItem("drmedex_editor_draft_new")) {
            fetchNewSku("ot-lights");
          }
        }
      } catch (err) {
        console.error("Initialization error:", err);
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    initData();
    return () => {
      isCancelled = true;
    };
  }, [productId, isEditMode]);

  // Available subcategories and equipment types
  const availableSubcategories = useMemo(() => {
    if (!category || !catalogueHierarchy[category]) return [];
    return catalogueHierarchy[category].subcategories || [];
  }, [category, catalogueHierarchy]);

  const availableEquipmentTypes = useMemo(() => {
    const sub = availableSubcategories.find(
      (s: any) => s.id === subcategory || s.slug === subcategory || s.name === subcategory
    );
    const subTypes = Array.isArray(sub?.equipmentTypes) ? sub.equipmentTypes : [];
    const merged = [...subTypes];
    const seen = new Set(merged.map((e: any) => String(e?.name || "").toLowerCase()));
    for (const dt of dynamicProductTypes) {
      if (dt.name && !seen.has(dt.name.toLowerCase())) {
        merged.push(dt);
        seen.add(dt.name.toLowerCase());
      }
    }
    return merged;
  }, [subcategory, availableSubcategories, dynamicProductTypes]);

  // Close Add Menu on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setIsAddMenuOpen(false);
      }
    };
    if (isAddMenuOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isAddMenuOpen]);

  // Modal subcategories filtered by selected parent in Add Equipment Type modal
  const modalSubcategories = useMemo(() => {
    if (!newEqParentCat || !catalogueHierarchy[newEqParentCat]) return [];
    return catalogueHierarchy[newEqParentCat].subcategories || [];
  }, [newEqParentCat, catalogueHierarchy]);

  useEffect(() => {
    if (modalSubcategories.length > 0) {
      if (!modalSubcategories.some((s: any) => s.id === newEqSubcat)) {
        setNewEqSubcat(modalSubcategories[0]?.id || "");
      }
    } else {
      setNewEqSubcat("");
    }
  }, [modalSubcategories, newEqSubcat]);

  // Generate unique SKU conforming to DRM-[PRIMARY]-[SUBCATEGORY]-[NAME]-[UNIQUE-ID]
  const fetchNewSku = async (catSlug?: string, subSlug?: string, prodName?: string, force = false) => {
    if (force) {
      setManuallyEditedFields((prev) => {
        const next = new Set(prev);
        next.delete("sku");
        return next;
      });
    } else if (manuallyEditedFields.has("sku")) {
      return; // Respect manual administrator edits unless explicitly regenerating
    }
    const cat = catSlug || category || "ot-lights";
    const sub = subSlug !== undefined ? subSlug : subcategory;
    const name = prodName !== undefined ? prodName : productName;
    try {
      const res = await adminFetch(
        `/api/admin/products/generate-sku?category=${encodeURIComponent(cat)}&subcategory=${encodeURIComponent(sub)}&productName=${encodeURIComponent(name)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.sku) {
          setSku(data.sku);
          setSkuError(null);
          setHasUnsavedChanges(true);
        }
      }
    } catch (err) {
      console.error("Failed to fetch new SKU:", err);
    }
  };

  // Auto-generate SKU when classification and product name are updated (unless manually edited)
  useEffect(() => {
    if (manuallyEditedFields.has("sku")) return;
    if (!category && !subcategory && !productName) return;

    if (isEditMode) {
      return; // Preserve existing product's original saved SKU unless user explicitly clicks Regenerate SKU or edits it
    }

    const timer = setTimeout(() => {
      fetchNewSku(category, subcategory, productName, false);
    }, 450);

    return () => clearTimeout(timer);
  }, [category, subcategory, productName, isEditMode, manuallyEditedFields]);

  // Handle Add Primary Category
  const handleAddPrimaryCategory = async () => {
    if (!newPrimaryName.trim()) {
      setAddModalError("Category name is required.");
      return;
    }
    const cleanName = newPrimaryName.trim();
    if (allCategories.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
      setAddModalError(`Primary category "${cleanName}" already exists.`);
      return;
    }
    setIsSubmittingAdd(true);
    setAddModalError(null);
    try {
      const res = await adminFetch("/api/admin/catalogue/primary-category", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cleanName, code: newPrimaryCode.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAddModalError(data.message || "Failed to create primary category.");
        setIsSubmittingAdd(false);
        return;
      }
      if (Array.isArray(data.categories)) {
        setAllCategories(data.categories);
      }
      if (data.hierarchy) {
        setCatalogueHierarchy(data.hierarchy);
      }
      const newSlug = data.category?.slug || data.category?.id;
      if (newSlug) {
        setCategory(newSlug);
        setSubcategory("");
        setEquipmentType("");
        markFieldEdited("category");
        if (!manuallyEditedFields.has("sku")) {
          fetchNewSku(newSlug, "", productName, false);
        }
        setHasUnsavedChanges(true);
      }
      setAddModalType(null);
      setNewPrimaryName("");
      setNewPrimaryCode("");
    } catch (err: any) {
      setAddModalError(err.message || "Network error creating primary category.");
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Handle Add Subcategory
  const handleAddSubcategory = async () => {
    if (!newSubParentCat) {
      setAddModalError("Parent category is required.");
      return;
    }
    if (!newSubName.trim()) {
      setAddModalError("Subcategory name is required.");
      return;
    }
    const cleanName = newSubName.trim();
    const parentHier = catalogueHierarchy[newSubParentCat];
    if (parentHier && (parentHier.subcategories || []).some((s: any) => (s.name || "").toLowerCase() === cleanName.toLowerCase())) {
      setAddModalError(`Subcategory "${cleanName}" already exists under "${parentHier.name}".`);
      return;
    }
    setIsSubmittingAdd(true);
    setAddModalError(null);
    try {
      const res = await adminFetch("/api/admin/catalogue/subcategory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentCategory: newSubParentCat, name: cleanName })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAddModalError(data.message || "Failed to create subcategory.");
        setIsSubmittingAdd(false);
        return;
      }
      if (Array.isArray(data.categories)) {
        setAllCategories(data.categories);
      }
      if (data.hierarchy) {
        setCatalogueHierarchy(data.hierarchy);
      }
      const parentSlug = data.parentCategory || newSubParentCat;
      const subSlug = data.subcategory?.id;
      if (parentSlug && subSlug) {
        setCategory(parentSlug);
        setSubcategory(subSlug);
        setEquipmentType("");
        markFieldEdited("subcategory");
        if (!manuallyEditedFields.has("sku")) {
          fetchNewSku(parentSlug, subSlug, productName, false);
        }
        setHasUnsavedChanges(true);
      }
      setAddModalType(null);
      setNewSubName("");
    } catch (err: any) {
      setAddModalError(err.message || "Network error creating subcategory.");
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Handle Add Equipment Type
  const handleAddEquipmentType = async () => {
    if (!newEqParentCat) {
      setAddModalError("Primary category is required.");
      return;
    }
    if (!newEqSubcat) {
      setAddModalError("Subcategory is required.");
      return;
    }
    if (!newEqName.trim()) {
      setAddModalError("Equipment type name is required.");
      return;
    }
    const cleanName = newEqName.trim();
    const parentHier = catalogueHierarchy[newEqParentCat];
    const subHier = (parentHier?.subcategories || []).find((s: any) => s.id === newEqSubcat || s.slug === newEqSubcat || s.name === newEqSubcat);
    if (subHier && (subHier.equipmentTypes || []).some((e: any) => (e.name || "").toLowerCase() === cleanName.toLowerCase())) {
      setAddModalError(`Equipment type "${cleanName}" already exists under "${subHier.name}".`);
      return;
    }
    setIsSubmittingAdd(true);
    setAddModalError(null);
    try {
      const res = await adminFetch("/api/admin/catalogue/equipment-type", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentCategory: newEqParentCat, subcategory: newEqSubcat, name: cleanName })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAddModalError(data.message || "Failed to create equipment type.");
        setIsSubmittingAdd(false);
        return;
      }
      if (data.hierarchy) {
        setCatalogueHierarchy(data.hierarchy);
      }
      setCategory(newEqParentCat);
      setSubcategory(newEqSubcat);
      setEquipmentType(data.equipmentType?.name || cleanName);
      markFieldEdited("equipmentType");
      setHasUnsavedChanges(true);
      setAddModalType(null);
      setNewEqName("");
    } catch (err: any) {
      setAddModalError(err.message || "Network error creating equipment type.");
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Validate SKU Uniqueness
  const validateSku = async (skuToTest: string) => {
    if (!skuToTest.trim()) {
      setSkuError("SKU is required");
      return;
    }
    setIsCheckingSku(true);
    try {
      const res = await adminFetch(`/api/admin/products/validate-sku?sku=${encodeURIComponent(skuToTest)}&excludeId=${productId || ""}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && !data.isUnique) {
          setSkuError(`SKU "${skuToTest}" is already assigned to: ${data.existingProduct?.title || "another product"}`);
        } else {
          setSkuError(null);
        }
      }
    } catch (err) {
      console.error("SKU check error:", err);
    } finally {
      setIsCheckingSku(false);
    }
  };

  const handleCopySku = () => {
    if (sku) {
      navigator.clipboard.writeText(sku);
      setCopiedSku(true);
      setTimeout(() => setCopiedSku(false), 2000);
    }
  };

  // Duplicate Check
  useEffect(() => {
    if (!category || (!productName.trim() && !equipmentType.trim() && !sku.trim())) {
      setDuplicateInfo({ isDuplicate: false, duplicateProduct: null, duplicateProducts: [] });
      return;
    }

    let isCancelled = false;
    const timer = setTimeout(async () => {
      try {
        const excludeCandidates = isEditMode
          ? [
              productId,
              initialProduct?.id,
              initialProduct?._id,
              initialProduct?.slug,
              resolvedProductRef.current?.id,
              resolvedProductRef.current?._id,
              resolvedProductRef.current?.slug
            ].filter(Boolean)
          : [];

        const resolvedCurrentId = isEditMode
          ? (productId || initialProduct?.id || initialProduct?._id || resolvedProductRef.current?.id || resolvedProductRef.current?._id || undefined)
          : undefined;

        const res = await adminFetch("/api/admin/products/check-duplicate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category,
            subcategory,
            equipmentType,
            modelNumber: manufacturerModel,
            title: productName,
            productName,
            id: resolvedCurrentId,
            sku,
            excludeId: resolvedCurrentId,
            excludeIds: excludeCandidates
          })
        });

        if (isCancelled) return;

        if (res.ok) {
          const data = await res.json();
          if (isCancelled) return;

          const rawList: DuplicateProductRecord[] = Array.isArray(data.duplicateProducts) && data.duplicateProducts.length > 0
            ? data.duplicateProducts
            : (data.duplicateProduct ? [data.duplicateProduct] : []);

          const currentIds = excludeCandidates.map((s: any) => String(s).toLowerCase().trim());
          const filtered = rawList.filter((dup) => {
            if (!dup) return false;
            if (!isEditMode) return true;
            const dupIds = [dup.id, dup._id, dup.slug]
              .filter(Boolean)
              .map((s: any) => String(s).toLowerCase().trim());
            return !dupIds.some((id: string) => currentIds.includes(id));
          });

          if (data.success && data.isDuplicate && filtered.length > 0) {
            setDuplicateInfo({
              isDuplicate: true,
              duplicateProduct: filtered[0],
              duplicateProducts: filtered
            });
          } else {
            setDuplicateInfo({ isDuplicate: false, duplicateProduct: null, duplicateProducts: [] });
          }
        }
      } catch (err) {
        console.error("Duplicate check error:", err);
      }
    }, 400);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [category, subcategory, equipmentType, manufacturerModel, productName, productId, isEditMode, sku]);

  // Client-side image compression helper to avoid sending massive 10MB base64 camera strings
  const compressImageFileToDataUrl = (fileOrBlob: File | Blob, maxDim = 1200, quality = 0.82): Promise<string> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const rawSrc = e.target?.result as string;
        const img = new Image();
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(rawSrc);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = () => resolve(rawSrc);
        img.src = rawSrc;
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(fileOrBlob);
    });
  };

  // Helper to convert slots into optimized payload for AI analysis
  const preparePhotosPayload = async (slotsToProcess: ProductImageSlot[]) => {
    const photosPayload: Array<{ data: string; mimeType: string; filename: string }> = [];
    for (let idx = 0; idx < slotsToProcess.length; idx++) {
      const slot = slotsToProcess[idx];

      if (slot.file) {
        try {
          const b64 = await compressImageFileToDataUrl(slot.file, 1200, 0.82);
          if (b64) {
            photosPayload.push({
              data: b64,
              mimeType: "image/jpeg",
              filename: slot.file.name || `photo_${idx + 1}.jpg`
            });
            continue;
          }
        } catch {}
      }

      if (slot.url && slot.url.startsWith("data:")) {
        photosPayload.push({
          data: slot.url,
          mimeType: slot.url.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/)?.[1] || "image/jpeg",
          filename: `photo_${idx + 1}.jpg`
        });
        continue;
      }

      if (slot.url && (slot.url.startsWith("blob:") || slot.url.startsWith("/"))) {
        try {
          const blobRes = await fetch(slot.url);
          const blobData = await blobRes.blob();
          const b64 = await compressImageFileToDataUrl(blobData, 1200, 0.82);
          if (b64) {
            photosPayload.push({
              data: b64,
              mimeType: "image/jpeg",
              filename: `photo_${idx + 1}.jpg`
            });
            continue;
          }
        } catch {}
      }

      if (slot.url && !slot.url.startsWith("blob:")) {
        photosPayload.push({
          data: slot.url,
          mimeType: slot.url.endsWith(".png") ? "image/png" : slot.url.endsWith(".webp") ? "image/webp" : "image/jpeg",
          filename: `photo_${idx + 1}.jpg`
        });
      }
    }
    return photosPayload;
  };

  // ============================================================
  // ONE COORDINATED AI IDENTIFICATION WORKFLOW
  // ============================================================
  const applyAiResultsToForm = (result: any) => {
    if (!result) return;

    // Step 2: Product Classification
    let targetCatKey = result.classification?.primaryCategoryId || result.primaryCategoryId;
    if (!targetCatKey && (result.classification?.primaryCategory || result.primaryCategory)) {
      const suggestedCat = String(result.classification?.primaryCategory || result.primaryCategory).toLowerCase();
      const catEntry = Object.entries(catalogueHierarchy).find(
        ([k, v]: [string, any]) => v.name.toLowerCase() === suggestedCat || k.toLowerCase() === suggestedCat || suggestedCat.includes(k) || v.name.toLowerCase().includes(suggestedCat)
      );
      if (catEntry) targetCatKey = catEntry[0];
    }

    if (targetCatKey) {
      if (!manuallyEditedFields.has("category")) {
        setCategory(targetCatKey);
      }

      const catVal = (catalogueHierarchy as any)[targetCatKey];
      if (catVal && catVal.subcategories) {
        let targetSubId = result.classification?.subcategoryId || result.subcategoryId;
        if (!targetSubId && (result.classification?.subcategory || result.subcategory)) {
          const suggestedSub = String(result.classification?.subcategory || result.subcategory).toLowerCase();
          const subEntry = catVal.subcategories.find(
            (s: any) => s.name.toLowerCase() === suggestedSub || s.id.toLowerCase() === suggestedSub || suggestedSub.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(suggestedSub)
          );
          if (subEntry) targetSubId = subEntry.id;
        }

        if (targetSubId) {
          if (!manuallyEditedFields.has("subcategory")) {
            setSubcategory(targetSubId);
          }

          const subVal = catVal.subcategories.find((s: any) => s.id === targetSubId);
          if (subVal && subVal.equipmentTypes) {
            let targetEqName = "";
            const suggestedEq = String(result.classification?.equipmentType || result.equipmentType || "").toLowerCase();
            const eqEntry = subVal.equipmentTypes.find(
              (e: any) => e.name.toLowerCase() === suggestedEq || e.id.toLowerCase() === suggestedEq || suggestedEq.includes(e.name.toLowerCase()) || e.name.toLowerCase().includes(suggestedEq)
            );
            if (eqEntry) {
              targetEqName = eqEntry.name;
            } else if (result.equipmentType) {
              targetEqName = result.equipmentType;
            }

            if (targetEqName && !manuallyEditedFields.has("equipmentType")) {
              setEquipmentType(targetEqName);
            }
          }
        }
      }
    }

    // Step 3: Product Identity (Only Product Name, Model, SKU)
    const pName = result.productName || "";
    const mModel = result.manufacturerModel || "";

    if (!manuallyEditedFields.has("productName") && pName) {
      setProductName(pName);
    }
    if (!manuallyEditedFields.has("manufacturerModel") && mModel) {
      setManufacturerModel(mModel);
    }
    if (!isEditMode && (!sku || !manuallyEditedFields.has("sku"))) {
      if (result.skuSuggestion) {
        setSku(result.skuSuggestion);
      } else {
        fetchNewSku(targetCatKey || category);
      }
    }
    if (!manuallyEditedFields.has("slug") && pName) {
      setSlug(pName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""));
    }

    // Step 4: Description (PURE main description ONLY)
    const mainDesc = result.description || result.clinicalOverview || "";
    if (mainDesc && !manuallyEditedFields.has("description")) {
      setDescription(mainDesc);
      setFullDescription(mainDesc);
      setShortDescription(mainDesc.slice(0, 180));
    }

    // Step 5: Technical Specifications (4 independent fields)
    if (result.powerSupply && !manuallyEditedFields.has("powerSupply")) {
      setPowerSupply(result.powerSupply);
    }
    if (result.qualityStandards && !manuallyEditedFields.has("qualityStandards")) {
      setQualityStandards(result.qualityStandards);
    }
    if (result.regulatoryStatus && !manuallyEditedFields.has("regulatoryStatus")) {
      setRegulatoryStatus(result.regulatoryStatus);
      setRegulatoryClass(result.regulatoryStatus);
    }
    if (result.warranty && !manuallyEditedFields.has("warranty")) {
      setWarranty(result.warranty);
    }

    // Step 6: Clinical Indications
    const rawIndications = Array.isArray(result.clinicalIndications) && result.clinicalIndications.length > 0
      ? result.clinicalIndications
      : (Array.isArray(result.intendedUses) ? result.intendedUses : []);
    if (rawIndications.length > 0 && !manuallyEditedFields.has("clinicalIndications")) {
      setClinicalIndications(rawIndications);
    }

    // Step 7: Key Factors & Engineering Highlights
    const rawHighlights = Array.isArray(result.engineeringHighlights) && result.engineeringHighlights.length > 0
      ? result.engineeringHighlights
      : (Array.isArray(result.keyFeatures) ? result.keyFeatures : []);
    if (rawHighlights.length > 0 && !manuallyEditedFields.has("engineeringHighlights")) {
      setEngineeringHighlights(rawHighlights);
    }

    // Step 8: Standard Package Contents
    if (Array.isArray(result.packageItems) && result.packageItems.length > 0) {
      if (!manuallyEditedFields.has("packageItems")) {
        const items: PackageItem[] = result.packageItems.map((item: any, idx: number) => ({
          id: item.id || `ai-pkg-${idx}-${Date.now()}`,
          name: typeof item === "string" ? item : (item.name || item.item || ""),
          type: (item.type?.toLowerCase() === "optional" || item.type?.toLowerCase() === "confirmation")
            ? item.type.toLowerCase() as any
            : "standard"
        }));
        setPackageItems(items);
      }
    } else if (Array.isArray(result.packageContents) && result.packageContents.length > 0) {
      if (!manuallyEditedFields.has("packageItems")) {
        const items: PackageItem[] = result.packageContents.map((name: string, idx: number) => ({
          id: `ai-pkg-${idx}-${Date.now()}`,
          name,
          type: "standard"
        }));
        setPackageItems(items);
      }
    }

    // Step 9: Operational Defaults (Never invent selling price or stock from photographs)
    if (!manuallyEditedFields.has("leadTimeWeeks") && !leadTimeWeeks) {
      setLeadTimeWeeks("1–2 Weeks");
    }

    // Settings & Metadata
    if (!manuallyEditedFields.has("metaTitle")) {
      const mTitle = result.seoTitle || result.metaTitle || pName;
      if (mTitle) setMetaTitle(mTitle);
    }
    if (!manuallyEditedFields.has("metaDescription")) {
      const mDesc = result.seoDescription || result.metaDescription || mainDesc.slice(0, 160);
      if (mDesc) setMetaDescription(mDesc);
    }

    setHasUnsavedChanges(true);
  };

  const triggerAiIdentification = async () => {
    if (isAiIdentifying) return; // Prevent duplicate requests
    if (imageSlotsRef.current.some((s) => s.status === "uploading")) {
      const startWait = Date.now();
      while (imageSlotsRef.current.some((s) => s.status === "uploading") && Date.now() - startWait < 15000) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setAiIdentifyError("Please upload at least one photograph of the medical equipment before running AI analysis.");
      return;
    }

    const thisAnalysisId = Date.now();
    activeAnalysisIdRef.current = thisAnalysisId;

    setIsAiIdentifying(true);
    setAiIdentifyError(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 5));
      if (photosPayload.length === 0) {
        throw new Error("No readable photographs found. Please ensure at least one valid image is selected.");
      }

      if (activeAnalysisIdRef.current !== thisAnalysisId) return;

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          namingStyle: "clinical",
          preliminaryBrand: "DR.MEDEX"
        })
      });

      if (activeAnalysisIdRef.current !== thisAnalysisId) return;

      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.success) {
        throw new Error((data && data.message) || `AI service returned HTTP ${res.status}`);
      }

      applyAiResultsToForm(data.data);
    } catch (err: any) {
      if (activeAnalysisIdRef.current === thisAnalysisId) {
        console.warn("AI identification error:", err);
        const errMsg = err?.message || "Failed to identify medical equipment.";
        if (errMsg.includes("GEMINI_API_KEY") || errMsg.includes("not configured")) {
          setAiIdentifyError("GEMINI_API_KEY is not configured on this server. Please ensure GEMINI_API_KEY is set in Vercel Environment Variables. Your original photos are safely preserved.");
        } else if (errMsg.includes("invalid") || errMsg.includes("PERMISSION_DENIED") || errMsg.includes("credentials")) {
          setAiIdentifyError("Gemini API credentials are invalid or lack vision permissions. Your original photos are safely preserved.");
        } else if (errMsg.includes("rate limit") || errMsg.includes("quota") || errMsg.includes("RESOURCE_EXHAUSTED")) {
          setAiIdentifyError("Gemini API quota or rate limit exceeded. Please retry in a few moments. Your original photos are safely preserved.");
        } else if (errMsg.includes("timed out") || errMsg.includes("timeout")) {
          setAiIdentifyError("Request timed out while analyzing photographs. Please retry. Your original photos are safely preserved.");
        } else {
          setAiIdentifyError(`AI analysis failed: ${errMsg}. Uploaded photos and entered data are preserved.`);
        }
      }
    } finally {
      if (activeAnalysisIdRef.current === thisAnalysisId) {
        setIsAiIdentifying(false);
      }
    }
  };

  const deletingSlotIdsRef = useRef<Set<string>>(new Set());
  const [deletingImageCount, setDeletingImageCount] = useState<number>(0);
  const [imageDeleteNotice, setImageDeleteNotice] = useState<string | null>(null);

  // Helper to upload a single slot file to backend with automatic retries on transient errors
  const uploadSlotFile = async (slotId: string, file: File) => {
    try {
      const { normalizedFile, cleanName, mimeType, isValid } = await normalizeImageFile(file);
      if (!isValid) {
        throw new Error(`File "${file.name}" is not a valid or supported image.`);
      }
      const { base64 } = await prepareImageBase64(normalizedFile);

      if (!base64) {
        throw new Error("Unable to encode image payload for storage");
      }

      const maxRetries = 2;
      let res: Response | null = null;
      let data: any = null;
      let lastNetworkError: any = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          res = await adminFetch("/api/admin/media/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              data: base64,
              filename: cleanName,
              contentType: mimeType,
              productId: productId || "new-product"
            })
          });
          data = await res.json().catch(() => null);

          if (res.ok && data?.success && data?.url) {
            break;
          }

          const isRetryableHttp = res.status === 408 || res.status === 429 || res.status >= 500;
          if (!isRetryableHttp || attempt === maxRetries) {
            break;
          }
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        } catch (netErr: any) {
          lastNetworkError = netErr;
          if (attempt === maxRetries) {
            throw netErr;
          }
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }

      if (res && res.ok && data?.success && data?.url) {
        setImageSlots((curr) =>
          curr.map((s) =>
            s.id === slotId
              ? {
                  ...s,
                  url: data.url,
                  // Preserve valid local blob preview during session so thumbnail never flashes broken if CDN warms up
                  previewUrl: s.previewUrl,
                  file: normalizedFile,
                  publicId: data.image?.publicId || data.publicId,
                  storageProvider: data.image?.storageProvider || "cloudinary",
                  status: "persisted" as const,
                  hasLoadError: false,
                  errorMessage: undefined
                }
              : s
          )
        );
      } else {
        const statusCode = res?.status || 0;
        const rawDetail = data?.message || data?.error || lastNetworkError?.message || "";
        const errorDetail =
          statusCode === 401
            ? "Session expired or invalid. Please log in again."
            : rawDetail || (statusCode ? `Upload rejected by server (HTTP ${statusCode})` : "Temporary network error during upload. Please retry.");

        if (statusCode === 401) {
          setStatusBanner({
            type: "error",
            text: "Your administrator session has expired. Please sign in again in a new tab or re-authenticate before saving — your form inputs remain preserved.",
            loginRequired: true
          });
        }

        if (data?.code === "INVALID_IMAGE_DIMENSIONS") {
          setImageSlots((curr) => curr.filter((s) => s.id !== slotId));
          setDimensionErrorModal({
            rejectedFiles: [
              {
                filename: cleanName || file.name,
                width: data?.dimensions?.width ?? null,
                height: data?.dimensions?.height ?? null,
                reason: errorDetail
              }
            ],
            acceptedCount: 0
          });
          return;
        }

        setImageSlots((curr) =>
          curr.map((s) =>
            s.id === slotId
              ? {
                  ...s,
                  file: normalizedFile,
                  status: "failed" as const,
                  errorMessage: errorDetail
                }
              : s
          )
        );
      }
    } catch (err: any) {
      const msg = String(err?.message || "");
      const friendlyMsg =
        msg === "Load failed" || msg === "Failed to fetch"
          ? "Network connection interrupted during image upload. Click Retry to upload again."
          : msg || "Network error during upload";
      setImageSlots((curr) =>
        curr.map((s) =>
          s.id === slotId
            ? {
                ...s,
                file,
                status: "failed" as const,
                errorMessage: friendlyMsg
              }
            : s
        )
      );
    }
  };

  const handleRetryUpload = async (slotId: string) => {
    const slot = imageSlotsRef.current.find((s) => s.id === slotId);
    if (!slot) return;

    if (!slot.file) {
      setUploadError("Image source file is not in browser memory. Please use Replace to reselect this photo.");
      return;
    }

    setUploadError(null);
    setImageSlots((curr) =>
      curr.map((s) =>
        s.id === slotId
          ? { ...s, status: "uploading" as const, errorMessage: undefined }
          : s
      )
    );

    await uploadSlotFile(slotId, slot.file);
  };

  const handleStep1PhotosSelected = async (selectedFiles: File[]) => {
    if (!selectedFiles || selectedFiles.length === 0) return;

    const currentSlotCount = imageSlotsRef.current.length;
    if (currentSlotCount >= 5) {
      setUploadError("Maximum 5 photographs allowed per product. Please remove an existing photo first.");
      return;
    }

    const availableSlots = 5 - currentSlotCount;
    const normalizedBatch: { file: File; cleanName: string; mimeType: string }[] = [];
    const rejectedDimensions: Array<{ filename: string; width: number | null; height: number | null; reason?: string }> = [];
    const otherErrors: string[] = [];

    // Validate every selected file independently: never resize, crop, stretch, or skip checks.
    for (const rawFile of selectedFiles) {
      if (rawFile.size > 15 * 1024 * 1024) {
        otherErrors.push(`"${rawFile.name}" exceeds the 15MB limit.`);
        continue;
      }
      const normalized = await normalizeImageFile(rawFile);
      if (!normalized.isValid) {
        otherErrors.push(`"${rawFile.name}" is not a valid or supported image.`);
        continue;
      }

      const dimCheck = await validateProductImageDimensions(normalized.normalizedFile);
      if (!dimCheck.valid) {
        rejectedDimensions.push({
          filename: rawFile.name || normalized.cleanName,
          width: dimCheck.width,
          height: dimCheck.height,
          reason: dimCheck.reason
        });
        continue;
      }

      if (normalizedBatch.length < availableSlots) {
        normalizedBatch.push({
          file: normalized.normalizedFile,
          cleanName: normalized.cleanName,
          mimeType: normalized.mimeType
        });
      }
    }

    if (selectedFiles.length - rejectedDimensions.length - otherErrors.length > availableSlots) {
      otherErrors.push(`Only ${availableSlots} more photo(s) can be added to reach the maximum 5 photographs limit.`);
    }

    setUploadError(otherErrors.length > 0 ? otherErrors.join(" ") : null);

    if (rejectedDimensions.length > 0) {
      setDimensionErrorModal({
        rejectedFiles: rejectedDimensions,
        acceptedCount: normalizedBatch.length
      });
    }

    if (normalizedBatch.length === 0) {
      return;
    }

    const newSlots: ProductImageSlot[] = normalizedBatch.map((item, idx) => {
      const objUrl = URL.createObjectURL(item.file);
      objectUrlsRef.current.push(objUrl);
      return {
        id: `upload-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        url: objUrl,
        previewUrl: objUrl,
        file: item.file,
        status: "uploading" as const
      };
    });

    setImageSlots((prev) => [...prev, ...newSlots].slice(0, 5));
    setHasUnsavedChanges(true);

    setIsUploadingImage(true);
    setUploadProgress({ current: 0, total: newSlots.length });

    const concurrency = 2;
    for (let i = 0; i < newSlots.length; i += concurrency) {
      const batch = newSlots.slice(i, i + concurrency);
      await Promise.all(batch.map((slot) => uploadSlotFile(slot.id, slot.file!)));
      setUploadProgress({ current: Math.min(i + batch.length, newSlots.length), total: newSlots.length });
    }

    setIsUploadingImage(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      handleStep1PhotosSelected(Array.from(e.dataTransfer.files));
    }
  };

  const moveImage = (index: number, direction: "left" | "right") => {
    const target = direction === "left" ? index - 1 : index + 1;
    if (target < 0 || target >= imageSlots.length) return;
    const copy = [...imageSlots];
    const temp = copy[index];
    copy[index] = copy[target];
    copy[target] = temp;
    setImageSlots(copy);
    setHasUnsavedChanges(true);
  };

  const removeImage = async (index: number) => {
    const currentSlots = imageSlotsRef.current;
    const targetSlot = currentSlots[index];
    if (!targetSlot) return;

    const lockKey = targetSlot.publicId || targetSlot.url || targetSlot.id;

    // Prevent duplicate delete requests & race conditions on rapid clicks
    if (deletingSlotIdsRef.current.has(targetSlot.id) || deletingSlotIdsRef.current.has(lockKey)) return;
    deletingSlotIdsRef.current.add(targetSlot.id);
    deletingSlotIdsRef.current.add(lockKey);

    const prevSlots = [...currentSlots];
    const prevPrimaryIndex = primaryImageIndex;

    // Immediately remove from UI optimistically for snappy non-blocking feedback
    const filtered = currentSlots.filter((_, i) => i !== index);
    setImageSlots(filtered);
    let nextPrimaryIndex = primaryImageIndex;
    if (primaryImageIndex === index) {
      nextPrimaryIndex = 0;
    } else if (primaryImageIndex > index) {
      nextPrimaryIndex = primaryImageIndex - 1;
    }
    if (nextPrimaryIndex >= filtered.length) {
      nextPrimaryIndex = Math.max(0, filtered.length - 1);
    }
    setPrimaryImageIndex(nextPrimaryIndex);
    markFieldEdited("images");
    setUploadError(null);
    setHasUnsavedChanges(true);

    // If persisted image on server, execute DB & shared-asset-safe Cloudinary deletion asynchronously
    const isRemotePersisted =
      productId &&
      productId !== "new" &&
      targetSlot.status === "persisted" &&
      ((targetSlot.url && !targetSlot.url.startsWith("blob:") && !targetSlot.url.startsWith("data:")) || targetSlot.publicId);

    if (isRemotePersisted) {
      setDeletingImageCount((c) => c + 1);
      setImageDeleteNotice("Removing photograph...");
      try {
        const res = await adminFetch(`/api/admin/products/${encodeURIComponent(productId)}/images`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            publicId: targetSlot.publicId,
            imageUrl: targetSlot.url
          })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          // Restore slot if authoritative DB removal failed
          setImageSlots(prevSlots);
          setPrimaryImageIndex(prevPrimaryIndex);
          setUploadError(data.message || "Failed to delete image from database. The photo has been restored.");
          setImageDeleteNotice(null);
          return;
        }

        // Realign primary index if server specified authoritative primary image
        if (data.primaryImage) {
          const pIdx = filtered.findIndex((s) => s.url === data.primaryImage || (s.publicId && data.primaryImage.includes(s.publicId)));
          if (pIdx >= 0) {
            setPrimaryImageIndex(pIdx);
          }
        }

        // Update in-memory resolvedProductRef so subsequent saves stay consistent
        if (resolvedProductRef.current) {
          resolvedProductRef.current = {
            ...resolvedProductRef.current,
            images: data.remainingImages,
            primaryImage: data.primaryImage || data.remainingImages?.[0] || ""
          };
        }

        // Sync local product cache so navigating back reflects removal immediately
        if (Array.isArray(data.remainingImages)) {
          try {
            const cached = localStorage.getItem("drmedex_admin_products_cache");
            if (cached) {
              const list = JSON.parse(cached);
              if (Array.isArray(list)) {
                const updatedList = list.map((p: any) =>
                  p && (p.id === productId || p.slug === productId || p._id === productId)
                    ? {
                        ...p,
                        images: data.remainingImages,
                        primaryImage: data.primaryImage || data.remainingImages[0] || ""
                      }
                    : p
                );
                localStorage.setItem("drmedex_admin_products_cache", JSON.stringify(updatedList));
              }
            }
          } catch {}
        }

        setImageDeleteNotice(
          data.sharedAssetPreserved
            ? "Removed from product (shared media preserved)."
            : "Photograph removed from product and storage."
        );
        setTimeout(() => {
          setImageDeleteNotice((prev) =>
            prev === "Removed from product (shared media preserved)." ||
            prev === "Photograph removed from product and storage."
              ? null
              : prev
          );
        }, 2500);
      } catch (err: any) {
        setImageSlots(prevSlots);
        setPrimaryImageIndex(prevPrimaryIndex);
        const userMsg = (err?.message === "Load failed" || err?.name === "TypeError")
          ? "Network connection interrupted while removing image from server. The photo has been restored."
          : (err?.message || "Failed to remove photograph from server. The photo has been restored.");
        setUploadError(userMsg);
        setImageDeleteNotice(null);
        return;
      } finally {
        setDeletingImageCount((c) => Math.max(0, c - 1));
        deletingSlotIdsRef.current.delete(targetSlot.id);
        deletingSlotIdsRef.current.delete(lockKey);
      }
    } else {
      deletingSlotIdsRef.current.delete(targetSlot.id);
      deletingSlotIdsRef.current.delete(lockKey);
    }

    if (targetSlot?.previewUrl) {
      try {
        URL.revokeObjectURL(targetSlot.previewUrl);
      } catch {}
    }
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0 || replaceTargetIndex === null) return;
    const rawFile = e.target.files[0];
    e.target.value = "";

    if (rawFile.size > 15 * 1024 * 1024) {
      setUploadError(`File "${rawFile.name}" exceeds the 15MB limit.`);
      setReplaceTargetIndex(null);
      return;
    }

    const { normalizedFile, isValid } = await normalizeImageFile(rawFile);
    if (!isValid) {
      setUploadError(`File "${rawFile.name}" is not a valid or supported image.`);
      setReplaceTargetIndex(null);
      return;
    }

    const dimCheck = await validateProductImageDimensions(normalizedFile);
    if (!dimCheck.valid) {
      setDimensionErrorModal({
        rejectedFiles: [
          {
            filename: rawFile.name,
            width: dimCheck.width,
            height: dimCheck.height,
            reason: dimCheck.reason
          }
        ],
        acceptedCount: 0
      });
      setReplaceTargetIndex(null);
      return;
    }

    const objUrl = URL.createObjectURL(normalizedFile);
    objectUrlsRef.current.push(objUrl);
    const targetId = imageSlots[replaceTargetIndex]?.id || `replace-${Date.now()}`;

    setImageSlots((curr) =>
      curr.map((s, idx) =>
        idx === replaceTargetIndex
          ? {
              id: targetId,
              url: objUrl,
              previewUrl: objUrl,
              file: normalizedFile,
              status: "uploading" as const,
              errorMessage: undefined,
              hasLoadError: false
            }
          : s
      )
    );

    await uploadSlotFile(targetId, normalizedFile);
    setReplaceTargetIndex(null);
    setHasUnsavedChanges(true);
  };

  const handleSlotLoadError = (slotId: string) => {
    setImageSlots((curr) =>
      curr.map((s) => {
        if (s.id !== slotId) return s;
        if (s.previewUrl && s.url && s.previewUrl !== s.url) {
          return { ...s, previewUrl: undefined, hasLoadError: false };
        }
        return { ...s, hasLoadError: true };
      })
    );
  };

  // ==========================================
  // REGENERATE HANDLERS (FIELD-SPECIFIC & GROUNDED)
  // ==========================================
  const handleRegenerateName = async () => {
    if (isGeneratingIdentity) return;
    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setStatusBanner({
        type: "warning",
        text: "Please add or select at least one photograph in Step 1 to regenerate the Product Name."
      });
      return;
    }

    setIsGeneratingIdentity(true);
    setStatusBanner(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 1));
      if (photosPayload.length === 0) {
        setStatusBanner({
          type: "warning",
          text: "Photos are still processing or invalid. Please check your image uploads before regenerating."
        });
        return;
      }

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          namingStyle: "clinical",
          preliminaryBrand: brand || "DR.MEDEX",
          targetField: "productName",
          context: {
            category,
            subcategory,
            equipmentType,
            manufacturerModel,
            brand: brand || "DR.MEDEX",
            productName
          }
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to regenerate Product Name from Gemini Vision.");
      }

      if (data.data?.productName && typeof data.data.productName === "string") {
        setProductName(data.data.productName.trim());
        markFieldEdited("productName");
        setHasUnsavedChanges(true);
        setStatusBanner({
          type: "success",
          text: `Product Name successfully regenerated: "${data.data.productName.trim()}"`
        });
      } else {
        throw new Error("AI response did not contain a valid product name.");
      }
    } catch (err: any) {
      console.warn("Product Name regeneration error:", err.message);
      setStatusBanner({
        type: "error",
        text: err.message || "Product Name regeneration failed. Existing name has been preserved."
      });
    } finally {
      setIsGeneratingIdentity(false);
    }
  };

  const handleRegenerateDescription = async () => {
    if (isRegeneratingDescription) return;
    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setStatusBanner({
        type: "warning",
        text: "Please add or select at least one photograph in Step 1 to regenerate the Product Description."
      });
      return;
    }

    setIsRegeneratingDescription(true);
    setStatusBanner(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 1));
      if (photosPayload.length === 0) {
        setStatusBanner({
          type: "warning",
          text: "Photos are still processing or invalid. Please check your image uploads before regenerating."
        });
        return;
      }

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          namingStyle: "clinical",
          preliminaryBrand: brand || "DR.MEDEX",
          targetField: "description",
          context: {
            category,
            subcategory,
            equipmentType,
            manufacturerModel,
            brand: brand || "DR.MEDEX",
            productName,
            description
          }
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to regenerate Product Description from Gemini Vision.");
      }

      const newDesc = data.data?.description || data.data?.clinicalOverview;
      if (newDesc && typeof newDesc === "string" && newDesc.trim().length > 0) {
        const cleanDesc = newDesc.trim();
        setDescription(cleanDesc);
        setFullDescription(cleanDesc);
        markFieldEdited("description");
        setHasUnsavedChanges(true);
        setStatusBanner({
          type: "success",
          text: "Clinical & Operational Overview successfully regenerated via Gemini AI."
        });
      } else {
        throw new Error("AI response did not contain a valid clinical description.");
      }
    } catch (err: any) {
      console.warn("Product Description regeneration error:", err.message);
      setStatusBanner({
        type: "error",
        text: err.message || "Product Description regeneration failed. Existing description has been preserved."
      });
    } finally {
      setIsRegeneratingDescription(false);
    }
  };

  const handleRegenerateIndications = async () => {
    if (isRegeneratingIndications) return;
    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setStatusBanner({
        type: "warning",
        text: "Please add or select at least one photograph in Step 1 to regenerate Clinical Indications."
      });
      return;
    }

    setIsRegeneratingIndications(true);
    setStatusBanner(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 1));
      if (photosPayload.length === 0) {
        setStatusBanner({
          type: "warning",
          text: "Photos are still processing or invalid. Please check your image uploads before regenerating."
        });
        return;
      }

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          targetField: "clinicalIndications",
          context: {
            category,
            subcategory,
            equipmentType,
            manufacturerModel,
            productName
          }
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to regenerate Clinical Indications from Gemini Vision.");
      }

      const indications = data.data?.clinicalIndications || data.data?.intendedUses;
      if (Array.isArray(indications) && indications.length > 0) {
        const cleanList = indications.map(String).map(s => s.trim()).filter(Boolean);
        if (cleanList.length > 0) {
          setClinicalIndications(cleanList);
          markFieldEdited("clinicalIndications");
          setHasUnsavedChanges(true);
          setStatusBanner({
            type: "success",
            text: `Successfully regenerated ${cleanList.length} Clinical Indications via Gemini AI.`
          });
          return;
        }
      }
      throw new Error("AI response did not contain valid clinical indications.");
    } catch (err: any) {
      console.warn("Indications regeneration error:", err.message);
      setStatusBanner({
        type: "error",
        text: err.message || "Clinical Indications regeneration failed. Existing indications preserved."
      });
    } finally {
      setIsRegeneratingIndications(false);
    }
  };

  const handleRegenerateHighlights = async () => {
    if (isRegeneratingHighlights) return;
    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setStatusBanner({
        type: "warning",
        text: "Please add or select at least one photograph in Step 1 to regenerate Engineering Highlights."
      });
      return;
    }

    setIsRegeneratingHighlights(true);
    setStatusBanner(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 1));
      if (photosPayload.length === 0) {
        setStatusBanner({
          type: "warning",
          text: "Photos are still processing or invalid. Please check your image uploads before regenerating."
        });
        return;
      }

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          targetField: "engineeringHighlights",
          context: {
            category,
            subcategory,
            equipmentType,
            manufacturerModel,
            productName
          }
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to regenerate Engineering Highlights from Gemini Vision.");
      }

      const highlights = data.data?.engineeringHighlights || data.data?.keyFeatures;
      if (Array.isArray(highlights) && highlights.length > 0) {
        const cleanList = highlights.map(String).map(s => s.trim()).filter(Boolean);
        if (cleanList.length > 0) {
          setEngineeringHighlights(cleanList);
          markFieldEdited("engineeringHighlights");
          setHasUnsavedChanges(true);
          setStatusBanner({
            type: "success",
            text: `Successfully regenerated ${cleanList.length} Engineering Highlights via Gemini AI.`
          });
          return;
        }
      }
      throw new Error("AI response did not contain valid engineering highlights.");
    } catch (err: any) {
      console.warn("Highlights regeneration error:", err.message);
      setStatusBanner({
        type: "error",
        text: err.message || "Engineering Highlights regeneration failed. Existing highlights preserved."
      });
    } finally {
      setIsRegeneratingHighlights(false);
    }
  };

  const handleRegeneratePackage = async () => {
    if (isRegeneratingPackage) return;
    const currentSlots = imageSlotsRef.current;
    if (currentSlots.length === 0) {
      setStatusBanner({
        type: "warning",
        text: "Please add or select at least one photograph in Step 1 to regenerate Package Contents."
      });
      return;
    }

    setIsRegeneratingPackage(true);
    setStatusBanner(null);

    try {
      const photosPayload = await preparePhotosPayload(currentSlots.slice(0, 1));
      if (photosPayload.length === 0) {
        setStatusBanner({
          type: "warning",
          text: "Photos are still processing or invalid. Please check your image uploads before regenerating."
        });
        return;
      }

      const res = await adminFetch("/api/admin/products/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photos: photosPayload,
          targetField: "packageItems",
          context: {
            category,
            subcategory,
            equipmentType,
            manufacturerModel,
            productName
          }
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to regenerate Package Contents from Gemini Vision.");
      }

      const items = data.data?.packageItems || data.data?.packageContents;
      if (Array.isArray(items) && items.length > 0) {
        const normalized = items.map((it: any, idx: number) => {
          const rawName = typeof it === "string" ? it : (it.name || it.item || "");
          const rawType = String(it.type || "standard").toLowerCase();
          const cleanType = (rawType === "optional" || rawType === "confirmation") ? rawType : "standard";
          return {
            id: it.id || `pkg-${idx + 1}-${Date.now()}`,
            name: String(rawName).trim(),
            type: cleanType as any
          };
        }).filter((it: any) => it.name.length > 0);

        if (normalized.length > 0) {
          setPackageItems(normalized);
          markFieldEdited("packageItems");
          setHasUnsavedChanges(true);
          setStatusBanner({
            type: "success",
            text: `Successfully regenerated ${normalized.length} Package Items via Gemini AI.`
          });
          return;
        }
      }
      throw new Error("AI response did not contain valid package items.");
    } catch (err: any) {
      console.warn("Package regeneration error:", err.message);
      setStatusBanner({
        type: "error",
        text: err.message || "Package Contents regeneration failed. Existing items preserved."
      });
    } finally {
      setIsRegeneratingPackage(false);
    }
  };

  const movePackageItem = (index: number, direction: "up" | "down") => {
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= packageItems.length) return;
    const copy = [...packageItems];
    const temp = copy[index];
    copy[index] = copy[target];
    copy[target] = temp;
    setPackageItems(copy);
    setHasUnsavedChanges(true);
  };

  const removePackageItem = (index: number) => {
    setPackageItems(packageItems.filter((_, i) => i !== index));
    setHasUnsavedChanges(true);
  };

  const addPackageItem = () => {
    if (newPackageItemName.trim()) {
      setPackageItems([
        ...packageItems,
        {
          id: `pkg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: newPackageItemName.trim(),
          type: newPackageItemType
        }
      ]);
      setNewPackageItemName("");
      setHasUnsavedChanges(true);
    }
  };

  // ==========================================
  // NINE-STEP PROGRESS VALIDATION
  // ==========================================
  const stepStatus = useMemo(() => {
    const isStep1Done = Boolean(images.length > 0);
    const isStep2Done = Boolean(category && subcategory && equipmentType);
    const isStep3Done = Boolean(productName.trim() && sku.trim());
    const isStep4Done = Boolean(description.trim() || fullDescription.trim());
    const isStep5Done = Boolean(powerSupply.trim() || qualityStandards.trim() || regulatoryStatus.trim() || warranty.trim());
    const isStep6Done = Boolean(clinicalIndications.length > 0);
    const isStep7Done = Boolean(engineeringHighlights.length > 0);
    const isStep8Done = Boolean(packageItems.length > 0);
    const isStep9Done = Boolean(basePrice > 0);

    return [
      { id: 1, name: "Photos", isDone: isStep1Done, anchor: "card-step-1" },
      { id: 2, name: "Classification", isDone: isStep2Done, anchor: "card-step-2" },
      { id: 3, name: "Identity", isDone: isStep3Done, anchor: "card-step-3" },
      { id: 4, name: "Description", isDone: isStep4Done, anchor: "card-step-4" },
      { id: 5, name: "Specifications", isDone: isStep5Done, anchor: "card-step-5" },
      { id: 6, name: "Indications", isDone: isStep6Done, anchor: "card-step-6" },
      { id: 7, name: "Highlights", isDone: isStep7Done, anchor: "card-step-7" },
      { id: 8, name: "Package", isDone: isStep8Done, anchor: "card-step-8" },
      { id: 9, name: "Pricing", isDone: isStep9Done, anchor: "card-step-9" }
    ];
  }, [
    images.length,
    category,
    subcategory,
    equipmentType,
    productName,
    sku,
    description,
    fullDescription,
    powerSupply,
    qualityStandards,
    regulatoryStatus,
    warranty,
    clinicalIndications.length,
    engineeringHighlights.length,
    packageItems.length,
    basePrice
  ]);

  const scrollToAnchor = (anchor: string, stepId: number) => {
    setActiveStep(stepId);
    setSelectedCard(anchor.replace("card-", ""));
    const el = document.getElementById(anchor);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // ==========================================
  // SAVE PRODUCT HANDLER
  // ==========================================
  const handleSaveProduct = async () => {
    if (isSaving) return;

    if (duplicateInfo.isDuplicate && !allowDuplicateOverride) {
      // Re-verify that duplicateProduct is genuinely another product, not self
      const dup = duplicateInfo.duplicateProduct;
      const dupIds = dup
        ? [dup.id, dup._id, dup.slug, dup.sku].filter(Boolean).map((s: any) => String(s).toLowerCase().trim())
        : [];
      const currentIds = [
        productId,
        initialProduct?.id,
        initialProduct?._id,
        initialProduct?.slug,
        initialProduct?.sku,
        resolvedProductRef.current?.id,
        resolvedProductRef.current?._id,
        resolvedProductRef.current?.slug,
        resolvedProductRef.current?.sku,
        slug,
        sku
      ]
        .filter(Boolean)
        .map((s: any) => String(s).toLowerCase().trim());

      const isSelf = isEditMode && (
        dupIds.some((id: string) => currentIds.includes(id)) ||
        (dup?.sku && (sku || "").trim().toLowerCase() === dup.sku.trim().toLowerCase() && (initialProduct?.sku || resolvedProductRef.current?.sku || "").trim().toLowerCase() === dup.sku.trim().toLowerCase())
      );

      if (isSelf) {
        setDuplicateInfo({ isDuplicate: false, duplicateProduct: null, duplicateProducts: [] });
      } else {
        const conflictingTitle = getDuplicateDisplayName(dup) || "existing product";
        const conflictingSku = dup?.sku ? ` (SKU: ${dup.sku})` : "";
        setStatusBanner({
          type: "error",
          text: `Cannot save: A matching product already exists in this category ('${conflictingTitle}'${conflictingSku}). Please review or check allow intentional variant.`,
          duplicateProduct: dup || undefined,
          duplicateProducts: duplicateInfo.duplicateProducts && duplicateInfo.duplicateProducts.length > 0
            ? duplicateInfo.duplicateProducts
            : (dup ? [dup] : [])
        });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }

    if (!productName.trim()) {
      setStatusBanner({ type: "error", text: "Product Name is required." });
      return;
    }

    if (!basePrice || basePrice <= 0) {
      setStatusBanner({ type: "error", text: "Please enter a valid INR selling price greater than 0." });
      return;
    }

    if (originalPrice > 0 && basePrice > originalPrice) {
      setStatusBanner({ type: "error", text: "Selling price cannot exceed Original MRP." });
      return;
    }

    if (imageSlotsRef.current.some((s) => s.status === "uploading")) {
      setStatusBanner({
        type: "warning",
        text: "Photographs are currently uploading to media storage. Waiting for uploads to complete before saving..."
      });
      const startWait = Date.now();
      while (imageSlotsRef.current.some((s) => s.status === "uploading") && Date.now() - startWait < 30000) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    if (imageSlotsRef.current.some((s) => s.status === "uploading")) {
      setStatusBanner({
        type: "error",
        text: "Photograph upload timed out. Please retry failed uploads before saving."
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const currentSlots = imageSlotsRef.current;
    const failedSlots = currentSlots.filter((s) => s.status === "failed");
    if (failedSlots.length > 0) {
      const failedNames = failedSlots.map((s, i) => s.file?.name || `Photograph #${i + 1}`).join(", ");
      setStatusBanner({
        type: "error",
        text: `Cannot save product: Upload failed for ${failedNames}. Please retry or remove the failed photograph(s) before saving.`
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setIsSaving(true);
    setStatusBanner(null);

    const technicalSpecifications: Record<string, string> = {};
    if (powerSupply.trim()) technicalSpecifications["Power Supply"] = powerSupply.trim();
    if (qualityStandards.trim()) technicalSpecifications["Quality Standards"] = qualityStandards.trim();
    if (regulatoryStatus.trim()) technicalSpecifications["Regulatory Status"] = regulatoryStatus.trim();
    if (warranty.trim()) technicalSpecifications["Warranty"] = warranty.trim();

    specList.forEach((s) => {
      if (s.key.trim()) {
        const valWithUnit = s.unit ? `${s.value} ${s.unit}`.trim() : s.value;
        technicalSpecifications[s.key.trim()] = valWithUnit;
      }
    });

    const persistedSlots = currentSlots.filter(
      (s) => s.status === "persisted" && typeof s.url === "string" && !s.url.startsWith("blob:") && !s.url.startsWith("data:")
    );
    const savedImages = persistedSlots.map((s) => s.url);
    const pSlot = currentSlots[primaryImageIndex];
    const selectedPrimaryUrl = (pSlot && pSlot.status === "persisted" && !pSlot.url.startsWith("blob:") && !pSlot.url.startsWith("data:"))
      ? pSlot.url
      : (savedImages[0] || "");

    const managedCloudinaryImages = persistedSlots.map((s) => ({
      url: s.url,
      secureUrl: s.url,
      publicId: s.publicId || undefined,
      storageProvider: s.storageProvider || "cloudinary"
    }));

    const mainDescription = description.trim() || fullDescription.trim();

    const payload = {
      productName: productName.trim(),
      title: productName.trim(), // Derived safely from Product Name without exposing separate input
      storefrontProductTitle: productName.trim(),
      category,
      subcategory,
      equipmentType,
      modelNumber: manufacturerModel.trim() || undefined,
      internalModelId: `DM-${sku.trim()}`,
      sku: sku.trim(),
      slug: (slug || productName).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      brand: brand.trim(),

      // Step 4: Description
      shortDescription: shortDescription.trim() || mainDescription.slice(0, 180).trim(),
      fullDescription: mainDescription,
      description: mainDescription,
      overview: mainDescription,

      // Step 5: Technical Specifications
      powerSupply: powerSupply.trim(),
      powerRequirements: powerSupply.trim(),
      qualityStandards: qualityStandards.trim(),
      regulatoryStatus: regulatoryStatus.trim(),
      regulatoryClassification: regulatoryStatus.trim() || regulatoryClass,
      warranty: warranty.trim(),
      technicalSpecifications,
      specifications: technicalSpecifications,

      // Step 6: Clinical Indications
      clinicalIndications,
      applications: clinicalIndications,

      // Step 7: Key Factors & Engineering Highlights
      engineeringHighlights,
      features: engineeringHighlights,
      keyFeatures: engineeringHighlights,

      // Step 8: Standard Package Contents
      packageItems: packageItems.map((p) => ({
        id: p.id,
        name: p.name,
        item: p.name,
        type: p.type.toUpperCase()
      })),
      packageContents: packageItems.map((p) => p.name),

      // Step 9: Pricing & Inventory
      basePrice: Number(basePrice),
      salePrice: Number(basePrice),
      regularPrice: Number(originalPrice || basePrice),
      originalPrice: Number(originalPrice || basePrice),
      baseCurrency: "INR",
      discountPercentage,
      calculatedSavings,

      stock: Number(stock),
      stockQuantity: Number(stock),
      lowStockThreshold: Number(lowStockThreshold),
      stockStatus: stock <= 0 ? "OUT_OF_STOCK" : stock <= (lowStockThreshold || 5) ? "LOW_STOCK" : "IN_STOCK",
      moq: Number(minOrderQuantity),
      leadTimeWeeks,
      shippingInformation,

      images: savedImages,
      galleryImages: savedImages,
      primaryImage: selectedPrimaryUrl,
      managedCloudinaryImages,

      // Settings & Metadata
      status: isEditMode && !manuallyEditedFields.has("status")
        ? (originalStatusRef.current || status || "ACTIVE")
        : (status || "ACTIVE"),
      reviewStatus: "CORRECT",
      reviewNote: undefined,
      featured: isFeatured,
      isFeatured,
      bestseller: isBestSeller,
      isBestSeller,
      categoryGridVisible,
      metaTitle: metaTitle.trim(),
      seoTitle: metaTitle.trim(),
      metaDescription: metaDescription.trim(),
      seoDescription: metaDescription.trim(),

      // Legacy documentation fields
      certificationStatus,
      certificateNumber: certificateNumber.trim() || undefined,
      issuingOrg: issuingOrg.trim() || undefined,
      certifications,
      manualUrl: manualUrl.trim() || undefined,
      datasheetUrl: datasheetUrl.trim() || undefined,

      forceCreate: allowDuplicateOverride
    };

    try {
      const url = isEditMode ? `/api/admin/products/${productId}` : "/api/admin/products";
      const method = isEditMode ? "PUT" : "POST";

      const res = await adminFetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      let data: any = {};
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        try {
          data = await res.json();
        } catch {
          data = { message: `Malformed JSON response from server (HTTP ${res.status})` };
        }
      } else {
        const text = await res.text().catch(() => "");
        data = {
          message: res.status === 404
            ? `API endpoint returned HTTP 404 (Not Found): ${url}`
            : `Server returned HTTP ${res.status} (${res.statusText || "Non-JSON response"})${text ? `: ${text.slice(0, 100)}` : ""}`
        };
      }

      if (res.ok && data.success) {
        if (data.mongo && data.mongo.status === "SYNC_FAILED") {
          setStatusBanner({
            type: "error",
            text: `Failed to persist update to MongoDB: ${data.mongo.error || "Database synchronization failed"}. Your entered data has been preserved.`
          });
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }

        const savedProduct = data.product;
        const savedImgs = Array.isArray(savedProduct?.images) ? savedProduct.images : [];
        if (payload.images.length > 0 && savedImgs.length < payload.images.length) {
          setStatusBanner({
            type: "error",
            text: `Image persistence verification failed: submitted ${payload.images.length} photographs but server confirmed ${savedImgs.length}. Your changes have been preserved.`
          });
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }

        // Synchronize admin products cache in localStorage so list reflects saved state immediately
        try {
          const cached = localStorage.getItem("drmedex_admin_products_cache");
          if (cached && data.product) {
            const list = JSON.parse(cached);
            if (Array.isArray(list)) {
              const updatedList = list.map((p: any) =>
                p && (p.id === data.product.id || p.slug === data.product.slug || p._id === data.product._id)
                  ? { ...p, ...data.product }
                  : p
              );
              localStorage.setItem("drmedex_admin_products_cache", JSON.stringify(updatedList));
            }
          }
        } catch {}

        const targetCategory = payload.category || category || "all";
        setHasUnsavedChanges(false);
        navigate(`/admin/products?category=${encodeURIComponent(targetCategory)}`, {
          state: {
            refreshed: true,
            updatedProduct: data.product,
            message: isEditMode
              ? `Product "${payload.productName}" updated successfully.`
              : `Product "${payload.productName}" created successfully.`
          }
        });
        return;
      }

      setStatusBanner({
        type: "error",
        text: data.message || `Failed to save product (HTTP ${res.status}). All entered fields have been safely preserved.`,
        duplicateProduct: data.duplicateProduct || undefined,
        duplicateProducts: Array.isArray(data.duplicateProducts)
          ? data.duplicateProducts
          : (data.duplicateProduct ? [data.duplicateProduct] : undefined)
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      console.error("Save product network error:", err);
      setStatusBanner({
        type: "error",
        text: `Network failure: ${err?.message || "Could not reach server"}. Your entered data is preserved locally.`
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AdminLayout
      mainClassName="bg-white min-h-screen"
      headerClassName="bg-white border-b border-neutral-200 text-neutral-900"
      titleClassName="text-neutral-900 font-black"
      subtitleClassName="text-neutral-600"
      title={isEditMode ? `Edit: ${productName || "Medical Equipment"}` : "Add New Medical Equipment"}
      subtitle={
        isEditMode
          ? "Modify clinical specifications, pricing, imagery, and regulatory standards."
          : "Enterprise medical equipment registration with Gemini AI auto-fill."
      }
    >
      {/* Top action bar */}
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <Link
          to="/admin/products"
          className="inline-flex items-center gap-2 text-xs font-bold text-neutral-900 hover:text-neutral-700 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Products Catalogue</span>
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleSaveProduct}
            disabled={isSaving}
            className="flex items-center gap-2 px-6 py-2 bg-[#15803D] hover:bg-[#166534] text-white border border-neutral-900/10 rounded-lg text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
            <span>{isSaving ? "Saving..." : isEditMode ? "Save Changes" : "Save Product"}</span>
          </button>
        </div>
      </div>

      {/* Missing / Deleted Product Notice */}
      {missingProductError && (
        <div
          role="alert"
          className="mb-6 p-4 rounded-2xl border-2 bg-[#FFFFFF] border-[#D32F2F] text-[#D32F2F] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-[#D32F2F]" />
            <div>
              <p className="text-xs font-bold text-[#D32F2F]">{missingProductError}</p>
              <p className="text-[11px] text-neutral-700 mt-0.5">
                The existing product record may have been permanently deleted or moved.
              </p>
            </div>
          </div>
          <Link
            to="/admin/products"
            className="px-3 py-1.5 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft size={13} />
            <span>Return to Products Catalogue</span>
          </Link>
        </div>
      )}

      {/* Global Status Banner */}
      {statusBanner && (() => {
        const bannerDuplicates =
          Array.isArray(statusBanner.duplicateProducts) && statusBanner.duplicateProducts.length > 0
            ? statusBanner.duplicateProducts
            : statusBanner.duplicateProduct
            ? [statusBanner.duplicateProduct]
            : [];
        const saveDraftFromBanner = () => {
          try {
            sessionStorage.setItem(
              `drmedex_editor_draft_${productId || "new"}`,
              JSON.stringify({ productName, manufacturerModel, sku, category, subcategory, equipmentType, description, basePrice, originalPrice, stock })
            );
          } catch {}
        };
        return (
          <div
            role={statusBanner.type === "error" ? "alert" : undefined}
            className={`mb-6 p-4 rounded-2xl border-2 flex items-start justify-between gap-3 shadow-md ${
              statusBanner.type === "error"
                ? "bg-[#FFFFFF] border-[#D32F2F] text-[#D32F2F]"
                : statusBanner.type === "warning"
                ? "bg-amber-800 border-white text-white"
                : "bg-emerald-50 border-emerald-300 text-emerald-900"
            }`}
          >
            <div className="flex items-start gap-2.5 flex-1 min-w-0">
              <AlertCircle
                size={18}
                className={`mt-0.5 shrink-0 ${statusBanner.type === "error" ? "text-[#D32F2F]" : statusBanner.type === "warning" ? "text-white" : "text-emerald-700"}`}
              />
              <div className="space-y-2 flex-1 min-w-0">
                <p
                  className={`text-xs font-semibold leading-relaxed whitespace-normal break-words ${
                    statusBanner.type === "error" ? "text-[#D32F2F]" : statusBanner.type === "warning" ? "text-white" : "text-emerald-900"
                  }`}
                >
                  {bannerDuplicates.length > 0
                    ? "Cannot save: A matching product already exists in the catalogue. Please open the existing product below or check allow intentional variant."
                    : statusBanner.text}
                </p>
                {bannerDuplicates.length > 0 && (
                  <div className="space-y-2">
                    {bannerDuplicates.map((dupItem, idx) => {
                      const targetId = getDuplicateRecordId(dupItem);
                      const fullName = getDuplicateDisplayName(dupItem) || (dupItem.sku ? `Existing Product (${dupItem.sku})` : "Existing Product");
                      return (
                        <div
                          key={targetId || `${fullName}-${idx}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-red-50/70 border border-red-200"
                        >
                          <div className="min-w-0 flex-1 text-xs leading-relaxed">
                            {targetId ? (
                              <Link
                                to={`/admin/products/${encodeURIComponent(targetId)}/edit`}
                                onClick={saveDraftFromBanner}
                                className="font-bold text-[#B71C1C] hover:text-[#7F1D1D] underline decoration-2 underline-offset-2 whitespace-normal break-words"
                              >
                                {fullName}
                              </Link>
                            ) : (
                              <span className="font-bold text-neutral-900 whitespace-normal break-words">
                                {fullName}
                              </span>
                            )}
                            {dupItem.sku && (
                              <span className="inline-block ml-2 font-mono text-[11px] font-semibold text-neutral-700 bg-white border border-red-200 px-1.5 py-0.5 rounded">
                                SKU: {dupItem.sku}
                              </span>
                            )}
                            {!targetId && (
                              <span className="block text-[11px] text-neutral-600 mt-0.5">
                                Existing record ID is unavailable (product may have been deleted).
                              </span>
                            )}
                          </div>
                          {targetId && (
                            <Link
                              to={`/admin/products/${encodeURIComponent(targetId)}/edit`}
                              onClick={saveDraftFromBanner}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#D32F2F] hover:bg-[#B71C1C] text-white text-[11px] font-bold transition-colors shrink-0 self-start sm:self-center"
                            >
                              <ExternalLink size={12} />
                              <span>View Existing Product</span>
                            </Link>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {statusBanner.loginRequired && (
                  <div>
                    <Link
                      to="/admin/login"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#2D5A4A] hover:bg-[#23483b] text-white text-[11px] font-bold transition-colors"
                    >
                      <ExternalLink size={12} />
                      <span>Sign In to Admin Panel</span>
                    </Link>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className={`text-xs font-bold underline hover:no-underline cursor-pointer shrink-0 ${
                statusBanner.type === "error" ? "text-[#D32F2F] hover:opacity-80" : "text-white"
              }`}
            >
              Dismiss
            </button>
          </div>
        );
      })()}

      {/* Duplicate Product Detection Banner */}
      {duplicateInfo.isDuplicate && (duplicateInfo.duplicateProduct || (duplicateInfo.duplicateProducts && duplicateInfo.duplicateProducts.length > 0)) && (() => {
        const duplicateList: DuplicateProductRecord[] =
          Array.isArray(duplicateInfo.duplicateProducts) && duplicateInfo.duplicateProducts.length > 0
            ? duplicateInfo.duplicateProducts
            : duplicateInfo.duplicateProduct
            ? [duplicateInfo.duplicateProduct]
            : [];
        if (duplicateList.length === 0) return null;
        const saveDraftBeforeNav = () => {
          try {
            sessionStorage.setItem(
              `drmedex_editor_draft_${productId || "new"}`,
              JSON.stringify({ productName, manufacturerModel, sku, category, subcategory, equipmentType, description, basePrice, originalPrice, stock })
            );
          } catch {}
        };
        return (
          <div
            data-testid="duplicate-product-warning"
            className="mb-6 p-4 rounded-2xl border border-amber-300 bg-amber-50/40 shadow-xs text-neutral-900 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle size={18} className="text-[#D97706] mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs sm:text-sm font-bold text-neutral-900">
                    Potential Duplicate Product Detected in Category
                    {duplicateList.length > 1 ? ` (${duplicateList.length} matches)` : ""}
                  </h4>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Click an existing product below to open its Admin Edit Product page in this tab.
                  </p>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-neutral-800 cursor-pointer shrink-0 self-start sm:self-center">
                <input
                  type="checkbox"
                  checked={allowDuplicateOverride}
                  onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                  className="w-4 h-4 rounded border-neutral-300 text-[#C62828] focus:ring-[#C62828] accent-[#C62828]"
                />
                <span>Allow intentional variant</span>
              </label>
            </div>

            <div className="space-y-2">
              {duplicateList.map((dupItem, idx) => {
                const dupTargetId = getDuplicateRecordId(dupItem);
                const fullName =
                  getDuplicateDisplayName(dupItem) ||
                  (dupItem.sku ? `Existing Product (${dupItem.sku})` : "Existing Product Record");
                return (
                  <div
                    key={dupTargetId || `${fullName}-${idx}`}
                    data-testid="duplicate-product-item"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-white border border-neutral-200"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs sm:text-sm leading-relaxed whitespace-normal break-words">
                        <span className="text-neutral-500 font-medium mr-1.5">Existing product:</span>
                        {dupTargetId ? (
                          <Link
                            to={`/admin/products/${encodeURIComponent(dupTargetId)}/edit`}
                            onClick={saveDraftBeforeNav}
                            data-testid="duplicate-existing-product-link"
                            className="font-bold text-[#2D5A4A] hover:text-[#1F4035] underline decoration-[#2D5A4A]/70 decoration-2 underline-offset-2 whitespace-normal break-words transition-colors"
                          >
                            {fullName}
                          </Link>
                        ) : (
                          <strong className="font-bold text-neutral-900 whitespace-normal break-words">
                            {fullName}
                          </strong>
                        )}
                        {dupItem.sku && (
                          <span className="inline-block ml-2 align-middle font-mono text-[11px] font-semibold text-neutral-700 bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded">
                            SKU: {dupItem.sku}
                          </span>
                        )}
                      </div>
                      {!dupTargetId && (
                        <p className="text-[11px] text-[#C62828] font-medium">
                          This existing product record is unavailable or may have been deleted and cannot be opened.
                        </p>
                      )}
                    </div>

                    {dupTargetId && (
                      <Link
                        to={`/admin/products/${encodeURIComponent(dupTargetId)}/edit`}
                        onClick={saveDraftBeforeNav}
                        className="px-3 py-1.5 bg-neutral-100 hover:bg-[#2D5A4A] hover:text-white border border-neutral-300 hover:border-[#2D5A4A] text-neutral-900 rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
                      >
                        <ExternalLink size={13} />
                        <span>View Existing Product</span>
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ============================================================ */}
      {/* COMPACT HORIZONTAL NINE-STEP PROGRESS TRACKER                */}
      {/* ============================================================ */}
      <div className="mb-8 bg-white border border-neutral-300 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center justify-between overflow-x-auto pb-1 scrollbar-none gap-3">
          {stepStatus.map((step, idx) => {
            const isActive = activeStep === step.id;
            const isCompleted = step.isDone;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => scrollToAnchor(step.anchor, step.id)}
                className={`flex items-center gap-2 text-left shrink-0 transition-all cursor-pointer group ${
                  isCompleted || isActive ? "opacity-100" : "opacity-75 hover:opacity-100"
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                    step.isDone
                      ? "bg-[#FFD400] text-black border-0 shadow-xs ring-0"
                      : isActive
                      ? "border border-neutral-900 bg-[#C62828] text-white ring-2 ring-neutral-400"
                      : "border border-neutral-300 text-neutral-600 bg-neutral-100"
                  }`}
                  style={step.isDone ? { backgroundColor: "#FFD400", border: "none", outline: "none" } : undefined}
                >
                  {step.isDone ? <Check size={14} strokeWidth={3} className="text-black" /> : step.id}
                </div>

                <div className="flex flex-col">
                  <span className="text-xs font-bold text-neutral-900 group-hover:text-black">
                    {step.name}
                  </span>
                  <span className="text-[10px] text-neutral-500 font-medium">
                    {step.isDone ? "Completed" : isActive ? "Current" : `Step ${step.id}`}
                  </span>
                </div>

                {idx < stepStatus.length - 1 && (
                  <div className="hidden xl:block w-3 h-px bg-neutral-200 ml-1" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ============================================================ */}
      {/* 9-STEP ENTERPRISE FORM WORKSPACE                             */}
      {/* ============================================================ */}
      {isLoading ? (
        <div className="bg-white border border-neutral-300 rounded-2xl p-12 text-center text-neutral-900 shadow-xs flex flex-col items-center justify-center space-y-4 min-h-[360px]">
          <RefreshCw size={36} className="animate-spin text-neutral-400" />
          <h3 className="text-lg font-bold">Loading Product Details...</h3>
          <p className="text-sm text-neutral-600 max-w-md">
            Retrieving complete product specifications, pricing, and high-resolution clinical photographs.
          </p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSaveProduct();
          }}
          className="space-y-6"
        >
        {/* Hidden replacement file input */}
        <input
          type="file"
          ref={replaceFileInputRef}
          className="hidden"
          onChange={handleReplaceFile}
        />

        {/* Hidden main file input */}
        <input
          type="file"
          ref={fileInputRef}
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              handleStep1PhotosSelected(Array.from(e.target.files));
              e.target.value = "";
            }
          }}
        />

        {/* ============================================================ */}
        {/* STEP 1: PRODUCT IMAGES (FULL WIDTH — ADRIZO LAYOUT)          */}
        {/* ============================================================ */}
        <div
          id="card-step-1"
          onClick={() => setSelectedCard("step-1")}
          onFocusCapture={() => setSelectedCard("step-1")}
          className={`rounded-2xl p-6 transition-all duration-200 border ${getCardStyle("step-1")}`}
        >
          {/* Step 1 Header */}
          <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between gap-2 mb-5 shadow-xs">
            <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
              STEP 1 — PRODUCT IMAGES
            </span>
            <div className="flex items-center gap-2">
              {deletingImageCount > 0 ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-white/90 text-[#C62828] border border-[#C62828]/30 shadow-2xs"
                >
                  <RefreshCw size={11} className="animate-spin" />
                  <span>Removing ({deletingImageCount})...</span>
                </span>
              ) : imageDeleteNotice ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-300"
                >
                  <CheckCircle2 size={11} />
                  <span>{imageDeleteNotice}</span>
                </span>
              ) : null}
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-black/10 border border-black/20 text-black">
                {imageSlots.length} of 5 Photos
              </span>
            </div>
          </div>

          {/* Upload Error Banner */}
          {uploadError && (
            <div
              role="alert"
              className="mb-4 p-3 rounded-xl bg-[#FFFFFF] border-2 border-[#D32F2F] text-xs text-[#D32F2F] flex items-center justify-between gap-2 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0 text-[#D32F2F]" />
                <span className="font-semibold text-[#D32F2F]">{uploadError}</span>
              </div>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                className="font-bold underline cursor-pointer text-xs text-[#D32F2F] hover:opacity-80 shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="flex flex-col lg:flex-row gap-4 items-stretch">
            {/* Left side — Upload Product Images (light yellow background, yellow outline, black text) */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`h-44 sm:h-48 lg:w-72 shrink-0 border-2 border-dashed rounded-xl p-4 flex flex-col items-center justify-center text-center cursor-pointer transition-all ${
                isDragging
                  ? "border-[#FFD400] bg-[#FEF08A]/40"
                  : imageSlots.length >= 5
                  ? "border-neutral-300 bg-neutral-100 opacity-60 cursor-not-allowed"
                  : "border-[#FFD400] hover:border-yellow-500 bg-[#FFFBEB] hover:bg-[#FEF9C3]"
              }`}
            >
              <div className="w-10 h-10 rounded-full bg-white border border-[#FFD400] mx-auto flex items-center justify-center text-black mb-2 shadow-xs">
                <Upload size={20} className="text-black" />
              </div>
              <h4 className="text-xs sm:text-sm font-bold text-black">Upload Product Images</h4>
              <p className="text-[11px] text-neutral-800 mt-0.5">Upload multiple product images at once</p>
              <p className="text-[10px] text-neutral-700 font-mono mt-1">
                Up to 15MB each (Max 5 photos)
              </p>
              <p className="text-[10px] text-[#2D5A4A] font-semibold mt-0.5">
                Required: {REQUIRED_PRODUCT_IMAGE_WIDTH} × {REQUIRED_PRODUCT_IMAGE_HEIGHT} px (2:3)
              </p>
            </div>

            {/* Right side — Uploaded photographs horizontally */}
            <div className="flex-1 min-w-0 flex items-center gap-3 overflow-x-auto pb-1 scrollbar-thin">
              {imageSlots.length === 0 ? (
                <div className="h-44 sm:h-48 w-full rounded-xl border border-dashed border-neutral-300 bg-neutral-50 flex flex-col items-center justify-center text-neutral-600 text-xs px-4 text-center">
                  <ImageIcon size={26} className="mb-1 text-neutral-400" />
                  <span>No photographs uploaded yet. Click or drop images on the left tile.</span>
                </div>
              ) : (
                imageSlots.map((slot, idx) => {
                  const isPrimary = idx === primaryImageIndex;
                  const isFailed = slot.status === "failed";
                  const isUploading = slot.status === "uploading";

                  return (
                    <div
                      key={slot.id || idx}
                      className={`h-44 sm:h-48 w-36 sm:w-40 rounded-xl bg-white p-2 flex flex-col justify-between shrink-0 relative group transition-colors ${
                        isFailed
                          ? "border-2 border-[#D32F2F] shadow-xs"
                          : "border border-neutral-200"
                      }`}
                    >
                      {/* Top Bar: Order number, primary / failed badge, delete control */}
                      <div className="flex items-center justify-between gap-1">
                        <span className="w-5 h-5 rounded bg-neutral-100 border border-neutral-300 text-neutral-900 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>

                        {isFailed ? (
                          <span className="bg-[#D32F2F] text-white text-[8px] font-black px-1.5 py-0.5 rounded border border-white shadow-xs tracking-wider">
                            FAILED
                          </span>
                        ) : isPrimary ? (
                          <span className="bg-[#C62828] text-white text-[8px] font-black px-1.5 py-0.5 rounded border border-white shadow-xs tracking-wider">
                            PRIMARY
                          </span>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => removeImage(idx)}
                          disabled={isUploading}
                          className="w-5 h-5 rounded-full bg-neutral-100 hover:bg-[#C62828] text-neutral-700 hover:text-white border border-neutral-300 flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                          title="Remove image"
                        >
                          <X size={11} strokeWidth={2.5} />
                        </button>
                      </div>

                      {/* Thumbnail frame */}
                      <div
                        onClick={(e) => !isFailed && handleThumbnailClick(e, idx)}
                        onDoubleClick={(e) => !isFailed && handleThumbnailDoubleClick(e, slot, idx)}
                        className="flex-1 w-full my-1 rounded-lg bg-neutral-50 overflow-hidden flex items-center justify-center relative border border-neutral-200 hover:border-neutral-400 transition-colors"
                        title={isFailed ? slot.errorMessage || "Upload failed. Click Retry below." : "Click to set main • Double-click to enlarge preview"}
                      >
                        {slot.hasLoadError ? (
                          <ImageOff size={18} className="text-neutral-400" />
                        ) : (
                          <img
                            src={slot.previewUrl || slot.url}
                            alt={`Device view ${idx + 1}`}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain select-none"
                            onError={() => handleSlotLoadError(slot.id)}
                          />
                        )}

                        {isUploading && (
                          <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
                            <RefreshCw size={14} className="animate-spin text-neutral-800" />
                          </div>
                        )}

                        {isFailed && (
                          <div className="absolute inset-0 bg-white/90 p-2 flex flex-col items-center justify-center text-center gap-1 z-10">
                            <AlertCircle size={18} className="text-[#D32F2F] shrink-0" />
                            <span className="text-[10px] text-neutral-900 font-medium line-clamp-2 px-1">
                              {slot.errorMessage || "Upload failed"}
                            </span>
                            {slot.file && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRetryUpload(slot.id);
                                }}
                                className="mt-1 px-2 py-0.5 bg-white hover:bg-neutral-100 text-[#D32F2F] border border-[#D32F2F] rounded text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                              >
                                <RotateCcw size={10} />
                                Retry
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Bottom Controls: arrows & retry/primary action */}
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-neutral-200">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => moveImage(idx, "left")}
                            disabled={idx === 0 || isUploading}
                            className="p-1 text-neutral-600 hover:text-black disabled:opacity-20 cursor-pointer"
                            title="Move left"
                          >
                            <MoveLeft size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveImage(idx, "right")}
                            disabled={idx === imageSlots.length - 1 || isUploading}
                            className="p-1 text-neutral-600 hover:text-black disabled:opacity-20 cursor-pointer"
                            title="Move right"
                          >
                            <MoveRight size={11} />
                          </button>
                        </div>

                        {isFailed && slot.file ? (
                          <button
                            type="button"
                            onClick={() => handleRetryUpload(slot.id)}
                            className="text-[9px] font-bold text-[#D32F2F] hover:text-[#B71C1C] underline cursor-pointer inline-flex items-center gap-1"
                          >
                            <RotateCcw size={10} />
                            Retry
                          </button>
                        ) : !isPrimary ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPrimaryImageIndex(idx);
                              setHasUnsavedChanges(true);
                            }}
                            className="text-[9px] font-bold text-neutral-700 hover:text-black underline cursor-pointer"
                          >
                            Set Main
                          </button>
                        ) : (
                          <span className="text-[9px] font-bold text-emerald-700">Main Photo</span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {/* Add More Tile (same outer height: h-44 sm:h-48, w-36 sm:w-40) */}
              {imageSlots.length > 0 && imageSlots.length < 5 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-44 sm:h-48 w-36 sm:w-40 rounded-xl border-2 border-dashed border-[#FFD400] hover:border-yellow-500 bg-[#FFFBEB] hover:bg-[#FEF9C3] flex flex-col items-center justify-center text-black transition-all cursor-pointer shrink-0"
                >
                  <Plus size={22} className="mb-1 text-black" />
                  <span className="text-xs font-bold text-black">Add More</span>
                  <span className="text-[9px] text-neutral-700 font-mono mt-0.5">{5 - imageSlots.length} left</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ============================================================ */}
        {/* COMPACT RED BUTTON: RUN AI ANALYSIS (DIRECTLY BELOW STEP 1)  */}
        {/* ============================================================ */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => triggerAiIdentification()}
            disabled={isAiIdentifying || imageSlots.length === 0}
            className="px-5 py-2.5 bg-[#C62828] hover:bg-[#B71C1C] disabled:opacity-50 text-white border border-black rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer inline-flex items-center gap-2"
          >
            {isAiIdentifying ? <RefreshCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>{isAiIdentifying ? "Analyzing Photographs..." : "Run AI Analysis"}</span>
          </button>

          {aiIdentifyError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FFFFFF] border-2 border-[#D32F2F] text-xs text-[#D32F2F] flex items-center justify-between gap-2 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0 text-[#D32F2F]" />
                <span className="font-semibold text-[#D32F2F]">{aiIdentifyError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAiIdentifyError(null)}
                className="font-bold underline cursor-pointer text-xs text-[#D32F2F] hover:opacity-80 shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* RESPONSIVE TWO-COLUMN GRID: STEPS 2 TO 9                     */}
        {/* ============================================================ */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">

          {/* ========================================================== */}
          {/* STEP 2: PRODUCT CLASSIFICATION (ROW 1 - LEFT)              */}
          {/* ========================================================== */}
          <div
            id="card-step-2"
            onClick={() => setSelectedCard("step-2")}
            onFocusCapture={() => setSelectedCard("step-2")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-2")}`}
          >
            <div>
              {/* Step 2 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs relative">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 2 — PRODUCT CLASSIFICATION
                </span>

                <div className="relative" ref={addMenuRef}>
                  <button
                    type="button"
                    id="btn-add-classification-menu"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsAddMenuOpen((prev) => !prev);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/90 hover:bg-white border border-neutral-900/20 text-black text-xs font-bold transition-all shadow-xs cursor-pointer"
                  >
                    <Plus size={13} className="stroke-[2.5] text-black" />
                    <span>Add</span>
                  </button>

                  {/* Classification Options Dropdown */}
                  {isAddMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-1.5 w-60 bg-white border border-neutral-300 rounded-xl shadow-2xl py-1.5 z-40 text-neutral-900"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        id="btn-choice-add-primary"
                        onClick={() => {
                          setIsAddMenuOpen(false);
                          setAddModalType("primary");
                          setAddModalError(null);
                          setNewPrimaryName("");
                          setNewPrimaryCode("");
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2.5 cursor-pointer"
                      >
                        <span className="w-4 h-4 rounded-full bg-[#FFD400] text-black flex items-center justify-center font-black text-[10px] shrink-0">+</span>
                        <span>Add Primary Category</span>
                      </button>
                      <button
                        type="button"
                        id="btn-choice-add-subcategory"
                        onClick={() => {
                          setIsAddMenuOpen(false);
                          setAddModalType("subcategory");
                          setAddModalError(null);
                          setNewSubParentCat(category || allCategories[0]?.slug || "ot-lights");
                          setNewSubName("");
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2.5 cursor-pointer border-t border-neutral-200"
                      >
                        <span className="w-4 h-4 rounded-full bg-[#FFD400] text-black flex items-center justify-center font-black text-[10px] shrink-0">+</span>
                        <span>Add Subcategory</span>
                      </button>
                      <button
                        type="button"
                        id="btn-choice-add-equipment-type"
                        onClick={() => {
                          setIsAddMenuOpen(false);
                          setAddModalType("equipment-type");
                          setAddModalError(null);
                          const activeParent = category || allCategories[0]?.slug || "ot-lights";
                          setNewEqParentCat(activeParent);
                          const parentSubcats = catalogueHierarchy[activeParent]?.subcategories || [];
                          const matchingSub = parentSubcats.find((s: any) => s.id === subcategory);
                          setNewEqSubcat(matchingSub ? matchingSub.id : (parentSubcats[0]?.id || ""));
                          setNewEqName("");
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2.5 cursor-pointer border-t border-neutral-200"
                      >
                        <span className="w-4 h-4 rounded-full bg-[#FFD400] text-black flex items-center justify-center font-black text-[10px] shrink-0">+</span>
                        <span>Add Verified Equipment Type</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4 mt-4">
                {/* Primary Category */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    Primary Category <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    value={category}
                    onChange={(e) => {
                      const newCat = e.target.value;
                      setCategory(newCat);
                      setSubcategory("");
                      setEquipmentType("");
                      markFieldEdited("category");
                      if (!manuallyEditedFields.has("sku")) {
                        fetchNewSku(newCat, "", productName, false);
                      }
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none cursor-pointer"
                  >
                    {(!category || !allCategories.some((c) => c.slug === category || c.id === category)) && (
                      <option value="">— Unassigned (Select Category) —</option>
                    )}
                    {allCategories.map((c) => {
                      const isInactive = c.status === "INACTIVE" || c.active === false;
                      return (
                        <option key={c.id} value={c.slug}>
                          {c.name} {isInactive ? "(Inactive Storefront)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Subcategory */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    Subcategory <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    value={subcategory}
                    disabled={!category || availableSubcategories.length === 0}
                    onChange={(e) => {
                      const newSub = e.target.value;
                      setSubcategory(newSub);
                      setEquipmentType("");
                      markFieldEdited("subcategory");
                      if (!manuallyEditedFields.has("sku")) {
                        fetchNewSku(category, newSub, productName, false);
                      }
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none disabled:opacity-50 disabled:bg-neutral-200 cursor-pointer"
                  >
                    <option value="">— Select Subcategory —</option>
                    {availableSubcategories.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Verified Equipment Type */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    Verified Equipment Type <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    value={equipmentType}
                    disabled={availableEquipmentTypes.length === 0}
                    onChange={(e) => {
                      const newEq = e.target.value;
                      setEquipmentType(newEq);
                      markFieldEdited("equipmentType");
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none disabled:opacity-50 disabled:bg-neutral-200 cursor-pointer"
                  >
                    <option value="">— Select Equipment Type —</option>
                    {availableEquipmentTypes.map((eq: any) => (
                      <option key={eq.id} value={eq.name}>
                        {eq.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-neutral-600 mt-1.5">
                    Filtered based on verified DR.MEDEX catalogue taxonomy.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 3: PRODUCT IDENTITY (ROW 1 - RIGHT — EXACTLY 3 FIELDS)*/}
          {/* ========================================================== */}
          <div
            id="card-step-3"
            onClick={() => setSelectedCard("step-3")}
            onFocusCapture={() => setSelectedCard("step-3")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-3")}`}
          >
            <div>
              {/* Step 3 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 3 — PRODUCT IDENTITY
                </span>

                <button
                  type="button"
                  onClick={handleRegenerateName}
                  disabled={isGeneratingIdentity}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-white/90 hover:bg-white text-black rounded-lg text-xs font-bold transition-colors border border-neutral-900/20 cursor-pointer disabled:opacity-50"
                >
                  {isGeneratingIdentity ? <RefreshCw size={11} className="animate-spin text-black" /> : <Sparkles size={11} className="text-black" />}
                  <span className="text-black">Regenerate Name</span>
                </button>
              </div>

              <div className="space-y-4 mt-4">
                {/* 1. Product Name */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    1. Product Name <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <input
                    type="text"
                    value={productName}
                    onChange={(e) => {
                      setProductName(e.target.value);
                      markFieldEdited("productName");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. DR.MEDEX Ceiling-Mounted Double Dome LED OT Light – DL80"
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                {/* 2. Manufacturer Model */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    2. Manufacturer Model
                  </label>
                  <input
                    type="text"
                    value={manufacturerModel}
                    onChange={(e) => {
                      setManufacturerModel(e.target.value);
                      markFieldEdited("manufacturerModel");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. DL-80 or Std Unit"
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                {/* 3. SKU */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1 flex items-center justify-between">
                    <span>3. SKU <span className="text-[#C62828] font-bold">*</span></span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => fetchNewSku(category, subcategory, productName, true)}
                        title="Regenerate unique SKU based on current classification & product name"
                        className="text-[10px] text-neutral-600 hover:text-black flex items-center gap-1 cursor-pointer underline transition-colors"
                      >
                        <RefreshCw size={10} />
                        <span>Regenerate</span>
                      </button>
                      {sku && (
                        <button
                          type="button"
                          onClick={handleCopySku}
                          className="text-[10px] text-neutral-600 hover:text-black flex items-center gap-1 cursor-pointer underline transition-colors"
                        >
                          {copiedSku ? <Check size={10} className="text-emerald-700" /> : <Copy size={10} />}
                          <span>{copiedSku ? "Copied" : "Copy"}</span>
                        </button>
                      )}
                    </div>
                  </label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setSku(val);
                      validateSku(val);
                      markFieldEdited("sku");
                      setHasUnsavedChanges(true);
                    }}
                    className={`w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border rounded-xl text-xs font-mono font-bold focus:bg-[#FEFCE8] focus:outline-none ${
                      skuError ? "border-[#C62828] ring-1 ring-[#C62828]" : "border-neutral-300 focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400]"
                    }`}
                  />
                  {skuError && <p className="text-[10px] text-white font-bold bg-[#C62828] px-2 py-0.5 rounded mt-1">{skuError}</p>}
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 4: PRODUCT DESCRIPTION (ROW 2 - LEFT)                 */}
          {/* ========================================================== */}
          <div
            id="card-step-4"
            onClick={() => setSelectedCard("step-4")}
            onFocusCapture={() => setSelectedCard("step-4")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-4")}`}
          >
            <div>
              {/* Step 4 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 4 — PRODUCT DESCRIPTION
                </span>
                <button
                  type="button"
                  onClick={handleRegenerateDescription}
                  disabled={isRegeneratingDescription}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-white/90 hover:bg-white text-black rounded-lg text-xs font-bold transition-colors border border-neutral-900/20 cursor-pointer disabled:opacity-50"
                >
                  {isRegeneratingDescription ? <RefreshCw size={11} className="animate-spin text-black" /> : <Sparkles size={11} className="text-black" />}
                  <span className="text-black">Regenerate Description</span>
                </button>
              </div>

              <div className="space-y-2 mt-4">
                <label className="block text-xs font-bold text-neutral-900 mb-1">
                  Clinical & Operational Overview <span className="text-[#C62828] font-bold">*</span>
                </label>
                <textarea
                  rows={12}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setFullDescription(e.target.value);
                    markFieldEdited("description");
                    setHasUnsavedChanges(true);
                  }}
                  placeholder="Enter product description explaining purpose, design, intended surgical workflow, and clinical advantages..."
                  className="w-full min-h-[220px] resize-y px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none leading-relaxed"
                />
                <div className="flex items-center justify-between text-[11px] text-neutral-600 font-mono">
                  <span>Main description only. Specs and package lists are managed in their own cards.</span>
                  <span>{description.length} chars • {description.trim().split(/\s+/).filter(Boolean).length} words</span>
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 5: TECHNICAL SPECIFICATIONS (ROW 2 - RIGHT)           */}
          {/* ========================================================== */}
          <div
            id="card-step-5"
            onClick={() => setSelectedCard("step-5")}
            onFocusCapture={() => setSelectedCard("step-5")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-5")}`}
          >
            <div>
              {/* Step 5 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 5 — TECHNICAL SPECIFICATIONS
                </span>
                <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-black/10 border border-black/20 text-black">
                  4 Core Fields
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-neutral-800 flex items-center gap-2 mt-4 text-xs">
                <ShieldCheck size={14} className="shrink-0 text-[#EAB308]" />
                <span>
                  Unverified parameters remain blank or &quot;Needs verification&quot;.
                </span>
              </div>

              <div className="space-y-3 mt-3">
                {/* 1. Power Supply */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    1. Power Supply
                  </label>
                  <input
                    type="text"
                    value={powerSupply}
                    onChange={(e) => {
                      setPowerSupply(e.target.value);
                      markFieldEdited("powerSupply");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. 220–240 V AC, 50/60 Hz, 80 VA (or leave blank)"
                    className="w-full px-3.5 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                {/* 2. Quality Standards */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    2. Quality Standards
                  </label>
                  <input
                    type="text"
                    value={qualityStandards}
                    onChange={(e) => {
                      setQualityStandards(e.target.value);
                      markFieldEdited("qualityStandards");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. ISO 13485:2016 Certified Facility (or leave blank)"
                    className="w-full px-3.5 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                {/* 3. Regulatory Status */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    3. Regulatory Status
                  </label>
                  <input
                    type="text"
                    value={regulatoryStatus}
                    onChange={(e) => {
                      setRegulatoryStatus(e.target.value);
                      markFieldEdited("regulatoryStatus");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. CE Marking (EU MDR 2017/745) / CDSCO (or leave blank)"
                    className="w-full px-3.5 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                {/* 4. Warranty */}
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    4. Warranty
                  </label>
                  <input
                    type="text"
                    value={warranty}
                    onChange={(e) => {
                      setWarranty(e.target.value);
                      markFieldEdited("warranty");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. 2-Year Comprehensive Clinical Warranty"
                    className="w-full px-3.5 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 6: CLINICAL INDICATIONS (ROW 3 - LEFT)                */}
          {/* ========================================================== */}
          <div
            id="card-step-6"
            onClick={() => setSelectedCard("step-6")}
            onFocusCapture={() => setSelectedCard("step-6")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-6")}`}
          >
            <div>
              {/* Step 6 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 6 — CLINICAL INDICATIONS & SPECIALTY PROCEDURES
                </span>
                <button
                  type="button"
                  onClick={handleRegenerateIndications}
                  disabled={isRegeneratingIndications}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-white/90 hover:bg-white text-black rounded-lg text-xs font-bold transition-colors border border-neutral-900/20 cursor-pointer disabled:opacity-50"
                >
                  {isRegeneratingIndications ? <RefreshCw size={11} className="animate-spin text-black" /> : <Sparkles size={11} className="text-black" />}
                  <span className="text-black">Regenerate</span>
                </button>
              </div>

              <p className="text-xs text-neutral-600 mt-2 mb-3">
                Intended clinical departments, surgical workflows, and validated procedures.
              </p>

              <div className="flex gap-2 mt-3">
                <input
                  type="text"
                  value={newIndicationText}
                  onChange={(e) => setNewIndicationText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newIndicationText.trim()) {
                        setClinicalIndications([...clinicalIndications, newIndicationText.trim()]);
                        setNewIndicationText("");
                        markFieldEdited("clinicalIndications");
                        setHasUnsavedChanges(true);
                      }
                    }
                  }}
                  placeholder="Add clinical indication..."
                  className="flex-1 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newIndicationText.trim()) {
                      setClinicalIndications([...clinicalIndications, newIndicationText.trim()]);
                      setNewIndicationText("");
                      markFieldEdited("clinicalIndications");
                      setHasUnsavedChanges(true);
                    }
                  }}
                  className="px-4 py-2.5 bg-white hover:bg-yellow-50 text-black rounded-xl text-xs font-bold border border-neutral-300 hover:border-[#FFD400] cursor-pointer transition-colors"
                >
                  Add
                </button>
              </div>

              {dynamicClinicalApps.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {dynamicClinicalApps
                    .filter((app) => !clinicalIndications.some((c) => c.toLowerCase() === app.name.toLowerCase()))
                    .slice(0, 12)
                    .map((app) => (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => {
                          setClinicalIndications([...clinicalIndications, app.name]);
                          markFieldEdited("clinicalIndications");
                          setHasUnsavedChanges(true);
                        }}
                        className="px-2 py-1 rounded-lg bg-[#F3F8EE] hover:bg-[#E7F1DD] text-[#2D5A4A] border border-[#7AA05A]/40 text-[11px] font-semibold cursor-pointer transition-colors"
                      >
                        + {app.name}
                      </button>
                    ))}
                </div>
              )}

              <div className="space-y-1.5 max-h-48 overflow-y-auto mt-3">
                {clinicalIndications.length === 0 ? (
                  <div className="p-3 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-dashed border-neutral-200">
                    No clinical indications specified yet. Use AI Analysis or add above.
                  </div>
                ) : (
                  clinicalIndications.map((ind, i) => (
                    <div key={i} className="flex items-center justify-between text-xs bg-white text-neutral-900 p-2.5 rounded-xl border border-neutral-200 shadow-2xs">
                      <span className="flex-1 pr-2 font-medium">• {ind}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setClinicalIndications(clinicalIndications.filter((_, idx) => idx !== i));
                          markFieldEdited("clinicalIndications");
                          setHasUnsavedChanges(true);
                        }}
                        className="text-neutral-400 hover:text-[#C62828] cursor-pointer transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 7: KEY FACTORS & HIGHLIGHTS (ROW 3 - RIGHT)           */}
          {/* ========================================================== */}
          <div
            id="card-step-7"
            onClick={() => setSelectedCard("step-7")}
            onFocusCapture={() => setSelectedCard("step-7")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-7")}`}
          >
            <div>
              {/* Step 7 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 7 — KEY FACTORS & ENGINEERING HIGHLIGHTS
                </span>
                <button
                  type="button"
                  onClick={handleRegenerateHighlights}
                  disabled={isRegeneratingHighlights}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-white/90 hover:bg-white text-black rounded-lg text-xs font-bold transition-colors border border-neutral-900/20 cursor-pointer disabled:opacity-50"
                >
                  {isRegeneratingHighlights ? <RefreshCw size={11} className="animate-spin text-black" /> : <Sparkles size={11} className="text-black" />}
                  <span className="text-black">Regenerate</span>
                </button>
              </div>

              <p className="text-xs text-neutral-600 mt-2 mb-3">
                Concise engineering, performance, mechanical design, and safety highlights.
              </p>

              <div className="flex gap-2 mt-3">
                <input
                  type="text"
                  value={newHighlightText}
                  onChange={(e) => setNewHighlightText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newHighlightText.trim()) {
                        setEngineeringHighlights([...engineeringHighlights, newHighlightText.trim()]);
                        setNewHighlightText("");
                        markFieldEdited("engineeringHighlights");
                        setHasUnsavedChanges(true);
                      }
                    }
                  }}
                  placeholder="Add engineering highlight..."
                  className="flex-1 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newHighlightText.trim()) {
                      setEngineeringHighlights([...engineeringHighlights, newHighlightText.trim()]);
                      setNewHighlightText("");
                      markFieldEdited("engineeringHighlights");
                      setHasUnsavedChanges(true);
                    }
                  }}
                  className="px-4 py-2.5 bg-white hover:bg-yellow-50 text-black rounded-xl text-xs font-bold border border-neutral-300 hover:border-[#FFD400] cursor-pointer transition-colors"
                >
                  Add
                </button>
              </div>

              <div className="space-y-1.5 max-h-48 overflow-y-auto mt-3">
                {engineeringHighlights.length === 0 ? (
                  <div className="p-3 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-dashed border-neutral-200">
                    No engineering highlights added yet. Use AI Analysis or add above.
                  </div>
                ) : (
                  engineeringHighlights.map((hl, i) => (
                    <div key={i} className="flex items-center justify-between text-xs bg-white text-neutral-900 p-2.5 rounded-xl border border-neutral-200 shadow-2xs">
                      <span className="flex-1 pr-2 font-medium">• {hl}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEngineeringHighlights(engineeringHighlights.filter((_, idx) => idx !== i));
                          markFieldEdited("engineeringHighlights");
                          setHasUnsavedChanges(true);
                        }}
                        className="text-neutral-400 hover:text-[#C62828] cursor-pointer transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 8: STANDARD PACKAGE CONTENTS (ROW 4 - LEFT)           */}
          {/* ========================================================== */}
          <div
            id="card-step-8"
            onClick={() => setSelectedCard("step-8")}
            onFocusCapture={() => setSelectedCard("step-8")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-8")}`}
          >
            <div>
              {/* Step 8 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 8 — STANDARD INCLUDED PACKAGE CONTENTS
                </span>
                <button
                  type="button"
                  onClick={handleRegeneratePackage}
                  disabled={isRegeneratingPackage}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-white/90 hover:bg-white text-black rounded-lg text-xs font-bold transition-colors border border-neutral-900/20 cursor-pointer disabled:opacity-50"
                >
                  {isRegeneratingPackage ? <RefreshCw size={11} className="animate-spin text-black" /> : <Sparkles size={11} className="text-black" />}
                  <span className="text-black">Regenerate</span>
                </button>
              </div>

              <p className="text-xs text-neutral-600 mt-2 mb-3">
                Verified components, cables, modules, and standard hardware included in shipment.
              </p>

              <div className="grid grid-cols-12 gap-2 mt-3">
                <input
                  type="text"
                  value={newPackageItemName}
                  onChange={(e) => setNewPackageItemName(e.target.value)}
                  placeholder="Component name..."
                  className="col-span-7 px-3 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                />
                <select
                  value={newPackageItemType}
                  onChange={(e) => setNewPackageItemType(e.target.value as any)}
                  className="col-span-3 px-2 py-2 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none cursor-pointer"
                >
                  <option value="standard">Standard</option>
                  <option value="optional">Optional</option>
                  <option value="confirmation">To Confirm</option>
                </select>
                <button
                  type="button"
                  onClick={addPackageItem}
                  className="col-span-2 bg-white hover:bg-yellow-50 text-black rounded-xl text-xs font-bold flex items-center justify-center border border-neutral-300 hover:border-[#FFD400] cursor-pointer transition-colors"
                >
                  Add
                </button>
              </div>

              <div className="space-y-1.5 max-h-56 overflow-y-auto mt-3">
                {packageItems.length === 0 ? (
                  <div className="p-3 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-dashed border-neutral-200">
                    No package components added yet.
                  </div>
                ) : (
                  packageItems.map((item, i) => (
                    <div key={item.id || i} className="flex items-center justify-between text-xs bg-white text-neutral-900 p-2.5 rounded-xl border border-neutral-200 shadow-2xs">
                      <div className="flex items-center gap-2 flex-1 pr-2 truncate">
                        <span
                          className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                            item.type === "standard"
                              ? "bg-emerald-100 text-[#16803D]"
                              : item.type === "optional"
                              ? "bg-blue-100 text-blue-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {item.type}
                        </span>
                        <span className="font-medium text-neutral-800 truncate">{item.name}</span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => movePackageItem(i, "up")}
                          disabled={i === 0}
                          title="Move up"
                          className="p-1 text-neutral-400 hover:text-black disabled:opacity-20 cursor-pointer"
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePackageItem(i, "down")}
                          disabled={i === packageItems.length - 1}
                          title="Move down"
                          className="p-1 text-neutral-400 hover:text-black disabled:opacity-20 cursor-pointer"
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removePackageItem(i)}
                          title="Remove component"
                          className="p-1 text-neutral-400 hover:text-[#C62828] cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* STEP 9: PRICING (ROW 4 - RIGHT)                             */}
          {/* ========================================================== */}
          <div
            id="card-step-9"
            onClick={() => setSelectedCard("step-9")}
            onFocusCapture={() => setSelectedCard("step-9")}
            className={`rounded-2xl p-6 space-y-4 transition-all duration-200 border flex flex-col justify-between ${getCardStyle("step-9")}`}
          >
            <div>
              {/* Step 9 Header */}
              <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
                <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                  STEP 9 — PRICING
                </span>
                <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-black/10 border border-black/20 text-black">
                  Base: ₹ INR
                </span>
              </div>

              <div className="space-y-4 mt-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-neutral-900 mb-1">
                      Original MRP (₹ INR) <span className="text-[#C62828] font-bold">*</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={originalPrice || ""}
                      onChange={(e) => {
                        setOriginalPrice(parseFloat(e.target.value) || 0);
                        markFieldEdited("originalPrice");
                        setHasUnsavedChanges(true);
                      }}
                      placeholder="e.g. 175000"
                      className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-mono font-bold focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-neutral-900 mb-1">
                      Selling Price (₹ INR) <span className="text-[#C62828] font-bold">*</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={basePrice || ""}
                      onChange={(e) => {
                        setBasePrice(parseFloat(e.target.value) || 0);
                        markFieldEdited("basePrice");
                        setHasUnsavedChanges(true);
                      }}
                      placeholder="e.g. 150000"
                      className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-mono font-bold focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Automatic Calculated Discount & Savings Card */}
                <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex flex-col justify-center space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-neutral-600 uppercase font-mono tracking-wider">
                      Calculated Discount
                    </span>
                    {discountPercentage > 0 ? (
                      <span className="text-sm font-black text-[#C62828] bg-white px-2.5 py-0.5 rounded-md border border-neutral-200 shadow-xs">
                        {discountFormatted}% OFF
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-neutral-500">No discount applied</span>
                    )}
                  </div>
                  {calculatedSavings > 0 ? (
                    <div className="text-xs font-bold text-neutral-900 pt-1">
                      You Save: ₹{calculatedSavings.toLocaleString("en-IN")}
                    </div>
                  ) : null}
                </div>

                {/* Live International FX Currency Preview */}
                <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-neutral-900 flex items-center gap-1.5">
                      <Globe size={13} className="text-[#EAB308]" />
                      <span>International Pricing</span>
                    </span>
                    <span className="text-[10px] text-neutral-500 font-mono">
                      {rateTimestamp ? new Date(rateTimestamp).toLocaleTimeString() : "Live FX"}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="p-2 bg-white rounded-lg border border-neutral-200">
                      <span className="text-[10px] text-neutral-500 block font-mono font-bold">USD</span>
                      <span className="text-xs font-bold text-neutral-900">
                        ${(basePrice * (exchangeRates.USD || 0.010379)).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-neutral-200">
                      <span className="text-[10px] text-neutral-500 block font-mono font-bold">EUR</span>
                      <span className="text-xs font-bold text-neutral-900">
                        €{(basePrice * (exchangeRates.EUR || 0.009228)).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-neutral-200">
                      <span className="text-[10px] text-neutral-500 block font-mono font-bold">GBP</span>
                      <span className="text-xs font-bold text-neutral-900">
                        £{(basePrice * (exchangeRates.GBP || 0.007854)).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-neutral-200">
                      <span className="text-[10px] text-neutral-500 block font-mono font-bold">AED</span>
                      <span className="text-xs font-bold text-neutral-900">
                        {(basePrice * (exchangeRates.AED || 0.038116)).toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Stock Quantity & Status Toggle (Strictly only these 2 fields) */}
                <div className="grid grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-bold text-neutral-900 mb-1">
                      1. Stock Quantity
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={stock}
                      onChange={(e) => {
                        const val = Math.max(0, parseInt(e.target.value) || 0);
                        setStock(val);
                        if (val === 0) {
                          setStockStatus("OUT_OF_STOCK");
                        } else if (stockStatus === "OUT_OF_STOCK") {
                          setStockStatus("IN_STOCK");
                        }
                        markFieldEdited("stock");
                        markFieldEdited("stockStatus");
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-mono font-bold focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-neutral-900 mb-1">
                      2. In-Stock Status
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const isCurrentlyInStock = stockStatus !== "OUT_OF_STOCK";
                        if (isCurrentlyInStock) {
                          setStockStatus("OUT_OF_STOCK");
                          setStock(0);
                        } else {
                          setStockStatus("IN_STOCK");
                          if (stock <= 0) setStock(1);
                        }
                        markFieldEdited("stockStatus");
                        markFieldEdited("stock");
                        setHasUnsavedChanges(true);
                      }}
                      className={`w-full py-2.5 px-3.5 rounded-xl border border-neutral-300 text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                        stockStatus !== "OUT_OF_STOCK"
                          ? "bg-white text-neutral-900 hover:bg-neutral-50"
                          : "bg-neutral-100 text-neutral-600"
                      }`}
                    >
                      <span>{stockStatus !== "OUT_OF_STOCK" ? "In Stock (Available)" : "Out of Stock"}</span>
                      <span
                        className={`w-3.5 h-3.5 rounded-full ${
                          stockStatus !== "OUT_OF_STOCK" ? "bg-[#16803D]" : "bg-[#C62828]"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================== */}
          {/* SETTINGS & METADATA — FINAL SECTION (FULL WIDTH)           */}
          {/* ========================================================== */}
          <div
            id="card-settings"
            onClick={() => setSelectedCard("settings")}
            onFocusCapture={() => setSelectedCard("settings")}
            className={`col-span-1 lg:col-span-2 rounded-2xl p-6 space-y-4 transition-all duration-200 border ${getCardStyle("settings")}`}
          >
            {/* Settings Header */}
            <div className="bg-[#FFD400] border border-neutral-900/10 rounded-xl px-4 py-2.5 text-black flex items-center justify-between mb-4 shadow-xs">
              <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-black">
                SETTINGS & METADATA
              </span>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-black/10 border border-black/20 text-black">
                Storefront Visibility
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-bold text-neutral-900 mb-1">
                  Publication Status
                </label>
                <select
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as any);
                    markFieldEdited("status");
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-bold focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none cursor-pointer"
                >
                  <option value="DRAFT">Draft (Internal Only, Hidden from Public)</option>
                  <option value="ACTIVE">Active (Live in Storefront)</option>
                  <option value="INACTIVE">Inactive (Hidden from Storefront)</option>
                  <option value="ARCHIVED">Archived (Historical Record)</option>
                </select>

                <div className="space-y-2.5 pt-3 mt-3 border-t border-neutral-200">
                  <label className="flex items-center gap-2.5 text-xs text-neutral-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isFeatured}
                      onChange={(e) => {
                        setIsFeatured(e.target.checked);
                        markFieldEdited("isFeatured");
                        setHasUnsavedChanges(true);
                      }}
                      className="w-4 h-4 rounded border-neutral-300 text-[#16803D] focus:ring-[#16803D] accent-[#16803D]"
                    />
                    <span className="font-semibold">Featured on Homepage Clinical Grid</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-neutral-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isBestSeller}
                      onChange={(e) => {
                        setIsBestSeller(e.target.checked);
                        markFieldEdited("isBestSeller");
                        setHasUnsavedChanges(true);
                      }}
                      className="w-4 h-4 rounded border-neutral-300 text-[#16803D] focus:ring-[#16803D] accent-[#16803D]"
                    />
                    <span className="font-semibold">Bestseller Ribbon Badge</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-neutral-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={categoryGridVisible}
                      onChange={(e) => {
                        setCategoryGridVisible(e.target.checked);
                        markFieldEdited("categoryGridVisible");
                        setHasUnsavedChanges(true);
                      }}
                      className="w-4 h-4 rounded border-neutral-300 text-[#16803D] focus:ring-[#16803D] accent-[#16803D]"
                    />
                    <span className="font-semibold">Category Grid Visibility</span>
                  </label>
                </div>
              </div>

              <div className="md:col-span-2 space-y-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    Storefront SEO Meta Title
                  </label>
                  <input
                    type="text"
                    value={metaTitle}
                    onChange={(e) => {
                      setMetaTitle(e.target.value);
                      markFieldEdited("metaTitle");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="e.g. DR.MEDEX LED OT Light | Surgical Ceiling Luminaire"
                    className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-neutral-900 mb-1">
                    Storefront SEO Meta Description
                  </label>
                  <textarea
                    rows={2}
                    value={metaDescription}
                    onChange={(e) => {
                      setMetaDescription(e.target.value);
                      markFieldEdited("metaDescription");
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="High-intent search description for Google index..."
                    className="w-full px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs focus:bg-[#FEFCE8] focus:border-[#FFD400] focus:ring-1 focus:ring-[#FFD400] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ============================================================ */}
        {/* FINAL FORM BOTTOM SAVE ACTION BAR (NATURAL SCROLLING)        */}
        {/* ============================================================ */}
        <div className="bg-white py-4 px-6 border border-neutral-300 shadow-md rounded-2xl flex items-center justify-between flex-wrap gap-4 text-neutral-900">
          <div className="flex items-center gap-3">
            <span
              className={`w-3 h-3 rounded-full ${
                hasUnsavedChanges ? "bg-[#EAB308] animate-pulse" : "bg-emerald-500"
              }`}
            />
            <span className="text-xs font-bold text-neutral-900">
              {hasUnsavedChanges ? "Unsaved changes detected" : "All fields synchronized"}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/admin/products"
              className="px-5 py-2.5 border border-neutral-300 rounded-xl text-xs font-bold text-neutral-700 bg-transparent hover:bg-neutral-100 transition-colors"
            >
              Discard Changes
            </Link>

            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-8 py-2.5 bg-[#15803D] hover:bg-[#166534] text-white border border-neutral-900/10 rounded-xl text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{isSaving ? "Saving Product..." : isEditMode ? "Save Changes" : "Save Product"}</span>
            </button>
          </div>
        </div>
      </form>
      )}

      {/* ============================================================ */}
      {/* ENLARGED PRODUCT IMAGE PREVIEW MODAL (DOUBLE-CLICK VIEWER)   */}
      {/* ============================================================ */}
      {enlargedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={enlargedImage.title || "Enlarged product image preview"}
          onClick={() => setEnlargedImage(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6"
        >
          {/* Modal Container */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[90vh] w-full bg-white border border-neutral-300 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
          >
            {/* Top Modal Header */}
            <div className="px-5 py-3.5 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between text-neutral-900">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-md bg-[#C62828] text-white text-xs font-bold flex items-center justify-center">
                  {enlargedImage.index + 1}
                </span>
                <span className="text-xs sm:text-sm font-bold tracking-wide text-neutral-900">
                  {enlargedImage.title}
                </span>
                {enlargedImage.index === primaryImageIndex && (
                  <span className="bg-[#C62828] text-white text-[9px] font-black px-2 py-0.5 rounded tracking-wider">
                    PRIMARY
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setEnlargedImage(null)}
                aria-label="Close enlarged preview"
                className="w-8 h-8 rounded-lg bg-neutral-100 hover:bg-[#C62828] hover:text-white text-neutral-700 flex items-center justify-center transition-colors border border-neutral-300 cursor-pointer"
              >
                <X size={16} strokeWidth={2.5} />
              </button>
            </div>

            {/* Complete Image without Stretching or Cropping */}
            <div className="p-4 sm:p-6 flex-1 flex items-center justify-center bg-neutral-100 overflow-hidden min-h-[300px] max-h-[75vh]">
              <img
                src={enlargedImage.url}
                alt={enlargedImage.title}
                decoding="async"
                className="max-h-[70vh] max-w-full w-auto h-auto object-contain rounded-lg shadow-md select-none"
              />
            </div>

            {/* Bottom Modal Hint Bar */}
            <div className="px-5 py-2.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-[11px] text-neutral-600">
              <span>Press <kbd className="px-1.5 py-0.5 rounded bg-neutral-200 border border-neutral-300 font-mono text-neutral-800 text-[10px]">Esc</kbd> or click backdrop to close</span>
              <span className="font-mono text-[10px]">Full Resolution Preview</span>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* ADD CLASSIFICATION MODAL (L1, L2, L3 CREATION)               */}
      {/* ============================================================ */}
      {addModalType && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            addModalType === "primary"
              ? "Add Primary Category"
              : addModalType === "subcategory"
              ? "Add Subcategory"
              : "Add Verified Equipment Type"
          }
          onClick={() => {
            if (!isSubmittingAdd) setAddModalType(null);
          }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-md w-full bg-white border border-neutral-300 rounded-2xl p-6 shadow-2xl space-y-4 text-neutral-900"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-neutral-200">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-md bg-[#C62828] text-white text-xs font-bold flex items-center justify-center">
                  +
                </span>
                <h3 className="text-sm sm:text-base font-bold text-neutral-900 tracking-wide">
                  {addModalType === "primary" && "Add Primary Category"}
                  {addModalType === "subcategory" && "Add Subcategory"}
                  {addModalType === "equipment-type" && "Add Verified Equipment Type"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isSubmittingAdd) setAddModalType(null);
                }}
                disabled={isSubmittingAdd}
                aria-label="Close dialog"
                className="w-7 h-7 rounded-lg bg-neutral-100 hover:bg-[#C62828] hover:text-white text-neutral-600 flex items-center justify-center transition-colors border border-neutral-300 cursor-pointer disabled:opacity-50"
              >
                <X size={15} />
              </button>
            </div>

            {/* Error Banner */}
            {addModalError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-[#C62828] text-xs font-medium flex items-center gap-2 shadow-xs">
                <span className="w-2 h-2 rounded-full bg-[#C62828] shrink-0" />
                <span>{addModalError}</span>
              </div>
            )}

            {/* Modal Body */}
            {addModalType === "primary" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Category Name <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <input
                    type="text"
                    id="input-new-primary-name"
                    value={newPrimaryName}
                    onChange={(e) => {
                      setNewPrimaryName(e.target.value);
                      setAddModalError(null);
                    }}
                    placeholder="e.g., Diagnostic Imaging"
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Taxonomy / SKU Code <span className="text-neutral-500 font-normal">(Optional, 3–4 letters)</span>
                  </label>
                  <input
                    type="text"
                    id="input-new-primary-code"
                    value={newPrimaryCode}
                    onChange={(e) => setNewPrimaryCode(e.target.value.toUpperCase())}
                    placeholder="e.g., IMG"
                    maxLength={4}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none uppercase font-mono"
                  />
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Auto-generated from name if left blank (used for unique product SKU prefixes).
                  </p>
                </div>
              </div>
            )}

            {addModalType === "subcategory" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Parent Primary Category <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    id="select-new-sub-parent"
                    value={newSubParentCat}
                    onChange={(e) => {
                      setNewSubParentCat(e.target.value);
                      setAddModalError(null);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none cursor-pointer"
                  >
                    {allCategories.map((c) => (
                      <option key={c.id} value={c.slug || c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Subcategory Name <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <input
                    type="text"
                    id="input-new-sub-name"
                    value={newSubName}
                    onChange={(e) => {
                      setNewSubName(e.target.value);
                      setAddModalError(null);
                    }}
                    placeholder="e.g., MRI Scanners"
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none"
                    autoFocus
                  />
                </div>
              </div>
            )}

            {addModalType === "equipment-type" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Primary Category <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    id="select-new-eq-parent"
                    value={newEqParentCat}
                    onChange={(e) => {
                      setNewEqParentCat(e.target.value);
                      setAddModalError(null);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none cursor-pointer"
                  >
                    {allCategories.map((c) => (
                      <option key={c.id} value={c.slug || c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Subcategory <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <select
                    id="select-new-eq-subcat"
                    value={newEqSubcat}
                    disabled={modalSubcategories.length === 0}
                    onChange={(e) => {
                      setNewEqSubcat(e.target.value);
                      setAddModalError(null);
                    }}
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none cursor-pointer disabled:opacity-50"
                  >
                    {modalSubcategories.length === 0 && <option value="">No subcategories available</option>}
                    {modalSubcategories.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1">
                    Equipment Type Name <span className="text-[#C62828] font-bold">*</span>
                  </label>
                  <input
                    type="text"
                    id="input-new-eq-name"
                    value={newEqName}
                    onChange={(e) => {
                      setNewEqName(e.target.value);
                      setAddModalError(null);
                    }}
                    placeholder="e.g., 1.5T Superconducting MRI"
                    className="w-full h-11 px-3.5 py-2.5 bg-white text-neutral-900 border border-neutral-300 rounded-xl text-xs font-medium focus:border-black focus:ring-1 focus:ring-black focus:outline-none"
                    autoFocus
                  />
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-neutral-200">
              <button
                type="button"
                onClick={() => {
                  if (!isSubmittingAdd) setAddModalType(null);
                }}
                disabled={isSubmittingAdd}
                className="px-4 py-2 border border-neutral-300 text-neutral-700 rounded-xl text-xs font-bold hover:bg-neutral-100 transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                id="btn-submit-add-classification"
                disabled={isSubmittingAdd}
                onClick={() => {
                  if (addModalType === "primary") handleAddPrimaryCategory();
                  else if (addModalType === "subcategory") handleAddSubcategory();
                  else if (addModalType === "equipment-type") handleAddEquipmentType();
                }}
                className="px-5 py-2 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-xl text-xs font-bold transition-all shadow-md disabled:opacity-50 flex items-center gap-2 cursor-pointer"
              >
                {isSubmittingAdd ? (
                  <>
                    <RefreshCw size={13} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Plus size={13} className="stroke-[2.5]" />
                    <span>Save & Select</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Incorrect Image Dimensions Alert Modal */}
      {dimensionErrorModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dimension-error-modal-title"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between bg-[#2D5A4A]/5">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-red-50 border border-red-200 flex items-center justify-center text-[#C62828] shrink-0">
                  <AlertCircle size={18} />
                </div>
                <h3
                  id="dimension-error-modal-title"
                  className="text-sm sm:text-base font-bold text-neutral-900"
                >
                  Invalid Image Dimensions
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDimensionErrorModal(null)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm text-neutral-700 leading-relaxed">
                Only images of exactly{" "}
                <span className="font-bold text-[#2D5A4A]">
                  {REQUIRED_PRODUCT_IMAGE_WIDTH} × {REQUIRED_PRODUCT_IMAGE_HEIGHT} pixels (2:3 ratio)
                </span>{" "}
                are accepted. Please select a correctly sized image.
              </p>

              <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3 space-y-2 max-h-48 overflow-y-auto">
                <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                  Rejected File{dimensionErrorModal.rejectedFiles.length > 1 ? "s" : ""}
                </div>
                {dimensionErrorModal.rejectedFiles.map((item, idx) => (
                  <div
                    key={`${item.filename}-${idx}`}
                    className="flex flex-col gap-1 text-xs bg-white border border-red-100 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-neutral-900 truncate" title={item.filename}>
                        {item.filename}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[#C62828] shrink-0">
                        {item.width && item.height ? `${item.width} × ${item.height} px` : "Invalid dimensions"}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-600 leading-snug">
                      {item.reason ||
                        `Invalid Image Dimensions. Only images of exactly ${REQUIRED_PRODUCT_IMAGE_WIDTH} × ${REQUIRED_PRODUCT_IMAGE_HEIGHT} pixels (2:3 ratio) are accepted. Your uploaded image is ${
                          item.width && item.height ? `${item.width} × ${item.height}` : "unreadable"
                        } pixels. Please select a correctly sized image.`}
                    </p>
                  </div>
                ))}
              </div>

              {dimensionErrorModal.acceptedCount > 0 && (
                <p className="text-xs font-medium text-[#2D5A4A] bg-[#7AA05A]/10 border border-[#7AA05A]/30 rounded-lg px-3 py-2">
                  {dimensionErrorModal.acceptedCount} valid {REQUIRED_PRODUCT_IMAGE_WIDTH} × {REQUIRED_PRODUCT_IMAGE_HEIGHT} image
                  {dimensionErrorModal.acceptedCount > 1 ? "s were" : " was"} kept and uploaded.
                </p>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setDimensionErrorModal(null)}
                  className="px-6 py-2.5 rounded-xl bg-[#2D5A4A] hover:bg-[#23473a] text-white text-xs sm:text-sm font-bold transition-colors shadow-xs cursor-pointer"
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </AdminLayout>
  );
};

export default AdminProductEditorPage;
