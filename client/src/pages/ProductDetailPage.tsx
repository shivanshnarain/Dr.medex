import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import {
  ShoppingCart,
  Check,
  Star,
  Package,
  ShieldCheck,
  Shield,
  Award,
  AlertCircle,
  RotateCcw,
  Zap,
  Plug,
  Wrench,
  CheckCircle,
  Share2,
  FileText,
  ExternalLink,
  Truck
} from "lucide-react";
import { Product, Review } from "../types";
import { useCurrency } from "../context/CurrencyContext";
import { useCart } from "../context/CartContext";
import { useBuyNow } from "../context/BuyNowLocationContext";
import { ProductCard } from "../components/ProductCard";
import { B2BQuoteModal } from "../components/B2BQuoteModal";
const ProductReviewsSection = React.lazy(() =>
  import("../components/reviews/ProductReviewsSection").then((m) => ({
    default: m.ProductReviewsSection
  }))
);
import {
  getProductBySlug,
  getCachedProductBySlugSync,
  getProductsByCategory
} from "../services/productService";
import { extractImageUrl, optimizeCloudinaryUrl, getCloudinarySrcSet } from "../lib/imageUtils";

/**
 * Pure title parser: separates brand prefix from descriptive title
 */
function parseProductTitle(rawTitle: string) {
  const cleanTitle = (rawTitle || "Medical Equipment").trim();
  const drMedexRegex = /^(DR\.?)\s*(MEDEX)\s*[-–—:]*\s*(.*)$/i;
  const match = cleanTitle.match(drMedexRegex);
  if (match) {
    return {
      hasBrandPrefix: true,
      dr: "DR.",
      medex: "MEDEX",
      descriptiveName: match[3].trim()
    };
  }

  const drRegex = /^(DR\.?)\s*[-–—:]*\s*(.*)$/i;
  const drMatch = cleanTitle.match(drRegex);
  if (drMatch) {
    return {
      hasBrandPrefix: true,
      dr: "DR.",
      medex: "MEDEX",
      descriptiveName: drMatch[2].trim()
    };
  }

  return {
    hasBrandPrefix: false,
    dr: "DR.",
    medex: "MEDEX",
    descriptiveName: cleanTitle
  };
}

/**
 * Resolves the dynamic category name for breadcrumbs and navigation,
 * ensuring it accurately reflects the actual product category.
 */
function getDynamicCategoryName(product: Product | null): string {
  if (!product) return "Medical Equipment";
  if (product.categoryName && product.categoryName !== "Examination & OT Tables") {
    return product.categoryName;
  }
  const cat = (product.category || "").toLowerCase().trim();
  if (cat === "ot-lights" || cat === "ot_lights" || cat.includes("ot-light")) return "OT Lights";
  if (cat.includes("physio")) return "Physiotherapy & Rehabilitation";
  if (cat.includes("electro")) return "Electrosurgical Units";
  if (cat.includes("table")) return "Examination & OT Tables";
  if (cat) {
    return cat
      .split(/[-_]+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }
  return "Medical Equipment";
}

interface NormalizedSpec {
  key: string;
  value: string;
  unit?: string;
}

/**
 * Normalizes technical specifications across objects, arrays, and strings
 */
function normalizeSpecs(rawSpecs: any): NormalizedSpec[] {
  if (!rawSpecs) return [];
  if (Array.isArray(rawSpecs)) {
    const list: NormalizedSpec[] = [];
    for (const item of rawSpecs) {
      if (!item) continue;
      if (typeof item === "string") {
        const parts = item.split(":");
        list.push({
          key: parts[0]?.trim() || "Specification",
          value: parts.slice(1).join(":")?.trim() || item
        });
      } else if (typeof item === "object") {
        const key = item.parameter || item.key || item.name || item.title || "";
        const value = item.specification || item.value || item.val || "";
        const unit = item.unit || "";
        if (!key && !value) continue;
        list.push({
          key: String(key || "Specification"),
          value: typeof value === "object" ? JSON.stringify(value) : String(value),
          ...(unit ? { unit: String(unit) } : {})
        });
      }
    }
    return list;
  }

  if (typeof rawSpecs === "object") {
    return Object.entries(rawSpecs).map(([k, v]) => ({
      key: k,
      value: typeof v === "object" ? JSON.stringify(v) : String(v)
    }));
  }

  if (typeof rawSpecs === "string") {
    try {
      const parsed = JSON.parse(rawSpecs);
      return normalizeSpecs(parsed);
    } catch {
      return rawSpecs
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => {
          const parts = l.split(":");
          return {
            key: parts[0]?.trim() || "Specification",
            value: parts.slice(1).join(":")?.trim() || l
          };
        });
    }
  }

  return [];
}

/**
 * Normalizes array-like fields that might be strings or arrays
 */
