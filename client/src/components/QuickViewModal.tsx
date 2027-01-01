import React, { useState } from "react";
import { Link } from "react-router-dom";
import { X, ShoppingCart, Heart, ArrowRight, Check, FileText, Package } from "lucide-react";
import { Product } from "../types";
import { useCurrency } from "../context/CurrencyContext";
import { useCart } from "../context/CartContext";
import { useWishlist } from "../context/WishlistContext";
import { optimizeCloudinaryUrl, extractImageUrl } from "../lib/imageUtils";
import { renderBrandTitle } from "./BrandTitle";

interface QuickViewModalProps {
  product: Product | null;
  onClose: () => void;
  onOpenQuote: (product: Product) => void;
}

export const QuickViewModal: React.FC<QuickViewModalProps> = ({ product, onClose, onOpenQuote }) => {
  const { formatProductPrice, getProductPricingInfo, isDestinationReady } = useCurrency();
  const { addToCart } = useCart();
  const { toggleWishlist, isInWishlist } = useWishlist();

  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [hoveredThumbnailIndex, setHoveredThumbnailIndex] = useState<number | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [isAdded, setIsAdded] = useState(false);

  if (!product) return null;

  const handleAddToCart = () => {
    addToCart(product, quantity);
    setIsAdded(true);
    setTimeout(() => setIsAdded(false), 1500);
  };

  const isSaved = isInWishlist(product.id);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex min-h-screen items-center justify-center p-4 text-center sm:p-6">
        <div onClick={onClose} className="fixed inset-0 bg-[#000000]/60 backdrop-blur-xs transition-opacity" />

        <div className="relative transform overflow-hidden rounded-2xl bg-white text-left shadow-2xl transition-all sm:my-8 sm:w-full sm:max-w-3xl animate-in zoom-in-95 duration-200 border border-[#EAEAEA]">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 z-10 p-2 text-neutral-400 hover:text-[#111111] bg-white/90 rounded-full hover:bg-neutral-100 transition-colors border border-[#EAEAEA]"
          >
            <X size={18} />
          </button>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 p-6 sm:p-8">
            {/* Gallery Column */}
            <div>
              <div className="aspect-square bg-[#F9F9F9] rounded-xl overflow-hidden border border-[#EAEAEA] mb-3 relative flex items-center justify-center p-4">
                {Array.isArray(product.images) &&
                product.images.length > 0 ? (
                  <img
                    src={optimizeCloudinaryUrl(extractImageUrl(product.images[activeImageIndex] || product.images[0]), 600)}
                    alt={product.title}
                    className="w-full h-full object-contain object-center transition-all duration-300"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-neutral-400">
                    <Package className="w-10 h-10 stroke-[1.2] text-neutral-300 mb-1.5" />
                    <span className="text-xs font-semibold text-neutral-600">{product.brand || "DR.MEDEX"}</span>
                  </div>
                )}
                <span className="absolute top-3 left-3 bg-white/95 text-[#111111] text-3xs font-bold px-2.5 py-1 rounded-md border border-[#EAEAEA] tracking-wider">
                  ISO 13485 CERTIFIED
                </span>
              </div>

              {/* Thumbnails */}
              {Array.isArray(product.images) && product.images.length > 1 && (
                <div className="flex gap-2.5 items-center">
                  {product.images.map((img, idx) => {
                    const isSelected = activeImageIndex === idx;
                    const isHovered = hoveredThumbnailIndex === idx;
                    const showShade = isSelected || isHovered;

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setActiveImageIndex(idx);
                          setHoveredThumbnailIndex(null);
                        }}
                        onMouseEnter={() => setHoveredThumbnailIndex(idx)}
                        onMouseLeave={() => setHoveredThumbnailIndex(null)}
                        className="p-1 m-0 border-0 bg-transparent cursor-pointer shrink-0 inline-flex items-center justify-center focus:outline-none focus-visible:ring-1 focus-visible:ring-[#7AA05A] rounded-[10px]"
                        aria-label={`View angle ${idx + 1}`}
                      >
                        <img
                          src={img}
                          alt={`Angle ${idx + 1}`}
                          className={`block max-w-[56px] max-h-[56px] w-auto h-auto object-contain rounded-[8px] select-none opacity-100 transition-all duration-200 ease-out ${
                            showShade
                              ? "border-[2px] border-[#7AA05A] shadow-[0_2px_6px_rgba(0,0,0,0.08)] scale-[1.05]"
                              : "border border-[#D9D9D9] shadow-[0_1px_3px_rgba(0,0,0,0.06)] scale-100"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Product Summary Column */}
            <div className="flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 mb-1.5 text-3xs text-neutral-500 uppercase tracking-wider font-semibold">
                  <span className="text-[#111111] font-bold">{product.brand}</span>
                  <span>•</span>
                  <span className="font-mono text-neutral-400">SKU: {product.sku}</span>
                </div>

                <h3 className="text-lg font-bold text-[#111111] leading-snug break-words">
                  {renderBrandTitle(product.title)}
                </h3>

                {/* Price Display */}
                <div className="mt-3 space-y-1.5">
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    {!isDestinationReady ? (
                      <span className="inline-block h-7 w-28 rounded bg-neutral-100 animate-pulse" />
                    ) : (
                      <>
                        <span className="text-2xl font-black text-[#111111]">
                          {formatProductPrice(product, "sale")}
                        </span>
                        {product.originalPrice && (
                          <span className="text-xs text-neutral-400 line-through">
                            {formatProductPrice(product, "regular")}
                          </span>
                        )}
                      </>
                    )}
                    <span className="text-3xs font-semibold px-2 py-0.5 bg-[#EAF5EF] text-[#145A38] rounded-md border border-[#1F7A4D]/20">
                      In Stock ({product.stock} units)
                    </span>
                  </div>
                  {isDestinationReady && (() => {
                    const qCp = getProductPricingInfo(product);
                    if (qCp?.shippingIncluded) {
                      return (
                        <div className="text-[11px] font-bold text-[#2D5A4A]">
                          ✓ {qCp.deliveryBadge || "Free International Shipping"} ({qCp.deliverySubLabel || "Shipping Included"})
                        </div>
                      );
                    }
                    if (qCp?.quoteRequired) {
                      return (
                        <div className="text-[11px] font-semibold text-amber-800">
                          {qCp.deliveryBadge || "Shipping Quote Required"} — {qCp.deliverySubLabel || "Verify destination or weight"}
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>

                <p className="text-xs text-neutral-600 mt-3 leading-relaxed break-words">
                  {product.shortDescription}
                </p>

                {/* Key Spec Snippet */}
                <div className="mt-4 p-3.5 bg-[#FAFAFA] rounded-xl border border-[#EAEAEA] text-xs space-y-1.5">
                  <div className="text-3xs font-bold text-neutral-500 uppercase tracking-wider mb-1.5">
                    Key Specifications
                  </div>
                  {Object.entries(product.specifications).slice(0, 3).map(([key, val]) => (
                    <div key={key} className="flex justify-between text-neutral-700 text-2xs">
                      <span className="text-neutral-500">{key}:</span>
                      <span className="font-semibold text-right text-[#111111]">{val}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions */}
              <div className="mt-6 pt-4 border-t border-[#EAEAEA] space-y-3.5">
                <div className="flex items-center gap-3">
                  <div className="flex items-center border border-[#EAEAEA] rounded-lg bg-white">
                    <button
                      type="button"
                      onClick={() => setQuantity(Math.max(1, quantity - 1))}
                      className="px-3 py-2 text-neutral-500 hover:text-[#111111] hover:bg-[#F7F7F7] rounded-l-lg font-bold"
                    >
                      -
                    </button>
                    <span className="px-3 py-2 text-xs font-bold text-[#111111]">{quantity}</span>
                    <button
                      type="button"
                      onClick={() => setQuantity(quantity + 1)}
                      className="px-3 py-2 text-neutral-500 hover:text-[#111111] hover:bg-[#F7F7F7] rounded-r-lg font-bold"
                    >
                      +
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddToCart}
                    className={`flex-1 py-3 px-4 rounded-lg font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer ${
                      isAdded
                        ? "bg-[#2D5A4A] text-white"
                        : "bg-[#7AA05A] hover:bg-[#688a4c] text-white"
                    }`}
                  >
                    {isAdded ? <Check size={16} /> : <ShoppingCart size={16} />}
                    <span>{isAdded ? "Added to Cart" : "Add to Cart"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleWishlist(product)}
                    className={`p-3 rounded-lg border transition-colors ${
                      isSaved ? "bg-rose-50 border-[#E32636]/30 text-[#E32636]" : "border-[#EAEAEA] text-neutral-400 hover:text-[#E32636] hover:bg-neutral-50"
                    }`}
                    title="Save to Wishlist"
                  >
                    <Heart size={18} fill={isSaved ? "#E32636" : "none"} className={isSaved ? "text-[#E32636]" : ""} />
                  </button>
                </div>

                <div className="flex items-center justify-end text-xs pt-1">
                  <Link
                    to={`/product/${product.slug}`}
                    onClick={onClose}
                    className="text-neutral-600 font-semibold hover:text-[#111111] flex items-center gap-1 text-2xs transition-colors"
                  >
                    <span>Full Technical Datasheet</span>
                    <ArrowRight size={13} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
