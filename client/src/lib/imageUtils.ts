/**
 * Cloudinary and product image normalization helpers.
 * Uses only standardized width buckets to avoid redundant transforms and maximize browser HTTP cache reuse.
 */

export function extractImageUrl(item: unknown): string {
  if (!item) return "";
  if (typeof item === "string") return item.trim();
  if (typeof item === "object" && item !== null) {
    const obj = item as Record<string, unknown>;
    const candidate = obj.secureUrl || obj.secure_url || obj.url || obj.src || "";
    return typeof candidate === "string" ? candidate.trim() : "";
  }
  return "";
}

/**
 * Injects Cloudinary automatic format/quality optimization (and optional bounded width)
 * onto raw res.cloudinary.com `/image/upload/` URLs when no transform segment is present.
 * Leaves already-transformed Cloudinary URLs and non-Cloudinary URLs untouched.
 */
export function optimizeCloudinaryUrl(rawUrl: string, targetWidth?: number): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.includes("res.cloudinary.com/") || !trimmed.includes("/image/upload/")) {
    return trimmed;
  }

  const [baseAndQuery, hash] = trimmed.split("#");
  const [urlWithoutQuery, query] = baseAndQuery.split("?");
  const marker = "/image/upload/";
  const idx = urlWithoutQuery.indexOf(marker);
  if (idx === -1) return trimmed;

  const prefix = urlWithoutQuery.slice(0, idx + marker.length);
  const rest = urlWithoutQuery.slice(idx + marker.length);
  const firstSegment = rest.split("/")[0] || "";

  // Preserve URLs that already contain Cloudinary transformation directives
  if (firstSegment && !/^v\d+$/.test(firstSegment) && (firstSegment.includes("_") || firstSegment.includes(","))) {
    return trimmed;
  }

  const transforms = targetWidth
    ? `f_auto,q_auto,w_${targetWidth},c_limit`
    : "f_auto,q_auto";

  let result = `${prefix}${transforms}/${rest}`;
  if (query) result += `?${query}`;
  if (hash) result += `#${hash}`;
  return result;
}

/**
 * Generates responsive srcset candidates using standardized Cloudinary width buckets.
 */
export function getCloudinarySrcSet(rawUrl: string, widths: number[] = [400, 600]): string | undefined {
  if (!rawUrl || typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed.includes("res.cloudinary.com/") || !trimmed.includes("/image/upload/")) {
    return undefined;
  }
  const entries = widths
    .map((w) => {
      const url = optimizeCloudinaryUrl(trimmed, w);
      return url ? `${url} ${w}w` : "";
    })
    .filter(Boolean);
  return entries.length > 0 ? entries.join(", ") : undefined;
}

export const REQUIRED_PRODUCT_IMAGE_WIDTH = 1024;
export const REQUIRED_PRODUCT_IMAGE_HEIGHT = 1536;

export interface ImageDimensionCheckResult {
  valid: boolean;
  width: number | null;
  height: number | null;
  reason?: string;
}

export function formatInvalidDimensionsMessage(width: number | null, height: number | null): string {
  if (width !== null && height !== null && width > 0 && height > 0) {
    return `Invalid Image Dimensions. Only images of exactly ${REQUIRED_PRODUCT_IMAGE_WIDTH} × ${REQUIRED_PRODUCT_IMAGE_HEIGHT} pixels (2:3 ratio) are accepted. Your uploaded image is ${width} × ${height} pixels. Please select a correctly sized image.`;
  }
  return `Invalid Image Dimensions. Only images of exactly ${REQUIRED_PRODUCT_IMAGE_WIDTH} × ${REQUIRED_PRODUCT_IMAGE_HEIGHT} pixels (2:3 ratio) are accepted. Your uploaded image has unreadable dimensions. Please select a correctly sized image.`;
}

/**
 * Reads original image pixel dimensions directly from the selected File
 * without cropping, stretching, resizing, or modifying the image.
 */
export function readOriginalImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    img.onerror = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
      resolve(null);
    };
    img.src = objectUrl;
  });
}

export async function validateProductImageDimensions(file: File): Promise<ImageDimensionCheckResult> {
  const dims = await readOriginalImageDimensions(file);
  if (!dims) {
    return {
      valid: false,
      width: null,
      height: null,
      reason: formatInvalidDimensionsMessage(null, null)
    };
  }
  const valid =
    dims.width === REQUIRED_PRODUCT_IMAGE_WIDTH &&
    dims.height === REQUIRED_PRODUCT_IMAGE_HEIGHT;
  return {
    valid,
    width: dims.width,
    height: dims.height,
    reason: valid
      ? undefined
      : formatInvalidDimensionsMessage(dims.width, dims.height)
  };
}


