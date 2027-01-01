import React, { useState, useCallback, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShoppingCart, ArrowRight } from "lucide-react";
import { useCart } from "../context/CartContext";
import { useCurrency } from "../context/CurrencyContext";
import { CartItemCard } from "../components/cart/CartItemCard";
import { ConfirmCartDeleteDialog } from "../components/cart/ConfirmCartDeleteDialog";

export const CartPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    items,
    removeFromCart,
    updateQuantity,
    clearCart,
    baseSubtotalUSD,
    discountUSD
  } = useCart();
  const { formatPrice, currentCountry, currentCurrency } = useCurrency();
  const [shippingINR, setShippingINR] = useState<number>(0);
  const [shippingExplanation, setShippingExplanation] = useState<string>("");
  const [shippingIncludedInSubtotal, setShippingIncludedInSubtotal] = useState<boolean>(false);
  const [deliveryLabel, setDeliveryLabel] = useState<string>("FREE");
  const [deliverySubLabel, setDeliverySubLabel] = useState<string>("");
  const [quoteBlocked, setQuoteBlocked] = useState<boolean>(false);
  const [quoteBlockedMessage, setQuoteBlockedMessage] = useState<string>("");
  const [combinedSavingsINR, setCombinedSavingsINR] = useState<number>(0);
  const [dutiesNotice, setDutiesNotice] = useState<string>("");
  const [allocatedMap, setAllocatedMap] = useState<Record<string, { unitINR: number; lineINR: number }>>({});
  const [pendingDeleteProductId, setPendingDeleteProductId] = useState<string | null>(null);
  const [isDeletingItem, setIsDeletingItem] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (items.length === 0) {
      setShippingINR(0);
      setShippingExplanation("");
      setShippingIncludedInSubtotal(false);
      setDeliveryLabel("FREE");
      setDeliverySubLabel("");
      setQuoteBlocked(false);
      setQuoteBlockedMessage("");
      setCombinedSavingsINR(0);
      setDutiesNotice("");
      setAllocatedMap({});
      return;
    }
    fetch("/api/shipping/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map((it) => ({ productId: it.product.id, quantity: it.quantity })),
        shippingCountryCode: currentCountry?.code || "IN",
        currency: currentCurrency || "INR"
      })
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.success) {
          if (data.blocked) {
            setShippingINR(0);
            setShippingIncludedInSubtotal(false);
            setDeliveryLabel(data.deliveryLabel || "Quote Pending");
            setDeliverySubLabel("");
            setQuoteBlocked(true);
            setQuoteBlockedMessage(data.message || "Delivery quote pending for this destination or product.");
            setShippingExplanation("");
            setCombinedSavingsINR(0);
            setDutiesNotice("");
            setAllocatedMap({});
          } else {
            const shipINR = Number(data.shippingINR || 0);
            const included = Boolean(data.shippingIncludedInSubtotal);
            setQuoteBlocked(false);
            setQuoteBlockedMessage("");
            setShippingINR(shipINR);
            setShippingIncludedInSubtotal(included);
            setDeliveryLabel(data.deliveryLabel || (shipINR > 0 && !included ? "" : "FREE"));
            setDeliverySubLabel(data.deliverySubLabel || (included ? "Shipping Included" : ""));
            setShippingExplanation(typeof data.explanation === "string" ? data.explanation : "");
            setCombinedSavingsINR(Number(data.combinedShippingSavingsINR || 0));
            setDutiesNotice(typeof data.dutiesNotice === "string" ? data.dutiesNotice : "");
            const nextMap: Record<string, { unitINR: number; lineINR: number }> = {};
            for (const al of data.allocatedItems || []) {
              if (al?.productId) {
                nextMap[al.productId] = {
                  unitINR: Number(al.includedUnitPriceINR || 0),
                  lineINR: Number(al.includedLineTotalINR || 0)
                };
              }
            }
            setAllocatedMap(nextMap);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [items, currentCountry?.code, currentCurrency]);

  const handleRequestRemove = useCallback((productId: string) => {
    if (isDeletingItem) return;
    setPendingDeleteProductId(productId);
  }, [isDeletingItem]);

  const handleCancelDelete = useCallback(() => {
    if (isDeletingItem) return;
    setPendingDeleteProductId(null);
  }, [isDeletingItem]);

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDeleteProductId || isDeletingItem) return;
    setIsDeletingItem(true);
    try {
      removeFromCart(pendingDeleteProductId);
      setPendingDeleteProductId(null);
    } finally {
      setIsDeletingItem(false);
    }
  }, [pendingDeleteProductId, isDeletingItem, removeFromCart]);

  const displaySubtotalINR = shippingIncludedInSubtotal ? baseSubtotalUSD + shippingINR : baseSubtotalUSD;
  const finalSubtotalINR = Math.max(0, baseSubtotalUSD - discountUSD + shippingINR);
  const hasValidCartItems = items.length > 0 && items.every((it) => Boolean(it.product?.id) && it.quantity >= 1);

  if (items.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 sm:py-16 text-center space-y-4">
        <div className="w-20 h-20 bg-[#FAFAFA] border border-[#EAEAEA] rounded-full flex items-center justify-center mx-auto text-[#111111]">
          <ShoppingCart size={32} />
        </div>
        <h2 className="text-2xl font-bold text-[#111111]">Your Equipment Cart is Empty</h2>
        <p className="text-xs text-neutral-500 max-w-sm mx-auto leading-relaxed">
          You have not added any medical units to your cart. Explore our certified surgical lights, tables, and physiotherapy equipment.
        </p>
        <div className="pt-3">
          <Link
            to="/shop-all"
            className="inline-flex items-center gap-2 px-7 py-3 bg-[#7AA05A] hover:bg-[#2D5A4A] text-white font-bold rounded-xl text-xs transition-colors shadow-2xs"
          >
            <span>Explore Medical Equipment</span>
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-white min-h-[70vh] pt-6 sm:pt-8 pb-32 sm:pb-36">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Clean Minimal Cart Heading & Continue Shopping */}
        <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 mb-5 border-b border-dotted border-[#7AA05A]/50">
          <h1 className="text-2xl sm:text-3xl font-black text-[#2D5A4A] tracking-tight">
            My Cart
          </h1>

          <div className="flex items-center gap-4">
            <Link
              to="/shop-all"
              className="text-xs sm:text-sm font-semibold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline transition-colors"
            >
              Continue Shopping
            </Link>
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Are you sure you want to clear all items from your cart?")) {
                  clearCart();
                }
              }}
              className="text-xs text-neutral-400 hover:text-rose-600 hover:underline font-medium cursor-pointer shrink-0"
            >
              Clear All
            </button>
          </div>
        </div>

        {/* Flat non-card shopping-cart list separated by thin green dotted lines */}
        <div className="space-y-1">
          {items.map((item, idx) => (
            <React.Fragment key={item.product.id}>
              {idx > 0 && (
                <div className="border-b border-dotted border-[#7AA05A]/50 my-3.5" />
              )}
              <CartItemCard
                item={item}
                allocatedUnitINR={allocatedMap[item.product.id]?.unitINR}
                allocatedLineINR={allocatedMap[item.product.id]?.lineINR}
                showBrand={false}
                showUnitPrice={true}
                onUpdateQuantity={updateQuantity}
                onRemove={handleRequestRemove}
              />
            </React.Fragment>
          ))}
        </div>

        {/* Thin green dotted separator above minimal cart summary */}
        <div className="border-b border-dotted border-[#7AA05A]/50 my-5" />

        {/* Clean Cart Totals (Subtotal, Delivery Charge, Final Total — no promo or placeholder tax) */}
        <div className="space-y-2.5 text-sm">
          <div className="flex items-center justify-between text-neutral-600">
            <span>Subtotal</span>
            <span className="font-semibold text-[#171717] tabular-nums">
              {formatPrice(displaySubtotalINR)}
            </span>
          </div>
          {discountUSD > 0 && (
            <div className="flex items-center justify-between text-emerald-700">
              <span>Discount</span>
              <span className="font-semibold tabular-nums">−{formatPrice(discountUSD)}</span>
            </div>
          )}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-neutral-600">
              <span>Delivery</span>
              {quoteBlocked ? (
                <span className="font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[11px] uppercase tracking-wide">
                  Quote Pending
                </span>
              ) : shippingIncludedInSubtotal ? (
                <span className="flex items-center gap-1.5">
                  <span className="font-bold text-[#2D5A4A] uppercase text-xs tracking-wide">
                    {deliveryLabel || "FREE"}
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    ({deliverySubLabel || "Shipping Included"})
                  </span>
                </span>
              ) : shippingINR > 0 ? (
                <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(shippingINR)}</span>
              ) : (
                <span className="font-bold text-[#2D5A4A] uppercase text-xs tracking-wide">FREE</span>
              )}
            </div>
            {quoteBlocked && quoteBlockedMessage && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                {quoteBlockedMessage}
              </p>
            )}
            {!quoteBlocked && shippingExplanation && (
              <p className="text-[11px] text-neutral-500 leading-snug">{shippingExplanation}</p>
            )}
          </div>
          {combinedSavingsINR > 0 && (
            <div className="flex items-center justify-between text-xs text-[#2D5A4A]">
              <span>Combined Multi-Item Shipping Consolidation</span>
              <span className="font-semibold">Included (Saved {formatPrice(combinedSavingsINR)})</span>
            </div>
          )}
          <div className="pt-3 border-t border-dotted border-[#7AA05A]/50 flex items-baseline justify-between">
            <span className="text-lg sm:text-xl font-extrabold text-[#DC2626]">Total</span>
            <span className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums">
              {formatPrice(finalSubtotalINR)}
            </span>
          </div>
          {!quoteBlocked && dutiesNotice && (
            <p className="text-[11px] text-neutral-500 leading-snug pt-1">{dutiesNotice}</p>
          )}
        </div>
      </div>

      {/* Fixed Bottom Checkout Action Bar */}
      <div
        className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-neutral-200 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] pt-3"
        style={{
          paddingBottom: "max(0.875rem, env(safe-area-inset-bottom, 0px))",
          paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
          paddingRight: "max(1rem, env(safe-area-inset-right, 0px))"
        }}
        role="region"
        aria-label="Cart checkout action bar"
      >
        <div className="max-w-4xl mx-auto sm:px-2 lg:px-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-neutral-500">
              TOTAL AMOUNT
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums leading-tight truncate">
              {formatPrice(finalSubtotalINR)}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!hasValidCartItems) return;
              navigate("/checkout?step=2&initiateLocation=1", { state: { fromCheckoutIntent: true } });
            }}
            disabled={!hasValidCartItems}
            className="py-3.5 px-7 sm:px-10 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-extrabold rounded-xl text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          >
            <span>CHECKOUT</span>
            <ArrowRight size={17} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      <ConfirmCartDeleteDialog
        isOpen={Boolean(pendingDeleteProductId)}
        isDeleting={isDeletingItem}
        onCancel={handleCancelDelete}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
