import { Category } from "../../../types";

export interface GlobalProductConfig {
  defaultSortOrder: "newest" | "price_asc" | "price_desc" | "featured";
  productsPerPage: number;
  showOutOfStockProducts: boolean;
  defaultStockStatus: "IN_STOCK" | "MADE_TO_ORDER" | "OUT_OF_STOCK";
  outOfStockBehavior: "SHOW_BADGE" | "HIDE_FROM_LISTING" | "CONTACT_TO_ORDER";
  defaultProductVisibility: "ACTIVE" | "INACTIVE";
  categoryVisibility: "ALL_ACTIVE" | "ACTIVE_WITH_PRODUCTS";
  searchBehavior: "TITLE_ONLY" | "TITLE_SKU" | "TITLE_SKU_MODEL_APP";
  enforceSkuUniqueness: boolean;
  requireDescriptionsAndSpecs: boolean;
  enforceMediaDimensions: boolean;
  showFeaturedBadges: boolean;
  showBestsellerBadges: boolean;
  seoTitleSuffix: string;
  defaultMetaDescription: string;
  sitemapInclusion: "ACTIVE_AND_APPROVED_ONLY" | "ALL_ACTIVE";
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface ProductTypeItem {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  displayOrder: number;
}

export interface ClinicalApplicationItem {
  id: string;
  name: string;
  slug: string;
  active: boolean;
}

export interface ProductModelRecord {
  id: string;
  productId: string;
  productTitle?: string;
  brand: string;
  modelName: string;
  modelNumber: string;
  internalSku: string;
  variantName: string;
  variantCode: string;
  mountingType: string;
  configurationType: string;
  status: "ACTIVE" | "INACTIVE";
  updatedAt?: string;
}

export interface InventoryRecord {
  productId: string;
  title: string;
  sku: string;
  modelNumber: string;
  category: string;
  categoryName: string;
  variant: string;
  stockQuantity: number;
  reservedStock: number;
  soldQuantity: number;
  availableQuantity: number;
  reorderThreshold: number;
  warehouseLocation: string;
  stockStatus: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" | "MADE_TO_ORDER" | "DISCONTINUED";
  updatedAt?: string | null;
}

export interface ProductDocumentRecord {
  id: string;
  name: string;
  documentType: string;
  productId: string;
  productSku?: string;
  productTitle?: string;
  modelId?: string | null;
  fileUrl: string;
  publicId?: string | null;
  mimeType: string;
  sizeBytes?: number;
  version: string;
  issueDate: string;
  expiryDate?: string | null;
  visibility: "public" | "admin";
  status: "active" | "draft" | "expired";
  effectiveStatus?: string;
  isExpired?: boolean;
  verified: boolean;
  updatedAt?: string;
}

export interface CategoryWithCounts extends Category {
  description?: string;
  totalProducts?: number;
  publishedProducts?: number;
  displayOrder?: number;
}

export { ProductSelectorBox } from "./ProductSelectorBox";
