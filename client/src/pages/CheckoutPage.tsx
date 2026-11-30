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
  Tag,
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
import { useCurrency } from "../context/CurrencyContext";
import { useAuth } from "../context/AuthContext";
import { CartItemCard } from "../components/cart/CartItemCard";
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

interface SavedAddressItem extends ShippingAddress {
  id: string;
  isDefaultShipping?: boolean;
  isDefaultBilling?: boolean;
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
  eligibleProviders: Array<"RAZORPAY" | "PAYPAL">;
  providers: {
    RAZORPAY: ProviderEligibilityInfo;
    PAYPAL: ProviderEligibilityInfo;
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

// Authentic Colourful PayPal Brand Logo
const PayPalBrandLogo: React.FC<{ className?: string }> = ({ className = "h-6 w-auto" }) => (
  <svg className={className} viewBox="0 0 112 28" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="PayPal">
    <path d="M12.8 2.5H4.2a1.4 1.4 0 00-1.38 1.16L.2 21.6a.9.9 0 00.89 1.05h3.6a.9.9 0 00.89-.76l1-6.3a.9.9 0 01.89-.76h2.1c4.8 0 8.5-1.9 9.6-7.5.5-2.4.1-4-1-5.1-1.1-1.2-3-1.8-6.3-1.8z" fill="#003087" />
    <path d="M16.9 7.6c-.5 2.4-2 4-4.5 4h-2.1a.9.9 0 00-.89.76l-1 6.3a.9.9 0 01-.89.76H4.6l-.9 5.8a.9.9 0 00.89 1.05h4.1a1.4 1.4 0 001.38-1.16l1-6a.9.9 0 01.89-.76h2.1c4.2 0 7.5-1.7 8.4-6.6.4-2.1.2-3.6-.6-4.6a4.5 4.5 0 00-.8-.6z" fill="#0079C1" />
    <path d="M16.1 7a6 6 0 00-1-.16h-5.6a.9.9 0 00-.89.76l-1 6.3a.9.9 0 01-.89.76H4.7a.9.9 0 00-.89 1.05l.8 5.1h3.9a.9.9 0 00.89-.76l1-6.3a.9.9 0 01.89-.76h2.1c4.2 0 7.5-1.7 8.4-6.6.2-1.2.2-2.1-.1-2.8a4.5 4.5 0 00-1-1z" fill="#00457C" />
    <text x="29" y="20" fontFamily="system-ui, -apple-system, sans-serif" fontWeight="900" fontSize="18" fill="#003087">Pay</text>
    <text x="63" y="20" fontFamily="system-ui, -apple-system, sans-serif" fontWeight="900" fontSize="18" fill="#0079C1">Pal</text>
  </svg>
);

// Colourful Payment Category Icons for Step 3 Pay Online Card (UPI, Debit Card, Net Banking)
const UpiMethodIcon: React.FC = () => (
  <svg className="w-9 h-9" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="40" height="40" rx="10" fill="#F4F7F2" />
    <path d="M16.5 9L24.5 20L16.5 31H11.5L19.5 20L11.5 9H16.5Z" fill="#097939" />
    <path d="M22.5 9L30.5 20L22.5 31H17.5L25.5 20L17.5 9H22.5Z" fill="#ED7524" />
  </svg>
);

const DebitCardMethodIcon: React.FC = () => (
  <svg className="w-9 h-9" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="40" height="40" rx="10" fill="#EEF4FB" />
    <rect x="6" y="10" width="28" height="20" rx="3.5" fill="#1D4ED8" />
    <rect x="6" y="14.5" width="28" height="3.5" fill="#0F172A" />
    <rect x="9.5" y="20.5" width="7" height="5" rx="1" fill="#F59E0B" />
    <circle cx="27.5" cy="24" r="2.5" fill="#EF4444" />
    <circle cx="30" cy="24" r="2.5" fill="#FBBF24" fillOpacity="0.9" />
  </svg>
);

const NetBankingMethodIcon: React.FC = () => (
  <svg className="w-9 h-9" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="40" height="40" rx="10" fill="#ECFDF5" />
    <polygon points="20,8 32,14.5 8,14.5" fill="#0D4C3C" />
    <rect x="10" y="16" width="3.5" height="10" rx="1" fill="#2D5A4A" />
    <rect x="18.25" y="16" width="3.5" height="10" rx="1" fill="#2D5A4A" />
    <rect x="26.5" y="16" width="3.5" height="10" rx="1" fill="#2D5A4A" />
    <rect x="7.5" y="27.5" width="25" height="3" rx="1.2" fill="#7AA05A" />
  </svg>
);

export const CheckoutPage: React.FC = () => {
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const { items, itemCount, appliedCoupon, applyCoupon, removeCoupon, clearCart, updateQuantity, removeFromCart } = useCart();
  const { currentCountry, currentCurrency, formatPrice, exchangeRates, setCurrencyManually } = useCurrency();
  const { user, signIn } = useAuth();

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
    return 1;
  });

