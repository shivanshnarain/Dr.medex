import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  ShoppingCart,
  Search,
  Filter,
  Eye,
  CheckCircle2,
  Clock,
  AlertCircle,
  Truck,
  RotateCcw,
  Printer,
  Mail,
  Phone,
  Trash2,
  X,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  CreditCard,
  Building,
  User,
  MapPin,
  Package,
  FileText,
  Loader2,
  AlertTriangle,
  RefreshCw
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface OrderCustomer {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  countryCode?: string;
  companyName?: string;
}

interface OrderAddress {
  fullName?: string;
  companyName?: string;
  phone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  countryCode?: string;
}

interface OrderItem {
  productId: string;
  title: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  unitPriceDisplay?: number;
  basePriceINR?: number;
  currency?: string;
  displayCurrency?: string;
  image?: string;
}

interface OrderPricing {
  subtotal: number;
  discount: number;
  shipping: number;
  grandTotal: number;
  currency: string;
  displayCurrency?: string;
  baseSubtotalINR?: number;
  discountINR?: number;
  shippingINR?: number;
  grandTotalINR?: number;
  appliedCoupon?: string | null;
  exchangeRateUsed?: number | null;
}

interface OrderPayment {
  provider: string;
  method: string;
  status: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUND_PENDING" | "PARTIALLY_REFUNDED" | "REFUNDED" | "REVERSED" | "COD_TEST_PENDING";
  paypalOrderId?: string | null;
  paypalCaptureId?: string | null;
  transactionId?: string | null;
  amount?: number;
  currency?: string;
  paidAt?: string | null;
  failureReason?: string | null;
  refundStatus?: string | null;
  refundId?: string | null;
  refundAmount?: number | null;
  refundCurrency?: string | null;
  refundReason?: string | null;
  disputeStatus?: string | null;
  disputeId?: string | null;
  disputeReason?: string | null;
}

interface OrderRecord {
  id: string;
  orderNumber: string;
  customerId?: string | null;
  customer?: OrderCustomer;
  shippingAddress?: OrderAddress;
  billingAddress?: OrderAddress;
  deliveryInstructions?: string;
  items: OrderItem[];
  pricing: OrderPricing;
  payment: OrderPayment;
  orderStatus: "PLACED" | "CONFIRMED" | "PROCESSING" | "SHIPPED" | "DELIVERED" | "CANCELLED" | "TEST_ORDER";
  status?: string;
  isTestOrder?: boolean;
  testMode?: string;
  fulfillmentStatus?: string;
  createdAt: string;
  updatedAt?: string;
  isArchived?: boolean;
  auditLogs?: {
    action: string;
    previousStatus?: string;
    newStatus?: string;
    adminUser?: string;
    note?: string;
    timestamp: string;
  }[];
  shiprocket?: {
    shipmentId?: string;
    awbCode?: string;
    courierName?: string;
    trackingStatus?: string;
    labelUrl?: string;
    lastSyncTime?: string;
  };
  shippingMethod?: {
    id?: string;
    provider?: string;
    name?: string;
    carrier?: string;
    shipglobalService?: string;
    estimatedDays?: string;
    trackingNumber?: string;
  };
  shipglobal?: {
    environment?: string;
    shippingType?: string;
    selectedService?: string;
    carrier?: string;
    shippingAmountINR?: number;
    actualWeightKg?: number;
    packageWeightKg?: number;
    volumetricWeightKg?: number;
    dimensionsCm?: { length?: number; breadth?: number; height?: number };
    weightGroups?: string[];
    pricingGroup?: string;
    ratePerKgINR?: number;
    countryIsoCode2?: string;
    postcode?: string;
    shipmentStatus?: string;
    shipmentStatusLabel?: string;
    rawProviderStatus?: string | null;
    estimatedDelivery?: string | null;
    cancellationStatus?: string | null;
    cancellationResponse?: string | null;
    creationUncertain?: boolean;
    labelStatus?: string | null;
    trackingNumber?: string | null;
    shipmentId?: string | null;
    labelUrl?: string | null;
    lastSuccessOperation?: string | null;
    lastSuccessAt?: string | null;
    lastError?: string | null;
  };
}

