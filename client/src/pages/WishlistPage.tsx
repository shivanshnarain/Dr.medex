import React, { useState } from "react";
import { Link } from "react-router-dom";
import { Heart, ArrowRight, ArrowLeft } from "lucide-react";
import { useWishlist } from "../context/WishlistContext";
import { useCart } from "../context/CartContext";
import { CartItemCard } from "../components/cart/CartItemCard";

export const WishlistPage: React.FC = () => {
  const { wishlist, toggleWishlist } = useWishlist();
  const { addToCart } = useCart();
  const [savedQuantities, setSavedQuantities] = useState<Record<string, number>>({});

  return (
    <div className="w-full min-h-[70vh] bg-white text-neutral-900 py-8 sm:py-12">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-xs text-neutral-500 mb-6">
          <Link to="/" className="hover:text-[#2D5A4A] transition-colors">Home</Link>
          <span>/</span>
          <span className="font-semibold text-neutral-900">Saved Equipment</span>
        </div>

        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-dotted border-[#7AA05A]/50">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-[#2D5A4A] tracking-tight flex items-center gap-3">
              <span>Saved Equipment</span>
              <span className="text-xs px-2.5 py-1 rounded-full bg-[#EAF5EF] text-[#2D5A4A] font-bold">
                {wishlist.length} {wishlist.length === 1 ? "Item" : "Items"}
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-neutral-500 mt-1">
              Review your saved clinical systems, models, and specifications.
            </p>
          </div>

          <Link
            to="/shop-all"
            className="inline-flex items-center gap-2 text-xs font-bold text-[#2D5A4A] hover:text-[#7AA05A] transition-colors self-start sm:self-auto"
          >
            <ArrowLeft size={14} />
            <span>Continue Shopping</span>
          </Link>
        </div>

        {/* Wishlist Items List or Empty State */}
        {wishlist.length === 0 ? (
          <div className="py-20 text-center max-w-md mx-auto">
            <div className="w-16 h-16 rounded-full bg-[#EAF5EF] flex items-center justify-center mx-auto mb-4 text-[#DC3D43]">
              <Heart size={28} className="fill-[#DC3D43]" />
            </div>
            <h2 className="text-lg font-bold text-neutral-900">Your saved equipment list is empty</h2>
            <p className="text-xs text-neutral-500 mt-2 mb-6">
              Save equipment while exploring our catalog by clicking the heart icon on any product.
            </p>
            <Link
              to="/shop-all"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#2D5A4A] hover:bg-[#23473a] text-white text-xs font-bold transition-all shadow-sm"
            >
              <span>Explore Products</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        ) : (
          <div className="pt-4 space-y-1">
            {wishlist.map((product, idx) => {
              const savedQty = savedQuantities[product.id] || 1;
              const brandedProduct = {
                ...product,
                title: /dr\.?\s*medex/i.test(product.title)
                  ? product.title
                  : `DR.MEDEX ${product.title}`
              };
              return (
                <React.Fragment key={product.id}>
                  {idx > 0 && (
                    <div className="border-b border-dotted border-[#7AA05A]/50 my-3.5" />
                  )}
                  <CartItemCard
                    item={{ product: brandedProduct, quantity: savedQty }}
                    showBrand={true}
                    showUnitPrice={true}
                    onUpdateQuantity={(productId, newQty) =>
                      setSavedQuantities((prev) => ({
                        ...prev,
                        [productId]: newQty
                      }))
                    }
                    onRemove={(productId) => {
                      const match = wishlist.find((w) => w.id === productId);
                      if (match) toggleWishlist(match);
                    }}
                    extraAction={
                      <button
                        type="button"
                        onClick={() => addToCart(product, savedQty)}
                        className="px-2.5 py-1 rounded-lg bg-[#EAF5EF] hover:bg-[#DCECE3] text-[#2D5A4A] text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        Move to Cart
                      </button>
                    }
                  />
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