  // Internal Payment sub-view inside Step 3 (NOT a fourth step)
  const [paymentSubView, setPaymentSubView] = useState<"details" | "providers">("details");

  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isInitializingSession, setIsInitializingSession] = useState(false);
  const [isRazorpayLoading, setIsRazorpayLoading] = useState(false);
  const [isPaypalLoading, setIsPaypalLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Optional Sign In modal in Step 2 (so existing buyers can sign in without blocking guests)
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");

  // Coupon state
  const [couponCodeInput, setCouponCodeInput] = useState("");
  const [couponMessage, setCouponMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isApplyingCoupon, setIsApplyingCoupon] = useState(false);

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
  const [saveAddressToAccount, setSaveAddressToAccount] = useState(true);

  // Saved addresses for authenticated customers
  const [savedAddresses, setSavedAddresses] = useState<SavedAddressItem[]>([]);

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

  const shippingCostINR = selectedShippingMethod.costUSD / (exchangeRates["USD"] || 0.01156);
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

          if (!hasFreshDetectedLocation) {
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

  // Load saved addresses for authenticated customer
  useEffect(() => {
    async function loadSaved() {
      if (!user?.id) {
        setSavedAddresses([]);
        return;
      }
      try {
        const res = await fetch(`/api/customer/addresses?userId=${encodeURIComponent(user.id)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.addresses)) {
            setSavedAddresses(data.addresses);
          }
        }
      } catch {}
    }
    loadSaved();
  }, [user?.id]);

  // Sync step query parameter changes (e.g. CartPage -> /checkout?step=2)
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    const stepParam = params.get("step");
    if (stepParam === "2" || stepParam === "checkout") {
      setCurrentStep(2);
      setPaymentSubView("details");
    } else if (stepParam === "1" || stepParam === "cart") {
      setCurrentStep(1);
      setPaymentSubView("details");
    }
  }, [routeLocation.search]);

  // Rehydrate active server payment session on page reload (Part 6)
  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search);
    if (params.get("paypal_return") === "1" || params.get("paypal_cancel") === "1") {
      return;
    }

    const storedOrderNumber = sessionStorage.getItem(ACTIVE_ORDER_STORAGE_KEY);
    const storedSubView = sessionStorage.getItem("drmedex_payment_subview");
    if (!storedOrderNumber || items.length === 0) return;

    fetch(`/api/checkout/session/${encodeURIComponent(storedOrderNumber)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || !data.success || data.paymentStatus === "PAID") {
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

  // Handle BuyNow / Route Location Detection state
  const handleLocationDetected = (loc: ResolvedLocationData) => {
    const newCountryCode = (loc.countryCode || "").toUpperCase();
    const newState = loc.state || "";
    const newStateCode = (loc.stateCode || "").toUpperCase();
    const newCity = loc.city || loc.district || "";
    const newPostalCode = loc.postalCode || "";

    const hasExistingAddress = Boolean(
      (addressLine1 && addressLine1.trim().length > 3) ||
      (city && city.trim().length > 2) ||
      (postalCode && postalCode.trim().length > 2)
    );

    if (newCountryCode) {
      setCountryCode(newCountryCode);
      const cMeta = getCountryByCode(newCountryCode);
      if (cMeta?.currency && cMeta.currency !== currentCurrency) {
        setCurrencyManually(cMeta.currency);
      }
    }
    if (newState && (!state.trim() || !hasExistingAddress)) setState(newState);
    if (newStateCode && (!stateCode.trim() || !hasExistingAddress)) setStateCode(newStateCode);
    if (newCity && (!city.trim() || !hasExistingAddress)) setCity(newCity);
    if (newPostalCode && (!postalCode.trim() || !hasExistingAddress)) setPostalCode(newPostalCode);
    if (!hasExistingAddress) {
      if (loc.streetAddress) setAddressLine1(loc.streetAddress);
      else if (loc.formattedAddress) setAddressLine1(loc.formattedAddress.split(",")[0].trim());
    }

    const locSummary = [newCity, newState, loc.country].filter(Boolean).join(", ");
    if (loc.accuracy && loc.accuracy > 1500) {
      const km = Math.round(loc.accuracy / 1000);
      setLocationNotice(
        `Approximate location detected: ${locSummary} (±${km} km). Please verify your street address and PIN code.`
      );
    } else {
      setLocationNotice(`Location detected: ${locSummary}. You can review and edit the address fields below.`);
    }
  };

  useEffect(() => {
    const searchParams = new URLSearchParams(routeLocation.search);
    if (searchParams.has("initiateLocation") || searchParams.has("promptLocation")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    const stateLoc = (routeLocation.state as any)?.detectedLocation;
    if (stateLoc) {
      handleLocationDetected(stateLoc);
      return;
    }
    if ((routeLocation.state as any)?.locationDenied) {
      setLocationNotice(
        "Location access was denied in your browser settings. Please enter your delivery address manually below."
      );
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
          handleLocationDetected(data);
        } else {
          throw new Error("Unable to automatically detect full street address. Please enter or review your address manually below.");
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
      deliveryInstructions: deliveryInstructions.trim(),
      items: items.map((it) => ({
        productId: it.product.id,
        quantity: it.quantity,
        image: it.product.images[0]
      })),
      ...extra
    };
  };

  // Apply coupon handler
  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponCodeInput.trim()) return;
    setIsApplyingCoupon(true);
    setCouponMessage(null);
    const res = await applyCoupon(couponCodeInput.trim());
    setCouponMessage({ type: res.success ? "success" : "error", text: res.message });
    if (res.success) setCouponCodeInput("");
    setIsApplyingCoupon(false);
  };

  // Step 1 -> Step 2
  const handleProceedToCheckout = () => {
    if (items.length === 0) {
      setErrorMessage("Please add at least one product to your cart before proceeding.");
      return;
    }
    setErrorMessage("");
    setCurrentStep(2);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Step 2 -> Step 3 (Payment Details screen)
  const handleContinueToPayment = async () => {
    if (!validateCheckoutForm()) return;

    if (user?.id && saveAddressToAccount) {
      fetch("/api/customer/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          address: {
            fullName: fullName.trim(),
            phone: phone.trim(),
            addressLine1: addressLine1.trim(),
            addressLine2: addressLine2.trim(),
            city: city.trim(),
            state: state.trim(),
            postalCode: postalCode.trim(),
            country: activeCountry.name,
            countryCode,
            isDefaultShipping: savedAddresses.length === 0
          }
        })
      }).catch(() => {});
    }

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
    if (isInitializingSession) return;
    setIsInitializingSession(true);
    setErrorMessage("");

    try {
      const payload = buildOrderPayload({
        orderNumber: activePaymentSession?.orderNumber || sessionStorage.getItem(ACTIVE_ORDER_STORAGE_KEY) || undefined,
        refreshExpired
      });

      const res = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
            throw new Error(`Payment service temporarily unavailable (${res.status}). Please try again or choose another payment method.`);
          }
          throw new Error("Invalid response received from payment server.");
        }
      } catch (parseErr: any) {
        throw new Error(parseErr.message || "Failed to process payment gateway initialization.");
      }

      if (res.status === 410 && data?.expired) {
        setRemainingSeconds(0);
        throw new Error("Your 15-minute payment session has expired. Please refresh your payment session.");
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "Could not initialize Razorpay checkout.");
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
            throw new Error(`PayPal service temporarily unavailable (${res.status}). Please try again.`);
          }
          throw new Error("Invalid response received from payment server.");
        }
      } catch (parseErr: any) {
        throw new Error(parseErr.message || "Failed to initialize PayPal.");
      }

      if (res.status === 410 && data?.expired) {
        setRemainingSeconds(0);
        throw new Error("Your 15-minute payment session has expired. Please refresh your payment session.");
      }
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "Failed to initialize PayPal checkout.");
      }

      const checkoutBase = data.mode === "live" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com";
      const approvalUrl =
        data.approvalUrl ||
        (data.orderID ? `${checkoutBase}/checkoutnow?token=${data.orderID}` : null);

      if (!approvalUrl) {
        throw new Error("PayPal approval URL could not be generated.");
      }

      sessionStorage.setItem("drmedex_paypal_pending_order", data.orderNumber);
      sessionStorage.setItem("drmedex_paypal_order_id", data.orderID);
      window.location.href = approvalUrl;
    } catch (err: any) {
      setIsPaypalLoading(false);
      setErrorMessage(err.message || "Unable to connect to PayPal. Please try again.");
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
    const isCod = completedOrder.payment?.provider === "COD";
    const isRazorpay = completedOrder.payment?.provider === "RAZORPAY" || completedOrder.payment?.method?.toLowerCase().includes("razorpay");
    const orderStatus = completedOrder.orderStatus || completedOrder.status || "PLACED";
    const paymentStatus = completedOrder.payment?.status || (isCod ? "PENDING" : "PAID");

    return (
      <div className="w-full bg-[#FFFFFF] min-h-screen py-8 sm:py-12">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="bg-white rounded-2xl border border-neutral-200 p-6 sm:p-10 shadow-xs space-y-6">
            <div className="text-center space-y-3">
              <div className="w-16 h-16 bg-[#F4F7F2] text-[#2D5A4A] rounded-full flex items-center justify-center mx-auto ring-8 ring-[#F4F7F2]/50">
                <CheckCircle2 size={36} />
              </div>
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-bold tracking-wider uppercase bg-[#F4F7F2] text-[#2D5A4A]">
                  <ShieldCheck size={13} />
                  {isRazorpay ? "Verified Razorpay Payment" : isCod ? "Order Placed" : "Verified PayPal Transaction"}
                </span>
                <h1 className="text-2xl sm:text-3xl font-black text-[#171717] tracking-tight">
                  Order Confirmed &amp; Payment Verified
                </h1>
                <p className="text-sm text-neutral-600 max-w-lg mx-auto">
                  A formal commercial confirmation and tax invoice have been transmitted to{" "}
                  <strong className="text-neutral-900">{completedOrder.customer?.email}</strong>.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex items-center justify-between">
                <div>
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Order Status</div>
                  <div className="font-bold text-xs text-neutral-800 mt-0.5">Fulfillment Pipeline</div>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {orderStatus}
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex items-center justify-between">
                <div>
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Payment Status</div>
                  <div className="font-bold text-xs text-neutral-800 mt-0.5">
                    {isRazorpay ? "Razorpay" : "PayPal"}
                  </div>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {paymentStatus}
                </span>
              </div>
            </div>

            <div className="p-5 bg-neutral-50 border border-neutral-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <div className="text-2xs font-bold text-neutral-500 uppercase tracking-wider">Order Reference</div>
                <div className="text-2xl font-mono font-black text-[#2D5A4A] mt-0.5">{completedOrder.orderNumber}</div>
                <div className="text-xs text-neutral-500 mt-1">
                  {isRazorpay ? (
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
                  {completedOrder.pricing?.currency}{" "}
                  {completedOrder.pricing?.grandTotal?.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                  })}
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

  // Primary page step definitions (PART 1): CART -> CHECKOUT -> PAYMENT
  const steps = [
    { id: 1 as const, label: "CART" },
    { id: 2 as const, label: "CHECKOUT" },
    { id: 3 as const, label: "PAYMENT" }
  ];

  const sessionPayableDisplay = activePaymentSession
    ? formatPrice(activePaymentSession.pricing.grandTotalINR)
    : formatPrice(grandTotalINR);

  const showFixedBottomBar = currentStep === 3 && paymentSubView === "details";

  return (
    <div className={`w-full bg-[#FFFFFF] min-h-screen pt-3 sm:pt-6 pb-12 sm:pb-16 ${showFixedBottomBar ? "pb-32 sm:pb-36" : ""}`}>
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">

        {/* PART 1 — COMPACT 3-STEP PROGRESS INDICATOR: CART → CHECKOUT → PAYMENT */}
        <div className="mb-5 sm:mb-6">
          <div className="bg-white rounded-2xl border border-neutral-200 px-3 py-2.5 sm:px-6 sm:py-3.5 shadow-xs">
            <div className="flex items-center justify-between max-w-2xl mx-auto w-full">
              {steps.map((stepObj, idx) => {
                const isCompleted = currentStep > stepObj.id;
                const isCurrent = currentStep === stepObj.id;
                const isClickable = isCompleted || (stepObj.id === 2 && items.length > 0 && currentStep !== 1);

                return (
                  <React.Fragment key={stepObj.id}>
                    {idx > 0 && (
                      <div className="flex items-center px-1 sm:px-3 shrink-0">
                        <ArrowRight
                          size={14}
                          className={`sm:w-4 sm:h-4 transition-colors ${
                            currentStep >= stepObj.id ? "text-[#7AA05A]" : "text-neutral-300"
                          }`}
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={!isClickable}
                      onClick={() => {
                        if (!isClickable) return;
                        setErrorMessage("");
                        if (stepObj.id === 1) {
                          setCurrentStep(1);
                          setPaymentSubView("details");
                        } else if (stepObj.id === 2) {
                          setCurrentStep(2);
                          setPaymentSubView("details");
                        }
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className={`flex items-center gap-1.5 sm:gap-2.5 text-left shrink-0 ${
                        isClickable ? "cursor-pointer" : "cursor-default"
                      }`}
                    >
                      <div
                        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-extrabold text-xs sm:text-sm shrink-0 transition-all ${
                          isCompleted
                            ? "bg-[#2D5A4A] text-white"
                            : isCurrent
                            ? "bg-[#7AA05A] text-white ring-4 ring-[#7AA05A]/20 shadow-xs"
                            : "bg-neutral-100 text-neutral-400 border border-neutral-300"
                        }`}
                      >
                        {isCompleted ? <Check size={14} strokeWidth={2.75} /> : stepObj.id}
                      </div>
                      <span
                        className={`text-xs sm:text-sm font-extrabold tracking-wide whitespace-nowrap ${
                          isCurrent
                            ? "text-[#2D5A4A]"
                            : isCompleted
                            ? "text-[#171717]"
                            : "text-neutral-400"
                        }`}
                      >
                        {stepObj.label}
                      </span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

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
            STEP 1 — CART (Exclusively cart review & management)
           ======================================================== */}
        {currentStep === 1 && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200">
              <h1 className="text-2xl sm:text-3xl font-black text-[#171717] tracking-tight">
                Shopping Cart — {itemCount} {itemCount === 1 ? "Item" : "Items"}
              </h1>
              <Link
                to="/shop-all"
                className="text-xs sm:text-sm font-bold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline"
              >
                Continue Shopping
              </Link>
            </div>

            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs divide-y divide-dotted divide-[#7AA05A]/40">
              {items.map((it, idx) => (
                <div key={it.product.id} className={idx > 0 ? "pt-4 mt-2" : ""}>
                  <CartItemCard
                    item={it}
                    showUnitPrice={true}
                    showBrand={true}
                    onUpdateQuantity={updateQuantity}
                    onRemove={removeFromCart}
                  />
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs space-y-4">
              <form onSubmit={handleApplyCoupon} className="flex gap-2">
                <div className="relative flex-1">
                  <Tag size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={couponCodeInput}
                    onChange={(e) => setCouponCodeInput(e.target.value)}
                    placeholder="Have a clinical or institutional promo code?"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-neutral-300 text-[16px] sm:text-[15px] text-[#171717] font-medium focus:outline-none focus:border-[#7AA05A] placeholder:text-[13px] placeholder:text-neutral-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isApplyingCoupon || !couponCodeInput.trim()}
                  className="px-4 sm:px-5 py-2.5 rounded-xl border border-[#2D5A4A] text-[#2D5A4A] hover:bg-[#F4F7F2] font-bold text-xs sm:text-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isApplyingCoupon ? "Applying..." : "Apply"}
                </button>
              </form>

              {couponMessage && (
                <div
                  className={`text-xs font-semibold ${
                    couponMessage.type === "success" ? "text-emerald-700" : "text-red-600"
                  }`}
                >
                  {couponMessage.text}
                </div>
              )}

              {appliedCoupon && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  <span className="font-bold">
                    Promo Applied: {appliedCoupon.code} ({appliedCoupon.discountPercent}% OFF)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      removeCoupon();
                      setCouponMessage(null);
                    }}
                    className="font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-neutral-100 text-sm">
                <div className="flex items-center justify-between text-neutral-600">
                  <span>Subtotal ({itemCount} {itemCount === 1 ? "item" : "items"})</span>
                  <span className="font-bold text-[#171717]">{formatPrice(subtotalINR)}</span>
                </div>
                {appliedCoupon && discountINR > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Discount ({appliedCoupon.code})</span>
                    <span className="font-bold">−{formatPrice(discountINR)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-neutral-600">
                  <span>Delivery Charge</span>
                  <span className="font-extrabold text-[#2D5A4A] uppercase text-xs">
                    {shippingCostINR > 0 ? formatPrice(shippingCostINR) : "FREE"}
                  </span>
                </div>
                <div className="flex items-center justify-between text-neutral-600">
                  <span>Tax / GST</span>
                  <span className="text-xs font-medium text-neutral-500">Calculated at payment</span>
                </div>
                <div className="pt-3 border-t border-neutral-200 flex items-baseline justify-between">
                  <span className="text-base sm:text-lg font-extrabold text-[#2D5A4A]">Total</span>
                  <span className="text-xl sm:text-2xl font-black text-[#111111] font-mono">
                    {formatPrice(grandTotalINR)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleProceedToCheckout}
                disabled={items.length === 0}
                className="w-full py-3.5 px-6 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-bold rounded-xl text-base transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>Proceed to Checkout</span>
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
        )}

        {/* ========================================================
            STEP 2 — CHECKOUT (Customer Info & Delivery Address)
           ======================================================== */}
        {currentStep === 2 && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-200">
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 hover:bg-neutral-50 text-neutral-700 font-bold text-xs sm:text-sm transition-colors cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Back to Cart</span>
              </button>
            </div>

            {/* SECTION A — CUSTOMER INFORMATION */}
            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs space-y-4">
              <div className="pb-3 border-b border-neutral-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <User size={19} className="text-[#2D5A4A]" />
                  <h2 className="text-lg sm:text-xl font-extrabold text-[#171717] tracking-tight">
                    Customer Information
                  </h2>
                </div>
                {!user && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError("");
                      setShowSignInModal(true);
                    }}
                    className="text-xs sm:text-sm font-bold text-[#2D5A4A] hover:text-[#7AA05A] hover:underline cursor-pointer"
                  >
                    Have an account? Sign In
                  </button>
                )}
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block font-bold text-sm sm:text-[15px] text-[#171717] mb-1.5">
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-[16px] sm:text-[15px] text-[#171717] font-medium focus:outline-none focus:border-[#7AA05A] focus:ring-2 focus:ring-[#7AA05A]/20 transition-all placeholder:text-[13px] placeholder:text-neutral-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-sm sm:text-[15px] text-[#171717] mb-1.5">
                      Email Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email address"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-[16px] sm:text-[15px] text-[#171717] font-medium focus:outline-none focus:border-[#7AA05A] focus:ring-2 focus:ring-[#7AA05A]/20 transition-all placeholder:text-[13px] placeholder:text-neutral-400"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-sm sm:text-[15px] text-[#171717] mb-1.5">
                      Phone Number <span className="text-red-500">*</span>
                    </label>
                    <InternationalPhoneInput
                      value={phone}
                      onChange={setPhone}
                      countryCode={countryCode}
                      onCountryChange={(newPhoneCode) => {
                        if (!addressLine1.trim() && newPhoneCode !== countryCode) {
                          setCountryCode(newPhoneCode);
                        }
                      }}
                      required
                      placeholder="Enter phone number"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION B — DELIVERY ADDRESS */}
            <AmazonCascadingAddressForm
              step={2}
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
                if (updated.countryCode !== undefined) {
                  setCountryCode(updated.countryCode);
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
                setCountryCode(selected.code);
                if (selected.currency && selected.currency !== currentCurrency) {
                  setCurrencyManually(selected.currency);
                }
                setLocationNotice(null);
              }}
              isGeolocating={isGeolocating}
              onDetectLocation={handleDirectDetectLocation}
              locationNotice={locationNotice}
              onDismissLocationNotice={() => setLocationNotice(null)}
              deliveryInstructions={deliveryInstructions}
              onDeliveryInstructionsChange={setDeliveryInstructions}
              saveAddressToAccount={user?.id ? saveAddressToAccount : undefined}
              onSaveAddressChange={user?.id ? setSaveAddressToAccount : undefined}
              topSlot={
                savedAddresses.length > 0 ? (
                  <div className="mb-4 pb-4 border-b border-neutral-100">
                    <div className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
                      Saved Addresses
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {savedAddresses.slice(0, 4).map((addr) => {
                        const isMatched =
                          addr.addressLine1 === addressLine1 &&
                          addr.city === city &&
                          addr.postalCode === postalCode;
                        return (
                          <button
                            key={addr.id}
                            type="button"
                            onClick={() => {
                              if (addr.fullName) setFullName(addr.fullName);
                              if (addr.phone) setPhone(addr.phone);
                              if (addr.countryCode) setCountryCode(addr.countryCode);
                              setState(addr.state || "");
                              setCity(addr.city || "");
                              setPostalCode(addr.postalCode || "");
                              setAddressLine1(addr.addressLine1 || "");
                              setAddressLine2(addr.addressLine2 || "");
                            }}
                            className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                              isMatched
                                ? "border-[#7AA05A] bg-[#F4F7F2]/60 ring-1 ring-[#7AA05A]/30"
                                : "border-neutral-200 hover:border-neutral-300 bg-white"
                            }`}
                          >
                            <div className="font-bold text-xs text-[#171717] truncate">{addr.fullName}</div>
                            <div className="text-2xs text-neutral-500 truncate mt-0.5">
                              {addr.addressLine1}, {addr.city}, {addr.postalCode}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null
              }
            />

            <div className="flex justify-end pt-1">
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
            STEP 3 — PAYMENT (View A: Delivery Summary, Pay Online Card, Order Summary)
           ======================================================== */}
        {currentStep === 3 && paymentSubView === "details" && (
          <div className="space-y-5 animate-in fade-in duration-200">
            {/* SECTION A — DELIVERY INFORMATION SUMMARY */}
            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <MapPin size={17} className="text-[#2D5A4A] shrink-0" />
                    <h2 className="text-base sm:text-lg font-extrabold text-[#171717]">
                      Deliver To:{" "}
                      <span className="font-bold text-[#2D5A4A]">
                        {fullName}, {phone}
                      </span>
                    </h2>
                  </div>
                  <p className="text-sm text-neutral-600 leading-relaxed pl-6">
                    {[addressLine1, addressLine2, city, postalCode, state, activeCountry.name]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {email && (
                    <p className="text-xs text-neutral-500 pl-6">
                      Confirmation &amp; tax invoice: <span className="font-medium text-neutral-700">{email}</span>
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage("");
                    setCurrentStep(2);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-300 hover:bg-[#F4F7F2] text-xs sm:text-sm font-bold text-[#2D5A4A] shrink-0 cursor-pointer transition-colors"
                >
                  <Edit3 size={13} />
                  <span>Edit</span>
                </button>
              </div>
            </div>

            {/* SECTION B — PAY ONLINE CARD */}
            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs space-y-4">
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold text-[#171717]">Pay Online</h2>
                <p className="text-sm text-neutral-600 mt-0.5">
                  Using UPI, Credit Card, Debit Card &amp; More!
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="flex flex-col items-center justify-center text-center gap-2 py-2.5 px-2 rounded-xl bg-neutral-50/70 border border-neutral-100">
                  <UpiMethodIcon />
                  <span className="text-xs sm:text-sm font-bold text-[#171717]">UPI</span>
                </div>
                <div className="flex flex-col items-center justify-center text-center gap-2 py-2.5 px-2 rounded-xl bg-neutral-50/70 border border-neutral-100">
                  <DebitCardMethodIcon />
                  <span className="text-xs sm:text-sm font-bold text-[#171717]">Debit Card</span>
                </div>
                <div className="flex flex-col items-center justify-center text-center gap-2 py-2.5 px-2 rounded-xl bg-neutral-50/70 border border-neutral-100">
                  <NetBankingMethodIcon />
                  <span className="text-xs sm:text-sm font-bold text-[#171717]">Net Banking</span>
                </div>
              </div>
            </div>

            {/* SECTION C — ORDER SUMMARY */}
            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-neutral-200">
                <h2 className="text-lg sm:text-xl font-extrabold text-[#171717]">Order Summary</h2>
                <span className="text-xs sm:text-sm font-bold text-neutral-500">
                  {itemCount} {itemCount === 1 ? "Item" : "Items"}
                </span>
              </div>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-neutral-600">
                  <span>Subtotal</span>
                  <span className="font-bold text-[#171717]">{formatPrice(subtotalINR)}</span>
                </div>

                {appliedCoupon && discountINR > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span className="flex items-center gap-1.5">
                      <Tag size={13} />
                      Discount ({appliedCoupon.code})
                    </span>
                    <span className="font-bold">−{formatPrice(discountINR)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between text-neutral-600">
                  <span>Delivery Charge</span>
                  <span className="font-extrabold text-[#2D5A4A]">
                    {shippingCostINR > 0 ? formatPrice(shippingCostINR) : "FREE"}
                  </span>
                </div>

                <div className="flex items-center justify-between text-neutral-600">
                  <span>Tax / GST</span>
                  <span className="font-medium text-neutral-500 text-xs sm:text-sm">
                    {taxINR > 0 ? formatPrice(taxINR) : "Calculated per applicable rules"}
                  </span>
                </div>

                <div className="pt-3 border-t border-dotted border-[#7AA05A]/50 flex items-baseline justify-between">
                  <span className="text-base sm:text-lg font-extrabold text-[#2D5A4A]">Total</span>
                  <span className="text-xl sm:text-2xl font-black text-[#111111] font-mono">
                    {formatPrice(grandTotalINR)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================
            STEP 3 — PAYMENT (View B: PART 6 Payment Methods Window)
           ======================================================== */}
        {currentStep === 3 && paymentSubView === "providers" && (
          <div className="space-y-5 animate-in fade-in duration-200 max-w-2xl mx-auto">
            <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-neutral-200 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMessage("");
                      setPaymentSubView("details");
                      sessionStorage.setItem("drmedex_payment_subview", "details");
                    }}
                    className="p-2 -ml-1.5 rounded-xl hover:bg-neutral-100 text-neutral-700 transition-colors cursor-pointer"
                    aria-label="Return to payment details"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <h1 className="text-xl sm:text-2xl font-black text-[#171717] tracking-tight">
                    Payment Methods
                  </h1>
                </div>

                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-bold font-mono ${
                    isSessionExpired
                      ? "bg-red-50 border-red-200 text-red-700"
                      : remainingSeconds <= 120
                      ? "bg-amber-50 border-amber-200 text-amber-800"
                      : "bg-[#F4F7F2] border-[#7AA05A]/40 text-[#2D5A4A]"
                  }`}
                >
                  <Clock size={14} className="shrink-0" />
                  <span>Remaining Time: {formattedRemainingTime}</span>
                </div>
              </div>

              <div className="flex items-center justify-between py-1">
                <div>
                  <div className="text-sm sm:text-base font-bold text-neutral-600">Order Amount</div>
                  {activePaymentSession?.orderNumber && (
                    <div className="text-2xs text-neutral-400 font-mono mt-0.5">
                      Ref: {activePaymentSession.orderNumber}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-xl sm:text-2xl font-black text-[#111111] font-mono">
                    {sessionPayableDisplay}
                  </div>
                  {activePaymentSession?.eligibility.providers.PAYPAL.eligible &&
                    activePaymentSession?.eligibility.providers.PAYPAL.currency &&
                    activePaymentSession.eligibility.providers.PAYPAL.currency !== "INR" && (
                      <div className="text-2xs text-neutral-500 font-mono">
                        PayPal settlement: {activePaymentSession.pricing.grandTotal.toFixed(2)}{" "}
                        {activePaymentSession.pricing.currency}
                      </div>
                    )}
                </div>
              </div>

              {isSessionExpired && (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3">
                  <div className="flex items-start gap-2.5 text-red-900">
                    <AlertCircle size={18} className="shrink-0 text-red-600 mt-0.5" />
                    <div>
                      <div className="font-bold text-sm">Payment Session Expired</div>
                      <p className="text-xs text-red-700 mt-0.5">
                        For your security, this 15-minute checkout session has timed out. Refresh to validate inventory and obtain a new session timer.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => initializeOrRefreshPaymentSession(true)}
                    disabled={isInitializingSession}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#2D5A4A] hover:bg-[#1f4135] text-white rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw size={14} className={isInitializingSession ? "animate-spin" : ""} />
                    <span>{isInitializingSession ? "Refreshing Session..." : "Refresh Payment Session"}</span>
                  </button>
                </div>
              )}

              {activePaymentSession && (
                <div className={`space-y-3 pt-1 ${isSessionExpired ? "opacity-50 pointer-events-none select-none" : ""}`}>
                  {activePaymentSession.eligibility.eligibleProviders.includes("RAZORPAY") && (
                    <button
                      type="button"
                      disabled={isSessionExpired || isRazorpayLoading || isPaypalLoading}
                      onClick={handleSelectRazorpay}
                      className="w-full p-4 sm:p-5 rounded-2xl border-2 border-neutral-200 hover:border-[#7AA05A] hover:bg-[#F4F7F2]/50 bg-white transition-all flex items-center justify-between gap-4 text-left cursor-pointer group disabled:opacity-60 disabled:cursor-not-allowed shadow-2xs"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <img
                          src="/images/razorpay-mark.png"
                          alt="Razorpay"
                          className="h-8 w-auto object-contain shrink-0"
                        />
                        <div>
                          <div className="text-base font-extrabold text-[#0C2340] group-hover:text-[#2D5A4A]">
                            Pay with Razorpay
                          </div>
                          <div className="text-xs text-neutral-500 mt-0.5">
                            {activePaymentSession.eligibility.providers.RAZORPAY.reason}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-1.5 text-[#2D5A4A] font-bold text-xs sm:text-sm">
                        {isRazorpayLoading ? (
                          <Loader2 size={18} className="animate-spin" />
                        ) : (
                          <ArrowRight size={18} className="group-hover:translate-x-0.5 transition-transform" />
                        )}
                      </div>
                    </button>
                  )}

                  {activePaymentSession.eligibility.eligibleProviders.includes("PAYPAL") && (
                    <button
                      type="button"
                      disabled={isSessionExpired || isPaypalLoading || isRazorpayLoading}
                      onClick={handleSelectPayPal}
                      className="w-full p-4 sm:p-5 rounded-2xl border-2 border-neutral-200 hover:border-[#0079C1] hover:bg-[#F0F7FC] bg-white transition-all flex items-center justify-between gap-4 text-left cursor-pointer group disabled:opacity-60 disabled:cursor-not-allowed shadow-2xs"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <PayPalBrandLogo className="h-7 w-auto shrink-0" />
                        <div>
                          <div className="text-base font-extrabold text-[#003087]">
                            Pay with PayPal
                          </div>
                          <div className="text-xs text-neutral-500 mt-0.5">
                            {activePaymentSession.eligibility.providers.PAYPAL.reason}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-1.5 text-[#003087] font-bold text-xs sm:text-sm">
                        {isPaypalLoading ? (
                          <Loader2 size={18} className="animate-spin" />
                        ) : (
                          <ArrowRight size={18} className="group-hover:translate-x-0.5 transition-transform" />
                        )}
                      </div>
                    </button>
                  )}

                  {activePaymentSession.eligibility.eligibleProviders.length === 0 && (
                    <div className="p-5 rounded-2xl border border-amber-300 bg-amber-50 space-y-2">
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
          </div>
        )}

        {/* PART 5 — FIXED BOTTOM PAYMENT BAR ON STEP 3 DETAILS */}
        {showFixedBottomBar && (
          <div className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-neutral-200 py-3.5 px-4 sm:px-8 pb-[max(0.875rem,env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-200">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
              <div>
                <div className="text-lg sm:text-2xl font-black text-[#111111] font-mono leading-tight">
                  {formatPrice(grandTotalINR)}
                </div>
              </div>

              <button
                type="button"
                onClick={() => initializeOrRefreshPaymentSession(false)}
                disabled={isInitializingSession || items.length === 0}
                className="py-3.5 px-6 sm:px-10 bg-[#7AA05A] hover:bg-[#2D5A4A] active:bg-[#23463a] text-white font-extrabold rounded-xl text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer shadow-lg transition-all disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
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
          onLocationDetected={handleLocationDetected}
        />
      </div>
    </div>
  );
};