export const AdminOrdersPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "highestTotal" | "lowestTotal">("newest");
  const [currentPage, setCurrentPage] = useState(1);

  const initialCached = readAdminCache<any>("orders_p1_ALL_ALL____newest");
  const [orders, setOrders] = useState<OrderRecord[]>(() => initialCached?.orders || []);
  const [isLoading, setIsLoading] = useState(!initialCached);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [totalPages, setTotalPages] = useState(() => initialCached?.totalPages || 1);
  const [totalOrders, setTotalOrders] = useState(() => initialCached?.total || 0);

  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  const [actionLoading, setActionLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [newOrderStatus, setNewOrderStatus] = useState<string>("");
  const [newPaymentStatus, setNewPaymentStatus] = useState<string>("");
  const [paymentProofInput, setPaymentProofInput] = useState<string>("");
  const [adminNote, setAdminNote] = useState("");

  const [confirmCancelModal, setConfirmCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmDeleteModal, setConfirmDeleteModal] = useState(false);

  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundAmountInput, setRefundAmountInput] = useState("");
  const [refundReasonInput, setRefundReasonInput] = useState("");

  const [shiprocketStatus, setShiprocketStatus] = useState<{
    isConfigured: boolean;
    isAuthenticated: boolean;
    integrationStatus: string;
    lastError?: string | null;
    lastSyncTime?: string | null;
  } | null>(null);

  // Integrated Shipping & Logistics Dashboard View State
  const [activeView, setActiveView] = useState<"orders" | "shipping">("orders");
  const [shippingSearch, setShippingSearch] = useState("");
  const [shippingTypeFilter, setShippingTypeFilter] = useState("ALL");
  const [shippingStatusFilter, setShippingStatusFilter] = useState("ALL");
  const [shipmentsData, setShipmentsData] = useState<{ metrics: any; shipments: any[] } | null>(null);
  const [shipmentsLoading, setShipmentsLoading] = useState(false);
  const [sgOrderRates, setSgOrderRates] = useState<any[]>([]);
  const [sgSelectedOverrideService, setSgSelectedOverrideService] = useState("");
  const [sgRatesBusy, setSgRatesBusy] = useState(false);

  const loadShipmentsOverview = useCallback(async () => {
    setShipmentsLoading(true);
    try {
      const params = new URLSearchParams();
      if (shippingSearch.trim()) params.set("search", shippingSearch.trim());
      if (shippingTypeFilter !== "ALL") params.set("shippingType", shippingTypeFilter);
      if (shippingStatusFilter !== "ALL") params.set("status", shippingStatusFilter);
      const res = await adminFetch(`/api/admin/orders/shipments/overview?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setShipmentsData({ metrics: json.metrics, shipments: json.shipments || [] });
      }
    } finally {
      setShipmentsLoading(false);
    }
  }, [adminFetch, shippingSearch, shippingTypeFilter, shippingStatusFilter]);

  useEffect(() => {
    if (activeView === "shipping") {
      loadShipmentsOverview();
    }
  }, [activeView, loadShipmentsOverview]);

  const loadOrders = useCallback(async (forceRefresh = false) => {
    const cacheKey = `orders_p${currentPage}_${statusFilter}_${paymentFilter}_${searchQuery}_${dateFrom}_${dateTo}_${sortBy}`;
    const cached = !forceRefresh ? readAdminCache<any>(cacheKey) : null;
    if (cached) {
      setOrders(cached.orders || []);
      setTotalOrders(cached.total || 0);
      setTotalPages(cached.totalPages || 1);
      setIsLoading(false);
    } else if (orders.length === 0) {
      setIsLoading(true);
    }
    if (forceRefresh) setIsRefreshing(true);

    try {
      const data = await fetchWithAdminCache(
        cacheKey,
        async () => {
          const params = new URLSearchParams({
            page: currentPage.toString(),
            limit: "15",
            status: statusFilter,
            paymentStatus: paymentFilter,
            sortBy,
            ...(dateFrom ? { dateFrom } : {}),
            ...(dateTo ? { dateTo } : {}),
            ...(searchQuery.trim() ? { search: searchQuery.trim() } : {})
          });
          const res = await adminFetch(`/api/admin/orders?${params.toString()}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        },
        { forceRefresh }
      );
      if (data?.success) {
        setOrders(data.orders || []);
        setTotalOrders(data.total || 0);
        setTotalPages(data.totalPages || 1);
        if (forceRefresh) {
          setToastMessage({ type: "success", text: `Refreshed orders (${data.total || 0} matching records).` });
        }
      }
    } catch (err) {
      console.error("Failed to load orders:", err);
      if (forceRefresh) {
        setToastMessage({ type: "error", text: "Failed to refresh orders." });
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [adminFetch, currentPage, statusFilter, paymentFilter, searchQuery, dateFrom, dateTo, sortBy, orders.length]);

  const loadShiprocketStatus = useCallback(async () => {
    try {
      const data = await fetchWithAdminCache("orders_shiprocket_status", async () => {
        const res = await adminFetch("/api/admin/orders/shiprocket/status");
        if (!res.ok) return null;
        return res.json();
      });
      if (data?.success) setShiprocketStatus(data.status);
    } catch {}
  }, [adminFetch]);

  useEffect(() => {
    loadOrders(false);
    return subscribeAdminCacheKey("orders_p1_ALL_ALL____newest", () => {
      const fresh = readAdminCache<any>("orders_p1_ALL_ALL____newest");
      if (fresh?.success && currentPage === 1 && statusFilter === "ALL" && paymentFilter === "ALL" && !searchQuery && !dateFrom && !dateTo && sortBy === "newest") {
        setOrders(fresh.orders || []);
        setTotalOrders(fresh.total || 0);
        setTotalPages(fresh.totalPages || 1);
        setIsLoading(false);
      }
    });
  }, [loadOrders, currentPage, statusFilter, paymentFilter, searchQuery, dateFrom, dateTo, sortBy]);

  const openOrderDetails = (order: OrderRecord) => {
    setSelectedOrder(order);
    setNewOrderStatus(order.orderStatus || "PLACED");
    setNewPaymentStatus(order.payment?.status || "PENDING");
    setPaymentProofInput("");
    setAdminNote("");
    setIsDetailOpen(true);
  };

  // Update Order Status
  const handleUpdateOrderStatus = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newOrderStatus, note: adminNote })
      });
      const data = await res.json();
      if (data.success) {
        setSelectedOrder(data.order);
        setToastMessage({ type: "success", text: `Order status updated to ${newOrderStatus}.` });
        invalidateAdminCache("orders_");
        loadOrders(true);
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to update order status." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Server error updating status." });
    } finally {
      setActionLoading(false);
    }
  };

  // Update Payment Status
  const handleUpdatePaymentStatus = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/payment-status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentStatus: newPaymentStatus,
          note: adminNote,
          ...(paymentProofInput.trim() ? { verificationProof: paymentProofInput.trim() } : {})
        })
      });
      const data = await res.json();
      if (data.success) {
        setSelectedOrder(data.order);
        setToastMessage({ type: "success", text: `Payment status updated to ${newPaymentStatus}.` });
        invalidateAdminCache("orders_");
        loadOrders(true);
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to update payment status." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Server error updating payment status." });
    } finally {
      setActionLoading(false);
    }
  };

  // Resend Invoice Email
  const handleResendInvoice = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/resend-invoice`, {
        method: "POST"
      });
      const data = await res.json();
      if (data.success) {
        setToastMessage({ type: "success", text: `Invoice email successfully sent to ${selectedOrder.customer?.email}.` });
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to send invoice email." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Error dispatching invoice." });
    } finally {
      setActionLoading(false);
    }
  };

  // Process PayPal Refund
  const handleProcessRefund = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: refundAmountInput ? parseFloat(refundAmountInput) : undefined,
          reason: refundReasonInput || "Administrative customer refund"
        })
      });
      const data = await res.json();
      if (data.success) {
        setSelectedOrder(data.order);
        setRefundModalOpen(false);
        setRefundAmountInput("");
        setRefundReasonInput("");
        setToastMessage({ type: "success", text: data.message || `Refund processed successfully for Order #${selectedOrder.orderNumber}.` });
        loadOrders();
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to process refund." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Error processing refund." });
    } finally {
      setActionLoading(false);
    }
  };

  // Cancel Order
  const handleConfirmCancel = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Cancelled by administrator" })
      });
      const data = await res.json();
      if (data.success) {
        setSelectedOrder(data.order);
        setConfirmCancelModal(false);
        setToastMessage({ type: "success", text: `Order #${selectedOrder.orderNumber} has been cancelled.` });
        loadOrders();
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to cancel order." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Error cancelling order." });
    } finally {
      setActionLoading(false);
    }
  };

  // Delete / Soft Archive Order
  const handleConfirmDelete = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (data.success) {
        setConfirmDeleteModal(false);
        setIsDetailOpen(false);
        setToastMessage({ type: "success", text: `Order #${selectedOrder.orderNumber} safely archived.` });
        loadOrders();
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to archive order." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err.message || "Error archiving order." });
    } finally {
      setActionLoading(false);
    }
  };

  const handleFetchOrderShipGlobalRates = async () => {
    if (!selectedOrder) return;
    setSgRatesBusy(true);
    try {
      const res = await adminFetch(`/api/admin/shipglobal/orders/${encodeURIComponent(selectedOrder.orderNumber)}/rates`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSgOrderRates(data.services || []);
        if (data.services?.length) {
          setSgSelectedOverrideService(data.services[0].service);
        }
        setToastMessage({ type: "success", text: `Loaded ${(data.services || []).length} live ShipGlobal carrier rate(s).` });
      } else {
        setToastMessage({ type: "error", text: data.message || "Failed to fetch live ShipGlobal rates." });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err?.message || "Failed to fetch live ShipGlobal rates." });
    } finally {
      setSgRatesBusy(false);
    }
  };

  const handleShipGlobalAction = async (action: "create" | "retry" | "label" | "downloadLabel" | "track" | "cancel") => {
    if (!selectedOrder) return;
    if (action === "cancel" && !window.confirm(`Cancel ShipGlobal shipment for Order #${selectedOrder.orderNumber}? Payment will NOT be automatically refunded.`)) return;
    setActionLoading(true);
    try {
      if (action === "downloadLabel") {
        const res = await adminFetch(`/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/label/download?refresh=1`);
        const ct = res.headers.get("content-type") || "";
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.message || "Unable to download shipping label.");
        }
        if (/application\/pdf|octet-stream/i.test(ct)) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `label-${selectedOrder.orderNumber}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } else {
          const j = await res.json().catch(() => ({}));
          if (j.labelUrl) window.open(j.labelUrl, "_blank", "noopener,noreferrer");
        }
        setToastMessage({ type: "success", text: "Shipping label download ready." });
        loadOrders(false);
        return;
      }

      let endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/create-shipment`;
      let method = "POST";
      let body: string | undefined = JSON.stringify(sgSelectedOverrideService ? { service: sgSelectedOverrideService } : {});

      if (action === "retry") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/retry-shipment`;
      } else if (action === "label") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/get-label`;
      } else if (action === "track") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/track?refresh=1`;
        method = "GET";
        body = undefined;
      } else if (action === "cancel") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/cancel`;
        body = JSON.stringify({ confirmed: true });
      }

      const res = await adminFetch(endpoint, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.order) setSelectedOrder(data.order);
        if (data.label?.labelUrl) window.open(data.label.labelUrl, "_blank", "noopener,noreferrer");
        setToastMessage({ type: "success", text: `ShipGlobal ${action} completed cleanly.` });
        loadOrders(false);
      } else {
        setToastMessage({ type: "error", text: data.message || `ShipGlobal ${action} failed.` });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: err?.message || `ShipGlobal ${action} failed.` });
    } finally {
      setActionLoading(false);
    }
  };

  // Shiprocket Actions
  const handleShiprocketAction = async (action: "create" | "awb" | "label" | "track" | "retry") => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      let endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shiprocket/create-shipment`;
      let method = "POST";
      let body: any = null;

      if (action === "awb") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shiprocket/generate-awb`;
        body = JSON.stringify({ shipmentId: selectedOrder.shiprocket?.shipmentId || "12345" });
      } else if (action === "label") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shiprocket/generate-label`;
        body = JSON.stringify({ shipmentId: selectedOrder.shiprocket?.shipmentId || "12345" });
      } else if (action === "track") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shiprocket/track?awb=${encodeURIComponent(selectedOrder.shiprocket?.awbCode || "")}`;
        method = "GET";
      } else if (action === "retry") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shiprocket/retry-sync`;
      }

      const res = await adminFetch(endpoint, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body || undefined
      });
      const data = await res.json();

      if (data.success) {
        setToastMessage({ type: "success", text: `Shiprocket action (${action}) completed successfully.` });
        loadShiprocketStatus();
      } else {
        // Display real API diagnostic safely
        setToastMessage({
          type: "error",
          text: `Shiprocket: ${data.message || "Authentication / API failure. Check SHIPROCKET_EMAIL & SHIPROCKET_PASSWORD."}`
        });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: `Shiprocket Error: ${err.message}` });
    } finally {
      setActionLoading(false);
    }
  };

  // Print Invoice Function
  const handlePrintInvoice = () => {
    window.print();
  };

  // Financial Stats
  const revenueStats = useMemo(() => {
    let total = 0;
    let paidCount = 0;
    let pendingCount = 0;
    orders.forEach((o) => {
      const amt = Number(o.pricing?.grandTotal || o.pricing?.grandTotalINR || 0);
      if (o.payment?.status === "PAID") {
        total += amt;
        paidCount++;
      } else {
        pendingCount++;
      }
    });
    return { total, paidCount, pendingCount };
  }, [orders]);

  return (
    <AdminLayout
      title="All Orders"
      titleClassName="text-[#2D5A4A]"
      subtitle="Order fulfillment, payment verification, Razorpay/PayPal refunds, and shipping tracking."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "All Orders" }]}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => loadOrders(true)}
            className="px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] bg-white text-black text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {/* View Switcher: Orders vs Shipping & Logistics Dashboard */}
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-3">
          <button
            type="button"
            onClick={() => setActiveView("orders")}
            className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
              activeView === "orders"
                ? "bg-[#2D5A4A] text-white"
                : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"
            }`}
          >
            Orders &amp; Transactions
          </button>
          <button
            type="button"
            onClick={() => setActiveView("shipping")}
            className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1.5 ${
              activeView === "shipping"
                ? "bg-[#2D5A4A] text-white"
                : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"
            }`}
          >
            <Truck size={14} />
            <span>Shipping &amp; Logistics (ShipGlobal)</span>
          </button>
          <Link
            to="/admin/integrations/shipglobal"
            className="ml-auto px-3.5 py-2 rounded-lg border border-[#2D5A4A] text-[#2D5A4A] hover:bg-[#F3F8EE] text-xs font-bold transition-colors"
          >
            Open ShipGlobal Control Center →
          </Link>
        </div>

        {activeView === "shipping" && (
          <div className="space-y-5">
            {/* Real Database-Backed Logistics Metrics */}
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                { label: "Total Shipments", val: shipmentsData?.metrics?.totalShipments ?? 0 },
                { label: "Domestic (India)", val: shipmentsData?.metrics?.domesticShipments ?? 0 },
                { label: "International Exports", val: shipmentsData?.metrics?.internationalShipments ?? 0 },
                { label: "Pending Booking", val: shipmentsData?.metrics?.pendingCreation ?? 0 },
                { label: "Booked / In Transit", val: (shipmentsData?.metrics?.booked ?? 0) + (shipmentsData?.metrics?.inTransit ?? 0) },
                { label: "Delivered / Cancelled", val: `${shipmentsData?.metrics?.delivered ?? 0} / ${shipmentsData?.metrics?.cancelled ?? 0}` }
              ].map((m) => (
                <div key={m.label} className="p-3.5 rounded-xl border border-neutral-200 bg-white">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">{m.label}</div>
                  <div className="text-xl font-black text-[#2D5A4A] mt-1 font-mono">{m.val}</div>
                </div>
              ))}
            </div>

            {/* Shipment Filters */}
            <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl border border-neutral-200 bg-neutral-50">
              <div className="relative flex-1 min-w-[220px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={shippingSearch}
                  onChange={(e) => setShippingSearch(e.target.value)}
                  placeholder="Search order ID, customer, email, or tracking #..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white"
                />
              </div>
              <select
                value={shippingTypeFilter}
                onChange={(e) => setShippingTypeFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Types (Domestic &amp; Int&apos;l)</option>
                <option value="DOMESTIC">Domestic (India)</option>
                <option value="INTERNATIONAL">International Exports</option>
              </select>
              <select
                value={shippingStatusFilter}
                onChange={(e) => setShippingStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Shipment Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="AWAITING_SHIPMENT_CREATION">Awaiting Shipment Creation</option>
                <option value="SHIPMENT_CREATION_FAILED">Shipment Creation Failed</option>
                <option value="BOOKED">Booked</option>
                <option value="LABEL_GENERATED">Label Generated</option>
                <option value="READY_FOR_DISPATCH">Ready for Dispatch</option>
                <option value="PICKED_UP">Picked Up</option>
                <option value="IN_TRANSIT">In Transit</option>
                <option value="CUSTOMS_PROCESSING">Customs Processing</option>
                <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
                <option value="DELIVERED">Delivered</option>
                <option value="DELIVERY_EXCEPTION">Delivery Exception</option>
                <option value="RETURN_TO_SENDER">Return to Sender</option>
                <option value="CANCELLATION_REQUESTED">Cancellation Requested</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <button
                type="button"
                onClick={loadShipmentsOverview}
                disabled={shipmentsLoading}
                className="px-3.5 py-2 bg-[#2D5A4A] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {shipmentsLoading ? "Loading..." : "Refresh"}
              </button>
            </div>

            {/* Shipment Management Table */}
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-[10px] uppercase tracking-wider text-neutral-600">
                    <th className="p-3 font-bold">Order ID</th>
                    <th className="p-3 font-bold">Customer</th>
                    <th className="p-3 font-bold">Type</th>
                    <th className="p-3 font-bold">Destination</th>
                    <th className="p-3 font-bold">Carrier / Service</th>
                    <th className="p-3 font-bold">Cost (INR)</th>
                    <th className="p-3 font-bold">Weight</th>
                    <th className="p-3 font-bold">Tracking #</th>
                    <th className="p-3 font-bold">Status</th>
                    <th className="p-3 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {(shipmentsData?.shipments || []).length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-neutral-500">
                        {shipmentsLoading ? "Loading shipment records..." : "No matching shipments found."}
                      </td>
                    </tr>
                  ) : (
                    (shipmentsData?.shipments || []).map((row) => (
                      <tr key={row.orderNumber} className={row.isTestOrder ? "bg-amber-50/40 hover:bg-amber-50/70" : "hover:bg-neutral-50/70"}>
                        <td className="p-3 font-mono font-bold text-[#2D5A4A]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{row.orderNumber}</span>
                            {row.isTestOrder && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-200/90 text-amber-950 text-[9px] font-black uppercase tracking-wider">
                                TEST ORDER • SANDBOX
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-black">{row.customerName}</div>
                          <div className="text-[11px] text-neutral-500">{row.customerEmail}</div>
                        </td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${row.shippingType === "DOMESTIC" ? "bg-blue-50 text-blue-800" : "bg-[#F3F8EE] text-[#2D5A4A]"}`}>
                            {row.shippingType}
                          </span>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-neutral-800">{row.city}, {row.countryCode}</div>
                          <div className="text-[11px] text-neutral-500">{row.postcode}</div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-black">{row.service}</div>
                          <div className="text-[11px] text-neutral-500">{row.carrier}</div>
                        </td>
                        <td className="p-3 font-mono font-bold">₹{Number(row.shippingAmountINR || 0).toFixed(2)}</td>
                        <td className="p-3 font-mono">{row.chargeableWeightKg} kg</td>
                        <td className="p-3 font-mono">{row.trackingNumber || "—"}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-800 font-bold text-[10px]">
                            {row.shipmentStatus}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <button
                            type="button"
                            onClick={() => openOrderDetails(row.rawOrder)}
                            className="px-3 py-1 bg-[#2D5A4A] hover:bg-[#1E3F33] text-white text-[11px] font-bold rounded-lg cursor-pointer"
                          >
                            Manage
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeView === "orders" && (
        <>
        {toastMessage && (
          <div
            className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between border ${
              toastMessage.type === "success"
                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <div className="flex items-center gap-2">
              {toastMessage.type === "success" ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{toastMessage.text}</span>
            </div>
            <button type="button" onClick={() => setToastMessage(null)} className="font-bold cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* Summary Metrics Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-neutral-200 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-bold">Total Orders</div>
              <div className="text-2xl font-black text-black mt-1 font-mono">{totalOrders}</div>
            </div>
            <ShoppingCart size={18} className="text-[#2D5A4A]" />
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-bold">Paid (Page)</div>
              <div className="text-2xl font-black text-[#2D5A4A] mt-1 font-mono">{revenueStats.paidCount}</div>
            </div>
            <CreditCard size={18} className="text-[#2D5A4A]" />
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-bold">Pending (Page)</div>
              <div className="text-2xl font-black text-amber-700 mt-1 font-mono">{revenueStats.pendingCount}</div>
            </div>
            <Clock size={18} className="text-amber-600" />
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-bold">Courier Status</div>
              <div className="text-xs font-extrabold text-black mt-1">{shiprocketStatus?.integrationStatus || "Standby"}</div>
            </div>
            <Truck size={18} className="text-neutral-600" />
          </div>
        </div>

        {/* Search, Status, Payment, Date Range & Sort Filter Bar */}
        <div className="bg-white p-4 rounded-xl border border-neutral-200 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="relative lg:col-span-2">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search order #, customer, email, phone..."
                className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by order status"
              className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
            >
              <option value="ALL">All Order Statuses</option>
              <option value="TEST_ORDER">Test Order (COD)</option>
              <option value="PLACED">Placed</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="PROCESSING">Processing</option>
              <option value="SHIPPED">Shipped</option>
              <option value="DELIVERED">Delivered</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <select
              value={paymentFilter}
              onChange={(e) => {
                setPaymentFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by payment status"
              className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
            >
              <option value="ALL">All Payment Statuses</option>
              <option value="PAID">Paid</option>
              <option value="PENDING">Pending</option>
              <option value="COD_TEST_PENDING">Test Payment Pending (COD)</option>
              <option value="FAILED">Failed</option>
              <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
              <option value="REFUNDED">Refunded</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <div className="flex items-center gap-1">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="From date"
                className="w-1/2 px-2 py-2 border border-neutral-300 rounded-lg bg-white text-[11px]"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="To date"
                className="w-1/2 px-2 py-2 border border-neutral-300 rounded-lg bg-white text-[11px]"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label="Sort orders"
              className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
            >
              <option value="newest">Sort: Newest First</option>
              <option value="oldest">Sort: Oldest First</option>
              <option value="highestTotal">Sort: Highest Total</option>
              <option value="lowestTotal">Sort: Lowest Total</option>
            </select>
          </div>
        </div>

        {/* Clean Responsive Orders Table */}
        <div className="bg-white text-black rounded-xl border border-neutral-200 overflow-hidden">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-neutral-500">
              <Loader2 size={24} className="animate-spin text-[#2D5A4A] mb-2" />
              <p className="text-xs font-semibold">Loading orders...</p>
            </div>
          ) : orders.length === 0 ? (
            <div className="py-16 text-center text-neutral-600 space-y-1">
              <ShoppingCart size={32} className="mx-auto text-neutral-300" />
              <p className="text-sm font-bold text-black">No Orders Found</p>
              <p className="text-xs text-neutral-500">No orders match the current filter criteria.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">Order #</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Total</th>
                    <th className="py-3 px-4">Payment</th>
                    <th className="py-3 px-4">Payment Status</th>
                    <th className="py-3 px-4">Order Status</th>
                    <th className="py-3 px-4">Shipping &amp; Tracking</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {orders.map((order) => {
                    const isCodTest =
                      order.isTestOrder === true ||
                      order.payment?.provider === "COD_TEST" ||
                      order.payment?.status === "COD_TEST_PENDING";
                    const isPaid = !isCodTest && order.payment?.status === "PAID";
                    const isFailed = order.payment?.status === "FAILED" || order.payment?.status === "CANCELLED";
                    const curr = order.pricing?.displayCurrency || order.pricing?.currency || "USD";
                    const grandTotal = Number(order.pricing?.grandTotal || order.pricing?.grandTotalINR || 0).toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2
                    });
                    const sgCarrier = order.shipglobal?.carrier || order.shippingMethod?.carrier || "";
                    const sgService = order.shipglobal?.selectedService || order.shippingMethod?.shipglobalService || order.shippingMethod?.name || "Standard";
                    const sgCostINR = order.shipglobal?.shippingAmountINR ?? order.pricing?.shippingINR ?? 0;
                    const sgStatus = order.shipglobal?.shipmentStatus || "NOT_DISPATCHED";
                    const sgTracking = order.shipglobal?.trackingNumber || order.shippingMethod?.trackingNumber || "";

                    return (
                      <tr key={order.orderNumber} className={`transition-colors ${isCodTest ? "bg-amber-50/40 hover:bg-amber-50/70" : "hover:bg-neutral-50"}`}>
                        <td className="py-3.5 px-4 font-mono font-bold text-black">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>#{order.orderNumber}</span>
                            {isCodTest && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-200/90 text-amber-950 text-[9px] font-black uppercase tracking-wider">
                                TEST ORDER
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-black">{order.customer?.fullName || "Guest Customer"}</div>
                          <div className="text-[11px] text-neutral-600">{order.customer?.email}</div>
                        </td>
                        <td className="py-3.5 px-4 text-neutral-700 whitespace-nowrap">
                          {order.createdAt ? new Date(order.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "N/A"}
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold text-black whitespace-nowrap">
                          {curr} {grandTotal}
                        </td>
                        <td className="py-3.5 px-4 text-neutral-700">
                          {isCodTest ? "COD (Testing Only)" : order.payment?.method || order.payment?.provider || "Online"}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isPaid
                                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                                : isFailed
                                ? "bg-red-50 text-red-700 border-red-300"
                                : "bg-amber-50 text-amber-800 border-amber-300"
                            }`}
                          >
                            {isCodTest ? "Test Payment Pending" : order.payment?.status || "PENDING"}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase ${isCodTest ? "bg-amber-100 border-amber-300 text-amber-950" : "bg-neutral-100 border-neutral-300 text-neutral-800"}`}>
                            {order.orderStatus || order.status || "PLACED"}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-[11px]">
                          <div className="font-semibold text-neutral-900">
                            {sgCarrier ? `${sgCarrier} • ` : ""}{sgService}
                          </div>
                          <div className="text-neutral-500">
                            ₹{Number(sgCostINR).toFixed(2)} • {sgStatus}
                          </div>
                          {sgTracking && (
                            <div className="font-mono text-[10px] text-[#2D5A4A] font-bold">
                              {sgTracking}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openOrderDetails(order)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2D5A4A] hover:bg-[#23473A] text-white font-bold rounded-lg text-xs cursor-pointer"
                          >
                            <Eye size={13} />
                            <span>View & Manage</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
              <div>
                Page <strong className="text-black">{currentPage}</strong> of <strong className="text-black">{totalPages}</strong> ({totalOrders} orders)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-neutral-300 bg-white hover:border-[#2D5A4A] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded border border-neutral-300 bg-white hover:border-[#2D5A4A] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
        </>
        )}

        {/* ========================================================
            COMPREHENSIVE ORDER DETAIL DRAWER / MODAL
           ======================================================== */}
        {isDetailOpen && selectedOrder && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-xs animate-in fade-in duration-200">
            <div className="bg-white text-neutral-900 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-neutral-300 overflow-hidden relative">
              {/* Header */}
              <div className="bg-[#2D5A4A] text-white p-5 flex items-center justify-between border-b border-[#1E3F33]">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-[#FFD400]">
                    <ShoppingCart size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-extrabold">Order #{selectedOrder.orderNumber}</h2>
                      <span className="text-3xs font-mono font-bold bg-[#FFD400] text-black px-2 py-0.5 rounded">
                        {selectedOrder.orderStatus || "PLACED"}
                      </span>
                    </div>
                    <div className="text-3xs text-white/70 mt-0.5">
                      Placed on {selectedOrder.createdAt ? new Date(selectedOrder.createdAt).toLocaleString() : "N/A"}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsDetailOpen(false)}
                  className="p-1.5 text-white/70 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Scrollable Body with Required Sections A to G */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 text-xs print:p-0">
                {(selectedOrder.isTestOrder || selectedOrder.payment?.provider === "COD_TEST" || selectedOrder.payment?.status === "COD_TEST_PENDING") && (
                  <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <div className="font-black uppercase tracking-wider text-[11px]">
                        COD Test Order — Temporary Testing Mode (Not Paid)
                      </div>
                      <div className="text-xs text-amber-900 mt-0.5">
                        No commercial payment was collected. ShipGlobal actions below execute strictly in Sandbox and cannot trigger real Production shipments or refunds.
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-amber-200 text-amber-950 font-black text-[10px] uppercase">
                      TEST PAYMENT PENDING
                    </span>
                  </div>
                )}
                {/* Section A & B: Customer Details & Delivery Address */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* A. Customer Details */}
                  <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs border-b border-neutral-200 pb-1.5">
                      <User size={13} />
                      <span>A. Customer Details</span>
                    </div>
                    <div>
                      <div className="font-bold text-sm text-neutral-900">{selectedOrder.customer?.fullName || "Not provided"}</div>
                      <div className="text-neutral-600 mt-1 flex items-center gap-1.5">
                        <Mail size={12} className="text-neutral-400" />
                        <span>{selectedOrder.customer?.email || "Not provided"}</span>
                      </div>
                      <div className="text-neutral-600 mt-1 flex items-center gap-1.5">
                        <Phone size={12} className="text-neutral-400" />
                        <span>{selectedOrder.customer?.phone || "Not provided"}</span>
                      </div>
                      <div className="text-neutral-500 text-3xs mt-2 pt-2 border-t border-neutral-200">
                        Account Type: <strong className="text-neutral-800">{selectedOrder.customerId ? "Registered Account" : "Guest Checkout"}</strong>
                        {selectedOrder.customerId && <span className="ml-2 font-mono">({selectedOrder.customerId})</span>}
                      </div>
                    </div>
                  </div>

                  {/* B. Delivery Address */}
                  <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs border-b border-neutral-200 pb-1.5">
                      <MapPin size={13} />
                      <span>B. Delivery Address</span>
                    </div>
                    <div className="text-neutral-700 leading-relaxed">
                      <div className="font-bold text-neutral-900">{selectedOrder.shippingAddress?.fullName || selectedOrder.customer?.fullName || "Not provided"}</div>
                      {selectedOrder.shippingAddress?.companyName && (
                        <div className="text-neutral-600 text-3xs">{selectedOrder.shippingAddress.companyName}</div>
                      )}
                      <div className="mt-1">
                        {selectedOrder.shippingAddress?.addressLine1 || "Not provided"}
                        {selectedOrder.shippingAddress?.addressLine2 ? `, ${selectedOrder.shippingAddress.addressLine2}` : ""}
                      </div>
                      <div>
                        {selectedOrder.shippingAddress?.city || "Not provided"}, {selectedOrder.shippingAddress?.state || "Not provided"} {selectedOrder.shippingAddress?.postalCode || "Not provided"}
                      </div>
                      <div className="font-semibold text-[#2D5A4A] mt-0.5">
                        {selectedOrder.shippingAddress?.country || "Not provided"} ({selectedOrder.shippingAddress?.countryCode || "N/A"})
                      </div>
                      {selectedOrder.deliveryInstructions && (
                        <div className="mt-2.5 pt-2 border-t border-neutral-200">
                          <span className="text-3xs text-neutral-500 uppercase font-bold block mb-1">Delivery Instructions:</span>
                          <div className="text-xs bg-amber-50 text-neutral-800 p-2.5 rounded-lg border border-amber-200/80 font-medium whitespace-pre-wrap">
                            {selectedOrder.deliveryInstructions}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Section C: Payment & Gateway Details */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-3">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-1.5">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs">
                      <CreditCard size={13} />
                      <span>C. Payment & Gateway Details</span>
                    </div>
                    <span className="font-mono text-3xs font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                      Status: {selectedOrder.payment?.status || "PENDING"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Payment Provider</span>
                      <div className="font-bold text-neutral-800">{selectedOrder.payment?.provider || "PayPal"}</div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Payment Method</span>
                      <div className="font-bold text-neutral-800">{selectedOrder.payment?.method || "Online Gateway"}</div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Gateway Order ID</span>
                      <div className="font-mono text-neutral-800 truncate" title={selectedOrder.payment?.paypalOrderId || "N/A"}>
                        {selectedOrder.payment?.paypalOrderId || "N/A"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Capture ID</span>
                      <div className="font-mono text-neutral-800 truncate" title={selectedOrder.payment?.paypalCaptureId || "N/A"}>
                        {selectedOrder.payment?.paypalCaptureId || "N/A"}
                      </div>
                    </div>

                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">PayPal Charged Amount</span>
                      <div className="font-mono font-bold text-[#2D5A4A]">
                        {selectedOrder.pricing?.currency || "USD"} {Number(selectedOrder.pricing?.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Original INR Total</span>
                      <div className="font-mono font-bold text-neutral-800">
                        ₹{Number(selectedOrder.pricing?.grandTotalINR || selectedOrder.pricing?.baseSubtotalINR || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Exchange Rate Used</span>
                      <div className="font-mono text-neutral-800">
                        {selectedOrder.pricing?.exchangeRateUsed ? `1 INR = ${selectedOrder.pricing.exchangeRateUsed} ${selectedOrder.pricing.currency || "USD"}` : "Direct INR"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Payment Verified At</span>
                      <div className="text-neutral-800">
                        {selectedOrder.payment?.paidAt ? new Date(selectedOrder.payment.paidAt).toLocaleString() : "Not Completed"}
                      </div>
                    </div>

                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Refund Status</span>
                      <div className="font-bold text-neutral-800">
                        {selectedOrder.payment?.refundStatus || (selectedOrder.payment?.refundAmount ? "REFUNDED" : "None")}
                        {selectedOrder.payment?.refundAmount ? ` (${selectedOrder.pricing?.currency || "USD"} ${Number(selectedOrder.payment.refundAmount).toFixed(2)})` : ""}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Refund ID</span>
                      <div className="font-mono text-neutral-800 truncate" title={selectedOrder.payment?.refundId || "N/A"}>
                        {selectedOrder.payment?.refundId || "N/A"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Dispute Status</span>
                      <div className="font-bold text-neutral-800">
                        {selectedOrder.payment?.disputeStatus || "No Active Dispute"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Dispute ID</span>
                      <div className="font-mono text-neutral-800 truncate" title={selectedOrder.payment?.disputeId || "N/A"}>
                        {selectedOrder.payment?.disputeId || "N/A"}
                      </div>
                    </div>
                  </div>

                  {/* Permitted Payment Status Update (requires verified gateway proof for PAID) */}
                  <div className="pt-2 border-t border-neutral-200 flex flex-wrap items-center gap-2">
                    <span className="text-3xs font-bold text-neutral-600">Payment Status:</span>
                    <select
                      value={newPaymentStatus}
                      onChange={(e) => setNewPaymentStatus(e.target.value)}
                      className="px-2.5 py-1 text-xs border border-neutral-300 rounded-lg bg-white font-bold"
                    >
                      <option value="PENDING">PENDING</option>
                      <option value="COD_TEST_PENDING">COD_TEST_PENDING</option>
                      {!(selectedOrder.isTestOrder || selectedOrder.payment?.provider === "COD_TEST" || selectedOrder.payment?.status === "COD_TEST_PENDING") && (
                        <>
                          <option value="PAID">PAID</option>
                          <option value="REFUND_PENDING">REFUND_PENDING</option>
                          <option value="PARTIALLY_REFUNDED">PARTIALLY_REFUNDED</option>
                          <option value="REFUNDED">REFUNDED</option>
                        </>
                      )}
                      <option value="FAILED">FAILED</option>
                      <option value="CANCELLED">CANCELLED</option>
                    </select>
                    {newPaymentStatus === "PAID" && (
                      <input
                        type="text"
                        value={paymentProofInput}
                        onChange={(e) => setPaymentProofInput(e.target.value)}
                        placeholder="Gateway TXN ID / Capture Proof"
                        className="px-2.5 py-1 text-xs border border-neutral-300 rounded-lg bg-white font-mono"
                      />
                    )}
                    <button
                      type="button"
                      onClick={handleUpdatePaymentStatus}
                      disabled={actionLoading}
                      className="px-3 py-1 bg-[#2D5A4A] text-white font-bold rounded-lg text-xs hover:bg-[#1E3F33] cursor-pointer"
                    >
                      Update Payment Status
                    </button>
                  </div>
                </div>

                {/* Section D: Order Items Table */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs border-b border-neutral-200 pb-1.5">
                    <Package size={13} />
                    <span>D. Order Items Snapshot ({selectedOrder.items.length})</span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 text-neutral-500 uppercase text-3xs font-bold">
                          <th className="py-2 px-2">Item</th>
                          <th className="py-2 px-2">SKU</th>
                          <th className="py-2 px-2 text-center">Qty</th>
                          <th className="py-2 px-2 text-right">Unit Price</th>
                          <th className="py-2 px-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {selectedOrder.items.map((it, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 px-2 flex items-center gap-2.5">
                              {it.image && (
                                <img src={it.image} alt={it.title} className="w-9 h-9 object-contain rounded bg-white border border-neutral-200 shrink-0" />
                              )}
                              <div>
                                <div className="font-bold text-neutral-900">{it.title}</div>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 font-mono text-neutral-600">{it.sku || "N/A"}</td>
                            <td className="py-2.5 px-2 text-center font-bold text-neutral-900">{it.quantity}</td>
                            <td className="py-2.5 px-2 text-right font-mono text-neutral-700">
                              {selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                              {Number(it.unitPriceDisplay || it.unitPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono font-bold text-neutral-900">
                              {selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                              {Number((it.unitPriceDisplay || it.unitPrice || 0) * it.quantity).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Section E: Order Summary */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs border-b border-neutral-200 pb-1.5">
                    <FileText size={13} />
                    <span>E. Order Financial Summary</span>
                  </div>

                  <div className="space-y-1.5 max-w-sm ml-auto text-xs">
                    <div className="flex justify-between text-neutral-600">
                      <span>Item Subtotal:</span>
                      <span className="font-mono font-bold text-neutral-800">
                        {selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                        {Number(selectedOrder.pricing?.subtotal || selectedOrder.pricing?.baseSubtotalINR || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-neutral-600">
                      <span>Air Cargo Shipping:</span>
                      <span className="font-mono font-bold text-neutral-800">
                        {selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                        {Number(selectedOrder.pricing?.shipping || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    {Number(selectedOrder.pricing?.discount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount:</span>
                        <span className="font-mono font-bold">
                          -{selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                          {Number(selectedOrder.pricing?.discount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-extrabold text-[#2D5A4A] pt-2 border-t border-neutral-300">
                      <span>Grand Total:</span>
                      <span className="font-mono">
                        {selectedOrder.pricing?.displayCurrency || selectedOrder.pricing?.currency || "USD"}{" "}
                        {Number(selectedOrder.pricing?.grandTotal || selectedOrder.pricing?.grandTotalINR || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Section F: Quick Actions */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs border-b border-neutral-200 pb-1.5">
                    <CheckCircle2 size={13} />
                    <span>F. Quick Actions</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-2">
                      <select
                        value={newOrderStatus}
                        onChange={(e) => setNewOrderStatus(e.target.value)}
                        className="px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white font-bold"
                      >
                        <option value="TEST_ORDER">TEST_ORDER</option>
                        <option value="PLACED">PLACED</option>
                        <option value="CONFIRMED">CONFIRMED</option>
                        <option value="PROCESSING">PROCESSING</option>
                        <option value="SHIPPED">SHIPPED</option>
                        <option value="DELIVERED">DELIVERED</option>
                        <option value="CANCELLED">CANCELLED</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleUpdateOrderStatus}
                        disabled={actionLoading}
                        className="px-3.5 py-2 bg-[#2D5A4A] text-white font-bold rounded-lg text-xs hover:bg-[#1E3F33] cursor-pointer"
                      >
                        Update Order Status
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handlePrintInvoice}
                      className="px-3 py-2 border border-neutral-300 hover:bg-neutral-100 rounded-lg text-xs font-bold text-neutral-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer size={13} />
                      <span>Print Receipt</span>
                    </button>

                    <a
                      href={`/api/orders/${encodeURIComponent(selectedOrder.orderNumber)}/invoice`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 border border-neutral-300 hover:bg-neutral-100 rounded-lg text-xs font-bold text-neutral-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText size={13} />
                      <span>View Invoice Document</span>
                    </a>

                    {!(selectedOrder.isTestOrder || selectedOrder.payment?.provider === "COD_TEST" || selectedOrder.payment?.status === "COD_TEST_PENDING") &&
                      (selectedOrder.payment?.status === "PAID" || selectedOrder.payment?.status === "PARTIALLY_REFUNDED") && (
                      <button
                        type="button"
                        onClick={() => {
                          setRefundAmountInput("");
                          setRefundReasonInput("");
                          setRefundModalOpen(true);
                        }}
                        className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <RotateCcw size={13} />
                        <span>Refund Payment</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleResendInvoice}
                      disabled={actionLoading}
                      className="px-3 py-2 border border-neutral-300 hover:bg-neutral-100 rounded-lg text-xs font-bold text-neutral-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Mail size={13} />
                      <span>Resend Invoice Email</span>
                    </button>

                    {selectedOrder.customer?.email && (
                      <a
                        href={`mailto:${selectedOrder.customer.email}?subject=Regarding%20DR.MEDEX%20Order%20%23${selectedOrder.orderNumber}`}
                        className="px-3 py-2 border border-neutral-300 hover:bg-neutral-100 rounded-lg text-xs font-bold text-neutral-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <User size={13} />
                        <span>Contact Customer</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => setConfirmCancelModal(true)}
                      className="px-3 py-2 border border-amber-300 hover:bg-amber-50 text-amber-800 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      <span>Cancel Order</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmDeleteModal(true)}
                      className="px-3 py-2 border border-red-300 hover:bg-red-50 text-red-700 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Archive Order</span>
                    </button>
                  </div>
                </div>

                {/* Section G: Shiprocket Courier & Tracking Integration */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-3">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-1.5">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs">
                      <Truck size={13} />
                      <span>G. Fulfillment & Courier Tracking (Shiprocket)</span>
                    </div>
                    <span className={`text-3xs font-bold px-2 py-0.5 rounded ${shiprocketStatus?.isAuthenticated ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                      Integration: {shiprocketStatus?.integrationStatus || "READY"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Delivery Partner</span>
                      <div className="font-bold text-neutral-800">DHL Express / Shiprocket Air</div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Shipment / AWB #</span>
                      <div className="font-mono text-neutral-800 font-bold">
                        {selectedOrder.shiprocket?.awbCode || "Pending AWB assignment"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Courier Name</span>
                      <div className="font-bold text-neutral-800">
                        {selectedOrder.shiprocket?.courierName || "DHL Medical Air Cargo"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Tracking Status</span>
                      <div className="font-bold text-neutral-800">
                        {selectedOrder.shiprocket?.trackingStatus || "In Facility Verification"}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-200">
                    <button
                      type="button"
                      onClick={() => handleShiprocketAction("create")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 bg-[#2D5A4A] hover:bg-[#1E3F33] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Create Shipment
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiprocketAction("awb")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Assign Courier & AWB
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiprocketAction("label")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Generate Label
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiprocketAction("retry")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Retry Failed Sync
                    </button>
                  </div>
                </div>

                {/* Section H: ShipGlobal International Shipping & Label Control */}
                <div className="bg-[#F3F8EE]/60 p-4 rounded-xl border border-[#7AA05A]/40 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#7AA05A]/30 pb-1.5">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs">
                      <Truck size={13} />
                      <span>H. ShipGlobal Carrier, Label & Tracking</span>
                    </div>
                    <span className="text-3xs font-bold px-2 py-0.5 rounded bg-white border border-[#7AA05A]/40 text-[#2D5A4A] uppercase">
                      Env: {selectedOrder.shipglobal?.environment || (selectedOrder.isTestOrder || selectedOrder.payment?.provider === "COD_TEST" ? "sandbox" : "production")}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold block">Selected Service</span>
                      <div className="font-bold text-neutral-900">
                        {selectedOrder.shipglobal?.selectedService || selectedOrder.shippingMethod?.shipglobalService || selectedOrder.shippingMethod?.name || "Pending Admin Selection"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold block">Shipping Charge (Business)</span>
                      <div className="font-bold text-[#2D5A4A]">
                        ₹{(selectedOrder.shipglobal?.shippingAmountINR ?? selectedOrder.pricing?.shippingINR ?? 0).toFixed(2)} INR
                      </div>
                      {selectedOrder.shipglobal?.pricingGroup && (
                        <div className="text-[10px] text-neutral-500">
                          {selectedOrder.shipglobal.pricingGroup} {selectedOrder.shipglobal?.ratePerKgINR ? `(₹${selectedOrder.shipglobal.ratePerKgINR}/kg)` : ""}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold block">Weight &amp; Dimensions</span>
                      <div className="font-mono font-bold text-neutral-900">
                        Bill: {selectedOrder.shipglobal?.packageWeightKg ?? "—"} kg (Act: {selectedOrder.shipglobal?.actualWeightKg ?? "—"} kg)
                      </div>
                      {selectedOrder.shipglobal?.dimensionsCm && (
                        <div className="text-[10px] text-neutral-500 font-mono">
                          {selectedOrder.shipglobal.dimensionsCm.length}×{selectedOrder.shipglobal.dimensionsCm.breadth}×{selectedOrder.shipglobal.dimensionsCm.height} cm
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold block">Tracking # &amp; Status</span>
                      <div className="font-mono font-bold text-neutral-900">
                        {selectedOrder.shipglobal?.trackingNumber || selectedOrder.shippingMethod?.trackingNumber || "Pending"}
                      </div>
                      <div className="text-[10px] font-bold text-[#2D5A4A]">
                        {selectedOrder.shipglobal?.shipmentStatus || "NOT_DISPATCHED"}
                      </div>
                    </div>
                  </div>

                  {!selectedOrder.shipglobal?.trackingNumber && (
                    <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-white border border-neutral-200">
                      <button
                        type="button"
                        onClick={handleFetchOrderShipGlobalRates}
                        disabled={sgRatesBusy}
                        className="px-2.5 py-1 rounded border border-[#2D5A4A] text-[#2D5A4A] text-[11px] font-bold cursor-pointer"
                      >
                        {sgRatesBusy ? "Fetching Carriers..." : "Fetch Live Carriers"}
                      </button>
                      {sgOrderRates.length > 0 && (
                        <select
                          value={sgSelectedOverrideService}
                          onChange={(e) => setSgSelectedOverrideService(e.target.value)}
                          className="px-2.5 py-1 border border-neutral-300 rounded text-[11px] font-bold bg-white"
                        >
                          {sgOrderRates.map((r) => (
                            <option key={r.service} value={r.service}>
                              {r.service} — ₹{r.amount} ({r.estimatedDays || "Standard"})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {selectedOrder.shipglobal?.lastError && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      Last ShipGlobal error: {selectedOrder.shipglobal.lastError}
                      {selectedOrder.shipglobal?.creationUncertain ? " (Uncertain timeout — verify booking before retrying)" : ""}
                    </div>
                  )}

                  {/* Cancellation & Payment Refund Separation Panel */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-2.5 rounded-lg bg-white border border-neutral-200 text-[11px]">
                    <div>
                      <span className="text-[10px] text-neutral-500 uppercase font-bold block">Shipment Cancel</span>
                      <span className="font-bold text-neutral-900">{selectedOrder.shipglobal?.cancellationStatus || "NOT_CANCELLED"}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 uppercase font-bold block">Cancel Response</span>
                      <span className="font-medium text-neutral-700 truncate block" title={selectedOrder.shipglobal?.cancellationResponse || ""}>
                        {selectedOrder.shipglobal?.cancellationResponse || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 uppercase font-bold block">Payment Status</span>
                      <span className="font-bold text-[#2D5A4A]">{selectedOrder.payment?.status || "PENDING"}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 uppercase font-bold block">Razorpay Refund</span>
                      <span className="font-mono font-semibold text-neutral-800">
                        {selectedOrder.payment?.provider === "RAZORPAY" ? (selectedOrder.payment?.refundStatus || "NOT_REFUNDED") : "N/A"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 uppercase font-bold block">PayPal Refund</span>
                      <span className="font-mono font-semibold text-neutral-800">
                        {selectedOrder.payment?.provider === "PAYPAL" ? (selectedOrder.payment?.refundStatus || "NOT_REFUNDED") : "N/A"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#7AA05A]/30">
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction(selectedOrder.shipglobal?.shipmentStatus === "SHIPMENT_CREATION_FAILED" ? "retry" : "create")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 bg-[#2D5A4A] hover:bg-[#1E3F33] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {selectedOrder.shipglobal?.shipmentStatus === "SHIPMENT_CREATION_FAILED" ? "Retry ShipGlobal Booking" : "Create ShipGlobal Shipment"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("label")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-[#2D5A4A] text-[#2D5A4A] hover:bg-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {selectedOrder.shipglobal?.labelUrl ? "Refresh / Get Label" : "Get Shipping Label"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("downloadLabel")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Download Label
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("track")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Refresh Tracking
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("cancel")}
                      disabled={actionLoading}
                      className="px-3 py-1.5 border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Cancel Shipment
                    </button>
                    {selectedOrder.shipglobal?.labelUrl && (
                      <a
                        href={selectedOrder.shipglobal.labelUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-bold text-[#2D5A4A] underline ml-auto"
                      >
                        Open Saved Label →
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="bg-neutral-100 p-4 border-t border-neutral-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setIsDetailOpen(false)}
                  className="px-5 py-2 bg-neutral-800 hover:bg-neutral-900 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cancellation Confirmation Dialog */}
        {confirmCancelModal && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200 space-y-4">
              <div className="flex items-center gap-2.5 text-amber-600">
                <AlertTriangle size={20} />
                <h3 className="font-bold text-sm text-neutral-900">Confirm Order Cancellation</h3>
              </div>
              <p className="text-xs text-neutral-600">
                Are you sure you want to cancel Order #{selectedOrder?.orderNumber}? Financial transactions and audit logs will remain intact.
              </p>
              <div>
                <label className="block text-3xs font-bold uppercase text-neutral-500 mb-1">Cancellation Reason</label>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="e.g. Customer requested cancellation / Stock defect"
                  className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmCancelModal(false)}
                  className="px-4 py-2 text-xs font-bold text-neutral-700 border border-neutral-300 rounded-xl"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleConfirmCancel}
                  disabled={actionLoading}
                  className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl"
                >
                  Cancel Order
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Archive / Delete Confirmation Dialog */}
        {confirmDeleteModal && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200 space-y-4">
              <div className="flex items-center gap-2.5 text-red-600">
                <Trash2 size={20} />
                <h3 className="font-bold text-sm text-neutral-900">Archive Order Record</h3>
              </div>
              <p className="text-xs text-neutral-600">
                This will soft-archive Order #{selectedOrder?.orderNumber} from the active view. The financial payment records and database timeline will be safely preserved.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteModal(false)}
                  className="px-4 py-2 text-xs font-bold text-neutral-700 border border-neutral-300 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={actionLoading}
                  className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl cursor-pointer"
                >
                  Archive Order
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PayPal Refund Modal Dialog */}
        {refundModalOpen && selectedOrder && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200 space-y-4">
              <div className="flex items-center gap-2.5 text-amber-700">
                <RotateCcw size={20} />
                <h3 className="font-bold text-sm text-neutral-900">Process PayPal Refund</h3>
              </div>
              <p className="text-xs text-neutral-600">
                Initiate a full or partial refund for Order #{selectedOrder.orderNumber}.
                Total Charged: <strong>{selectedOrder.pricing?.currency || "USD"} {Number(selectedOrder.pricing?.grandTotal || 0).toFixed(2)}</strong>.
                {Number(selectedOrder.payment?.refundAmount || 0) > 0 && (
                  <span className="block text-amber-700 font-bold mt-1">
                    Already refunded: {selectedOrder.pricing?.currency || "USD"} {Number(selectedOrder.payment.refundAmount).toFixed(2)}
                  </span>
                )}
              </p>

              <div>
                <label className="block text-3xs font-bold uppercase text-neutral-500 mb-1">
                  Refund Amount ({selectedOrder.pricing?.currency || "USD"}) (Leave blank for full remaining amount)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={Math.max(0, Number(selectedOrder.pricing?.grandTotal || 0) - Number(selectedOrder.payment?.refundAmount || 0))}
                  value={refundAmountInput}
                  onChange={(e) => setRefundAmountInput(e.target.value)}
                  placeholder={`Max: ${(Math.max(0, Number(selectedOrder.pricing?.grandTotal || 0) - Number(selectedOrder.payment?.refundAmount || 0))).toFixed(2)}`}
                  className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-3xs font-bold uppercase text-neutral-500 mb-1">Refund Reason</label>
                <input
                  type="text"
                  value={refundReasonInput}
                  onChange={(e) => setRefundReasonInput(e.target.value)}
                  placeholder="e.g. Customer returned unopened item / calibration defect"
                  className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-neutral-700 border border-neutral-300 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleProcessRefund}
                  disabled={actionLoading}
                  className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                  <span>Confirm Refund</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
