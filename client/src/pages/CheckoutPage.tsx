import React, { useState, useEffect, useRef, useMemo } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Truck,
  Printer,
  ShieldCheck,
  AlertCircle,
  MapPin,
  User,
  Loader2,
  ChevronRight,
  Check,
  X,
  Clock,
  RefreshCw,
  ShoppingCart,
  FileText,
  Edit3
} from "lucide-react";
import { useCart } from "../context/CartContext";
import { useCurrency, formatCurrencyAmount } from "../context/CurrencyContext";
import { useAuth } from "../context/AuthContext";
import { buyNowLocationController } from "../services/buyNowLocationController";
import { CartItemCard } from "../components/cart/CartItemCard";
import { ConfirmCartDeleteDialog } from "../components/cart/ConfirmCartDeleteDialog";
import { InternationalPhoneInput } from "../components/InternationalPhoneInput";
import { SmartLocationPrompt, ResolvedLocationData } from "../components/SmartLocationPrompt";
import { AmazonCascadingAddressForm } from "../components/AmazonCascadingAddressForm";
import { renderBrandTitle } from "../components/BrandTitle";
import {
  getCountryByCode,
  GeoCountry,
  validatePostalCode
} from "../data/geo/geoService";
import { Order, ShippingAddress } from "../types";

declare global {
  interface Window {
    paypal?: any;
    Razorpay?: any;
  }
}

interface ProviderEligibilityInfo {
  eligible: boolean;
  currency: string | null;
  mode?: string;
  reason: string;
}

interface PaymentEligibilityResult {
  merchantCountry: string;
  shippingCountryCode: string;
  billingCountryCode: string;
  transactionType: string;
  eligibleProviders: Array<"RAZORPAY" | "PAYPAL" | "COD_TEST">;
  providers: {
    RAZORPAY: ProviderEligibilityInfo;
    PAYPAL: ProviderEligibilityInfo;
    COD_TEST?: ProviderEligibilityInfo;
  };
  unavailableReason: string | null;
}

interface ActivePaymentSession {
  orderNumber: string;
  checkoutSessionId: string;
  paymentExpiresAt: string;
  clockOffsetMs: number;
  pricing: {
    baseSubtotalINR: number;
    discountINR: number;
    shippingINR: number;
    taxINR?: number;
    grandTotalINR: number;
    subtotal: number;
    discount: number;
    shipping: number;
    tax?: number;
    grandTotal: number;
    currency: string;
    displayCurrency?: string;
    appliedCoupon?: string | null;
  };
  eligibility: PaymentEligibilityResult;
}

const GUEST_CHECKOUT_STORAGE_KEY = "drmedex_guest_checkout_v4";
const SESSION_ID_STORAGE_KEY = "drmedex_checkout_session_id";
const ACTIVE_ORDER_STORAGE_KEY = "drmedex_payment_session_order";

function getOrCreateCheckoutSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = `chk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(SESSION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `chk-${Date.now()}`;
  }
}

// Official PayPal Brand Logo (Authentic Transparent Asset + Brand Wordmark)
const PayPalBrandLogo: React.FC<{ className?: string }> = ({ className = "h-7 w-auto" }) => (
  <span className="inline-flex items-center gap-1.5 shrink-0" aria-label="PayPal">
    <img
      src="/images/paypal-logo.png"
      alt="PayPal"
      className={`${className} object-contain`}
    />
    <span className="text-[19px] font-black tracking-tight leading-none select-none">
      <span className="text-[#003087]">Pay</span>
      <span className="text-[#0079C1]">Pal</span>
    </span>
  </span>
);

// Official Razorpay Authentic Brand Mark (Transparent PNG Asset)
const RazorpayBrandMark: React.FC<{ className?: string }> = ({ className = "h-7 w-auto" }) => (
  <img
    src="/images/razorpay-logo.png"
    alt="Razorpay"
    className={`${className} object-contain shrink-0`}
  />
);

// Borderless Colourful Payment Category Icons for Step 3 Pay Online Section (UPI, Debit Card, Net Banking)
const UpiMethodIcon: React.FC = () => (
  <svg className="w-8 h-8" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M14.5 6L23.5 18L14.5 30H9L18 18L9 6H14.5Z" fill="#097939" />
    <path d="M21 6L30 18L21 30H15.5L24.5 18L15.5 6H21Z" fill="#ED7524" />
  </svg>
);

const DebitCardMethodIcon: React.FC = () => (
  <svg className="w-8 h-8" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="3" y="7" width="30" height="22" rx="4" fill="#1D4ED8" />
    <rect x="3" y="12" width="30" height="4" fill="#0F172A" />
    <rect x="7" y="19" width="7.5" height="5" rx="1" fill="#F59E0B" />
    <circle cx="24.5" cy="22.5" r="2.75" fill="#EB001B" />
    <circle cx="27.5" cy="22.5" r="2.75" fill="#F79E1B" fillOpacity="0.92" />
  </svg>
);

const NetBankingMethodIcon: React.FC = () => (
  <svg className="w-8 h-8" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <polygon points="18,4 32,12 4,12" fill="#072654" />
    <rect x="7" y="14" width="4" height="11" rx="1" fill="#2B84EA" />
    <rect x="16" y="14" width="4" height="11" rx="1" fill="#2B84EA" />
    <rect x="25" y="14" width="4" height="11" rx="1" fill="#2B84EA" />
    <rect x="4" y="27" width="28" height="3.5" rx="1.5" fill="#072654" />
  </svg>
);

// Authentic Supported Payment SVG Logos Row for Razorpay Card (consistent proportions, official brand colors)
const RazorpaySupportedLogosRow: React.FC = () => (
  <div className="flex items-center justify-between sm:justify-start gap-3 sm:gap-4 pt-3 mt-3 border-t border-[#2B84EA]/15 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
    {/* PhonePe Authentic SVG Logo */}
    <span className="inline-flex items-center gap-1.5 shrink-0" title="PhonePe">
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="#5F259F" />
        <path d="M6.5 8.5H17.5M14.2 8.5V16.8M14.2 10.6C13.6 10.3 12.9 10.2 12.1 10.2C10.1 10.2 8.7 11.4 8.7 13.1C8.7 14.7 10.1 15.8 11.9 15.8C12.8 15.8 13.6 15.4 14.2 14.9" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12.2 5.4L14.3 8.4" stroke="#FFFFFF" strokeWidth="1.65" strokeLinecap="round" />
      </svg>
      <span className="text-[11px] font-bold text-[#5F259F]">PhonePe</span>
    </span>

    {/* Google Pay SVG Logo */}
    <span className="inline-flex items-center gap-1 shrink-0" title="Google Pay">
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5c-.2 1.2-.9 2.3-2 3v2.5h3.2c1.9-1.7 3.1-4.3 3.1-7.3z" fill="#4285F4" />
        <path d="M12 22c2.7 0 5-.9 6.7-2.5l-3.2-2.5c-.9.6-2.1 1-3.5 1-2.7 0-5-1.8-5.8-4.3H2.9v2.6C4.6 19.7 8 22 12 22z" fill="#34A853" />
        <path d="M6.2 13.7c-.2-.6-.3-1.2-.3-1.7s.1-1.1.3-1.7V7.7H2.9C2.3 9 2 10.5 2 12s.3 3 .9 4.3l3.3-2.6z" fill="#FBBC05" />
        <path d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8 2 4.6 4.3 2.9 7.7l3.3 2.6C7 7.8 9.3 6 12 6z" fill="#EA4335" />
      </svg>
      <span className="text-[11px] font-bold text-[#3C4043]">GPay</span>
    </span>

    {/* Paytm Authentic SVG Badge */}
    <span className="inline-flex items-center shrink-0" title="Paytm">
      <svg className="h-4 w-auto" viewBox="0 0 64 20" fill="none" aria-hidden="true">
        <path d="M2 14V4h4.4c2.1 0 3.4 1.1 3.4 2.9 0 1.9-1.3 3-3.4 3H4.3V14H2zm2.3-6h1.9c.9 0 1.4-.4 1.4-1.1s-.5-1.1-1.4-1.1H4.3V8zm6.7 6c-1.4 0-2.3-.8-2.3-2 0-1.3 1-2.1 2.7-2.2l1.6-.1v-.3c0-.7-.4-1-1.2-1-.6 0-1.1.2-1.4.6l-1.5-.9c.6-.9 1.6-1.4 3-1.4 2 0 3.2 1 3.2 2.9V14h-2.1v-.8c-.5.6-1.2.9-2 .9zm.6-1.6c.8 0 1.4-.5 1.4-1.2v-.4l-1.3.1c-.7 0-1.1.3-1.1.8 0 .4.4.7 1 .7zm6.7 4.2l.8-2.1-2.7-7.7h2.3l1.5 5 1.5-5h2.2l-3.4 9.8h-2.2z" fill="#002970" />
        <path d="M30.5 14.1c-1.7 0-2.5-.8-2.5-2.5V8.5h-1.2V6.8H28V4.8h2.2v2h1.6v1.7h-1.6v2.9c0 .6.3.9.9.9.3 0 .5 0 .8-.1v1.7c-.4.1-.9.2-1.4.2zm3-.1V6.8h2.1v.9c.5-.7 1.2-1.1 2.1-1.1 1 0 1.7.4 2.1 1.2.6-.8 1.4-1.2 2.4-1.2 1.5 0 2.5 1 2.5 2.7V14h-2.2V9.7c0-.9-.4-1.4-1.1-1.4-.8 0-1.2.6-1.2 1.5V14h-2.1V9.7c0-.9-.4-1.4-1.1-1.4-.8 0-1.3.6-1.3 1.5V14h-2.2z" fill="#00BAF2" />
        <rect x="2" y="16.5" width="43" height="2" rx="1" fill="#00BAF2" />
      </svg>
    </span>

    {/* UPI */}
    <span className="inline-flex items-center gap-0.5 shrink-0" title="UPI">
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9.5 4L15 12L9.5 20H6L11.5 12L6 4H9.5Z" fill="#097939" />
        <path d="M14.5 4L20 12L14.5 20H11L16.5 12L11 4H14.5Z" fill="#ED7524" />
      </svg>
      <span className="text-[10px] font-extrabold text-neutral-700">UPI</span>
    </span>

    {/* Debit / Credit Cards (Visa & Mastercard) */}
    <span className="inline-flex items-center gap-1 shrink-0" title="Debit & Credit Cards">
      <svg className="w-6 h-4" viewBox="0 0 32 20" fill="none" aria-hidden="true">
        <rect width="32" height="20" rx="3" fill="#1A1F71" />
        <circle cx="19" cy="10" r="4.2" fill="#EB001B" />
        <circle cx="24" cy="10" r="4.2" fill="#F79E1B" fillOpacity="0.92" />
        <path d="M5 13.5L7 6.5H9.2L7.2 13.5H5ZM10.8 6.5L9.2 13.5H7.2" fill="#FFFFFF" />
      </svg>
      <span className="text-[10px] font-semibold text-neutral-700">Cards</span>
    </span>

    {/* Net Banking */}
    <span className="inline-flex items-center gap-1 shrink-0" title="Net Banking">
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <polygon points="12,3 22,8.5 2,8.5" fill="#0C2340" />
        <rect x="4.5" y="10" width="2.5" height="7" fill="#2B84EA" />
        <rect x="10.75" y="10" width="2.5" height="7" fill="#2B84EA" />
        <rect x="17" y="10" width="2.5" height="7" fill="#2B84EA" />
        <rect x="2.5" y="18.5" width="19" height="2.5" rx="1" fill="#0C2340" />
      </svg>
      <span className="text-[10px] font-semibold text-neutral-700">NetBanking</span>
    </span>
  </div>
);

export const CheckoutPage: React.FC = () => {
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const { items, appliedCoupon, clearCart, updateQuantity, removeFromCart } = useCart();
  const { currentCountry, currentCurrency, formatPrice, exchangeRates, setCountry } = useCurrency();
  const { user, firebaseUser, signIn } = useAuth();

  const getCodTestAuthHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    const adminTok =
      localStorage.getItem("drmedex_admin_session_token") ||
      sessionStorage.getItem("drmedex_admin_session_token") ||
      localStorage.getItem("drmedex_admin_token") ||
      sessionStorage.getItem("drmedex_admin_token") ||
      "";
    if (adminTok) headers["x-admin-token"] = adminTok;
    if (firebaseUser) {
      try {
        const fbToken = await firebaseUser.getIdToken();
        if (fbToken) headers["x-firebase-token"] = fbToken;
      } catch {
        // Ignore Firebase token fetch failure
      }
    }
    return headers;
  };

  // Primary 3-step checkout state: 1 = CART, 2 = CHECKOUT, 3 = PAYMENT
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("paypal_return") === "1" || params.get("paypal_cancel") === "1") {
      return 3;
    }
    if (params.get("step") === "2" || params.get("step") === "checkout") {
      return 2;
    }
    if (params.get("step") === "3" || params.get("step") === "payment") {
      return 3;
    }
    try {
      const savedStep = sessionStorage.getItem("drmedex_checkout_step");
      if (savedStep === "2") return 2;
      if (savedStep === "3") return 3;
    } catch {}
    return 1;
  });

  // Internal Payment sub-view inside Step 3 (NOT a fourth step)
  const [paymentSubView, setPaymentSubView] = useState<"details" | "providers">("details");

  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isInitializingSession, setIsInitializingSession] = useState(false);
  const [isRazorpayLoading, setIsRazorpayLoading] = useState(false);
  const [isPaypalLoading, setIsPaypalLoading] = useState(false);
  const [isCodTestLoading, setIsCodTestLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Optional Sign In modal in Step 2 (so existing buyers can sign in without blocking guests)
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");

  // Customer Contact Details (Section A — Step 2 CHECKOUT)
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  // Delivery Address Details (Section B — Step 2 CHECKOUT)
  const [countryCode, setCountryCode] = useState<string>(currentCountry?.code || "IN");
  const [state, setState] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [city, setCity] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState(""); // Apartment / Suite / Department
  const [taxId, setTaxId] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [serverShippingINR, setServerShippingINR] = useState<number>(0);
  const [shippingExplanation, setShippingExplanation] = useState<string>("");
  const [shippingIncludedInSubtotal, setShippingIncludedInSubtotal] = useState<boolean>(false);
  const [deliveryDisplayLabel, setDeliveryDisplayLabel] = useState<string>("FREE");
  const [deliveryDisplaySubLabel, setDeliveryDisplaySubLabel] = useState<string>("");
  const [quoteBlocked, setQuoteBlocked] = useState<boolean>(false);
  const [quoteBlockedMessage, setQuoteBlockedMessage] = useState<string>("");
  const [combinedSavingsINR, setCombinedSavingsINR] = useState<number>(0);
  const [dutiesNotice, setDutiesNotice] = useState<string>("");
  const [allocatedMap, setAllocatedMap] = useState<Record<string, { unitINR: number; lineINR: number }>>({});
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const quoteRequestIdRef = useRef<number>(0);
  const [pendingDeleteProductId, setPendingDeleteProductId] = useState<string | null>(null);
  const [isDeletingCartItem, setIsDeletingCartItem] = useState(false);

  const handleRequestRemoveCartItem = (productId: string) => {
    if (isDeletingCartItem) return;
    setPendingDeleteProductId(productId);
  };

  const handleCancelDeleteCartItem = () => {
    if (isDeletingCartItem) return;
    setPendingDeleteProductId(null);
  };

  const handleConfirmDeleteCartItem = () => {
    if (!pendingDeleteProductId || isDeletingCartItem) return;
    setIsDeletingCartItem(true);
    try {
      removeFromCart(pendingDeleteProductId);
      setPendingDeleteProductId(null);
    } finally {
      setIsDeletingCartItem(false);
    }
  };

  // Geolocation state
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);
  const [isGeolocating, setIsGeolocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const locationRequestIdRef = useRef<number>(0);

  // Active 15-minute server-backed payment session (Part 6)
  const [checkoutSessionId, setCheckoutSessionId] = useState<string>(() => getOrCreateCheckoutSessionId());
  const [activePaymentSession, setActivePaymentSession] = useState<ActivePaymentSession | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(15 * 60);
  const isSessionExpired = remainingSeconds <= 0;

  // Shipping Method
  const [selectedShippingMethod] = useState({
    id: "dhl-air-express",
    name: "DHL Express Medical Air Cargo",
    carrier: "DHL Express",
    costUSD: 0,
    estimatedDays: "3–6 Business Days"
  });

  // Active country metadata
  const activeCountry = useMemo<GeoCountry>(() => {
    const found = getCountryByCode(countryCode || "IN");
    if (found) return found;
    return getCountryByCode("IN")!;
  }, [countryCode]);

  // Pricing totals (matching backend validateAndCalculateOrder formulas cleanly; final charge verified on server)
  const subtotalINR = useMemo(
    () => items.reduce((sum, it) => sum + (it.product.basePrice || 0) * it.quantity, 0),
    [items]
  );

  const discountINR = useMemo(() => {
    if (!appliedCoupon) return 0;
    const raw = (subtotalINR * (appliedCoupon.discountPercent || 0)) / 100;
    const maxDiscountINR = (appliedCoupon.maxDiscountUSD || 999999) / (exchangeRates["USD"] || 0.01156);
    return Math.min(raw, maxDiscountINR);
  }, [subtotalINR, appliedCoupon, exchangeRates]);

  const shippingCostINR = serverShippingINR;
  const displaySubtotalINR = shippingIncludedInSubtotal ? subtotalINR + shippingCostINR : subtotalINR;
  const taxINR = 0;
  const grandTotalINR = Math.max(0, subtotalINR - discountINR + shippingCostINR + taxINR);

  // Format Remaining Time as MM:SS
  const formattedRemainingTime = useMemo(() => {
    const mins = Math.floor(Math.max(0, remainingSeconds) / 60);
    const secs = Math.max(0, remainingSeconds) % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }, [remainingSeconds]);

  // Pre-populate draft + authenticated user profile (never leaking other user's data)
  useEffect(() => {
    const hasFreshDetectedLocation = Boolean((routeLocation.state as any)?.detectedLocation);
    try {
      const savedDraftRaw = localStorage.getItem(GUEST_CHECKOUT_STORAGE_KEY);
      if (savedDraftRaw) {
        const draft = JSON.parse(savedDraftRaw);
        const draftUserId = draft.userId || null;
        const currentUserId = user?.id || null;
        const isCompatibleOwner = !draftUserId || !currentUserId || draftUserId === currentUserId;
        if (isCompatibleOwner) {
          if (draft.fullName) setFullName((prev) => prev || draft.fullName);
          else if (draft.firstName || draft.lastName) {
            setFullName((prev) => prev || `${draft.firstName || ""} ${draft.lastName || ""}`.trim());
          }
          if (draft.email) setEmail((prev) => prev || draft.email);
          if (draft.phone) setPhone((prev) => prev || draft.phone);
          if (draft.taxId) setTaxId((prev) => prev || draft.taxId);
          if (draft.deliveryInstructions) setDeliveryInstructions((prev) => prev || draft.deliveryInstructions);

          const matchesCurrentCountry = !draft.countryCode || draft.countryCode === (currentCountry?.code || "IN");
          if (!hasFreshDetectedLocation && matchesCurrentCountry) {
            if (draft.countryCode) setCountryCode(draft.countryCode);
            if (draft.state) setState((prev) => prev || draft.state);
            if (draft.stateCode) setStateCode((prev) => prev || draft.stateCode);
            if (draft.city) setCity((prev) => prev || draft.city);
            if (draft.postalCode) setPostalCode((prev) => prev || draft.postalCode);
            if (draft.addressLine1) setAddressLine1((prev) => prev || draft.addressLine1);
            if (draft.addressLine2) setAddressLine2((prev) => prev || draft.addressLine2);
          }
        }
      }
    } catch {}

    if (user) {
      if (user.fullName) setFullName((prev) => prev || user.fullName);
      if (user.email) setEmail((prev) => prev || user.email);
      if (user.phone) setPhone((prev) => prev || user.phone);
    }
  }, [user]);

  // Persist entered details in localStorage so navigating between steps retains everything
  useEffect(() => {
    try {
      const nameParts = fullName.trim().split(/\s+/);
      const draft = {
        userId: user?.id || null,
        firstName: nameParts[0] || "",
        lastName: nameParts.slice(1).join(" ") || "",
        fullName,
        email,
        phone,
        country: activeCountry.name,
        countryCode,
        state,
        stateCode,
        city,
        postalCode,
        addressLine1,
        addressLine2,
        taxId,
        deliveryInstructions
      };
      localStorage.setItem(GUEST_CHECKOUT_STORAGE_KEY, JSON.stringify(draft));
    } catch {}
  }, [user?.id, fullName, email, phone, activeCountry.name, countryCode, state, stateCode, city, postalCode, addressLine1, addressLine2, taxId, deliveryInstructions]);

  // Recalculate trusted server business shipping whenever items, destination, postcode, coupon, or currency changes
  const cartWeightKey = useMemo(
    () => items.map((it) => `${it.product.id}:${it.quantity}`).sort().join("|"),
    [items]
  );

  useEffect(() => {
    if (items.length === 0) {
      setServerShippingINR(0);
      setShippingExplanation("");
      setShippingIncludedInSubtotal(false);
      setDeliveryDisplayLabel("FREE");
      setDeliveryDisplaySubLabel("");
      setQuoteBlocked(false);
      setQuoteBlockedMessage("");
      setCombinedSavingsINR(0);
      setDutiesNotice("");
      setAllocatedMap({});
      setQuoteLoading(false);
      return;
    }

    const reqId = ++quoteRequestIdRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      try {
        const res = await fetch("/api/shipping/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            items: items.map((it) => ({ productId: it.product.id, quantity: it.quantity })),
            shippingCountryCode: countryCode || currentCountry?.code || "IN",
            postcode: postalCode.trim(),
            requirePostcode: currentStep >= 3 && activeCountry.hasPostalCode !== false,
            couponCode: appliedCoupon?.code || null,
            currency: currentCurrency || "INR"
          })
        });
        const data = await res.json().catch(() => null);
        if (reqId !== quoteRequestIdRef.current) return;
        if (res.ok && data?.success) {
          if (data.blocked) {
            setServerShippingINR(0);
            setShippingIncludedInSubtotal(false);
            setDeliveryDisplayLabel(data.deliveryLabel || "Quote Pending");
            setDeliveryDisplaySubLabel("");
            setQuoteBlocked(true);
            setQuoteBlockedMessage(
              data.message || "Delivery quote is pending for your selected destination or product weight."
            );
            setShippingExplanation("");
            setCombinedSavingsINR(0);
            setDutiesNotice("");
            setAllocatedMap({});
          } else {
            const shipINR = Number(data.shippingINR || 0);
            const included = Boolean(data.shippingIncludedInSubtotal);
            setQuoteBlocked(false);
            setQuoteBlockedMessage("");
            setServerShippingINR(shipINR);
            setShippingIncludedInSubtotal(included);
            setDeliveryDisplayLabel(data.deliveryLabel || (shipINR > 0 && !included ? "" : "FREE"));
            setDeliveryDisplaySubLabel(data.deliverySubLabel || (included ? "Shipping Included" : ""));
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
      } catch (err: any) {
        if (err?.name === "AbortError" || reqId !== quoteRequestIdRef.current) return;
      } finally {
        if (reqId === quoteRequestIdRef.current) setQuoteLoading(false);
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [cartWeightKey, countryCode, currentCountry?.code, postalCode, currentStep, activeCountry.hasPostalCode, appliedCoupon?.code, currentCurrency, items.length]);

  // Pure live step validation (enforces step progression & prevents skipping steps)
  const isCartStepValid = useMemo(
    () => items.length > 0 && items.every((it) => Boolean(it.product?.id) && it.quantity >= 1),
    [items]
  );

  const isCheckoutStepValid = useMemo(() => {
    if (!isCartStepValid) return false;
    if (fullName.trim().length < 2) return false;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return false;
    const cleanPhone = phone.trim();
    const digitsOnly = cleanPhone.replace(/[^\d]/g, "");
    const parsedPhone = parsePhoneNumberFromString(cleanPhone, (countryCode || "IN") as any);
    const phoneOk = parsedPhone
      ? parsedPhone.isValid() || (parsedPhone.isPossible() && digitsOnly.length >= 7)
      : digitsOnly.length >= 7 && digitsOnly.length <= 15;
    if (!cleanPhone || !phoneOk) return false;
    if (!countryCode) return false;
    if (activeCountry.hasStates !== false && !state.trim()) return false;
    if (!city.trim()) return false;
    if (activeCountry.hasPostalCode !== false) {
      if (!postalCode.trim()) return false;
      if (!validatePostalCode(countryCode, postalCode.trim()).valid) return false;
    }
    const cleanAddr = addressLine1.trim();
    if (!cleanAddr || cleanAddr.length < 5) return false;
    if (cleanAddr.toLowerCase() === city.trim().toLowerCase()) return false;
    return true;
  }, [
    isCartStepValid,
    fullName,
    email,
    phone,
    countryCode,
    activeCountry,
    state,
    city,
    postalCode,
    addressLine1
  ]);

  // Persist current checkout step across refreshes
  useEffect(() => {
    try {
      sessionStorage.setItem("drmedex_checkout_step", String(currentStep));
    } catch {}
  }, [currentStep]);

  // Clamp step safely if cart or checkout fields become invalid (never allow skipping steps)
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    const isPayPalCallback = params.get("paypal_return") === "1" || params.get("paypal_cancel") === "1";
    if (completedOrder || isPayPalCallback) return;

    if (!isCartStepValid && currentStep !== 1) {
      setCurrentStep(1);
      setPaymentSubView("details");
    } else if (currentStep === 3 && !isCheckoutStepValid) {
      setCurrentStep(2);
      setPaymentSubView("details");
    }
  }, [currentStep, isCartStepValid, isCheckoutStepValid, completedOrder, routeLocation.search]);

  // Sync step query parameter changes (e.g. CartPage -> /checkout?step=2)
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    const stepParam = params.get("step");
    if ((stepParam === "2" || stepParam === "checkout") && isCartStepValid) {
      setCurrentStep(2);
      setPaymentSubView("details");
    } else if (stepParam === "1" || stepParam === "cart") {
      setCurrentStep(1);
      setPaymentSubView("details");
    }
  }, [routeLocation.search, isCartStepValid]);

  // Keep Checkout country strictly aligned with global authoritative CurrencyContext country
  useEffect(() => {
    const hasFreshDetectedLocation = Boolean((routeLocation.state as any)?.detectedLocation);
    if (!hasFreshDetectedLocation && currentCountry?.code && currentCountry.code !== countryCode) {
      setCountryCode(currentCountry.code);
    }
  }, [currentCountry?.code]);

  // Clear stale payment session if currency preference changes
  useEffect(() => {
    if (
      activePaymentSession &&
      activePaymentSession.pricing?.displayCurrency &&
      activePaymentSession.pricing.displayCurrency !== currentCurrency
    ) {
      sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
      sessionStorage.removeItem("drmedex_payment_subview");
      setActivePaymentSession(null);
      if (paymentSubView === "providers") {
        setPaymentSubView("details");
      }
    }
  }, [currentCurrency, activePaymentSession, paymentSubView]);

  // Rehydrate active server payment session on page reload (Part 6)
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    if (params.get("paypal_return") === "1" || params.get("paypal_cancel") === "1") {
      return;
    }

    const storedOrderNumber = sessionStorage.getItem(ACTIVE_ORDER_STORAGE_KEY);
    const storedSubView = sessionStorage.getItem("drmedex_payment_subview");
    if (!storedOrderNumber || items.length === 0) return;

    let cancelled = false;
    (async () => {
      const headers = await getCodTestAuthHeaders();
      if (cancelled) return;
      fetch(`/api/checkout/session/${encodeURIComponent(storedOrderNumber)}`, { headers })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          const sessionDisplayCurrency = data?.pricing?.displayCurrency;
          const mismatchesCurrency =
            Boolean(sessionDisplayCurrency) && sessionDisplayCurrency !== currentCurrency;
          if (!data || !data.success || data.paymentStatus === "PAID" || mismatchesCurrency) {
            sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
            sessionStorage.removeItem("drmedex_payment_subview");
            return;
          }
          const serverNowMs = new Date(data.serverNow || Date.now()).getTime();
          const offset = serverNowMs - Date.now();
          setActivePaymentSession({
            orderNumber: data.orderNumber,
            checkoutSessionId: data.checkoutSessionId || checkoutSessionId,
            paymentExpiresAt: data.paymentExpiresAt,
            clockOffsetMs: offset,
            pricing: data.pricing,
            eligibility: data.eligibility
          });
          if (storedSubView === "providers") {
            setCurrentStep(3);
            setPaymentSubView("providers");
          }
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronized countdown timer driven by backend `paymentExpiresAt` + server clock offset
  useEffect(() => {
    if (!activePaymentSession?.paymentExpiresAt) return;

    const updateTimer = () => {
      const expiryMs = new Date(activePaymentSession.paymentExpiresAt).getTime();
      const serverSyncedNow = Date.now() + (activePaymentSession.clockOffsetMs || 0);
      const diffSec = Math.max(0, Math.floor((expiryMs - serverSyncedNow) / 1000));
      setRemainingSeconds(diffSec);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [activePaymentSession]);

  // Apply detected location fields conservatively (only supported geocoding fields, never fabricates street/PIN)
  const handleLocationDetected = (
    loc: ResolvedLocationData & { fallback?: boolean },
    explicitRefresh: boolean = false
  ) => {
    const newCountryCode = (loc.countryCode || "").toUpperCase();
    const newState = loc.state || "";
    const newStateCode = (loc.stateCode || "").toUpperCase();
    const newCity = loc.city || loc.district || "";
    const newPostalCode = loc.postalCode || "";
    const newStreet = (loc.streetAddress || "").trim();

    if (loc.fallback) {
      if (newCountryCode && (explicitRefresh || !countryCode)) {
        setCountryCode(newCountryCode);
        setCountry(newCountryCode);
      }
      setLocationNotice(
        newCountryCode
          ? `Country detected (${loc.country || newCountryCode}), but full street & postal code could not be resolved automatically. Please enter them manually below.`
          : "Could not automatically resolve your street address. Please enter your delivery address manually below."
      );
      return;
    }

    const countryChanged = Boolean(newCountryCode && newCountryCode !== countryCode);
    const hasExistingAddress = Boolean(
      !countryChanged && (
        (addressLine1 && addressLine1.trim().length > 3) ||
        (city && city.trim().length > 2) ||
        (postalCode && postalCode.trim().length > 2)
      )
    );
    const shouldApply = explicitRefresh || countryChanged || !hasExistingAddress;

    if (newCountryCode) {
      if (countryChanged) {
        setState("");
        setStateCode("");
        setCity("");
        setPostalCode("");
        setAddressLine1("");
        setQuoteBlocked(false);
        setQuoteBlockedMessage("");
      }
      setCountryCode(newCountryCode);
      setCountry(newCountryCode, { locationDetected: true });
    }
    if (shouldApply) {
      if (newState) setState(newState);
      if (newStateCode) setStateCode(newStateCode);
      else if ((explicitRefresh || countryChanged) && newState) setStateCode("");
      if (newCity) setCity(newCity);
      if (newPostalCode) setPostalCode(newPostalCode);
      else if (explicitRefresh || countryChanged) setPostalCode("");
      if (newStreet) setAddressLine1(newStreet);
      else if ((explicitRefresh || countryChanged) && newCity && newCity !== city) setAddressLine1("");
    }

    const locSummary = [newCity, newState, loc.country].filter(Boolean).join(", ");
    const missingStreetOrPin = !newStreet || !newPostalCode;
    if (loc.accuracy && loc.accuracy > 1500) {
      const km = Math.round(loc.accuracy / 1000);
      setLocationNotice(
        `Approximate location detected: ${locSummary} (±${km} km). Please verify or complete your street address and postal code below.`
      );
    } else if (missingStreetOrPin) {
      setLocationNotice(
        `Location detected: ${locSummary}. Please complete any missing street or postal code fields below.`
      );
    } else {
      setLocationNotice(`Location detected: ${locSummary}. You can review and edit the address fields below.`);
    }
  };

  // Trigger location flow once when entering Step 2 from Cart or Buy Now (never repeatedly on re-renders)
  const triggerStep2LocationFlowOnce = () => {
    if (buyNowLocationController.isHandled()) return;
    if (addressLine1.trim().length > 3 && city.trim().length > 1) {
      buyNowLocationController.markHandled();
      return;
    }
    buyNowLocationController.markHandled();

    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((perm) => {
          if (perm.state === "granted") {
            handleDirectDetectLocation();
          } else if (perm.state === "denied") {
            setLocationNotice(
              "Location access is disabled in your browser settings. Please enter your delivery address manually below."
            );
          } else {
            setShowLocationPrompt(true);
          }
        })
        .catch(() => {
          setShowLocationPrompt(true);
        });
    } else {
      setShowLocationPrompt(true);
    }
  };

  useEffect(() => {
    const searchParams = new URLSearchParams(routeLocation.search);
    const wantsLocationInit = searchParams.has("initiateLocation") || searchParams.has("promptLocation");
    if (wantsLocationInit) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    const stateLoc = (routeLocation.state as any)?.detectedLocation;
    if (stateLoc) {
      handleLocationDetected(stateLoc, false);
      return;
    }
    if ((routeLocation.state as any)?.locationDenied) {
      setLocationNotice(
        "Location access was denied in your browser settings. Please enter your delivery address manually below."
      );
      return;
    }
    if (wantsLocationInit && currentStep === 2) {
      triggerStep2LocationFlowOnce();
    }
  }, [routeLocation.search, routeLocation.state]);

  const handleDirectDetectLocation = () => {
    if (!navigator.geolocation) {
      setLocationNotice("Geolocation is not supported by your browser. Please enter your delivery address manually.");
      return;
    }

    const currentReqId = ++locationRequestIdRef.current;
    setIsGeolocating(true);
    setLocationNotice("Requesting device location...");

    const onGeoSuccess = async (pos: GeolocationPosition) => {
      if (currentReqId !== locationRequestIdRef.current) return;
      try {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy || 0);
        const res = await fetch(`/api/location/reverse-geocode?lat=${lat}&lng=${lng}&acc=${accuracy}&_t=${Date.now()}`);
        if (currentReqId !== locationRequestIdRef.current) return;

        let data: any = null;
        if (res.ok) {
          try {
            data = await res.json();
          } catch {}
        }

        if (currentReqId !== locationRequestIdRef.current) return;

        if (data && (data.success || data.fallback)) {
          const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "" : "";
          const isIndiaTz = tz === "Asia/Kolkata" || tz === "Asia/Calcutta";
          const resolvedCode = String(data.countryCode || "").toUpperCase();
          if (isIndiaTz && resolvedCode && resolvedCode !== "IN" && accuracy > 50000) {
            setLocationNotice("Approximate network location did not match your region. Please enter your delivery address manually below.");
            return;
          }
          handleLocationDetected(data, true);
        } else {
          throw new Error("Unable to automatically detect full street address. Please enter your delivery address manually below.");
        }
      } catch (err: any) {
        if (currentReqId !== locationRequestIdRef.current) return;
        setLocationNotice(err.message || "Location detection unavailable. Please enter your delivery address manually below.");
      } finally {
        if (currentReqId === locationRequestIdRef.current) setIsGeolocating(false);
      }
    };

    const onGeoError = (err: GeolocationPositionError) => {
      if (currentReqId !== locationRequestIdRef.current) return;
      setIsGeolocating(false);
      if (err.code === err.PERMISSION_DENIED) {
        setLocationNotice("Location permission was denied. No address was auto-filled — please enter your delivery address manually below.");
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        setLocationNotice("Your device location is currently unavailable. Please enter your address manually below.");
      } else if (err.code === err.TIMEOUT) {
        setLocationNotice("Location request timed out. Please enter your delivery address manually below.");
      } else {
        setLocationNotice("Unable to detect location. Please enter your delivery address manually below.");
      }
    };

    navigator.geolocation.getCurrentPosition(
      onGeoSuccess,
      (firstErr) => {
        if (currentReqId !== locationRequestIdRef.current) return;
        if (firstErr.code === firstErr.TIMEOUT) {
          navigator.geolocation.getCurrentPosition(onGeoSuccess, onGeoError, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 0
          });
        } else {
          onGeoError(firstErr);
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  // Listen for PayPal hosted redirect return / cancellation
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    if (params.get("paypal_return") === "1") {
      const token = params.get("token") || sessionStorage.getItem("drmedex_paypal_order_id");
      const orderNum = params.get("orderNumber") || sessionStorage.getItem("drmedex_paypal_pending_order");

      if (token && orderNum) {
        setIsProcessing(true);
        setCurrentStep(3);
        setPaymentSubView("providers");
        setErrorMessage("");

        fetch("/api/payment/paypal/capture-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderID: token, orderNumber: orderNum })
        })
          .then(async (res) => {
            const text = await res.text();
            try {
              return JSON.parse(text);
            } catch {
              throw new Error("Unable to parse PayPal capture response.");
            }
          })
          .then((data) => {
            setIsProcessing(false);
            if (data.success && data.order) {
              setCompletedOrder(data.order);
              clearCart();
              localStorage.removeItem(GUEST_CHECKOUT_STORAGE_KEY);
              sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
              sessionStorage.removeItem("drmedex_payment_subview");
              sessionStorage.removeItem("drmedex_paypal_pending_order");
              sessionStorage.removeItem("drmedex_paypal_order_id");
              sessionStorage.removeItem(SESSION_ID_STORAGE_KEY);
              window.scrollTo({ top: 0, behavior: "smooth" });
            } else {
              setErrorMessage(data.message || "Failed to complete PayPal capture. Please try again.");
            }
          })
          .catch((err) => {
            setIsProcessing(false);
            setErrorMessage(err.message || "Network error finalizing PayPal payment.");
          });
      }
    } else if (params.get("paypal_cancel") === "1") {
      const cancelOrderNum = params.get("orderNumber") || sessionStorage.getItem("drmedex_paypal_pending_order");
      const cancelToken = params.get("token") || sessionStorage.getItem("drmedex_paypal_order_id");
      if (cancelOrderNum || cancelToken) {
        fetch("/api/payment/paypal/cancel-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderNumber: cancelOrderNum, orderID: cancelToken })
        }).catch(() => {});
      }
      setIsProcessing(false);
      setIsPaypalLoading(false);
      setErrorMessage("PayPal payment was cancelled. Your order and details remain preserved.");
      setCurrentStep(3);
      setPaymentSubView("providers");
    }
  }, [routeLocation.search]);

  // Step 2 Validation: Contact + Delivery Address
  const validateCheckoutForm = (): boolean => {
    if (items.length === 0) {
      setErrorMessage("Your cart is empty. Please add at least one product before proceeding.");
      return false;
    }

    const cleanName = fullName.trim();
    if (!cleanName || cleanName.length < 2) {
      setErrorMessage("Please enter your full name.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage("Please enter a valid Email Address.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }

    const cleanPhone = phone.trim();
    const digitsOnly = cleanPhone.replace(/[^\d]/g, "");
    const parsedPhone = parsePhoneNumberFromString(cleanPhone, (countryCode || "IN") as any);
    const phoneLooksValid = parsedPhone
      ? parsedPhone.isValid() || (parsedPhone.isPossible() && digitsOnly.length >= 7)
      : digitsOnly.length >= 7 && digitsOnly.length <= 15;

    if (!cleanPhone || !phoneLooksValid) {
      setErrorMessage(`Please enter a valid Phone Number for ${activeCountry.name}.`);
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }

    if (!countryCode) {
      setErrorMessage("Please select your Country / Region.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }
    if (activeCountry.hasStates !== false && !state.trim()) {
      setErrorMessage(`Please select your ${activeCountry.stateLabel || "State / Union Territory"}.`);
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }
    if (!city.trim()) {
      setErrorMessage("Please enter or select your City / Locality.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }
    if (activeCountry.hasPostalCode !== false) {
      if (!postalCode.trim()) {
        setErrorMessage(`Please enter your ${activeCountry.postalLabel || "PIN Code"}.`);
        window.scrollTo({ top: 100, behavior: "smooth" });
        return false;
      }
      const postalCheck = validatePostalCode(countryCode, postalCode.trim());
      if (!postalCheck.valid) {
        setErrorMessage(postalCheck.message || `Please enter a valid ${activeCountry.postalLabel || "PIN Code"}.`);
        window.scrollTo({ top: 100, behavior: "smooth" });
        return false;
      }
    }

    const cleanAddr = addressLine1.trim();
    if (!cleanAddr || cleanAddr.length < 5) {
      setErrorMessage("Please enter your complete delivery street address.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }
    if (cleanAddr.toLowerCase() === city.trim().toLowerCase()) {
      setErrorMessage("Please provide a street, building, or house number — not only the city name.");
      window.scrollTo({ top: 100, behavior: "smooth" });
      return false;
    }

    setErrorMessage("");
    return true;
  };

  // Unified server order payload builder
  const buildOrderPayload = (extra: Record<string, any> = {}) => {
    const nameParts = fullName.trim().split(/\s+/);
    const parsedFirst = nameParts[0] || "Customer";
    const parsedLast = nameParts.slice(1).join(" ") || "";

    return {
      checkoutSessionId,
      customerId: user?.id || null,
      customer: {
        firstName: parsedFirst,
        lastName: parsedLast,
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        countryCode,
        taxId: taxId.trim()
      },
      shippingAddress: {
        firstName: parsedFirst,
        lastName: parsedLast,
        fullName: fullName.trim(),
        phone: phone.trim(),
        addressLine1: addressLine1.trim(),
        addressLine2: addressLine2.trim(),
        city: city.trim(),
        state: state.trim(),
        stateCode: stateCode.trim(),
        postalCode: postalCode.trim(),
        country: activeCountry.name,
        countryCode
      },
      billingSameAsShipping: true,
      currency: currentCurrency,
      couponCode: appliedCoupon?.code || null,
      shippingMethod: selectedShippingMethod,
      requirePostcode: activeCountry.hasPostalCode !== false,
      deliveryInstructions: deliveryInstructions.trim(),
      items: items.map((it) => ({
        productId: it.product.id,
        quantity: it.quantity,
        image: it.product.images[0]
      })),
      ...extra
    };
  };

  // Step 1 -> Step 2 (only allowed when Cart is valid)
  const handleProceedToCheckout = () => {
    if (!isCartStepValid) {
      setErrorMessage("Please add at least one valid product to your cart before proceeding.");
      return;
    }
    setErrorMessage("");
    setCurrentStep(2);
    window.scrollTo({ top: 0, behavior: "smooth" });
    triggerStep2LocationFlowOnce();
  };

  // Step 2 -> Step 3 (Payment Details screen)
  const handleContinueToPayment = async () => {
    if (!validateCheckoutForm()) return;

    // Checkout delivery details remain strictly in temporary checkout state (no profile saved-address persistence)
    setErrorMessage("");
    setCurrentStep(3);
    setPaymentSubView("details");
    sessionStorage.setItem("drmedex_payment_subview", "details");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Step 3 "Pay Now →" -> Create/Retrieve server session + 15:00 timer + eligibility, then open Payment Methods window
  const initializeOrRefreshPaymentSession = async (refreshExpired: boolean = false) => {
    if (!validateCheckoutForm()) {
      setCurrentStep(2);
      return;
    }
    if (quoteBlocked) {
      setErrorMessage(
        quoteBlockedMessage ||
          "Delivery quote is pending verification for your destination or selected product weight."
      );
      return;
    }
    if (isInitializingSession) return;
    setIsInitializingSession(true);
    setErrorMessage("");

    try {
      const payload = buildOrderPayload({
        orderNumber: activePaymentSession?.orderNumber || sessionStorage.getItem(ACTIVE_ORDER_STORAGE_KEY) || undefined,
        refreshExpired
      });

      const authHeaders = await getCodTestAuthHeaders();

      const res = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(payload)
      });

      const data = await res.json();

      if (res.status === 410 && data.expired && !refreshExpired) {
        setActivePaymentSession((prev) =>
          prev
            ? { ...prev, paymentExpiresAt: new Date(Date.now() - 1000).toISOString() }
            : null
        );
        setRemainingSeconds(0);
        setPaymentSubView("providers");
        sessionStorage.setItem("drmedex_payment_subview", "providers");
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Unable to initialize secure checkout session.");
      }

      const serverNowMs = new Date(data.serverNow || Date.now()).getTime();
      const offsetMs = serverNowMs - Date.now();
      const newSession: ActivePaymentSession = {
        orderNumber: data.orderNumber,
        checkoutSessionId: data.checkoutSessionId,
        paymentExpiresAt: data.paymentExpiresAt,
        clockOffsetMs: offsetMs,
        pricing: data.pricing,
        eligibility: data.eligibility
      };

      setCheckoutSessionId(data.checkoutSessionId);
      sessionStorage.setItem(SESSION_ID_STORAGE_KEY, data.checkoutSessionId);
      sessionStorage.setItem(ACTIVE_ORDER_STORAGE_KEY, data.orderNumber);
      sessionStorage.setItem("drmedex_payment_subview", "providers");

      setActivePaymentSession(newSession);
      setPaymentSubView("providers");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      setErrorMessage(err.message || "Could not prepare payment session. Please verify your cart and details.");
    } finally {
      setIsInitializingSession(false);
    }
  };

  // Trigger Temporary COD (Testing Only) Order Placement without Online Payment
  const handleSelectCodTest = async () => {
    if (!activePaymentSession || isSessionExpired || isCodTestLoading) return;
    setIsCodTestLoading(true);
    setErrorMessage("");
    try {
      const payload = buildOrderPayload({
        orderNumber: activePaymentSession.orderNumber,
        refreshExpired: false
      });
      const authHeaders = await getCodTestAuthHeaders();
      const headers: Record<string, string> = { "Content-Type": "application/json", ...authHeaders };

      const res = await fetch("/api/payment/cod/create-order", {
        method: "POST",
        headers,
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.order) {
        throw new Error(data.message || "Unable to place COD test order.");
      }

      sessionStorage.removeItem(SESSION_ID_STORAGE_KEY);
      sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
      sessionStorage.removeItem("drmedex_payment_subview");
      setActivePaymentSession(null);
      setCompletedOrder(data.order);
      clearCart();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to place COD test order.");
    } finally {
      setIsCodTestLoading(false);
    }
  };

  // Trigger Razorpay Gateway for active session order
  const handleSelectRazorpay = async () => {
    if (!activePaymentSession || isSessionExpired || isRazorpayLoading || isPaypalLoading) return;
    setIsRazorpayLoading(true);
    setErrorMessage("");

    try {
      const payload = buildOrderPayload({
        orderNumber: activePaymentSession.orderNumber,
        checkoutSessionId: activePaymentSession.checkoutSessionId,
        paymentProvider: "RAZORPAY",
        paymentMethod: "Razorpay Secure (Cards, UPI, NetBanking)"
      });

      const res = await fetch("/api/payment/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      let data: any = null;
      try {
        const text = await res.text();
        try {
          data = JSON.parse(text);
        } catch {
          if (!res.ok) {
            throw new Error("We couldn't complete your request. Please try again or choose another payment method.");
          }
          throw new Error("We couldn't complete your request. Please try again.");
        }
      } catch (parseErr: any) {
        throw new Error(parseErr.message || "We couldn't start checkout right now. Please try again.");
      }

      if (res.status === 410 && data?.expired) {
        setRemainingSeconds(0);
        throw new Error("Your 15-minute payment session has expired. Please refresh your payment session.");
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "We couldn't complete your request. Please try again or choose another payment method.");
      }

      if (!window.Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Unable to load Razorpay Checkout SDK."));
          document.body.appendChild(script);
        });
      }

      const cleanPhone = (phone || "").replace(/\D/g, "").slice(-10);
      const cleanEmail = (email || "").trim().toLowerCase();
      const cleanName = (fullName || "").trim();

      const options = {
        key: String(data.keyId || "").trim(),
        amount: Math.round(Number(data.amount || 0)),
        currency: String(data.currency || "INR").trim().toUpperCase(),
        order_id: String(data.razorpayOrderId || "").trim(),
        name: "DR.MEDEX Global Surgical",
        description: `Order #${data.orderNumber} - Certified Medical Equipment`,
        prefill: {
          name: cleanName || undefined,
          email: cleanEmail || undefined,
          contact: cleanPhone.length >= 10 ? cleanPhone : undefined
        },
        theme: { color: "#2D5A4A" },
        handler: async (response: any) => {
          try {
            setIsRazorpayLoading(true);
            const verifyRes = await fetch("/api/payment/razorpay/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderNumber: data.orderNumber,
                razorpayOrderId: response.razorpay_order_id || data.razorpayOrderId,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature
              })
            });
            const verifyData = await verifyRes.json();
            if (verifyRes.ok && verifyData.success && verifyData.order) {
              setCompletedOrder(verifyData.order);
              clearCart();
              localStorage.removeItem(GUEST_CHECKOUT_STORAGE_KEY);
              sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
              sessionStorage.removeItem("drmedex_payment_subview");
              sessionStorage.removeItem(SESSION_ID_STORAGE_KEY);
              window.scrollTo({ top: 0, behavior: "smooth" });
            } else {
              setErrorMessage(verifyData.message || "Payment verification failed.");
            }
          } catch (vErr: any) {
            setErrorMessage(`Verification error: ${vErr.message || "Network error"}`);
          } finally {
            setIsRazorpayLoading(false);
          }
        },
        modal: {
          ondismiss: () => {
            setIsRazorpayLoading(false);
          }
        }
      };

      try {
        const rzp = new window.Razorpay(options);
        rzp.on("payment.failed", (response: any) => {
          setIsRazorpayLoading(false);
          const reason = response.error?.description || response.error?.reason || "Payment could not be completed.";
          setErrorMessage(`Payment Failed: ${reason}`);
          fetch("/api/payment/razorpay/failure", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              orderNumber: data.orderNumber,
              razorpayOrderId: data.razorpayOrderId,
              razorpayPaymentId: response.error?.metadata?.payment_id,
              error: response.error
            })
          }).catch(() => {});
        });

        rzp.open();
      } catch (sdkErr: any) {
        console.error("[Razorpay SDK] Error opening checkout modal:", sdkErr);
        throw new Error("Unable to open Razorpay payment gateway. Please try again or select another payment method.");
      }
    } catch (err: any) {
      setIsRazorpayLoading(false);
      setErrorMessage(err.message || "Failed to open Razorpay payment gateway.");
    }
  };

  // Trigger PayPal Gateway for active session order
  const handleSelectPayPal = async () => {
    if (!activePaymentSession || isSessionExpired || isPaypalLoading || isRazorpayLoading) return;
    setIsPaypalLoading(true);
    setErrorMessage("");

    try {
      const payload = buildOrderPayload({
        orderNumber: activePaymentSession.orderNumber,
        checkoutSessionId: activePaymentSession.checkoutSessionId,
        paymentProvider: "PAYPAL",
        paymentMethod: "PayPal Express Checkout"
      });

      const res = await fetch("/api/payment/paypal/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      let data: any = null;
      try {
        const text = await res.text();
        try {
          data = JSON.parse(text);
        } catch {
          if (!res.ok) {
            throw new Error("We couldn't complete your request. Please try again or choose another payment method.");
          }
          throw new Error("We couldn't complete your request. Please try again.");
        }
      } catch (parseErr: any) {
        throw new Error(parseErr.message || "We couldn't start checkout right now. Please try again.");
      }

      if (res.status === 410 && data?.expired) {
        setRemainingSeconds(0);
        throw new Error("Your 15-minute payment session has expired. Please refresh your payment session.");
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "We couldn't complete your request. Please try again or choose another payment method.");
      }

      const checkoutBase = data.mode === "live" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com";
      const approvalUrl =
        data.approvalUrl ||
        (data.orderID ? `${checkoutBase}/checkoutnow?token=${data.orderID}` : null);

      if (!approvalUrl) {
        throw new Error("We couldn't complete your request. Please try again or choose another payment method.");
      }

      sessionStorage.setItem("drmedex_paypal_pending_order", data.orderNumber);
      sessionStorage.setItem("drmedex_paypal_order_id", data.orderID);
      window.location.href = approvalUrl;
    } catch (err: any) {
      setIsPaypalLoading(false);
      setErrorMessage(err.message || "We couldn't complete your request. Please try again or select another payment method.");
    }
  };

  // Optional Sign-In Modal submit
  const handleModalSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    if (!authEmail.trim() || !authPassword) {
      setAuthError("Please enter your email and password.");
      return;
    }
    setAuthLoading(true);
    try {
      const res = await signIn(authEmail.trim().toLowerCase(), authPassword);
      if (res.success) {
        if (res.user?.fullName) setFullName(res.user.fullName);
        if (res.user?.email) setEmail(res.user.email);
        if (res.user?.phone) setPhone(res.user.phone);
        setShowSignInModal(false);
      } else {
        setAuthError(res.error || "Invalid email or password.");
      }
    } catch (err: any) {
      setAuthError(err.message || "Sign in failed.");
    } finally {
      setAuthLoading(false);
    }
  };

  // EMPTY CART SCREEN
  if (items.length === 0 && !completedOrder) {
    return (
      <div className="w-full bg-[#FFFFFF] min-h-[70vh] flex items-center justify-center py-12 px-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-neutral-200 p-8 text-center space-y-5 shadow-xs">
          <div className="w-16 h-16 bg-[#F4F7F2] text-[#2D5A4A] rounded-full flex items-center justify-center mx-auto">
            <ShoppingCart size={28} />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-black text-[#171717]">Your Shopping Cart is Empty</h1>
            <p className="text-sm text-neutral-500 leading-relaxed">
              Explore our certified surgical lights, tables, and clinical equipment catalogue to begin checkout.
            </p>
          </div>
          <Link
            to="/shop-all"
            className="inline-flex items-center justify-center gap-2 w-full py-3.5 px-6 bg-[#7AA05A] hover:bg-[#2D5A4A] text-white rounded-xl text-sm font-bold transition-all shadow-xs"
          >
            <span>Browse Medical Equipment</span>
            <ArrowRight size={16} />
          </Link>
        </div>
      </div>
    );
  }

  // ORDER CONFIRMATION VIEW (Shown only after verified payment confirmation)
  if (completedOrder) {
    const isCodTest = completedOrder.payment?.provider === "COD_TEST" || completedOrder.isTestOrder === true;
    const isCod = completedOrder.payment?.provider === "COD" || isCodTest;
    const isRazorpay = completedOrder.payment?.provider === "RAZORPAY" || completedOrder.payment?.method?.toLowerCase().includes("razorpay");
    const orderStatus = completedOrder.orderStatus || completedOrder.status || (isCodTest ? "TEST_ORDER" : "PLACED");
    const paymentStatus = completedOrder.payment?.status || (isCodTest ? "COD_TEST_PENDING" : isCod ? "PENDING" : "PAID");

    return (
      <div className="w-full bg-[#FFFFFF] min-h-screen py-8 sm:py-12">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="bg-white rounded-2xl border border-neutral-200 p-6 sm:p-10 shadow-xs space-y-6">
            <div className="text-center space-y-3">
              <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ring-8 ${isCodTest ? "bg-amber-50 text-amber-700 ring-amber-50/60" : "bg-[#F4F7F2] text-[#2D5A4A] ring-[#F4F7F2]/50"}`}>
                <CheckCircle2 size={36} />
              </div>
              <div className="space-y-1">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-bold tracking-wider uppercase ${isCodTest ? "bg-amber-100 text-amber-900 border border-amber-300" : "bg-[#F4F7F2] text-[#2D5A4A]"}`}>
                  <ShieldCheck size={13} />
                  {isCodTest ? "COD Test Order (Not Paid — Testing Only)" : isRazorpay ? "Verified Razorpay Payment" : isCod ? "Order Placed" : "Verified PayPal Transaction"}
                </span>
                <h1 className="text-2xl sm:text-3xl font-black text-[#171717] tracking-tight">
                  {isCodTest ? "Test Order Placed (COD Testing Only)" : "Order Confirmed & Payment Verified"}
                </h1>
                <p className="text-sm text-neutral-600 max-w-lg mx-auto">
                  {isCodTest ? (
                    <>
                      Test order recorded for <strong className="text-neutral-900">{completedOrder.customer?.email}</strong>. No online payment was collected; ready for Admin ShipGlobal Sandbox verification.
                    </>
                  ) : (
                    <>
                      A formal commercial confirmation and tax invoice have been transmitted to{" "}
                      <strong className="text-neutral-900">{completedOrder.customer?.email}</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex items-center justify-between">
                <div>
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Order Status</div>
                  <div className="font-bold text-xs text-neutral-800 mt-0.5">
                    {isCodTest ? "Test Order (ShipGlobal Sandbox)" : "Fulfillment Pipeline"}
                  </div>
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border ${isCodTest ? "bg-amber-50 text-amber-800 border-amber-300" : "bg-emerald-50 text-emerald-800 border-emerald-200"}`}>
                  {orderStatus}
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex items-center justify-between">
                <div>
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Payment Status</div>
                  <div className="font-bold text-xs text-neutral-800 mt-0.5">
                    {isCodTest ? "COD (Testing Only)" : isRazorpay ? "Razorpay" : "PayPal"}
                  </div>
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border ${isCodTest ? "bg-amber-50 text-amber-800 border-amber-300" : "bg-emerald-50 text-emerald-800 border-emerald-200"}`}>
                  {isCodTest ? "Test Payment Pending" : paymentStatus}
                </span>
              </div>
            </div>

            <div className="p-5 bg-neutral-50 border border-neutral-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <div className="text-2xs font-bold text-neutral-500 uppercase tracking-wider">Order Reference</div>
                <div className="text-2xl font-mono font-black text-[#2D5A4A] mt-0.5">{completedOrder.orderNumber}</div>
                <div className="text-xs text-neutral-500 mt-1">
                  {isCodTest ? (
                    <span>
                      Carrier: <span className="font-semibold text-neutral-800">{completedOrder.shipglobal?.carrier || completedOrder.shippingMethod?.carrier || "ShipGlobal"}</span>
                      {" "}• Service: <span className="font-semibold text-neutral-800">{completedOrder.shipglobal?.selectedService || completedOrder.shippingMethod?.shipglobalService || completedOrder.shippingMethod?.name || "Standard"}</span>
                      {" "}• Shipping: <span className="font-semibold text-neutral-800">₹{Number(completedOrder.pricing?.shippingINR ?? 0).toFixed(2)} INR</span>
                    </span>
                  ) : isRazorpay ? (
                    <span>Payment ID: <span className="font-mono text-neutral-800">{completedOrder.payment?.razorpayPaymentId || "Verified"}</span></span>
                  ) : (
                    <span>Capture ID: <span className="font-mono text-neutral-800">{completedOrder.payment?.paypalCaptureId || completedOrder.payment?.transactionId || "Confirmed"}</span></span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                <Link
                  to={`/track-order?orderId=${completedOrder.orderNumber}`}
                  className="flex-1 sm:flex-none text-center px-4 py-2.5 bg-[#7AA05A] hover:bg-[#2D5A4A] text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                >
                  Track Shipment
                </Link>
                <a
                  href={`/api/orders/${encodeURIComponent(completedOrder.orderNumber)}/invoice`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2.5 border border-neutral-300 text-neutral-800 rounded-xl text-xs font-bold hover:bg-neutral-100 transition-colors flex items-center justify-center gap-1.5"
                >
                  <FileText size={15} />
                  <span>Download Invoice</span>
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2.5 border border-neutral-300 text-neutral-800 rounded-xl text-xs font-bold hover:bg-neutral-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer size={15} />
                  <span>Print Receipt</span>
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-bold text-[#171717] uppercase tracking-wider">
                Equipment Ordered ({completedOrder.items?.length || 0})
              </h3>
              <div className="border border-neutral-200 rounded-2xl divide-y divide-neutral-200 overflow-hidden text-xs">
                {completedOrder.items?.map((item, idx) => (
                  <div key={idx} className="p-4 flex items-center justify-between gap-4 bg-white">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <img
                        src={item.image || "/placeholder.jpg"}
                        alt={item.title}
                        className="w-12 h-12 object-contain p-1 rounded-xl border border-neutral-200 bg-neutral-50 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#171717] leading-snug break-words whitespace-normal">
                          {renderBrandTitle(item.title)}
                        </div>
                        <div className="text-3xs text-neutral-500 font-mono mt-0.5">
                          SKU: {item.sku} • Qty: {item.quantity}
                        </div>
                      </div>
                    </div>
                    <div className="font-black text-[#171717] whitespace-nowrap">
                      {item.currency}{" "}
                      {(((item.unitPrice ?? item.convertedUnitPrice) || 0) * item.quantity).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-1.5">
                <div className="font-bold text-[#2D5A4A] uppercase text-2xs tracking-wider flex items-center gap-1.5">
                  <MapPin size={13} /> Shipping Destination
                </div>
                <div className="font-semibold text-[#171717]">{completedOrder.shippingAddress?.fullName}</div>
                <div className="text-neutral-600">
                  {completedOrder.shippingAddress?.addressLine1}
                  {completedOrder.shippingAddress?.addressLine2 ? `, ${completedOrder.shippingAddress.addressLine2}` : ""}
                </div>
                <div className="text-neutral-600">
                  {completedOrder.shippingAddress?.city}, {completedOrder.shippingAddress?.state}{" "}
                  {completedOrder.shippingAddress?.postalCode}
                </div>
                <div className="text-[#171717] font-medium">{completedOrder.shippingAddress?.country}</div>
              </div>

              <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-1.5">
                <div className="font-bold text-[#2D5A4A] uppercase text-2xs tracking-wider flex items-center gap-1.5">
                  <Truck size={13} /> Logistics &amp; Air Cargo
                </div>
                <div className="font-semibold text-[#171717]">{completedOrder.shippingMethod?.name}</div>
                <div className="text-neutral-600">Estimated Transit: {completedOrder.shippingMethod?.estimatedDays}</div>
                <div className="text-neutral-600">Carrier: {completedOrder.shippingMethod?.carrier}</div>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-neutral-200 bg-[#F4F7F2]/60 space-y-2 text-xs">
              <div className="flex justify-between font-black text-sm text-[#171717]">
                <span>Total Amount Paid ({isRazorpay ? "Razorpay" : "PayPal"}):</span>
                <span className="text-base text-[#2D5A4A]">
                  {formatCurrencyAmount(
                    Number(completedOrder.pricing?.grandTotal || 0),
                    completedOrder.pricing?.currency || "USD"
                  )}
                </span>
              </div>
            </div>

            <div className="pt-2 text-center">
              <Link
                to="/shop-all"
                className="inline-flex items-center gap-1.5 text-sm font-bold text-[#2D5A4A] hover:text-[#0D4C3C] hover:underline"
              >
                <span>Continue Shopping the DR.MEDEX Catalogue</span>
                <ChevronRight size={15} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Primary page step definitions: CART — CHECKOUT — PAYMENT
  const isPaymentProvidersView = currentStep === 3 && paymentSubView === "providers";
  const showCartFixedBar = currentStep === 1 && items.length > 0;
  const showPaymentFixedBar = currentStep === 3 && paymentSubView === "details";
  const sessionPayableDisplay = activePaymentSession
    ? formatPrice(activePaymentSession.pricing.grandTotalINR)
    : formatPrice(grandTotalINR);

  return (
    <div className={`w-full bg-[#FFFFFF] min-h-screen pt-4 sm:pt-6 pb-12 sm:pb-16 ${(showCartFixedBar || showPaymentFixedBar) ? "pb-32 sm:pb-36" : ""}`}>
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">

        {/* HORIZONTAL 3-STEP PROGRESS INDICATOR: CART — CHECKOUT — PAYMENT (hidden on Payment Methods view) */}
        {!isPaymentProvidersView && (
          <nav aria-label="Checkout progress" className="mb-6 sm:mb-7">
            <ol className="flex items-center justify-between max-w-xl mx-auto w-full gap-2 sm:gap-4">
              {([
                {
                  id: 1 as const,
                  label: "CART",
                  completed: currentStep > 1 && isCartStepValid,
                  current: currentStep === 1,
                  clickable: true
                },
                {
                  id: 2 as const,
                  label: "CHECKOUT",
                  completed: currentStep > 2 && isCartStepValid && isCheckoutStepValid,
                  current: currentStep === 2,
                  clickable: isCartStepValid
                },
                {
                  id: 3 as const,
                  label: "PAYMENT",
                  completed: false,
                  current: currentStep === 3,
                  clickable: isCartStepValid && isCheckoutStepValid
                }
              ]).map((stepItem, idx) => (
                <React.Fragment key={stepItem.id}>
                  {idx > 0 && (
                    <li aria-hidden="true" className="flex-1 flex items-center min-w-[20px]">
                      <div
                        className={`h-[2px] w-full transition-colors ${
                          (idx === 1 && currentStep > 1 && isCartStepValid) ||
                          (idx === 2 && currentStep > 2 && isCartStepValid && isCheckoutStepValid)
                            ? "bg-[#2D5A4A]"
                            : "bg-neutral-200"
                        }`}
                      />
                    </li>
                  )}
                  <li className="shrink-0">
                    <button
                      type="button"
                      disabled={!stepItem.clickable}
                      aria-current={stepItem.current ? "step" : undefined}
                      onClick={() => {
                        if (!stepItem.clickable) return;
                        setErrorMessage("");
                        if (stepItem.id === 1) {
                          setCurrentStep(1);
                          setPaymentSubView("details");
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        } else if (stepItem.id === 2) {
                          setCurrentStep(2);
                          setPaymentSubView("details");
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        } else if (stepItem.id === 3) {
                          handleContinueToPayment();
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 py-1 tracking-wider transition-colors whitespace-nowrap ${
                        stepItem.current
                          ? "text-sm sm:text-base text-[#7AA05A] font-extrabold"
                          : stepItem.completed
                          ? "text-xs sm:text-sm text-[#2D5A4A] font-bold"
                          : "text-xs sm:text-sm text-neutral-400 font-semibold"
                      } ${stepItem.clickable ? "cursor-pointer hover:opacity-80" : "cursor-not-allowed"}`}
                    >
                      {stepItem.completed && (
                        <Check size={14} strokeWidth={2.75} className="text-[#2D5A4A] shrink-0" aria-hidden="true" />
                      )}
                      <span>{stepItem.label}</span>
                    </button>
                  </li>
                </React.Fragment>
              ))}
            </ol>
          </nav>
        )}

        {/* VALIDATION / GATEWAY FEEDBACK ALERT */}
        {errorMessage && (
          <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm flex items-start gap-2.5 animate-in fade-in">
            <AlertCircle size={18} className="shrink-0 text-red-600 mt-0.5" />
            <div className="flex-1 font-medium leading-relaxed">{errorMessage}</div>
            <button
              type="button"
              onClick={() => setErrorMessage("")}
              className="text-red-500 hover:text-red-800 cursor-pointer"
              aria-label="Dismiss error"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* ========================================================
            STEP 1 — CART (Flat non-card list + fixed bottom CHECKOUT bar)
           ======================================================== */}
        {currentStep === 1 && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 border-b border-dotted border-[#7AA05A]/50">
              <h1 className="text-2xl sm:text-3xl font-black text-[#2D5A4A] tracking-tight">
                My Cart
              </h1>
              <Link
                to="/shop-all"
                className="text-xs sm:text-sm font-semibold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline"
              >
                Continue Shopping
              </Link>
            </div>

            <div className="space-y-1">
              {items.map((it, idx) => (
                <React.Fragment key={it.product.id}>
                  {idx > 0 && (
                    <div className="border-b border-dotted border-[#7AA05A]/50 my-3.5" />
                  )}
                  <CartItemCard
                    item={it}
                    allocatedUnitINR={allocatedMap[it.product.id]?.unitINR}
                    allocatedLineINR={allocatedMap[it.product.id]?.lineINR}
                    showUnitPrice={true}
                    showBrand={false}
                    onUpdateQuantity={updateQuantity}
                    onRemove={handleRequestRemoveCartItem}
                  />
                </React.Fragment>
              ))}
            </div>

            <div className="border-b border-dotted border-[#7AA05A]/50 my-4" />

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-neutral-600">
                <span>Subtotal</span>
                <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(displaySubtotalINR)}</span>
              </div>
              {appliedCoupon && discountINR > 0 && (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="font-semibold tabular-nums">−{formatPrice(discountINR)}</span>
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
                        {deliveryDisplayLabel || "FREE"}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        ({deliveryDisplaySubLabel || "Shipping Included"})
                      </span>
                    </span>
                  ) : shippingCostINR > 0 ? (
                    <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(shippingCostINR)}</span>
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
              <div className="pt-3 border-t border-dotted border-[#7AA05A]/50 flex items-baseline justify-between">
                <span className="text-lg sm:text-xl font-extrabold text-[#DC2626]">Total</span>
                <span className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums">
                  {formatPrice(grandTotalINR)}
                </span>
              </div>
              {combinedSavingsINR > 0 && (
                <div className="flex items-center justify-between text-xs text-[#2D5A4A]">
                  <span>Combined Multi-Item Shipping Consolidation</span>
                  <span className="font-semibold">Included (Saved {formatPrice(combinedSavingsINR)})</span>
                </div>
              )}
              {!quoteBlocked && dutiesNotice && (
                <p className="text-[11px] text-neutral-500 leading-snug pt-1">{dutiesNotice}</p>
              )}
            </div>
          </div>
        )}

        {/* ========================================================
            STEP 2 — CHECKOUT (Non-card Customer Info & Delivery Address)
           ======================================================== */}
        {currentStep === 2 && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="flex items-baseline justify-between pb-3 border-b border-neutral-200">
              <h1 className="text-2xl sm:text-3xl font-black text-[#171717] tracking-tight">
                Checkout
              </h1>
              <button
                type="button"
                onClick={() => {
                  setErrorMessage("");
                  setCurrentStep(1);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline transition-colors cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Back to Cart</span>
              </button>
            </div>

            {/* SECTION A — CUSTOMER INFORMATION (Flat section, always editable) */}
            <section className="pb-6 border-b border-neutral-200 space-y-4">
              <div className="pb-2 border-b border-neutral-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <User size={18} className="text-[#7AA05A] shrink-0" />
                  <h2 className="text-base sm:text-lg font-bold tracking-wide uppercase text-[#7AA05A]">
                    CUSTOMER INFORMATION
                  </h2>
                </div>
                {!user && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError("");
                      setShowSignInModal(true);
                    }}
                    className="text-xs sm:text-sm font-semibold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline cursor-pointer"
                  >
                    Have an account? Sign In
                  </button>
                )}
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block font-semibold text-sm text-[#171717] mb-1.5">
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-[15px] text-[#111111] font-medium focus:outline-none focus:border-[#7AA05A] focus:ring-2 focus:ring-[#7AA05A]/20 transition-all placeholder:text-xs sm:placeholder:text-[13px] placeholder:text-neutral-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-sm text-[#171717] mb-1.5">
                      Email Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email address"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-[15px] text-[#111111] font-medium focus:outline-none focus:border-[#7AA05A] focus:ring-2 focus:ring-[#7AA05A]/20 transition-all placeholder:text-xs sm:placeholder:text-[13px] placeholder:text-neutral-400"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-sm text-[#171717] mb-1.5">
                      Phone Number <span className="text-red-500">*</span>
                    </label>
                    <InternationalPhoneInput
                      value={phone}
                      onChange={setPhone}
                      countryCode={countryCode}
                      onCountryChange={(newPhoneCode) => {
                        if (!addressLine1.trim() && newPhoneCode !== countryCode) {
                          setCountryCode(newPhoneCode);
                          setCountry(newPhoneCode);
                        }
                      }}
                      required
                      placeholder="Enter phone number"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* SECTION B — DELIVERY ADDRESS (5 essential fields + Use My Current Location, no saved addresses) */}
            <AmazonCascadingAddressForm
              step={2}
              showOptionalFields={false}
              data={{
                firstName: fullName.trim().split(/\s+/)[0] || "",
                lastName: fullName.trim().split(/\s+/).slice(1).join(" ") || "",
                fullName,
                phone,
                phoneCountryCode: activeCountry.dialCode,
                phoneIso: countryCode,
                country: activeCountry.name,
                countryCode,
                state,
                stateCode,
                city,
                postalCode,
                email,
                streetAddress: addressLine1,
                additionalAddress: addressLine2,
                taxId
              }}
              onChange={(updated) => {
                if (updated.countryCode !== undefined && updated.countryCode !== countryCode) {
                  setState("");
                  setStateCode("");
                  setCity("");
                  setPostalCode("");
                  setQuoteBlocked(false);
                  setQuoteBlockedMessage("");
                  setCountryCode(updated.countryCode);
                  setCountry(updated.countryCode);
                  setLocationNotice(null);
                }
                if (updated.state !== undefined) {
                  setState(updated.state);
                  setLocationNotice(null);
                }
                if (updated.stateCode !== undefined) setStateCode(updated.stateCode);
                if (updated.city !== undefined) setCity(updated.city);
                if (updated.postalCode !== undefined) setPostalCode(updated.postalCode);
                if (updated.streetAddress !== undefined) setAddressLine1(updated.streetAddress);
                if (updated.additionalAddress !== undefined) setAddressLine2(updated.additionalAddress);
                if (updated.taxId !== undefined) setTaxId(updated.taxId);
              }}
              onCountryChange={(selected) => {
                if (selected.code !== countryCode) {
                  setState("");
                  setStateCode("");
                  setCity("");
                  setPostalCode("");
                  setQuoteBlocked(false);
                  setQuoteBlockedMessage("");
                }
                setCountryCode(selected.code);
                setCountry(selected.code, { shippingDestination: true });
                setLocationNotice(null);
              }}
              isGeolocating={isGeolocating}
              onDetectLocation={handleDirectDetectLocation}
              locationNotice={locationNotice}
              onDismissLocationNotice={() => setLocationNotice(null)}
            />

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleContinueToPayment}
                className="w-full sm:w-auto px-8 py-3.5 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-bold rounded-xl text-base transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Continue to Payment</span>
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
        )}

        {/* ========================================================
            STEP 3 — PAYMENT (View A: Delivery Summary, Pay Online, Order Summary)
           ======================================================== */}
        {currentStep === 3 && paymentSubView === "details" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {/* SECTION A — COMPACT 4-LINE DELIVERY SUMMARY */}
            <section className="px-3.5 py-3 rounded-xl bg-neutral-50/75 border border-neutral-200/70">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  {/* Line 1: Icon + Deliver To */}
                  <div className="flex items-start gap-2">
                    <MapPin size={15} className="text-[#2D5A4A] shrink-0 mt-0.5" />
                    <div className="text-xs sm:text-[13px] leading-snug text-neutral-600 min-w-0 break-words">
                      <span className="font-bold text-neutral-700">Deliver To: </span>
                      <span className="font-normal text-neutral-600">{fullName}</span>
                    </div>
                  </div>
                  {/* Line 2: Phone number */}
                  {phone && (
                    <p className="text-xs sm:text-[13px] font-normal text-neutral-600 leading-snug pl-6">
                      {phone}
                    </p>
                  )}
                  {/* Line 3: Email address */}
                  {email && (
                    <p className="text-xs sm:text-[13px] font-normal text-neutral-500 leading-snug pl-6 break-all">
                      {email}
                    </p>
                  )}
                  {/* Line 4: Complete delivery address */}
                  <p className="text-xs sm:text-[13px] font-normal text-neutral-600 leading-relaxed pl-6 break-words">
                    {[addressLine1, addressLine2, city, postalCode, state, activeCountry.name]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage("");
                    setCurrentStep(2);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline shrink-0 cursor-pointer py-1 px-1.5 transition-colors"
                >
                  <Edit3 size={13} />
                  <span>Edit</span>
                </button>
              </div>
            </section>

            {/* SECTION B — PAY ONLINE (Borderless colourful icons in one horizontal row) */}
            <section className="pb-5 border-b border-neutral-200 space-y-4">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-[#171717]">Pay Online</h2>
                <p className="text-xs sm:text-sm text-neutral-500 mt-0.5">
                  Using UPI, Credit Card, Debit Card &amp; More!
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-6 pt-1 max-w-md">
                <div className="flex flex-col items-center justify-center text-center gap-1.5 py-1">
                  <UpiMethodIcon />
                  <span className="text-[11px] sm:text-xs font-medium text-neutral-500">UPI</span>
                </div>
                <div className="flex flex-col items-center justify-center text-center gap-1.5 py-1">
                  <DebitCardMethodIcon />
                  <span className="text-[11px] sm:text-xs font-medium text-neutral-500">Debit Card</span>
                </div>
                <div className="flex flex-col items-center justify-center text-center gap-1.5 py-1">
                  <NetBankingMethodIcon />
                  <span className="text-[11px] sm:text-xs font-medium text-neutral-500">Net Banking</span>
                </div>
              </div>
            </section>

            {/* SECTION C — ORDER SUMMARY (Clean lines, no item count, no fake tax line) */}
            <section className="space-y-3">
              <h2 className="text-lg sm:text-xl font-bold text-[#171717] pb-2 border-b border-neutral-200">
                Order Summary
              </h2>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-neutral-600">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(displaySubtotalINR)}</span>
                </div>

                {appliedCoupon && discountINR > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-semibold tabular-nums">−{formatPrice(discountINR)}</span>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-neutral-600">
                    <span>Delivery</span>
                    {quoteLoading ? (
                      <span className="text-[11px] text-neutral-500">Calculating...</span>
                    ) : quoteBlocked ? (
                      <span className="font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded text-[11px] uppercase tracking-wide">
                        Quote Pending
                      </span>
                    ) : shippingIncludedInSubtotal ? (
                      <span className="flex items-center gap-1.5">
                        <span className="font-bold text-[#2D5A4A] uppercase text-xs tracking-wide">
                          {deliveryDisplayLabel || "FREE"}
                        </span>
                        <span className="text-[11px] text-neutral-500">
                          ({deliveryDisplaySubLabel || "Shipping Included"})
                        </span>
                      </span>
                    ) : shippingCostINR > 0 ? (
                      <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(shippingCostINR)}</span>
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

                {taxINR > 0 && (
                  <div className="flex items-center justify-between text-neutral-600">
                    <span>Tax</span>
                    <span className="font-semibold text-[#171717] tabular-nums">{formatPrice(taxINR)}</span>
                  </div>
                )}

                {combinedSavingsINR > 0 && (
                  <div className="flex items-center justify-between text-xs text-[#2D5A4A]">
                    <span>Combined Multi-Item Shipping Consolidation</span>
                    <span className="font-semibold">Included (Saved {formatPrice(combinedSavingsINR)})</span>
                  </div>
                )}
                <div className="pt-3 border-t border-dotted border-[#7AA05A]/50 flex items-baseline justify-between">
                  <span className="text-lg sm:text-xl font-extrabold text-[#DC2626]">Total</span>
                  <span className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums">
                    {formatPrice(grandTotalINR)}
                  </span>
                </div>
                {!quoteBlocked && dutiesNotice && (
                  <p className="text-[11px] text-neutral-500 leading-snug pt-1">{dutiesNotice}</p>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ========================================================
            STEP 3 — PAYMENT (View B: Minimal Payment Methods Screen)
           ======================================================== */}
        {currentStep === 3 && paymentSubView === "providers" && (
          <div className="space-y-6 animate-in fade-in duration-200 max-w-xl mx-auto pt-1">
            {/* Heading + Unboxed Red Timer */}
            <div className="pb-4 border-b border-neutral-200">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage("");
                    setPaymentSubView("details");
                    sessionStorage.setItem("drmedex_payment_subview", "details");
                  }}
                  className="p-2 -ml-2 rounded-xl hover:bg-neutral-100 text-[#2D5A4A] transition-colors cursor-pointer"
                  aria-label="Return to payment details"
                >
                  <ArrowLeft size={18} className="text-[#2D5A4A]" />
                </button>
                <h1 className="text-xl sm:text-2xl font-black text-[#2D5A4A] tracking-tight">
                  Payment Methods
                </h1>
              </div>

              <div className="mt-2 pl-8 inline-flex items-center gap-1.5 text-red-600 font-bold text-xs sm:text-sm tabular-nums">
                <Clock size={14} className="shrink-0" />
                <span>Remaining Time: {formattedRemainingTime}</span>
              </div>
            </div>

            {/* Clean Single Payable Amount Row */}
            <div className="flex items-baseline justify-between py-1">
              <span className="text-sm sm:text-base font-bold text-neutral-600">Amount</span>
              <div className="text-xl sm:text-2xl font-extrabold text-[#111111] tabular-nums">
                {sessionPayableDisplay}
              </div>
            </div>

            {isSessionExpired && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3">
                <div className="flex items-start gap-2.5 text-red-900">
                  <AlertCircle size={18} className="shrink-0 text-red-600 mt-0.5" />
                  <div>
                    <div className="font-bold text-sm">Payment Session Expired</div>
                    <p className="text-xs text-red-700 mt-0.5 leading-relaxed">
                      Your 15-minute payment session has expired. Return to checkout or create a new session before completing payment.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => initializeOrRefreshPaymentSession(true)}
                    disabled={isInitializingSession}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#2D5A4A] hover:bg-[#1f4135] text-white rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={isInitializingSession ? "animate-spin" : ""} />
                    <span>{isInitializingSession ? "Starting Fresh Session..." : "Start Fresh Session"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sessionStorage.removeItem(ACTIVE_ORDER_STORAGE_KEY);
                      sessionStorage.removeItem("drmedex_payment_subview");
                      setActivePaymentSession(null);
                      setPaymentSubView("details");
                      setCurrentStep(2);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <ArrowLeft size={13} />
                    <span>Return to Checkout</span>
                  </button>
                </div>
              </div>
            )}

            {activePaymentSession && (
              <div className={`space-y-3.5 ${isSessionExpired ? "opacity-45 pointer-events-none select-none" : ""}`}>
                {activePaymentSession.eligibility.eligibleProviders.includes("RAZORPAY") && (
                  <button
                    type="button"
                    disabled={isSessionExpired || isRazorpayLoading || isPaypalLoading}
                    onClick={handleSelectRazorpay}
                    className="w-full p-4 sm:p-5 rounded-xl border border-[#2B84EA]/35 hover:border-[#2B84EA] hover:bg-[#F5F9FF]/50 bg-white transition-colors text-left cursor-pointer group disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <RazorpayBrandMark className="h-7 w-auto" />
                        <div className="min-w-0">
                          <div className="text-base font-extrabold text-[#072654] group-hover:text-[#1D4ED8] transition-colors">
                            Pay with Razorpay
                          </div>
                          <div className="text-xs text-neutral-500 mt-0.5">
                            Tap to pay securely with Razorpay · Final transaction currency:{" "}
                            <strong className="text-[#072654]">
                              {activePaymentSession.eligibility.providers?.RAZORPAY?.currency || "INR"}
                            </strong>
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center text-[#072654] font-bold">
                        {isRazorpayLoading ? (
                          <Loader2 size={18} className="animate-spin text-[#2B84EA]" />
                        ) : (
                          <ArrowRight size={18} className="text-[#2B84EA] animate-payment-arrow" />
                        )}
                      </div>
                    </div>

                    <RazorpaySupportedLogosRow />
                  </button>
                )}

                {activePaymentSession.eligibility.eligibleProviders.includes("PAYPAL") && (
                  <button
                    type="button"
                    disabled={isSessionExpired || isPaypalLoading || isRazorpayLoading}
                    onClick={handleSelectPayPal}
                    className="w-full p-4 sm:p-5 rounded-xl border border-[#0079C1]/35 hover:border-[#0079C1] hover:bg-[#F0F7FC]/60 bg-white transition-colors flex items-center justify-between gap-4 text-left cursor-pointer group disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <PayPalBrandLogo className="h-7 w-auto shrink-0" />
                      <div className="min-w-0">
                        <div className="text-base font-extrabold text-[#003087]">
                          Pay with PayPal
                        </div>
                        <div className="text-xs text-neutral-500 mt-0.5">
                          Tap to continue with PayPal · Final transaction currency:{" "}
                          <strong className="text-[#003087]">
                            {activePaymentSession.eligibility.providers?.PAYPAL?.currency || activePaymentSession.pricing?.currency || "USD"}
                          </strong>
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center text-[#003087] font-bold">
                      {isPaypalLoading ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <ArrowRight size={18} className="text-[#0079C1] animate-payment-arrow" />
                      )}
                    </div>
                  </button>
                )}

                {activePaymentSession.eligibility.eligibleProviders.includes("COD_TEST") && (
                  <button
                    type="button"
                    disabled={isSessionExpired || isCodTestLoading || isRazorpayLoading || isPaypalLoading}
                    onClick={handleSelectCodTest}
                    className="w-full p-4 sm:p-5 rounded-xl border-2 border-dashed border-amber-400 hover:border-amber-500 hover:bg-amber-50/70 bg-amber-50/35 transition-colors flex items-center justify-between gap-4 text-left cursor-pointer group disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0 font-black text-xs">
                        TEST
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-base font-extrabold text-amber-950">
                            Cash on Delivery (Testing Only)
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-200/80 text-amber-900">
                            Temporary Test Mode
                          </span>
                        </div>
                        <div className="text-xs text-amber-900/80 mt-0.5">
                          Places an unpaid test order (COD_TEST_PENDING) for Admin ShipGlobal Sandbox verification. Not a commercial payment method.
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center text-amber-900 font-bold">
                      {isCodTestLoading ? (
                        <Loader2 size={18} className="animate-spin text-amber-700" />
                      ) : (
                        <ArrowRight size={18} className="text-amber-700 animate-payment-arrow" />
                      )}
                    </div>
                  </button>
                )}

                {activePaymentSession.eligibility.eligibleProviders.length === 0 && (
                  <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 space-y-2">
                    <div className="flex items-start gap-2.5 text-amber-950">
                      <AlertCircle size={18} className="shrink-0 text-amber-700 mt-0.5" />
                      <div>
                        <div className="font-bold text-sm">Online Payment Unavailable for Destination</div>
                        <p className="text-xs sm:text-sm text-amber-800 mt-1 leading-relaxed">
                          {activePaymentSession.eligibility.unavailableReason}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* FIXED BOTTOM CHECKOUT BAR ON STEP 1 CART */}
        {showCartFixedBar && (
          <div
            className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-neutral-200 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] pt-3"
            style={{
              paddingBottom: "max(0.875rem, env(safe-area-inset-bottom, 0px))",
              paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
              paddingRight: "max(1rem, env(safe-area-inset-right, 0px))"
            }}
            role="region"
            aria-label="Cart checkout bar"
          >
            <div className="max-w-4xl mx-auto sm:px-2 lg:px-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                  TOTAL AMOUNT
                </div>
                <div className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums leading-tight truncate">
                  {formatPrice(grandTotalINR)}
                </div>
              </div>

              <button
                type="button"
                onClick={handleProceedToCheckout}
                disabled={!isCartStepValid}
                className="py-3.5 px-7 sm:px-10 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-extrabold rounded-xl text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
              >
                <span>CHECKOUT</span>
                <ArrowRight size={17} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        )}

        {/* FIXED BOTTOM PAYMENT BAR ON STEP 3 DETAILS */}
        {showPaymentFixedBar && (
          <div
            className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-neutral-200 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] pt-3 animate-in slide-in-from-bottom duration-200"
            style={{
              paddingBottom: "max(0.875rem, env(safe-area-inset-bottom, 0px))",
              paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))",
              paddingRight: "max(1rem, env(safe-area-inset-right, 0px))"
            }}
            role="region"
            aria-label="Payment action bar"
          >
            <div className="max-w-4xl mx-auto sm:px-2 lg:px-4 flex items-center justify-between gap-4">
              <div className="text-lg sm:text-xl font-extrabold text-[#DC2626] tabular-nums leading-tight">
                {formatPrice(grandTotalINR)}
              </div>

              <button
                type="button"
                onClick={() => initializeOrRefreshPaymentSession(false)}
                disabled={isInitializingSession || !isCartStepValid || quoteBlocked || quoteLoading}
                className="py-3.5 px-7 sm:px-10 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-extrabold rounded-xl text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-all disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
              >
                {isInitializingSession ? (
                  <>
                    <Loader2 size={17} className="animate-spin text-white" />
                    <span>Validating...</span>
                  </>
                ) : (
                  <>
                    <span>Pay Now</span>
                    <ArrowRight size={17} strokeWidth={2.5} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* OPTIONAL CUSTOMER SIGN-IN MODAL */}
        {showSignInModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
              onClick={() => setShowSignInModal(false)}
            />
            <div className="relative z-10 bg-white w-full max-w-md rounded-2xl border border-neutral-200 p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-200">
                <h3 className="text-base font-extrabold text-[#171717]">Sign In to Prefill Account</h3>
                <button
                  type="button"
                  onClick={() => setShowSignInModal(false)}
                  className="p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              {authError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {authError}
                </div>
              )}
              <form onSubmit={handleModalSignIn} className="space-y-3.5">
                <div>
                  <label className="block font-bold text-sm sm:text-[15px] text-[#171717] mb-1.5">
                    Email Address <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="Enter your email address"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 text-[16px] sm:text-[15px] text-[#171717] focus:outline-none focus:border-[#7AA05A] placeholder:text-[13px]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-sm sm:text-[15px] text-[#171717] mb-1.5">
                    Password <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 text-[16px] sm:text-[15px] text-[#171717] focus:outline-none focus:border-[#7AA05A] placeholder:text-[13px]"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowSignInModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-neutral-300 text-sm font-bold text-neutral-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="px-6 py-2.5 bg-[#7AA05A] hover:bg-[#2D5A4A] text-white rounded-xl text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {authLoading ? "Signing in..." : "Sign In"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <SmartLocationPrompt
          isOpen={showLocationPrompt}
          onClose={() => setShowLocationPrompt(false)}
          onLocationDetected={(loc) => handleLocationDetected(loc, true)}
        />

        <ConfirmCartDeleteDialog
          isOpen={Boolean(pendingDeleteProductId)}
          isDeleting={isDeletingCartItem}
          onCancel={handleCancelDeleteCartItem}
          onConfirm={handleConfirmDeleteCartItem}
        />
      </div>
    </div>
  );
};