function normalizeList(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(String).filter((s) => s.trim().length > 0);
  if (typeof val === "string") {
    return val.split(/\r?\n|;/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/**
 * Helper to safely extract Card 1: Power Supply
 */
function getPowerSupplyValue(product: Product | null | undefined, specs: NormalizedSpec[]): string {
  if (!product) return "Not specified";
  // 1. Direct powerRequirements if present as a non-empty string
  if (product.powerRequirements && typeof product.powerRequirements === "string" && product.powerRequirements.trim()) {
    return product.powerRequirements.trim();
  }
  // 2. Direct technicalSpecifications or specifications lookup
  const techSpecs = product.technicalSpecifications || product.specifications;
  if (techSpecs && typeof techSpecs === "object") {
    for (const [key, val] of Object.entries(techSpecs)) {
      if (/power\s*supply|power\s*requirements|input\s*voltage|voltage\s*rating|operating\s*voltage/i.test(key)) {
        if (typeof val === "string" && val.trim()) return val.trim();
        if (typeof val === "number") return String(val);
      }
    }
  }
  // 3. Search normalized specs
  const specific = specs.find((s) =>
    /power\s*supply|input\s*voltage|voltage\s*rating|operating\s*voltage|power\s*requirements/i.test(s.key)
  );
  if (specific && specific.value && String(specific.value).trim()) {
    return `${specific.value}${specific.unit ? ` ${specific.unit}` : ""}`.trim();
  }
  const general = specs.find((s) => /power|supply|voltage|input/i.test(s.key));
  if (general && general.value && String(general.value).trim()) {
    return `${general.value}${general.unit ? ` ${general.unit}` : ""}`.trim();
  }
  return "Not specified";
}

/**
 * Helper to safely extract Card 2: Quality Standard
 */
function getQualityStandardValue(product: Product | null | undefined, specs: NormalizedSpec[]): string {
  if (!product) return "Not specified";
  // 1. Direct technicalSpecifications or specifications lookup
  const techSpecs = product.technicalSpecifications || product.specifications;
  if (techSpecs && typeof techSpecs === "object") {
    for (const [key, val] of Object.entries(techSpecs)) {
      if (/quality\s*standard|quality\s*system|iso\b/i.test(key)) {
        if (typeof val === "string" && val.trim()) return val.trim();
        if (typeof val === "number") return String(val);
      }
    }
  }
  // 2. Search normalized specs
  const specific = specs.find((s) => /quality\s*standard|quality\s*system|iso\b/i.test(s.key));
  if (specific && specific.value && String(specific.value).trim()) {
    return `${specific.value}${specific.unit ? ` ${specific.unit}` : ""}`.trim();
  }
  // 3. Check certifications array (e.g. ISO certifications)
  const certs = normalizeList(product.certifications);
  const isoCert = certs.find((c) => /iso/i.test(c));
  if (isoCert) return isoCert;
  if (certs.length > 0) return certs[0];
  return "Not specified";
}

/**
 * Helper to safely extract Card 3: Regulatory Status
 */
function getRegulatoryStatusValue(product: Product | null | undefined, specs: NormalizedSpec[]): string {
  if (!product) return "Not specified";
  // 1. Direct technicalSpecifications or specifications lookup
  const techSpecs = product.technicalSpecifications || product.specifications;
  if (techSpecs && typeof techSpecs === "object") {
    for (const [key, val] of Object.entries(techSpecs)) {
      if (/regulatory\s*status|regulatory\s*compliance|regulatory\s*approval|ce\s*mark|fda\b/i.test(key)) {
        if (typeof val === "string" && val.trim()) return val.trim();
        if (typeof val === "number") return String(val);
      }
    }
  }
  // 2. Search normalized specs
  const specific = specs.find((s) => /regulatory\s*status|regulatory|compliance|approval|ce\s*mark|fda/i.test(s.key));
  if (specific && specific.value && String(specific.value).trim()) {
    return `${specific.value}${specific.unit ? ` ${specific.unit}` : ""}`.trim();
  }
  // 3. Direct product fields
  const reg = (product as any).regulatoryClassification || (product as any).regulatoryStatus;
  if (reg && typeof reg === "string" && reg.trim()) {
    return reg.trim();
  }
  // 4. Certifications
  const certs = normalizeList(product.certifications);
  const ceCert = certs.find((c) => /ce|fda|regulatory|compliance/i.test(c));
  if (ceCert) return ceCert;
  return "Not specified";
}

/**
 * Helper to safely extract Card 4: Warranty
 */
function getWarrantyValue(product: Product | null | undefined, specs: NormalizedSpec[]): string {
  if (!product) return "Not specified";
  // 1. Published structured warranty configuration from Product Configuration
  const wc = product.warrantyConfig;
  const wDur = wc?.duration ?? wc?.warrantyPeriod;
  const wUnit = wc?.unit || wc?.warrantyUnit || "Months";
  if (wc && wc.published !== false && wDur) {
    return `${wDur} ${wUnit}${wc.installationIncluded ? " + Installation" : ""}`;
  }
  // 2. Product direct warranty field (contains full duration and coverage details)
  if (product.warranty && typeof product.warranty === "string" && product.warranty.trim()) {
    return product.warranty.trim();
  }
  // 2. Direct technicalSpecifications or specifications lookup
  const techSpecs = product.technicalSpecifications || product.specifications;
  if (techSpecs && typeof techSpecs === "object") {
    for (const [key, val] of Object.entries(techSpecs)) {
      if (/warranty|guarantee|service\s*contract/i.test(key)) {
        if (typeof val === "string" && val.trim()) return val.trim();
        if (typeof val === "number") return String(val);
      }
    }
  }
  // 3. Search normalized specs
  const specific = specs.find((s) => /warranty|guarantee|service\s*contract/i.test(s.key));
  if (specific && specific.value && String(specific.value).trim()) {
    return `${specific.value}${specific.unit ? ` ${specific.unit}` : ""}`.trim();
  }
  return "Not specified";
}

/**
 * White line crossed-tools icon matching DR.MEDEX specification reference
 */
const CrossedToolsIcon: React.FC<{ size?: number; className?: string; strokeWidth?: number }> = ({
  size = 24,
  className,
  strokeWidth = 2
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1c.3-.3.9-.2 1 .2a6 6 0 0 1-8.3 7.1l-7.9 7.9a1 1 0 0 1-3-3l7.9-7.9a6 6 0 0 1 7.1-8.3c.4.1.5.7.2 1z" />
    <path d="m4.5 19.5 4.5-4.5" />
    <path d="m15 9 4.5-4.5" />
    <path d="m18 3 3 3" />
  </svg>
);

/**
 * Safely extracts verified key factors and highlights from product data.
 * Adheres strictly to factual claims in database without inventing specs.
 */
function isNonEngineeringBoilerplate(str: string): boolean {
  return /delivered within|delivery within|business days|return or replace|exchange within|return within|replacement within|refund policy|within 30 days/i.test(
    str
  );
}

/**
 * Safely extracts verified key factors and highlights from product data.
 * Adheres strictly to factual claims in database without inventing specs.
 */
function getProductKeyFactors(product: Product | null | undefined): string[] {
  if (!product) return [];

  // 1. Structured keyFeatures or features (filtered against delivery/return boilerplate)
  const rawFeatures = normalizeList(product.keyFeatures || product.features);
  const cleanFeatures = rawFeatures.filter((s) => !isNonEngineeringBoilerplate(s));
  if (cleanFeatures.length > 0) return cleanFeatures;

  // 2. Benefits (filtered)
  const rawBenefits = normalizeList(product.benefits);
  const cleanBenefits = rawBenefits.filter((s) => !isNonEngineeringBoilerplate(s));
  if (cleanBenefits.length > 0) return cleanBenefits;

  // 3. Structured technical specifications from database
  const rawSpecs = product.technicalSpecifications || product.specifications;
  if (rawSpecs && Array.isArray(rawSpecs)) {
    const specLines = rawSpecs
      .map((s: any) => {
        const k = s.parameter || s.key || s.name || "";
        const v = s.specification || s.value || "";
        const unit = s.unit ? ` ${s.unit}` : "";
        if (!k || !v || k.toLowerCase() === "item" || String(v).toLowerCase() === "value") return null;
        return `${k}: ${v}${unit}`;
      })
      .filter(Boolean) as string[];
    if (specLines.length > 0) return specLines.slice(0, 8);
  } else if (rawSpecs && typeof rawSpecs === "object") {
    const specLines = Object.entries(rawSpecs)
      .map(([k, v]) => {
        if (!k || !v || k.toLowerCase() === "item" || String(v).toLowerCase() === "value") return null;
        return `${k}: ${String(v)}`;
      })
      .filter(Boolean) as string[];
    if (specLines.length > 0) return specLines.slice(0, 8);
  }

  // 4. Factual highlights derived only from existing description
  const desc = product.fullDescription || product.overview || product.shortDescription || "";
  if (desc) {
    const lines = desc
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\t]+\s*/, "").trim())
      .filter((l) => l.length > 15 && !isNonEngineeringBoilerplate(l));
    if (lines.length >= 2) {
      return lines.slice(0, 8);
    }
    const sentences = desc
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 25 && !isNonEngineeringBoilerplate(s));
    if (sentences.length > 0) {
      return sentences.slice(0, 6);
    }
  }

  return [];
}

/**
 * Parses a key factor item into an important highlight phrase and supporting details.
 */
function parseKeyFactor(raw: string): { title: string; detail: string } {
  let text = (raw || "").trim();
  // Fix cases where title merges into sentence without space (e.g. TechnologyIdeal -> Technology: Ideal)
  text = text.replace(/([a-z0-9])([A-Z][a-z]{2,})/g, "$1: $2");

  // 1. Check for colon separator
  const colonIdx = text.indexOf(":");
  if (colonIdx > 2 && colonIdx < 55) {
    return {
      title: text.substring(0, colonIdx).trim() + ":",
      detail: text.substring(colonIdx + 1).trim()
    };
  }

  // 2. Check for spaced hyphen/dash separator (avoiding hyphenated words like "medical-grade")
  const dashMatch = text.match(/^([^–—\n]{3,45}?)\s+(?:[–—]|-)\s+(.+)$/);
  if (dashMatch) {
    return {
      title: dashMatch[1].trim() + " –",
      detail: dashMatch[2].trim()
    };
  }

  // 3. Fallback: split leading phrase (first 3 to 4 words or before key prepositions)
  const words = text.split(/\s+/);
  if (words.length <= 4) {
    return { title: text, detail: "" };
  }

  const breakWords = ["for", "with", "to", "that", "conforming", "engineered", "designed", "including"];
  let breakIdx = -1;
  for (let i = 2; i < Math.min(words.length - 1, 6); i++) {
    if (breakWords.includes(words[i].toLowerCase())) {
      breakIdx = i;
      break;
    }
  }
  if (breakIdx === -1) {
    breakIdx = 3;
  }

  return {
    title: words.slice(0, breakIdx).join(" "),
    detail: words.slice(breakIdx).join(" ")
  };
}

