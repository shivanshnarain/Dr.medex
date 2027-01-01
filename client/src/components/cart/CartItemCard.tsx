import React from "react";
import { Link } from "react-router-dom";
import { Plus, Minus, Trash2, Package } from "lucide-react";
import { CartItem } from "../../types";
import { useCurrency } from "../../context/CurrencyContext";
import { renderBrandTitle } from "../BrandTitle";
import { extractImageUrl, optimizeCloudinaryUrl } from "../../lib/imageUtils";

export interface CartItemCardProps {
  item: CartItem;
  onUpdateQuantity?: (productId: string, quantity: number) => void;
  onRemove?: (productId: string) => void;
  onItemClick?: () => void;
  showStepper?: boolean; // defaults to true
  showUnitPrice?: boolean; // show unit price separately on full cart step
  showBrand?: boolean;
  compact?: boolean;
  extraAction?: React.ReactNode;
  allocatedUnitINR?: number;
  allocatedLineINR?: number;
}

export const CartItemCard: React.FC<CartItemCardProps> = ({
  item,
  onUpdateQuantity,
  onRemove,
  onItemClick,
  showStepper = true,
  showUnitPrice = false,
  showBrand = false,
  compact = false,
  extraAction,
  allocatedUnitINR,
  allocatedLineINR
}) => {
  const { formatPrice, formatProductPrice, getProductPricingInfo, currentCountry, currentCurrency, locale, getSymbol } = useCurrency();
  const { product, quantity } = item;

  const serverCp = getProductPricingInfo(product);
  const marketOverride = product.marketPrices?.[currentCountry.code];
  const currUpper = (currentCurrency || "INR").toUpperCase();
  const hasMarketOverride = Boolean(
    marketOverride &&
    typeof marketOverride.price === "number" &&
    marketOverride.price > 0 &&
    (!marketOverride.currency || String(marketOverride.currency).toUpperCase() === currUpper)
  );
  const formattedLineTotal =
    typeof allocatedLineINR === "number" && allocatedLineINR > 0
      ? formatPrice(allocatedLineINR)
      : serverCp && typeof serverCp.unitPriceINR === "number" && serverCp.unitPriceINR > 0
      ? formatPrice(serverCp.unitPriceINR * quantity)
      : hasMarketOverride
      ? `${getSymbol()}${(currUpper === "JPY" ? Math.round((marketOverride!.price as number) * quantity) : Number(((marketOverride!.price as number) * quantity).toFixed(2))).toLocaleString(locale, {
          minimumFractionDigits: currUpper === "JPY" ? 0 : 2,
          maximumFractionDigits: currUpper === "JPY" ? 0 : 2
        })}`
      : formatPrice((product.basePrice || 0) * quantity);
  const formattedUnit =
    typeof allocatedUnitINR === "number" && allocatedUnitINR > 0
      ? formatPrice(allocatedUnitINR)
      : formatProductPrice(product, "sale");

  // Extract clean product image regardless of reviewStatus (visibility is independent of review status)
  const rawItemImage =
    (Array.isArray(product.images) && extractImageUrl(product.images[0])) ||
    extractImageUrl(product.primaryImage) ||
    (Array.isArray(product.galleryImages) && extractImageUrl(product.galleryImages[0])) ||
    "";
  const itemImage = rawItemImage ? optimizeCloudinaryUrl(rawItemImage, 600) : "";

  const availableStock =
    typeof product.stock === "number"
      ? product.stock
      : typeof (product as any).stockQuantity === "number"
      ? (product as any).stockQuantity
      : 100;
  const maxQty = Math.min(50, Math.max(1, availableStock));

  return (
    <div className="flex gap-3 sm:gap-4 items-start py-2.5 group w-full">
      {/* LEFT SIDE — PRODUCT IMAGE or Clean Image Pending Placeholder */}
      <Link
        to={`/product/${product.slug}`}
        onClick={onItemClick}
        className="shrink-0 block self-start max-w-[80px] sm:max-w-[100px] flex items-center justify-center"
      >
        {itemImage ? (
          <img
            src={itemImage}
            alt={product.title}
            loading="lazy"
            decoding="async"
            className="max-h-20 sm:max-h-24 w-auto h-auto max-w-full object-contain rounded-lg"
          />
        ) : (
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-neutral-50 border border-dashed border-neutral-200 flex flex-col items-center justify-center text-neutral-400 p-1">
            <Package size={18} className="text-neutral-300" />
            <span className="text-[9px] text-neutral-400 mt-0.5 text-center leading-tight">Pending</span>
          </div>
        )}
      </Link>

      {/* RIGHT SIDE — PRODUCT DETAILS */}
      <div className="flex-1 min-w-0 flex flex-col justify-between self-stretch">
        <div>
          {/* Product Title */}
          <div className="flex items-start justify-between gap-2">
            <Link
              to={`/product/${product.slug}`}
              onClick={onItemClick}
              className="text-sm sm:text-[15px] font-bold text-[#111111] hover:text-[#2D5A4A] leading-snug transition-colors flex-1 whitespace-normal break-words"
            >
              {renderBrandTitle(product.title)}
            </Link>

            {(!showStepper || !onUpdateQuantity) && onRemove && (
              <button
                type="button"
                onClick={() => onRemove(product.id)}
                className="p-1.5 -mr-1.5 -mt-0.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0"
                title="Remove item"
                aria-label="Remove item"
              >
                <Trash2 size={16} strokeWidth={2} />
              </button>
            )}
          </div>

          {/* Price + Unit Price */}
          <div className="mt-1.5 flex items-baseline gap-2.5 flex-wrap">
            <span className="text-sm sm:text-base font-extrabold text-[#2D5A4A] tabular-nums">
              {formattedLineTotal}
            </span>
            {showUnitPrice && quantity > 1 && (
              <span className="text-xs text-neutral-500 font-medium">
                ({formattedUnit} each)
              </span>
            )}
            {!showStepper && (
              <span className="text-xs text-neutral-500 font-medium ml-auto">
                Qty: <strong className="text-neutral-800">{quantity}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Bottom Row: Quantity Controls (Left) + Delete Icon (Right) */}
        {showStepper && onUpdateQuantity && (
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="inline-flex items-center border border-neutral-300 rounded-lg bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    if (quantity > 1) {
                      onUpdateQuantity(product.id, quantity - 1);
                    }
                  }}
                  disabled={quantity <= 1}
                  className="min-w-[32px] min-h-[32px] px-2 py-1 text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center"
                  title={quantity <= 1 ? "Minimum quantity is 1" : "Decrease quantity"}
                  aria-label="Decrease quantity"
                >
                  <Minus size={13} strokeWidth={2.5} />
                </button>
                <span className="px-2.5 py-0.5 text-xs font-bold text-[#111111] min-w-[28px] text-center select-none font-mono">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (quantity < maxQty) {
                      onUpdateQuantity(product.id, quantity + 1);
                    }
                  }}
                  disabled={quantity >= maxQty}
                  className="min-w-[32px] min-h-[32px] px-2 py-1 text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center"
                  title={
                    quantity >= maxQty
                      ? availableStock < 50
                        ? `Only ${availableStock} in stock`
                        : "Maximum allowed quantity is 50"
                      : "Increase quantity"
                  }
                  aria-label="Increase quantity"
                >
                  <Plus size={13} strokeWidth={2.5} />
                </button>
              </div>

              {/* Stock status indicator */}
              {availableStock < 50 && quantity >= availableStock ? (
                <span className="text-[11px] text-amber-700 font-semibold font-mono">
                  Only {availableStock} in stock
                </span>
              ) : quantity >= 50 ? (
                <span className="text-[11px] text-neutral-400 font-medium font-mono">
                  Max (50)
                </span>
              ) : null}

              {extraAction}
            </div>

            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(product.id)}
                className="min-w-[36px] min-h-[36px] p-1.5 -mr-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                title="Remove item"
                aria-label="Remove item"
              >
                <Trash2 size={17} strokeWidth={2} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