export const ProductDetailPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { formatProductPrice, getProductPricingInfo, isDestinationReady, currentCountry } = useCurrency();
  const { addToCart, closeDrawer } = useCart();

  const initialFromNav = (location.state as any)?.initialProduct as Product | undefined;
  const initialPrimaryImageSrc = (location.state as any)?.initialPrimaryImageSrc as string | undefined;
  const initialProduct = (initialFromNav && (initialFromNav.slug === slug || initialFromNav.id === slug))
    ? initialFromNav
    : (slug ? getCachedProductBySlugSync(slug) : null);

  // Synchronously resolve product if user navigated from catalogue (0ms instant render, no skeleton jump)
  const [product, setProduct] = useState<Product | null>(() => initialProduct);
  const [relatedProducts, setRelatedProducts] = useState<Product[]>([]);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [hoveredThumbnailIndex, setHoveredThumbnailIndex] = useState<number | null>(null);
  const [isAdded, setIsAdded] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(() => !initialProduct);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [failedImageIndices, setFailedImageIndices] = useState<Record<number, boolean>>({});
  const [primaryHeroLoaded, setPrimaryHeroLoaded] = useState(false);
  const [allowSecondaryLoads, setAllowSecondaryLoads] = useState(false);
  const primaryHeroImgRef = useRef<HTMLImageElement | null>(null);
  const { triggerBuyNow, isProcessing: isSubmittingBuy } = useBuyNow();

  // Gallery autoplay & swipe/scroll-snap interaction state
  const [isGalleryPaused, setIsGalleryPaused] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(true);
  const [isMobileStripHidden, setIsMobileStripHidden] = useState(false);
  const [galleryAnnouncement, setGalleryAnnouncement] = useState("");
  const slideshowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const galleryTrackRef = useRef<HTMLDivElement | null>(null);
  const pendingSlideTargetRef = useRef<number | null>(null);
  const activeImageIndexRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);
  const scrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const didSwipeRef = useRef<boolean>(false);
  const [shareToast, setShareToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  useEffect(() => {
    activeImageIndexRef.current = activeImageIndex;
  }, [activeImageIndex]);

  useEffect(() => {
    setFailedImageIndices({});
    setPrimaryHeroLoaded(false);
    setAllowSecondaryLoads(false);
    pendingSlideTargetRef.current = null;
    if (galleryTrackRef.current) {
      galleryTrackRef.current.scrollTo({ left: 0, behavior: "auto" });
    }
    const timer = setTimeout(() => {
      setAllowSecondaryLoads(true);
    }, 350);
    return () => clearTimeout(timer);
  }, [product?.id]);

  // Quote modal (for related product cards)
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);

  // Asynchronous non-blocking related products loader (deduped & cached via productService)
  const loadRelatedProducts = useCallback(async (prod: Product, cancelledRef?: { current: boolean }) => {
    if (!prod?.category) return;
    try {
      const catProds = await getProductsByCategory(prod.category);
      if (cancelledRef?.current) return;
      const filtered = catProds
        .filter((p) => p.id !== prod.id && p.slug !== prod.slug)
        .slice(0, 4);
      setRelatedProducts(filtered);
    } catch {
      // Non-critical related section
    }
  }, []);

  // Scroll to top strictly when navigating to a new product slug
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [slug]);

  // Fetch product data once per slug (never re-trigger on product state update)
  const loadProduct = useCallback(async () => {
    if (!slug) return;
    const cached = getCachedProductBySlugSync(slug);
    if (cached) {
      setProduct(cached);
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }
    setActiveImageIndex(0);
    setIsGalleryPaused(false);
    setIsMobileStripHidden(false);
    setFetchError(null);

    try {
      const { product: prod } = await getProductBySlug(slug);
      if (prod) {
        setProduct(prod);
        setIsLoading(false);
        loadRelatedProducts(prod);
      } else {
        setProduct(null);
      }
    } catch (e: any) {
      console.error("Failed to load product detail:", e);
      if (!cached) {
        setFetchError(e.message || "Failed to load product information.");
        setProduct(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [slug, loadRelatedProducts]);

  useEffect(() => {
    const cancelledRef = { current: false };
    let relatedTimer: ReturnType<typeof setTimeout> | null = null;
    if (!slug) return;

    const scheduleRelatedLoad = (prod: Product) => {
      if (relatedTimer) clearTimeout(relatedTimer);
      relatedTimer = setTimeout(() => {
        if (!cancelledRef.current) {
          loadRelatedProducts(prod, cancelledRef);
        }
      }, 150);
    };

    const run = async () => {
      const cached = (initialFromNav && (initialFromNav.slug === slug || initialFromNav.id === slug))
        ? initialFromNav
        : getCachedProductBySlugSync(slug);

      if (cached) {
        setProduct(cached);
        setIsLoading(false);
        scheduleRelatedLoad(cached);
      } else {
        setIsLoading(true);
      }
      setActiveImageIndex(0);
      setIsGalleryPaused(false);
      setIsMobileStripHidden(false);
      setFetchError(null);

      try {
        const { product: prod } = await getProductBySlug(slug);
        if (cancelledRef.current) return;
        if (prod) {
          setProduct(prod);
          setIsLoading(false);
          scheduleRelatedLoad(prod);
        } else if (!cached) {
          setProduct(null);
        }
      } catch (e: any) {
        if (cancelledRef.current) return;
        console.error("Failed to load product detail:", e);
        if (!cached) {
          setFetchError(e.message || "Failed to load product information.");
          setProduct(null);
        }
      } finally {
        if (!cancelledRef.current) {
          setIsLoading(false);
        }
      }
    };

    run();
    return () => {
      cancelledRef.current = true;
      if (relatedTimer) clearTimeout(relatedTimer);
    };
  }, [slug, loadRelatedProducts]);

  // Page visibility listener for gallery autoplay pausing
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPageVisible(!document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  // Authoritative canonical current gallery resolution: include every saved photograph regardless of reviewStatus
  const productImages = React.useMemo(() => {
    if (!product) return [];
    const extractUrl = (item: any): string => {
      if (!item) return "";
      if (typeof item === "string") return item.trim();
      if (typeof item === "object") {
        const u = item.secureUrl || item.secure_url || item.url || item.src || "";
        return typeof u === "string" ? u.trim() : "";
      }
      return "";
    };

    const seenUrls = new Set<string>();
    const imgs: string[] = [];

    const addImageUrl = (raw: any) => {
      const u = extractUrl(raw);
      if (u && !u.startsWith("blob:") && !u.startsWith("data:") && !seenUrls.has(u)) {
        seenUrls.add(u);
        imgs.push(u);
      }
    };

    const rawList: any[] = Array.isArray(product.images)
      ? product.images
      : (Array.isArray(product.galleryImages) && product.galleryImages.length > 0
        ? product.galleryImages
        : (product.primaryImage ? [product.primaryImage] : []));

    if (product.primaryImage) {
      addImageUrl(product.primaryImage);
    }
    rawList.forEach(addImageUrl);
    return imgs;
  }, [product]);

  // Up to five real product-image thumbnails for gallery display
  const galleryThumbnails = React.useMemo(() => {
    return productImages.slice(0, 5);
  }, [productImages]);

  // Immediately inject a high-priority preload hint for the primary hero product image
  const primaryHeroRawUrl = productImages[0] || "";
  useEffect(() => {
    if (!primaryHeroRawUrl || typeof document === "undefined") return;
    const href = optimizeCloudinaryUrl(primaryHeroRawUrl, 900);
    const srcSet = getCloudinarySrcSet(primaryHeroRawUrl, [600, 900, 1200]);

    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "image";
    link.href = href;
    if (srcSet) {
      link.setAttribute("imagesrcset", srcSet);
      link.setAttribute("imagesizes", "(max-width: 1023px) 92vw, 560px");
    }
    link.setAttribute("fetchpriority", "high");
    document.head.appendChild(link);

    return () => {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
    };
  }, [primaryHeroRawUrl]);

  // Synchronously detect if the primary hero image was already decoded from cache
  useEffect(() => {
    const img = primaryHeroImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setPrimaryHeroLoaded(true);
      setAllowSecondaryLoads(true);
    }
  }, [primaryHeroRawUrl]);

  // Programmatically scroll horizontal gallery track to target slide index
  const scrollToSlide = useCallback((idx: number, instant: boolean = false) => {
    const track = galleryTrackRef.current;
    if (!track) return;
    const clampedIdx = Math.max(0, Math.min(productImages.length - 1, idx));
    const slideWidth = track.clientWidth;
    if (!slideWidth) return;
    const reducedMotion =
      instant ||
      (typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    pendingSlideTargetRef.current = clampedIdx;
    track.scrollTo({
      left: clampedIdx * slideWidth,
      behavior: reducedMotion ? "auto" : "smooth"
    });
    if (reducedMotion) {
      pendingSlideTargetRef.current = null;
    }
  }, [productImages.length]);

  // Single controlled slideshow timer: Exactly 5,000ms per image sequential rotation
  useEffect(() => {
    // 1. Clean up any existing active timer
    if (slideshowTimerRef.current) {
      clearTimeout(slideshowTimerRef.current);
      slideshowTimerRef.current = null;
    }

    // 2. Disable if only one image, user paused via tap, or page hidden
    if (galleryThumbnails.length <= 1 || isGalleryPaused || !isPageVisible) {
      return;
    }

    // 3. Exactly 5,000 milliseconds before advancing sequentially
    slideshowTimerRef.current = setTimeout(() => {
      const nextIdx = (activeImageIndex + 1) % galleryThumbnails.length;
      scrollToSlide(nextIdx);
      setActiveImageIndex(nextIdx);
    }, 5000);

    // 4. Cleanup on unmount or before next image/state change
    return () => {
      if (slideshowTimerRef.current) {
        clearTimeout(slideshowTimerRef.current);
        slideshowTimerRef.current = null;
      }
    };
  }, [activeImageIndex, isGalleryPaused, isPageVisible, galleryThumbnails.length, scrollToSlide]);

  // Settle listener for scroll-snap track (native scrollend + debounced fallback)
  useEffect(() => {
    const track = galleryTrackRef.current;
    if (!track) return;

    const handleScrollEnd = () => {
      if (scrollSettleTimerRef.current) {
        clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
      const width = track.clientWidth;
      if (width > 0 && productImages.length > 0) {
        const settledIdx = Math.max(
          0,
          Math.min(productImages.length - 1, Math.round(track.scrollLeft / width))
        );
        if (pendingSlideTargetRef.current === null || settledIdx === pendingSlideTargetRef.current) {
          pendingSlideTargetRef.current = null;
          if (settledIdx !== activeImageIndexRef.current) {
            setActiveImageIndex(settledIdx);
          }
          setGalleryAnnouncement(`Image ${settledIdx + 1} of ${productImages.length}`);
        } else {
          pendingSlideTargetRef.current = null;
        }
      }
    };

    track.addEventListener("scrollend", handleScrollEnd);
    return () => {
      track.removeEventListener("scrollend", handleScrollEnd);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
    };
  }, [productImages.length]);

  const handleGalleryScroll = () => {
    const track = galleryTrackRef.current;
    if (!track || productImages.length <= 1) return;

    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const width = track.clientWidth;
        if (!width) return;
        const nearestIdx = Math.max(
          0,
          Math.min(productImages.length - 1, Math.round(track.scrollLeft / width))
        );
        if (pendingSlideTargetRef.current === null && nearestIdx !== activeImageIndexRef.current) {
          setActiveImageIndex(nearestIdx);
        }
      });
    }

    // Fallback settle debounce when scrollend is unsupported
    if (!("onscrollend" in window)) {
      if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
      scrollSettleTimerRef.current = setTimeout(() => {
        const width = track.clientWidth;
        if (!width) return;
        const settledIdx = Math.max(
          0,
          Math.min(productImages.length - 1, Math.round(track.scrollLeft / width))
        );
        pendingSlideTargetRef.current = null;
        if (settledIdx !== activeImageIndexRef.current) {
          setActiveImageIndex(settledIdx);
        }
        setGalleryAnnouncement(`Image ${settledIdx + 1} of ${productImages.length}`);
      }, 140);
    }
  };

  // Touch & keyboard handlers for natural swipe behavior without fighting vertical page scroll
  const handleGalleryTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    pendingSlideTargetRef.current = null;
    didSwipeRef.current = false;
    if (e.touches && e.touches.length === 1) {
      touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else {
      touchStartRef.current = null;
    }
  };

  const handleGalleryTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || !e.touches || e.touches.length !== 1) return;
    const dx = Math.abs(e.touches[0].clientX - touchStartRef.current.x);
    if (dx > 8) {
      didSwipeRef.current = true;
    }
  };

  const handleGalleryKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (productImages.length <= 1) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = Math.min(productImages.length - 1, activeImageIndex + 1);
      scrollToSlide(next);
      setActiveImageIndex(next);
      setGalleryAnnouncement(`Image ${next + 1} of ${productImages.length}`);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = Math.max(0, activeImageIndex - 1);
      scrollToSlide(prev);
      setActiveImageIndex(prev);
      setGalleryAnnouncement(`Image ${prev + 1} of ${productImages.length}`);
    }
  };

  // Main image tap toggle (Mobile tap-to-pause & toggle thumbnail overlay — ignored after horizontal swipe)
  const handleMainImageTap = () => {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    setIsGalleryPaused((prev) => !prev);
    setIsMobileStripHidden((prev) => !prev);
  };

  // Thumbnail manual selection: immediately updates main image, scrolls smoothly, and resets the 5-second timer
  const handleSelectThumbnail = (idx: number, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
    }
    scrollToSlide(idx);
    setActiveImageIndex(idx);
    setGalleryAnnouncement(`Image ${idx + 1} of ${productImages.length}`);
  };

  // Share product handler (Web Share API with clipboard fallback)
  const handleShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    const shareTitle = productTitle;
    const shareText = `Check out ${productTitle} on DR.MEDEX Global`;

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        setShareToast({ message: "Product link shared successfully!", type: "success" });
        setTimeout(() => setShareToast(null), 2500);
        return;
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return;
        }
      }
    }

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setShareToast({ message: "Product link copied to clipboard!", type: "success" });
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = shareUrl;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand("copy");
        document.body.removeChild(textArea);
        setShareToast({ message: "Product link copied to clipboard!", type: "success" });
      }
      setTimeout(() => setShareToast(null), 2500);
    } catch {
      setShareToast({ message: "Failed to copy product link", type: "error" });
      setTimeout(() => setShareToast(null), 2500);
    }
  };

  // Dynamic SEO Metadata Management (Meta Title & Description with fallback hierarchy and stale cleanup)
  useEffect(() => {
    if (!product) return;

    // 1. Resolve SEO Meta Title with safe fallback hierarchy:
    // metaTitle -> seoTitle -> storefrontProductTitle -> title -> productName -> fallback
    const customTitle = (product.metaTitle || product.seoTitle || "").trim();
    const fallbackTitle = (
      product.storefrontProductTitle ||
      product.title ||
      product.productName ||
      "Medical Equipment"
    ).trim();

    const baseTitle = customTitle || fallbackTitle;
    const documentTitle = baseTitle.toLowerCase().includes("dr.medex")
      ? baseTitle
      : `${baseTitle} | DR.MEDEX Global`;

    const previousTitle = document.title;
    document.title = documentTitle;

    // 2. Resolve SEO Meta Description with safe fallback hierarchy:
    // metaDescription -> seoDescription -> shortDescription -> overview -> fullDescription -> fallback
    const customDesc = (product.metaDescription || product.seoDescription || "").trim();
    const fallbackDesc = (
      product.shortDescription ||
      product.overview ||
      product.fullDescription ||
      "Certified hospital-grade medical equipment and specialized surgical technology from DR.MEDEX Global."
    ).trim();

    const rawDesc = customDesc || fallbackDesc;
    // Strip HTML tags and normalize whitespace to prevent raw HTML injection
    const cleanDesc = rawDesc
      .replace(/<[^>]*>?/gm, "")
      .replace(/\s+/g, " ")
      .slice(0, 320)
      .trim();

    // 3. Update or inject <meta name="description">
    let descMeta = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
    let createdDescMeta = false;
    let prevDescContent = "";

    if (!descMeta) {
      descMeta = document.createElement("meta");
      descMeta.name = "description";
      document.head.appendChild(descMeta);
      createdDescMeta = true;
    } else {
      prevDescContent = descMeta.getAttribute("content") || "";
    }
    descMeta.setAttribute("content", cleanDesc);

    // 4. Update OpenGraph tags
    const ogTitle = document.querySelector('meta[property="og:title"]') as HTMLMetaElement | null;
    let prevOgTitle = "";
    if (ogTitle) {
      prevOgTitle = ogTitle.getAttribute("content") || "";
      ogTitle.setAttribute("content", documentTitle);
    }

    const ogDesc = document.querySelector('meta[property="og:description"]') as HTMLMetaElement | null;
    let prevOgDesc = "";
    if (ogDesc) {
      prevOgDesc = ogDesc.getAttribute("content") || "";
      ogDesc.setAttribute("content", cleanDesc);
    }

    // 5. Cleanup on unmount or product transition so metadata from product A does NOT leak into product B
    return () => {
      document.title = previousTitle || "DR.MEDEX — Medical Equipment";
      if (descMeta) {
        if (createdDescMeta && descMeta.parentNode) {
          descMeta.parentNode.removeChild(descMeta);
        } else if (prevDescContent) {
          descMeta.setAttribute("content", prevDescContent);
        }
      }
      if (ogTitle && prevOgTitle) {
        ogTitle.setAttribute("content", prevOgTitle);
      }
      if (ogDesc && prevOgDesc) {
        ogDesc.setAttribute("content", prevOgDesc);
      }
    };
  }, [product]);


  if (isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 bg-white">
        <div className="h-4 bg-neutral-100 animate-pulse rounded w-48 mb-4 sm:mb-6" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
          <div className="flex gap-4">
            <div className="hidden sm:flex flex-col gap-3">
              <div className="w-16 h-16 bg-neutral-100 animate-pulse rounded-lg" />
              <div className="w-16 h-16 bg-neutral-100 animate-pulse rounded-lg" />
              <div className="w-16 h-16 bg-neutral-100 animate-pulse rounded-lg" />
            </div>
            <div className="flex-1 h-[520px] bg-neutral-50 animate-pulse rounded-xl" />
          </div>
          <div className="space-y-4 pt-2 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="h-8 bg-neutral-100 animate-pulse rounded w-3/4" />
              <div className="h-6 bg-neutral-100 animate-pulse rounded w-1/4" />
              <div className="h-px bg-neutral-200 my-4" />
              <div className="h-44 bg-neutral-100 animate-pulse rounded" />
              <div className="h-px bg-neutral-200 my-4" />
            </div>
            <div className="h-12 bg-neutral-100 animate-pulse rounded w-full mt-auto" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mt-8 sm:mt-12 pt-2">
          <div className="h-16 bg-neutral-100 animate-pulse rounded-lg" />
          <div className="h-16 bg-neutral-100 animate-pulse rounded-lg" />
          <div className="h-16 bg-neutral-100 animate-pulse rounded-lg" />
          <div className="h-16 bg-neutral-100 animate-pulse rounded-lg" />
        </div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-28 text-center space-y-5">
        <div className="w-12 h-12 mx-auto rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
          <AlertCircle size={24} />
        </div>
        <h2 className="text-2xl font-extrabold text-[#2D5A4A]">Catalogue Connection Interrupted</h2>
        <p className="text-sm text-neutral-600 leading-relaxed">
          A temporary network error prevented retrieval of this medical equipment record.
        </p>
        <div className="pt-2 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={loadProduct}
            className="px-6 py-3 bg-[#2D5A4A] hover:bg-[#23473a] text-white rounded-xl text-xs font-bold transition-colors shadow-2xs cursor-pointer flex items-center gap-2"
          >
            <RotateCcw size={14} />
            <span>Retry Connection</span>
          </button>
          <Link
            to="/shop-all"
            className="px-6 py-3 bg-white border border-[#E5E7EB] text-[#2D5A4A] rounded-xl text-xs font-bold hover:bg-[#F3F4F6] transition-colors shadow-2xs"
          >
            Explore Active Catalogue
          </Link>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-28 text-center space-y-5">
        <div className="w-12 h-12 mx-auto rounded-full bg-white border border-[#E5E7EB] flex items-center justify-center text-[#2D5A4A]">
          <Package size={24} />
        </div>
        <h2 className="text-2xl font-extrabold text-[#2D5A4A]">Equipment Currently Unavailable</h2>
        <p className="text-sm text-neutral-600 leading-relaxed">
          The requested medical device could not be found or belongs to a catalogue category currently reserved for direct institutional requisition.
        </p>
        <div className="pt-2 flex items-center justify-center gap-3">
          <Link
            to="/shop-all"
            className="inline-block px-6 py-3 bg-[#2D5A4A] hover:bg-[#23473a] text-white rounded-xl text-xs font-bold transition-colors shadow-2xs"
          >
            Explore Active Catalogue
          </Link>
        </div>
      </div>
    );
  }

  const productTitle = product.title || product.productName || "Medical Equipment";
  const titleParts = parseProductTitle(productTitle);
  const originalPrice = product.originalPrice || product.regularPrice;
  const discountPercentage =
    product.discountPercentage && product.discountPercentage > 0
      ? product.discountPercentage
      : originalPrice && originalPrice > product.basePrice
      ? Math.round(((originalPrice - product.basePrice) / originalPrice) * 100)
      : 0;

  const normalizedSpecs = normalizeSpecs(product.technicalSpecifications || product.specifications);

  const rawStockStatus = String(product.stockStatus || "IN_STOCK").toUpperCase();
  const rawAvailUnits =
    typeof product.availableQuantity === "number"
      ? product.availableQuantity
      : Math.max(0, Number(product.stockQuantity ?? product.stock ?? 0) - Number(product.reservedStock || 0));
  const isUnavailableForDirectPurchase =
    rawStockStatus === "OUT_OF_STOCK" || rawStockStatus === "DISCONTINUED" || (rawStockStatus === "IN_STOCK" && rawAvailUnits === 0 && (product.stockQuantity !== undefined || product.availableQuantity !== undefined));
  const publishedWarranty = product.warrantyConfig && product.warrantyConfig.published !== false ? product.warrantyConfig : null;
  const publicDocs = Array.isArray(product.publicDocuments) ? product.publicDocuments : [];
  const shippingCfg = product.shippingConfig && (
    product.shippingConfig.packagingType ||
    product.shippingConfig.dispatchLeadTime ||
    product.shippingConfig.packedWeight ||
    product.shippingConfig.actualWeight ||
    product.shippingConfig.grossWeightKg ||
    product.shippingConfig.netWeightKg
  )
    ? product.shippingConfig
    : null;
  const productKeyFactors = getProductKeyFactors(product);
  const productApplications = normalizeList(
    (product as any).clinicalIndications ||
    product.applications ||
    (product as any).indications ||
    (product as any).specialtyProcedures
  );
  const productPackage = normalizeList(
    product.packageContents ||
    (product as any).package ||
    (product as any).standardIncluded ||
    (product as any).includedAccessories
  );
  const productOverview = product.fullDescription || product.overview || product.shortDescription || "";

  // Cart and purchase handlers
  const handleAddToCart = () => {
    addToCart(product, 1);
    setIsAdded(true);
    setTimeout(() => setIsAdded(false), 1600);
  };

  const handleBuyNow = () => {
    if (!product || isSubmittingBuy) return;
    triggerBuyNow(product, 1);
  };

  // Exactly Four Technical Specification Cards
  const specCards = [
    {
      id: "power",
      title: "Power Supply",
      value: getPowerSupplyValue(product, normalizedSpecs),
      icon: Plug
    },
    {
      id: "quality",
      title: "Quality Standard",
      value: getQualityStandardValue(product, normalizedSpecs),
      icon: Award
    },
    {
      id: "regulatory",
      title: "Regulatory Status",
      value: getRegulatoryStatusValue(product, normalizedSpecs),
      icon: ShieldCheck
    },
    {
      id: "warranty",
      title: "Warranty",
      value: getWarrantyValue(product, normalizedSpecs),
      icon: CrossedToolsIcon
    }
  ];

  const renderSpecCardsGrid = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-0 gap-y-3">
      {specCards.map((card, idx) => {
        const IconComponent = card.icon;
        const isLeftCol = idx % 2 === 0;
        const isTopRow = idx < 2;
        const isLastMobile = idx === specCards.length - 1;

        return (
          <div
            key={card.id}
            className={`flex items-start gap-3 min-w-0 ${
              !isLastMobile ? "border-b border-neutral-100 pb-2.5" : "pb-0"
            } ${
              isLeftCol
                ? "sm:border-r sm:border-[#7AA05A]/50 sm:pr-4"
                : "sm:border-r-0 sm:pl-4"
            } ${
              isTopRow
                ? "sm:border-b sm:border-[#7AA05A]/50 sm:pb-3 sm:pt-0"
                : "sm:border-b-0 sm:pt-3 sm:pb-0"
            }`}
          >
            <div className="w-10 h-10 rounded-full bg-[#2D5A4A] flex items-center justify-center text-white shrink-0 shadow-2xs mt-0.5">
              <IconComponent size={20} strokeWidth={2} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-xs sm:text-[13px] font-bold text-[#171717] tracking-tight leading-tight break-words">
                {card.title}
              </h3>
              <p className="text-[11px] sm:text-xs font-normal text-[#6B7280] leading-snug break-words whitespace-pre-line mt-0.5">
                {card.value}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="w-full bg-white min-h-screen text-neutral-900 pb-24 sm:pb-28 lg:pb-0">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
        {/* ========================================================= */}
        {/* TOP SECTION: 50/50 SPLIT GALLERY & DETAILS                */}
        {/* ========================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10 items-start lg:items-stretch">
          {/* ------------------------------------------------------- */}
          {/* LEFT 50%: PRODUCT IMAGE GALLERY                          */}
          {/* ------------------------------------------------------- */}
          <div
            className="w-full flex items-start gap-3 lg:gap-4 select-none"
            aria-label="Product Image Gallery"
          >
            {/* Desktop Vertical Thumbnail Rail (Far left, up to 5 real images) */}
            {galleryThumbnails.length > 1 && (
              <div
                className="hidden lg:flex flex-col items-center gap-2.5 shrink-0 max-h-[600px] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                role="tablist"
                aria-label="Product gallery thumbnail rail"
              >
                {galleryThumbnails.map((img, idx) => {
                  const isSelected = activeImageIndex === idx;

                  return (
                    <button
                      key={idx}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-label={`View photo ${idx + 1} of ${galleryThumbnails.length}`}
                      onClick={(e) => handleSelectThumbnail(idx, e)}
                      className="relative inline-flex items-center justify-center shrink-0 cursor-pointer p-0 bg-transparent border-0 focus:outline-none"
                    >
                      <img
                        src={optimizeCloudinaryUrl(img, 200)}
                        alt={`${productTitle} thumbnail ${idx + 1}`}
                        className={`block h-16 xl:h-20 w-auto max-w-[76px] xl:max-w-[92px] object-contain rounded-[6px] bg-white select-none pointer-events-none transition-all duration-200 ${
                          isSelected
                            ? "border-2 border-[#7AA05A] opacity-100"
                            : "border-2 border-transparent opacity-65 hover:opacity-100 hover:border-neutral-200"
                        }`}
                        loading="lazy"
                        decoding="async"
                        // @ts-ignore
                        fetchPriority="low"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = "none";
                        }}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Main Product Image Container — Swipeable horizontal scroll-snap carousel, preserves aspect ratio & vertical scroll */}
            <div
              className="relative flex-1 min-w-0 w-full cursor-pointer lg:cursor-default"
              role="region"
              aria-roledescription="carousel"
              aria-label={`${productTitle} image gallery`}
              onClick={handleMainImageTap}
            >
              {productImages.length > 0 ? (
                <div
                  ref={galleryTrackRef}
                  tabIndex={0}
                  onScroll={handleGalleryScroll}
                  onTouchStart={handleGalleryTouchStart}
                  onTouchMove={handleGalleryTouchMove}
                  onKeyDown={handleGalleryKeyDown}
                  className="flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-[8px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2D5A4A]"
                  style={{
                    overscrollBehaviorX: "contain",
                    touchAction: "manipulation",
                    WebkitOverflowScrolling: "touch"
                  }}
                >
                  {productImages.length === 0 ? (
                    <div className="w-full aspect-square bg-neutral-50 border border-dashed border-neutral-200 rounded-[12px] flex flex-col items-center justify-center text-neutral-400 p-8">
                      <Package className="w-12 h-12 stroke-[1.2] text-neutral-300 mb-2" />
                      <span className="text-sm font-semibold text-neutral-600">
                        {product.brand || "DR.MEDEX"}
                      </span>
                      <span className="text-xs text-neutral-400 mt-1">No Image Available</span>
                    </div>
                  ) : productImages.map((imgUrl, idx) => {
                    const isPrimarySlide = idx === 0;
                    const shouldRenderImg = isPrimarySlide || allowSecondaryLoads || activeImageIndex > 0;
                    const slideSrc = optimizeCloudinaryUrl(imgUrl, 900);
                    const slideSrcSet = isPrimarySlide
                      ? getCloudinarySrcSet(imgUrl, [600, 900, 1200])
                      : getCloudinarySrcSet(imgUrl, [600, 900]);
                    const showInstantBackdrop =
                      isPrimarySlide &&
                      !primaryHeroLoaded &&
                      Boolean(initialPrimaryImageSrc) &&
                      initialPrimaryImageSrc !== slideSrc;

                    return (
                      <div
                        key={`${imgUrl}-${idx}`}
                        role="group"
                        aria-roledescription="slide"
                        aria-label={`${idx + 1} of ${productImages.length}`}
                        className="relative w-full shrink-0 snap-center flex items-center justify-center"
                      >
                        {!failedImageIndices[idx] ? (
                          shouldRenderImg ? (
                            <>
                              {isPrimarySlide && !primaryHeroLoaded && !showInstantBackdrop && (
                                <div
                                  className="absolute inset-0 bg-neutral-100 animate-pulse rounded-[8px]"
                                  aria-hidden="true"
                                />
                              )}
                              {showInstantBackdrop && (
                                <img
                                  src={initialPrimaryImageSrc}
                                  alt=""
                                  aria-hidden="true"
                                  draggable={false}
                                  loading="eager"
                                  decoding="sync"
                                  className="absolute inset-0 w-full h-full object-contain object-center rounded-[8px] border-none select-none pointer-events-none"
                                />
                              )}
                              <img
                                ref={isPrimarySlide ? primaryHeroImgRef : undefined}
                                src={slideSrc}
                                srcSet={slideSrcSet}
                                sizes="(max-width: 1023px) 92vw, 560px"
                                width={1024}
                                height={1536}
                                alt={`${productTitle} - Angle ${idx + 1}`}
                                draggable={false}
                                // @ts-ignore
                                fetchPriority={isPrimarySlide ? "high" : "low"}
                                loading={isPrimarySlide ? "eager" : "lazy"}
                                decoding={isPrimarySlide ? "sync" : "async"}
                                className="product-gallery-main-image relative z-1 block w-full h-auto max-w-full object-contain object-center rounded-[8px] border-none select-none"
                                style={{
                                  display: "block",
                                  width: "100%",
                                  height: "auto",
                                  maxWidth: "100%",
                                  objectFit: "contain",
                                  objectPosition: "center",
                                  borderRadius: "8px",
                                  border: "none",
                                  boxSizing: "border-box"
                                }}
                                onLoad={() => {
                                  if (isPrimarySlide) {
                                    setPrimaryHeroLoaded(true);
                                    setAllowSecondaryLoads(true);
                                  }
                                }}
                                onError={() =>
                                  setFailedImageIndices((prev) => ({ ...prev, [idx]: true }))
                                }
                              />
                            </>
                          ) : (
                            <div className="w-full aspect-[2/3] rounded-[8px] bg-neutral-100/80" aria-hidden="true" />
                          )
                        ) : (
                          <div className="w-full aspect-square rounded-[8px] bg-neutral-50 flex flex-col items-center justify-center text-neutral-400 p-8 border border-dashed border-neutral-200">
                            <Package className="w-16 h-16 stroke-[1.2] text-neutral-300 mb-2" />
                            <span className="text-sm font-semibold text-neutral-700 text-center break-words">{productTitle}</span>
                            <span className="text-xs text-neutral-400 mt-1">Image Pending Administrative Verification</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="w-full aspect-square rounded-[8px] bg-neutral-50 flex flex-col items-center justify-center text-neutral-400 p-8 border border-dashed border-neutral-200">
                  <Package className="w-16 h-16 stroke-[1.2] text-neutral-300 mb-2" />
                  <span className="text-sm font-semibold text-neutral-700 text-center break-words">{productTitle}</span>
                  <span className="text-xs text-neutral-400 mt-1">Image Pending Administrative Verification</span>
                </div>
              )}

              <p className="sr-only" role="status" aria-live="polite">
                {galleryAnnouncement}
              </p>

              {/* Dark-Green Circular Share Button (Top-Right inside image area, shadow-none, white icon) */}
              <div className="absolute top-3 right-3 z-30">
                <button
                  type="button"
                  onClick={handleShare}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#2D5A4A] hover:bg-[#23473a] text-white flex items-center justify-center transition-all duration-150 border-none cursor-pointer focus:outline-none shadow-none hover:shadow-none focus:shadow-none active:scale-95"
                  style={{ borderRadius: "50%" }}
                  title="Share product"
                  aria-label="Share product"
                >
                  <Share2 size={16} className="text-white" />
                </button>
                {shareToast && (
                  <div
                    role="status"
                    className={`absolute right-0 top-full mt-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shadow-none whitespace-nowrap animate-in fade-in duration-150 z-40 ${
                      shareToast.type === "success"
                        ? "bg-[#2D5A4A] text-white"
                        : "bg-rose-600 text-white"
                    }`}
                  >
                    {shareToast.message}
                  </div>
                )}
              </div>

              {/* Mobile Floating Thumbnail Strip Overlay (Near bottom, tap toggles visibility) */}
              {galleryThumbnails.length > 1 && !isMobileStripHidden && (
                <div
                  className="lg:hidden absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[92%] sm:max-w-[85%] bg-white/95 sm:bg-white/90 backdrop-blur-md rounded-2xl p-1.5 shadow-md border border-neutral-200/80 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  role="tablist"
                  aria-label="Product image gallery thumbnails"
                  onClick={(e) => e.stopPropagation()}
                >
                  {galleryThumbnails.map((img, idx) => {
                    const isSelected = activeImageIndex === idx;

                    return (
                      <button
                        key={idx}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        aria-label={`View photo ${idx + 1} of ${galleryThumbnails.length}`}
                        onClick={(e) => handleSelectThumbnail(idx, e)}
                        className="relative inline-flex items-center justify-center shrink-0 cursor-pointer p-0 bg-transparent border-0 focus:outline-none"
                      >
                        <img
                          src={optimizeCloudinaryUrl(img, isSelected ? 1200 : 200)}
                          alt={`${productTitle} thumbnail ${idx + 1}`}
                          className={`block h-11 sm:h-12 w-auto max-w-[62px] sm:max-w-[72px] object-contain rounded-[6px] bg-white select-none pointer-events-none transition-all duration-200 ${
                            isSelected
                              ? "border-2 border-[#7AA05A] opacity-100 scale-105"
                              : "border-2 border-transparent opacity-70 hover:opacity-100 scale-100"
                          }`}
                          loading="lazy"
                          decoding="async"
                          // @ts-ignore
                          fetchPriority="low"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = "none";
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ------------------------------------------------------- */}
          {/* RIGHT 50%: PRODUCT DETAILS & ACTIONS                    */}
          {/* ------------------------------------------------------- */}
          <div className="w-full relative min-w-0 lg:h-full lg:min-h-[580px]">
            <div className="w-full flex flex-col justify-between min-w-0 lg:absolute lg:inset-0">
              {/* A. Fixed Top Section (flex-shrink: 0) */}
              <div className="shrink-0 space-y-2">
                {/* 1. Dynamic Breadcrumb navigation */}
                <nav
                  aria-label="Breadcrumb"
                  className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500 mb-1 sm:mb-1.5"
                >
                  <Link to="/" className="hover:text-[#171717] transition-colors">
                    Home
                  </Link>
                  <span className="text-neutral-400">&gt;</span>
                  <Link
                    to={product.category ? `/shop-all?category=${encodeURIComponent(product.category)}` : "/shop-all"}
                    className="hover:text-[#171717] transition-colors font-medium text-neutral-600 break-words"
                  >
                    {getDynamicCategoryName(product)}
                  </Link>
                </nav>

                {/* 2. Product title and DR.MEDEX branding */}
                <div className="shrink-0 min-w-0">
                  <h1 className="text-xl sm:text-2xl lg:text-[1.65rem] tracking-tight leading-snug whitespace-normal break-words">
                    <span className="inline-flex items-baseline whitespace-nowrap">
                      <span className="font-extrabold text-[#2D5A4A]">{titleParts.dr}</span>
                      <span className="font-extrabold text-[#7AA05A] ml-0.5">{titleParts.medex}</span>
                    </span>{" "}
                    <span className="font-normal text-[#171717]">{titleParts.descriptiveName}</span>
                  </h1>
                </div>

                {/* 3. Rating, when available */}
                {typeof product.rating === "number" && product.rating > 0 && (
                  <div className="flex items-center gap-1.5 pt-0.5 text-xs text-neutral-600 shrink-0">
                    <div className="flex items-center text-amber-500">
                      <Star size={14} className="fill-amber-400 text-amber-400" />
                      <span className="font-bold ml-1 text-neutral-800">{product.rating.toFixed(1)}</span>
                    </div>
                    {product.reviewCount ? (
                      <span className="text-neutral-400">({product.reviewCount} {product.reviewCount === 1 ? "review" : "reviews"})</span>
                    ) : null}
                  </div>
                )}

                {/* 4. Selling price, original price, discount badge & real availability */}
                <div className="flex items-center gap-3 pt-0.5 flex-wrap shrink-0">
                  {!isDestinationReady ? (
                    <span className="inline-block h-8 w-36 rounded bg-neutral-100 animate-pulse" aria-label="Loading destination price" />
                  ) : (
                    <>
                      <span className="text-2xl sm:text-3xl font-extrabold text-[#171717] font-mono tracking-tight">
                        {formatProductPrice(product, "sale")}
                      </span>
                      {originalPrice && originalPrice > product.basePrice && (
                        <span className="text-base sm:text-lg text-neutral-400 line-through font-mono">
                          {formatProductPrice(product, "regular")}
                        </span>
                      )}
                    </>
                  )}
                  {discountPercentage > 0 && (
                    <span className="px-2.5 py-1 text-xs font-bold uppercase bg-[#D92D32] text-white rounded tracking-wide shadow-2xs">
                      {discountPercentage}% OFF
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${
                      rawStockStatus === "DISCONTINUED"
                        ? "bg-neutral-100 text-neutral-700 border-neutral-300"
                        : rawStockStatus === "OUT_OF_STOCK" || isUnavailableForDirectPurchase
                        ? "bg-red-50 text-[#C62828] border-red-200"
                        : rawStockStatus === "LOW_STOCK"
                        ? "bg-amber-50 text-amber-800 border-amber-300"
                        : rawStockStatus === "MADE_TO_ORDER"
                        ? "bg-blue-50 text-blue-800 border-blue-200"
                        : "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]/40"
                    }`}
                  >
                    {rawStockStatus === "DISCONTINUED"
                      ? "Discontinued"
                      : rawStockStatus === "OUT_OF_STOCK" || isUnavailableForDirectPurchase
                      ? "Out of Stock"
                      : rawStockStatus === "LOW_STOCK"
                      ? `Low Stock (${rawAvailUnits} left)`
                      : rawStockStatus === "MADE_TO_ORDER"
                      ? `Made to Order${shippingCfg?.madeToOrderLeadTime ? ` (${shippingCfg.madeToOrderLeadTime})` : ""}`
                      : rawAvailUnits > 0
                      ? `In Stock (${rawAvailUnits} available)`
                      : "In Stock"}
                  </span>
                </div>

                {/* 4b. Destination shipping inclusion & import duty notice */}
                {isDestinationReady && (() => {
                  const pdpCp = getProductPricingInfo(product);
                  if (!pdpCp && currentCountry.code === "IN") return null;
                  if (pdpCp?.shippingIncluded) {
                    return (
                      <div className="pt-1 space-y-0.5 shrink-0">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2D5A4A]">
                          <span>✓ {pdpCp.deliveryBadge || "Free International Shipping"} to {pdpCp.countryName || currentCountry.name}</span>
                          <span className="text-[11px] font-semibold text-neutral-500">({pdpCp.deliverySubLabel || "Shipping Included"})</span>
                        </div>
                        {pdpCp.dutiesNotice && (
                          <p className="text-[11px] text-neutral-500 leading-snug">{pdpCp.dutiesNotice}</p>
                        )}
                      </div>
                    );
                  }
                  if (pdpCp?.quoteRequired) {
                    return (
                      <div className="pt-1 shrink-0 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        <strong>{pdpCp.deliveryBadge || "Shipping Quote Required"}:</strong>{" "}
                        {pdpCp.deliverySubLabel || `Select another supported destination or contact support for a shipping quote to ${currentCountry.name}.`}
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* 5. Thin horizontal divider immediately below the pricing section */}
                <hr className="border-t border-neutral-200 my-1.5 shrink-0" />
              </div>

              {/* B. Middle Description Section — independently scrollable on desktop */}
              <div className="flex-1 min-h-0 flex flex-col py-1 my-1 overflow-hidden">
                <h2 className="text-sm font-bold text-[#2D5A4A] tracking-tight mb-1 shrink-0">
                  Description
                </h2>
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Product description"
                  className="flex-1 min-h-0 overflow-y-auto pr-2 sm:pr-3 text-xs sm:text-[13px] text-neutral-600 leading-relaxed break-words [scrollbar-width:thin] [scrollbar-color:#7AA05A_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-[#7AA05A]/40 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-[#7AA05A]"
                >
                  {productOverview ? (
                    <p className="whitespace-pre-line pb-1 break-words">{productOverview}</p>
                  ) : (
                    <p className="text-xs text-neutral-400 italic">No description provided for this equipment.</p>
                  )}
                </div>
              </div>

              {/* C. Fixed Bottom Section — flex-shrink: 0; margin-top: auto */}
              <div className="shrink-0 mt-auto pt-1 space-y-3">
                {/* 1. Thin horizontal divider immediately above purchase actions */}
                <hr className="border-t border-neutral-200 mb-2.5 shrink-0" />

                {/* 2. Purchase Buttons (Desktop layout) */}
                <div className="hidden lg:flex items-center gap-3 w-full">
                  {/* Add to Cart button: Filled Moss Green #7AA05A bg, white text & cart icon */}
                  <button
                    type="button"
                    onClick={handleAddToCart}
                    disabled={isUnavailableForDirectPurchase}
                    className="flex-1 h-11 sm:h-12 px-4 bg-[#7AA05A] hover:bg-[#6b8f4e] text-white border border-[#7AA05A] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors duration-200 shadow-2xs cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isAdded ? (
                      <Check size={18} className="text-white" />
                    ) : (
                      <ShoppingCart size={18} className="text-white" />
                    )}
                    <span>{isUnavailableForDirectPurchase ? "Unavailable" : isAdded ? "Added to Cart" : "Add to Cart"}</span>
                  </button>

                  {/* Buy Now button: Solid Slate Green #2D5A4A bg, white text */}
                  <button
                    type="button"
                    onClick={handleBuyNow}
                    disabled={isSubmittingBuy || isUnavailableForDirectPurchase}
                    className="flex-1 h-11 sm:h-12 px-4 bg-[#2D5A4A] hover:bg-[#23473a] text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center transition-colors duration-200 shadow-2xs cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmittingBuy ? "Processing..." : isUnavailableForDirectPurchase ? "Out of Stock" : "Buy Now"}
                  </button>
                </div>

                {/* 3-6. Benefits: Power Supply, Quality Standard, Regulatory Status, Warranty (Desktop placement) */}
                <div className="hidden lg:block pt-1">
                  {renderSpecCardsGrid()}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* LOWER PRODUCT INFORMATION: STRUCTURED MEDICAL CATALOGUE   */}
        {/* Alternating Left - Right - Left Layout on Desktop         */}
        {/* 1. Clinical Indications & Specialty Procedures (Left)     */}
        {/* 2. Standard Included Package Contents (Right)             */}
        {/* 3. Key Factors & Engineering Highlights (Left)           */}
        {/* ========================================================= */}
        <div className="mt-12 sm:mt-16 space-y-8 sm:space-y-10">
          {/* 1. Clinical Indications & Specialty Procedures (Row 1 - Left Aligned) */}
          <section className="w-full lg:max-w-2xl lg:mr-auto">
            <div className="mb-3.5">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-2 h-2 rounded-full bg-[#2D5A4A] shrink-0" />
                <h3 className="text-base sm:text-lg font-bold text-[#2D5A4A] tracking-tight">
                  Clinical Indications & Specialty Procedures
                </h3>
              </div>
              <p className="text-xs sm:text-[13px] text-[#7AA05A] ml-4">
                Verified clinical indications, departmental applications, and specialty procedure protocols.
              </p>
            </div>

            {productApplications.length > 0 ? (
              <ul className="ml-4 space-y-2.5">
                {productApplications.map((app, idx) => (
                  <li key={`app-${idx}`} className="flex items-start gap-2.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#7AA05A] shrink-0 mt-2" />
                    <span className="text-xs sm:text-[13px] leading-relaxed text-[#171717]">
                      {app}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ml-4 text-xs text-neutral-500 italic">
                Clinical application guidelines and specialty procedure protocols available on request.
              </p>
            )}
          </section>

          {/* Subtle separator */}
          <hr className="border-t border-[#E5E7EB]" />

          {/* 2. Standard Included Package Contents (Row 2 - Right Aligned Block) */}
          <section className="w-full lg:max-w-2xl lg:ml-auto">
            <div className="mb-3.5">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-2 h-2 rounded-full bg-[#2D5A4A] shrink-0" />
                <h3 className="text-base sm:text-lg font-bold text-[#2D5A4A] tracking-tight">
                  Standard Included Package Contents
                </h3>
              </div>
              <p className="text-xs sm:text-[13px] text-[#7AA05A] ml-4">
                Standard accessories, documentation, and included assemblies.
              </p>
            </div>

            {productPackage.length > 0 ? (
              <ul className="ml-4 space-y-2.5">
                {productPackage.map((item, idx) => (
                  <li key={`pkg-${idx}`} className="flex items-start gap-2.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#7AA05A] shrink-0 mt-2" />
                    <span className="text-xs sm:text-[13px] leading-relaxed text-[#171717]">
                      {item}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ml-4 text-xs text-neutral-500 italic">
                Standard package accessories and certified documentation available upon request.
              </p>
            )}
          </section>

          {/* Subtle separator */}
          <hr className="border-t border-[#E5E7EB]" />

          {/* 3. Key Factors & Engineering Highlights (Row 3 - Left Aligned) */}
          <section className="w-full lg:max-w-2xl lg:mr-auto">
            <div className="mb-3.5">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-2 h-2 rounded-full bg-[#2D5A4A] shrink-0" />
                <h3 className="text-base sm:text-lg font-bold text-[#2D5A4A] tracking-tight">
                  Key Factors & Engineering Highlights
                </h3>
              </div>
              <p className="text-xs sm:text-[13px] text-[#7AA05A] ml-4">
                Verified operational capabilities, safety mechanisms, and performance highlights.
              </p>
            </div>

            {productKeyFactors.length > 0 ? (
              <ul className="ml-4 space-y-3">
                {productKeyFactors.map((item, idx) => {
                  const parsed = parseKeyFactor(item);
                  return (
                    <li key={`kf-${idx}`} className="flex items-start gap-2.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#7AA05A] shrink-0 mt-2" />
                      <div className="text-xs sm:text-[13px] leading-relaxed text-[#171717]">
                        <span className="font-bold text-[#2D5A4A]">{parsed.title} </span>
                        {parsed.detail && (
                          <span className="font-normal text-[#171717]">{parsed.detail}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="ml-4 text-xs text-neutral-500 italic">
                Technical specifications, operating parameters, and engineering dossier available upon request.
              </p>
            )}
          </section>
        </div>

        {(publicDocs.length > 0 || publishedWarranty || shippingCfg) && (
          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {publishedWarranty && (
              <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#2D5A4A]">
                  <ShieldCheck size={15} className="text-[#7AA05A]" />
                  <span>Warranty &amp; After-Sales Support</span>
                </div>
                <p className="text-xs text-neutral-800 font-semibold">
                  {publishedWarranty.duration ?? publishedWarranty.warrantyPeriod ?? 24}{" "}
                  {publishedWarranty.unit || publishedWarranty.warrantyUnit || "Months"}
                  {publishedWarranty.installationIncluded ? " • Installation Included" : ""}
                  {publishedWarranty.trainingAvailability || publishedWarranty.trainingIncluded ? " • Clinical Training" : ""}
                </p>
                {publishedWarranty.coverage && (
                  <p className="text-[11px] text-neutral-600 leading-relaxed">{publishedWarranty.coverage}</p>
                )}
                {(publishedWarranty.maintenanceAvailability || publishedWarranty.maintenanceSchedule) && (
                  <p className="text-[11px] text-neutral-500">
                    Maintenance: {publishedWarranty.maintenanceAvailability || publishedWarranty.maintenanceSchedule}
                  </p>
                )}
              </div>
            )}

            {shippingCfg && (
              <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#2D5A4A]">
                  <Truck size={15} className="text-[#7AA05A]" />
                  <span>Packaging &amp; Dispatch Details</span>
                </div>
                <div className="text-xs text-neutral-700 space-y-1">
                  {shippingCfg.packagingType && <p>Packaging: <strong className="text-black">{shippingCfg.packagingType}</strong></p>}
                  {shippingCfg.dispatchLeadTime && <p>Standard Dispatch: <strong className="text-black">{shippingCfg.dispatchLeadTime}</strong></p>}
                  {(shippingCfg.packedWeight || shippingCfg.grossWeightKg) ? (
                    <p>
                      Packed Weight:{" "}
                      <strong className="text-black">
                        {shippingCfg.packedWeight ?? shippingCfg.grossWeightKg} {shippingCfg.weightUnit || "kg"}
                      </strong>
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {publicDocs.length > 0 && (
              <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#2D5A4A]">
                  <FileText size={15} className="text-[#7AA05A]" />
                  <span>Verified Regulatory &amp; Technical Dossiers</span>
                </div>
                <div className="space-y-1.5">
                  {publicDocs.map((doc) => (
                    <a
                      key={doc.id}
                      href={doc.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:border-[#2D5A4A] bg-neutral-50 text-[11px] font-semibold text-[#2D5A4A]"
                    >
                      <span className="truncate">
                        {doc.name || doc.title} ({doc.documentType || doc.type})
                      </span>
                      <ExternalLink size={12} className="shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ========================================================= */}
        {/* MOBILE & TABLET ONLY: SPECIFICATIONS BEFORE REVIEWS       */}
        {/* ========================================================= */}
        <div className="lg:hidden mt-10 mb-8 pt-6 border-t border-neutral-200">
          {renderSpecCardsGrid()}
        </div>

        {/* ========================================================= */}
        {/* CLINICAL EVALUATIONS & VERIFIED PRACTITIONER REVIEWS      */}
        {/* Cloud Firestore Powered with Grounded Gemini AI Assistant  */}
        {/* ========================================================= */}
        <React.Suspense fallback={<div className="mt-12 h-32 rounded-xl bg-neutral-50 animate-pulse" />}>
          <ProductReviewsSection
            productId={product.id || (product as any)._id || product.slug || slug || "product"}
            productSlug={product.slug || slug || product.id}
            productTitle={product.title || product.productName || "Medical Device"}
            productImage={optimizeCloudinaryUrl(
              extractImageUrl(product.images && product.images[0]) ||
                extractImageUrl(product.primaryImage) ||
                (product as any).image ||
                (product as any).imageUrl ||
                "",
              200
            )}
            category={product.category}
          />
        </React.Suspense>

        {/* ========================================================= */}
        {/* RELATED MEDICAL EQUIPMENT (Compact Card Row)              */}
        {/* ========================================================= */}
        {relatedProducts.length > 0 && (
          <div className="mt-14 sm:mt-20 border-t border-[#E5E1DD] pt-10">
            <div className="flex items-center justify-between mb-6">
              <div>
                <span className="text-2xs font-bold uppercase tracking-wider text-[#7AA05A]">Clinical Complement</span>
                <h3 className="text-lg sm:text-xl font-extrabold text-[#2D5A4A] tracking-tight">
                  Related Medical Equipment
                </h3>
              </div>
              <Link
                to={`/shop-all?category=${product.category}`}
                className="text-xs font-bold text-[#2D5A4A] hover:text-[#7AA05A] transition-colors"
              >
                View Category →
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
              {relatedProducts.map((p) => (
                <ProductCard key={p.id} product={p} onOpenQuote={() => setIsQuoteModalOpen(true)} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile & Tablet Fixed Bottom Purchase Bar (Add to Cart + Buy Now on one horizontal line) */}
      <div
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#EAEAEA] shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-4 sm:px-6 pt-3"
        style={{
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0.75rem))"
        }}
        role="region"
        aria-label="Quick purchase actions"
      >
        <div className="max-w-7xl mx-auto flex items-center gap-3">
          {/* Add to Cart button (Left) */}
          <button
            type="button"
            onClick={handleAddToCart}
            disabled={isUnavailableForDirectPurchase}
            className="flex-1 h-11 sm:h-12 px-3 sm:px-4 bg-[#7AA05A] hover:bg-[#6b8f4e] active:scale-[0.99] text-white border border-[#7AA05A] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all duration-150 shadow-2xs cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isAdded ? (
              <Check size={18} className="text-white" />
            ) : (
              <ShoppingCart size={18} className="text-white" />
            )}
            <span>{isUnavailableForDirectPurchase ? "Unavailable" : isAdded ? "Added to Cart" : "Add to Cart"}</span>
          </button>

          {/* Buy Now button (Right) */}
          <button
            type="button"
            onClick={handleBuyNow}
            disabled={isSubmittingBuy || isUnavailableForDirectPurchase}
            className="flex-1 h-11 sm:h-12 px-3 sm:px-4 bg-[#2D5A4A] hover:bg-[#23473a] active:scale-[0.99] text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center transition-all duration-150 shadow-2xs cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmittingBuy ? "Processing..." : isUnavailableForDirectPurchase ? "Out of Stock" : "Buy Now"}
          </button>
        </div>
      </div>

      {/* B2B Institutional Quote Modal */}
      <B2BQuoteModal
        product={product}
        isOpen={isQuoteModalOpen}
        onClose={() => setIsQuoteModalOpen(false)}
      />
    </div>
  );
};
