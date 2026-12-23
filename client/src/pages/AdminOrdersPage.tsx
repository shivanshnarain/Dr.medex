import React, { useState, useEffect, useCallback, useMemo } from "react";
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
  status: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUND_PENDING" | "PARTIALLY_REFUNDED" | "REFUNDED" | "REVERSED";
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
  orderStatus: "PLACED" | "CONFIRMED" | "PROCESSING" | "SHIPPED" | "DELIVERED" | "CANCELLED";
  status?: string;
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
    name?: string;
    carrier?: string;
    shipglobalService?: string | null;
    estimatedDays?: string;
    trackingNumber?: string;
    trackingUrl?: string;
  };
  shipglobal?: {
    provider?: string;
    environment?: string;
    shipmentId?: string | null;
    trackingNumber?: string | null;
    selectedService?: string | null;
    shippingCost?: number | null;
    shippingCostCurrency?: string | null;
    shipmentStatus?: string;
    labelUrl?: string | null;
    labelData?: string | null;
    trackingHistory?: {
      timestamp?: string | null;
      status?: string;
      location?: string;
      details?: string;
    }[];
    cancellationStatus?: string;
    cancelledAt?: string | null;
    cancellationResponse?: any;
    lastTrackingUpdate?: string | null;
    lastError?: string | null;
    lastErrorCode?: string | null;
    apiTimestamps?: {
      rateCalculatedAt?: string | null;
      createdAt?: string | null;
      labelRequestedAt?: string | null;
      lastTrackedAt?: string | null;
      cancelledAt?: string | null;
    };
  };
}

export const AdminOrdersPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  // Orders List State
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);

  // Selected Order for Detail View
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Action Modals State
  const [actionLoading, setActionLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Status Change State inside Modal
  const [newOrderStatus, setNewOrderStatus] = useState<string>("");
  const [newPaymentStatus, setNewPaymentStatus] = useState<string>("");
  const [adminNote, setAdminNote] = useState("");

  // Confirmation Modals
  const [confirmCancelModal, setConfirmCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmDeleteModal, setConfirmDeleteModal] = useState(false);

  // Refund Modal State
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundAmountInput, setRefundAmountInput] = useState("");
  const [refundReasonInput, setRefundReasonInput] = useState("");

  // ShipGlobal Sandbox & Fulfillment Diagnostics State
  const [shipglobalStatus, setShipglobalStatus] = useState<{
    configured: boolean;
    environment: string;
    baseUrl?: string | null;
    usernameMasked?: string | null;
    lastAuthOk?: boolean | null;
    lastCheckedAt?: string | null;
    lastError?: string | null;
    lastErrorCode?: string | null;
  } | null>(null);
  const [sgRates, setSgRates] = useState<
    { service: string; courierName?: string; amount: number; currency: string; formattedAmount?: string; estimatedDays?: string | null }[]
  >([]);
  const [sgSelectedService, setSgSelectedService] = useState<string>("Shipglobal Direct");
  const [sgRatesLoading, setSgRatesLoading] = useState(false);
  const [sgCancelModalOpen, setSgCancelModalOpen] = useState(false);
  const [sgCancelReason, setSgCancelReason] = useState("");
  const [sgLastActionError, setSgLastActionError] = useState<string | null>(null);

  // Load ShipGlobal Status
  const loadShipGlobalStatus = useCallback(async (probe = false) => {
    try {
      const res = await adminFetch(`/api/admin/shipglobal/status${probe ? "?probe=true" : ""}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setShipglobalStatus(data);
        }
      }
    } catch {}
  }, [adminFetch]);

  // Load orders
  const loadOrders = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: "15",
        status: statusFilter,
        paymentStatus: paymentFilter,
        search: searchQuery
      });
      const res = await adminFetch(`/api/admin/orders?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setOrders(data.orders || []);
          setTotalOrders(data.total || 0);
          setTotalPages(data.totalPages || 1);
        }
      }
    } catch (err) {
      console.error("Failed to load orders:", err);
    } finally {
      setIsLoading(false);
    }
  }, [adminFetch, currentPage, statusFilter, paymentFilter, searchQuery]);

  useEffect(() => {
    loadOrders();
    loadShipGlobalStatus(false);
  }, [loadOrders, loadShipGlobalStatus]);

  // Open detail modal
  const openOrderDetails = (order: OrderRecord) => {
    setSelectedOrder(order);
    setNewOrderStatus(order.orderStatus || "PLACED");
    setNewPaymentStatus(order.payment?.status || "PENDING");
    setAdminNote("");
    setSgRates([]);
    setSgLastActionError(order.shipglobal?.lastError || null);
    setSgSelectedService(
      order.shipglobal?.selectedService ||
        order.shippingMethod?.name ||
        "Shipglobal Direct"
    );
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
        loadOrders();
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
        body: JSON.stringify({ paymentStatus: newPaymentStatus, note: adminNote })
      });
      const data = await res.json();
      if (data.success) {
        setSelectedOrder(data.order);
        setToastMessage({ type: "success", text: `Payment status updated to ${newPaymentStatus}.` });
        loadOrders();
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

  // ShipGlobal Actions (Create, Label, Track, Cancel, Rates, Connection Test)
  const handleShipGlobalTestConnection = async () => {
    setActionLoading(true);
    setSgLastActionError(null);
    try {
      const res = await adminFetch("/api/admin/shipglobal/status?probe=true");
      const data = await res.json();
      setShipglobalStatus(data);
      if (data.ok) {
        setToastMessage({ type: "success", text: `ShipGlobal Sandbox (${data.environment}) authenticated successfully.` });
      } else {
        setSgLastActionError(`${data.lastErrorCode || data.errorCode || "AUTH_ERROR"}: ${data.error || data.lastError || "Sandbox auth failed"}`);
        setToastMessage({
          type: "error",
          text: `ShipGlobal (${data.lastErrorCode || data.errorCode || "ERROR"}): ${data.error || data.lastError || "Failed to authenticate"}`
        });
      }
    } catch (err: any) {
      setToastMessage({ type: "error", text: `ShipGlobal Connection Error: ${err.message}` });
    } finally {
      setActionLoading(false);
    }
  };

  const handleShipGlobalRateLookup = async () => {
    if (!selectedOrder) return;
    setSgRatesLoading(true);
    setSgLastActionError(null);
    try {
      const res = await adminFetch("/api/admin/shipglobal/rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: selectedOrder.orderNumber })
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.services)) {
        setSgRates(data.services);
        if (data.services[0]?.service) {
          setSgSelectedService(data.services[0].service);
        }
        setToastMessage({ type: "success", text: `Retrieved ${data.services.length} live ShipGlobal rate option(s).` });
      } else {
        setSgRates([]);
        const errMsg = `${data.errorCode || "RATES_ERROR"}: ${data.message || "Rate lookup failed."}`;
        setSgLastActionError(errMsg);
        setToastMessage({ type: "error", text: errMsg });
      }
    } catch (err: any) {
      setSgLastActionError(err.message);
      setToastMessage({ type: "error", text: `ShipGlobal Rate Lookup Error: ${err.message}` });
    } finally {
      setSgRatesLoading(false);
    }
  };

  const handleShipGlobalAction = async (action: "create" | "label" | "track" | "cancel") => {
    if (!selectedOrder) return;
    setActionLoading(true);
    setSgLastActionError(null);
    try {
      let endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/create`;
      let method = "POST";
      let body: any = JSON.stringify({ service: sgSelectedService || "Shipglobal Direct" });

      if (action === "label") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/label`;
        body = JSON.stringify({ forceRefresh: false });
      } else if (action === "track") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/track?refresh=true`;
        method = "GET";
        body = undefined;
      } else if (action === "cancel") {
        endpoint = `/api/admin/orders/${selectedOrder.orderNumber}/shipglobal/cancel`;
        body = JSON.stringify({ confirmed: true, reason: sgCancelReason.trim() || "Cancelled by admin" });
      }

      const res = await adminFetch(endpoint, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body
      });
      const data = await res.json();

      if (data.success) {
        if (data.order) {
          setSelectedOrder(data.order);
          setOrders((prev) => prev.map((o) => (o.orderNumber === data.order.orderNumber ? data.order : o)));
        }
        if (action === "cancel") {
          setSgCancelModalOpen(false);
          setSgCancelReason("");
        }
        setToastMessage({ type: "success", text: `ShipGlobal action (${action}) succeeded.` });
        loadShipGlobalStatus(false);
      } else {
        const errText = `${data.errorCode || "ERROR"}: ${data.message || "ShipGlobal operation failed."}`;
        setSgLastActionError(errText);
        setToastMessage({ type: "error", text: `ShipGlobal: ${errText}` });
      }
    } catch (err: any) {
      setSgLastActionError(err.message);
      setToastMessage({ type: "error", text: `ShipGlobal Error: ${err.message}` });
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
      title="All Orders Management"
      subtitle="Institutional order fulfillment, payment gateways, and logistics tracking"
      breadcrumbs={[{ label: "Dashboard", href: "/admin" }, { label: "Orders" }]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadOrders}
            className="px-3.5 py-2 min-h-[40px] sm:min-h-0 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Toast Feedback */}
        {toastMessage && (
          <div
            className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 shadow-xs animate-in fade-in ${
              toastMessage.type === "success"
                ? "bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40"
                : "bg-red-50 text-[#B91C1C] border border-red-200"
            }`}
          >
            <div className="flex items-center gap-2">
              {toastMessage.type === "success" ? <CheckCircle2 size={16} className="text-[#7AA05A] shrink-0" /> : <AlertCircle size={16} className="text-[#C62828] shrink-0" />}
              <span>{toastMessage.text}</span>
            </div>
            <button onClick={() => setToastMessage(null)} className="text-current opacity-60 hover:opacity-100 font-bold cursor-pointer p-1">
              ✕
            </button>
          </div>
        )}

        {/* Top Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white text-neutral-900 p-4 rounded-xl border border-neutral-200 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-3xs uppercase tracking-wider text-neutral-500 font-mono font-bold">Total Orders</div>
              <div className="text-xl font-extrabold mt-1 text-neutral-900">{totalOrders}</div>
              <div className="text-3xs text-neutral-500 mt-0.5">MongoDB &amp; Store synchronised</div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#F2F7EE] border border-[#7AA05A]/40 flex items-center justify-center text-[#2D5A4A]">
              <ShoppingCart size={20} />
            </div>
          </div>

          <div className="bg-white text-neutral-900 p-4 rounded-xl border border-neutral-200 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-3xs uppercase tracking-wider text-neutral-500 font-mono font-bold">Paid Orders Revenue</div>
              <div className="text-xl font-extrabold mt-1 text-neutral-900">${revenueStats.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <div className="text-3xs text-neutral-500 mt-0.5">{revenueStats.paidCount} confirmed transactions</div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <CreditCard size={20} />
            </div>
          </div>

          <div className="bg-white text-neutral-900 p-4 rounded-xl border border-neutral-200 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-3xs uppercase tracking-wider text-neutral-500 font-mono font-bold">Pending Fulfillment</div>
              <div className="text-xl font-extrabold mt-1 text-neutral-900">{revenueStats.pendingCount}</div>
              <div className="text-3xs text-neutral-500 mt-0.5">Awaiting dispatch or verification</div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
              <Clock size={20} />
            </div>
          </div>

          <div className="bg-white text-neutral-900 p-4 rounded-xl border border-neutral-200 shadow-xs flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-3xs uppercase tracking-wider text-neutral-500 font-mono font-bold">
                ShipGlobal ({shipglobalStatus?.environment || "sandbox"})
              </div>
              <div className="text-sm font-extrabold mt-1 flex items-center gap-1.5 text-neutral-900">
                <span
                  className={`w-2 h-2 rounded-full ${
                    shipglobalStatus?.lastAuthOk === true
                      ? "bg-emerald-500"
                      : shipglobalStatus?.lastAuthOk === false
                        ? "bg-red-500"
                        : "bg-amber-500"
                  }`}
                />
                <span>
                  {shipglobalStatus?.configured
                    ? shipglobalStatus.lastAuthOk === true
                      ? "CONNECTED"
                      : shipglobalStatus.lastAuthOk === false
                        ? "AUTH ERROR"
                        : "CONFIGURED"
                    : "UNCONFIGURED"}
                </span>
              </div>
              <div className="text-3xs text-neutral-500 mt-0.5 truncate max-w-[160px]" title={shipglobalStatus?.lastError || ""}>
                {shipglobalStatus?.lastError
                  ? `${shipglobalStatus.lastErrorCode || "Error"}`
                  : (shipglobalStatus?.usernameMasked || "Ready for Sandbox check")}
              </div>
            </div>
            <button
              type="button"
              onClick={handleShipGlobalTestConnection}
              disabled={actionLoading}
              className="px-3 py-2 min-h-[38px] sm:min-h-0 rounded-lg bg-[#F2F7EE] hover:bg-[#E4EFE0] text-[#2D5A4A] border border-[#7AA05A]/40 text-3xs font-bold transition-colors cursor-pointer shrink-0"
              title="Verify ShipGlobal Sandbox Credentials"
            >
              Test Auth
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-xs space-y-3">
          <div className="flex flex-col lg:flex-row gap-3">
            <div className="relative flex-1">
              <Search size={15} className="absolute left-3.5 top-3 text-neutral-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search orders by Order #, Customer Name, Email, Phone, or City..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white text-black border border-neutral-300 placeholder:text-neutral-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7AA05A]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="flex-1 sm:flex-initial px-3 py-2 bg-white text-black border border-neutral-300 text-xs font-bold rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7AA05A] cursor-pointer"
              >
                <option value="ALL">All Order Statuses</option>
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
                className="flex-1 sm:flex-initial px-3 py-2 bg-white text-black border border-neutral-300 text-xs font-bold rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7AA05A] cursor-pointer"
              >
                <option value="ALL">All Payment Statuses</option>
                <option value="PAID">Paid</option>
                <option value="PENDING">Pending</option>
                <option value="FAILED">Failed</option>
                <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
                <option value="REFUNDED">Refunded</option>
                <option value="REVERSED">Reversed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          </div>
        </div>

        {/* Orders Table / Mobile Cards */}
        <div className="bg-white text-neutral-900 rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
          {isLoading ? (
            <div className="py-24 flex flex-col items-center justify-center text-neutral-500">
              <Loader2 size={28} className="animate-spin text-[#7AA05A] mb-2" />
              <p className="text-xs font-semibold">Loading orders from MongoDB...</p>
            </div>
          ) : orders.length === 0 ? (
            <div className="py-20 text-center text-neutral-500 space-y-2">
              <ShoppingCart size={36} className="mx-auto text-neutral-300" />
              <p className="text-sm font-bold text-neutral-900">No Orders Found</p>
              <p className="text-xs text-neutral-500">No orders match the current filter criteria.</p>
            </div>
          ) : (
            <>
              {/* Mobile & Tablet Order Cards (< lg avoids 8-col horizontal scroll on iPad 768px) */}
              <div className="lg:hidden divide-y divide-neutral-200">
                {orders.map((order) => {
                  const isPaid = order.payment?.status === "PAID";
                  const isFailed = order.payment?.status === "FAILED" || order.payment?.status === "CANCELLED";
                  const curr = order.pricing?.displayCurrency || order.pricing?.currency || "USD";
                  const grandTotal = Number(order.pricing?.grandTotal || order.pricing?.grandTotalINR || 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                  });

                  return (
                    <div key={order.orderNumber} className="p-4 space-y-3 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-neutral-900 text-sm">
                            #{order.orderNumber}
                          </div>
                          <div className="font-bold text-neutral-900 text-xs mt-0.5 truncate">
                            {order.customer?.fullName || "Guest Customer"}
                          </div>
                          {order.customer?.email && (
                            <div className="text-[11px] text-neutral-500 truncate">{order.customer.email}</div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-extrabold text-sm text-neutral-900">
                            {curr} {grandTotal}
                          </div>
                          <div className="text-[10px] text-neutral-500 mt-0.5">
                            {order.createdAt ? new Date(order.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "N/A"}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              isPaid
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : isFailed
                                ? "bg-red-50 text-red-700 border border-red-200"
                                : "bg-amber-50 text-amber-700 border border-amber-200"
                            }`}
                          >
                            {order.payment?.status || "PENDING"}
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-neutral-100 text-neutral-800 border border-neutral-200 uppercase">
                            {order.orderStatus || order.status || "PLACED"}
                          </span>
                          <span className="text-[11px] text-neutral-500">
                            · {order.payment?.method || order.payment?.provider || "PayPal"}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => openOrderDetails(order)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[40px] bg-[#7AA05A] hover:bg-[#668B49] text-white font-bold rounded-lg text-xs transition-colors cursor-pointer"
                        >
                          <Eye size={13} />
                          <span>View &amp; Manage</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left text-xs text-neutral-900">
                  <thead>
                    <tr className="bg-neutral-100 border-b border-neutral-200 text-neutral-600 uppercase tracking-wider text-[11px] font-bold font-mono">
                      <th className="py-3 px-4">Order #</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Order Date</th>
                      <th className="py-3 px-4">Total Amount</th>
                      <th className="py-3 px-4">Payment Method</th>
                      <th className="py-3 px-4">Payment Status</th>
                      <th className="py-3 px-4">Order Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 text-neutral-800">
                    {orders.map((order) => {
                      const isPaid = order.payment?.status === "PAID";
                      const isFailed = order.payment?.status === "FAILED" || order.payment?.status === "CANCELLED";
                      const curr = order.pricing?.displayCurrency || order.pricing?.currency || "USD";
                      const grandTotal = Number(order.pricing?.grandTotal || order.pricing?.grandTotalINR || 0).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                      });

                      return (
                        <tr key={order.orderNumber} className="hover:bg-neutral-50 transition-colors">
                          <td className="py-3.5 px-4 font-mono font-bold text-neutral-900">
                            <span>#{order.orderNumber}</span>
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="font-bold text-neutral-900">{order.customer?.fullName || "Guest Customer"}</div>
                            <div className="text-[11px] text-neutral-500">{order.customer?.email}</div>
                            {order.customer?.phone && <div className="text-[10px] text-neutral-500">{order.customer.phone}</div>}
                          </td>

                          <td className="py-3.5 px-4 text-neutral-600 whitespace-nowrap">
                            {order.createdAt ? new Date(order.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "N/A"}
                          </td>

                          <td className="py-3.5 px-4 font-mono font-extrabold text-neutral-900">
                            {curr} {grandTotal}
                          </td>

                          <td className="py-3.5 px-4 text-neutral-700">
                            <span className="font-medium text-xs">{order.payment?.method || order.payment?.provider || "PayPal"}</span>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-3xs font-extrabold uppercase tracking-wider ${
                                isPaid
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : isFailed
                                  ? "bg-red-50 text-red-700 border border-red-200"
                                  : "bg-amber-50 text-amber-700 border border-amber-200"
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${isPaid ? "bg-emerald-500" : isFailed ? "bg-red-500" : "bg-amber-500"}`} />
                              {order.payment?.status || "PENDING"}
                            </span>
                          </td>

                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-3xs font-bold font-mono bg-neutral-100 text-neutral-800 border border-neutral-200 uppercase">
                              {order.orderStatus || order.status || "PLACED"}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openOrderDetails(order)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#7AA05A] hover:bg-[#668B49] text-white font-bold rounded-lg text-xs transition-colors cursor-pointer shadow-xs"
                            >
                              <Eye size={13} />
                              <span>View &amp; Manage</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
              <div>
                Page <span className="font-bold text-neutral-900">{currentPage}</span> of <span className="font-bold text-neutral-900">{totalPages}</span> ({totalOrders} orders)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ========================================================
            COMPREHENSIVE ORDER DETAIL DRAWER / MODAL
           ======================================================== */}
        {isDetailOpen && selectedOrder && (
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/75 backdrop-blur-xs animate-in fade-in duration-200"
            role="dialog"
            aria-modal="true"
            aria-label={`Order #${selectedOrder.orderNumber}`}
          >
            <div className="bg-white text-neutral-900 rounded-t-2xl sm:rounded-2xl max-w-4xl w-full max-h-[94dvh] flex flex-col shadow-2xl border border-neutral-300 overflow-hidden relative admin-safe-bottom">
              {/* Header */}
              <div className="bg-[#2D5A4A] text-white p-4 sm:p-5 flex items-center justify-between gap-2 border-b border-[#1E3F33] shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-[#F2F7EE] shrink-0">
                    <ShoppingCart size={20} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-extrabold truncate">Order #{selectedOrder.orderNumber}</h2>
                      <span className="text-3xs font-mono font-bold bg-[#7AA05A] text-white px-2 py-0.5 rounded">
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

                  {/* Permitted Manual Payment Status Update */}
                  <div className="pt-2 border-t border-neutral-200 flex flex-col sm:flex-row items-center gap-2">
                    <span className="text-3xs font-bold text-neutral-600">Manual Payment Status Override:</span>
                    <select
                      value={newPaymentStatus}
                      onChange={(e) => setNewPaymentStatus(e.target.value)}
                      className="px-2.5 py-1 text-xs border border-neutral-300 rounded-lg bg-white font-bold"
                    >
                      <option value="PENDING">PENDING</option>
                      <option value="PAID">PAID</option>
                      <option value="FAILED">FAILED</option>
                      <option value="REFUND_PENDING">REFUND_PENDING</option>
                      <option value="PARTIALLY_REFUNDED">PARTIALLY_REFUNDED</option>
                      <option value="REFUNDED">REFUNDED</option>
                      <option value="CANCELLED">CANCELLED</option>
                    </select>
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

                    {(selectedOrder.payment?.status === "PAID" || selectedOrder.payment?.status === "PARTIALLY_REFUNDED") && (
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

                {/* Section G: ShipGlobal Fulfillment, Rate Lookup, Labels & Tracking */}
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-1.5">
                    <div className="flex items-center gap-2 font-bold text-[#2D5A4A] uppercase text-3xs">
                      <Truck size={13} />
                      <span>G. ShipGlobal Fulfillment &amp; Tracking ({shipglobalStatus?.environment || "sandbox"})</span>
                    </div>
                    <span
                      className={`text-3xs font-bold px-2 py-0.5 rounded ${
                        selectedOrder.shipglobal?.cancellationStatus === "CANCELLED"
                          ? "bg-red-100 text-red-700"
                          : selectedOrder.shipglobal?.trackingNumber
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-neutral-200 text-neutral-700"
                      }`}
                    >
                      {selectedOrder.shipglobal?.shipmentStatus || "UNCREATED"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Shipment ID</span>
                      <div className="font-mono font-bold text-neutral-800 break-all">
                        {selectedOrder.shipglobal?.shipmentId || "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Tracking Number</span>
                      <div className="font-mono font-bold text-neutral-800 break-all">
                        {selectedOrder.shipglobal?.trackingNumber || "Not assigned"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Selected Service</span>
                      <div className="font-bold text-neutral-800">
                        {selectedOrder.shipglobal?.selectedService || sgSelectedService || "Unselected"}
                      </div>
                    </div>
                    <div>
                      <span className="text-3xs text-neutral-500 uppercase font-bold">Last Tracking Update</span>
                      <div className="text-neutral-700 font-mono text-3xs mt-0.5">
                        {selectedOrder.shipglobal?.lastTrackingUpdate
                          ? new Date(selectedOrder.shipglobal.lastTrackingUpdate).toLocaleString()
                          : "Never tracked"}
                      </div>
                    </div>
                  </div>

                  {(sgLastActionError || selectedOrder.shipglobal?.lastError) && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-2xs text-red-700 flex items-center justify-between gap-2">
                      <span>{sgLastActionError || selectedOrder.shipglobal?.lastError}</span>
                      <button
                        type="button"
                        onClick={handleShipGlobalTestConnection}
                        disabled={actionLoading}
                        className="px-2 py-1 rounded bg-white border border-red-300 text-red-700 font-bold text-3xs cursor-pointer shrink-0"
                      >
                        Retry Auth
                      </button>
                    </div>
                  )}

                  {/* Service selector / Rate Lookup results */}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={sgSelectedService}
                      onChange={(e) => setSgSelectedService(e.target.value)}
                      placeholder="ShipGlobal Service (e.g. Shipglobal Direct)"
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-white border border-neutral-300 rounded-lg text-neutral-900"
                    />
                    <button
                      type="button"
                      onClick={handleShipGlobalRateLookup}
                      disabled={sgRatesLoading || actionLoading}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {sgRatesLoading ? "Fetching Rates..." : "Lookup Live Rates"}
                    </button>
                  </div>

                  {sgRates.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {sgRates.map((svc) => (
                        <button
                          key={svc.service}
                          type="button"
                          onClick={() => setSgSelectedService(svc.service)}
                          className={`px-2.5 py-1 rounded-lg border text-3xs font-bold cursor-pointer ${
                            sgSelectedService === svc.service
                              ? "bg-[#EAF5EF] border-[#2D5A4A] text-[#2D5A4A]"
                              : "bg-white border-neutral-300 text-neutral-700"
                          }`}
                        >
                          {svc.service} ({svc.formattedAmount || `${svc.currency} ${svc.amount}`})
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-200">
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("create")}
                      disabled={
                        actionLoading ||
                        selectedOrder.payment?.status !== "PAID" ||
                        (Boolean(selectedOrder.shipglobal?.trackingNumber) && selectedOrder.shipglobal?.cancellationStatus !== "CANCELLED")
                      }
                      className="px-3 py-1.5 bg-[#2D5A4A] hover:bg-[#1E3F33] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      title={selectedOrder.payment?.status !== "PAID" ? "Order must be PAID before shipment creation" : ""}
                    >
                      Create Shipment
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("label")}
                      disabled={actionLoading || !selectedOrder.shipglobal?.trackingNumber}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Get Shipping Label
                    </button>
                    {(selectedOrder.shipglobal?.labelUrl || selectedOrder.shipglobal?.labelData) && (
                      <a
                        href={`/api/admin/orders/${encodeURIComponent(selectedOrder.orderNumber)}/shipglobal/label/download`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-white border border-[#2D5A4A] text-[#2D5A4A] text-xs font-bold rounded-lg inline-flex items-center gap-1"
                      >
                        <FileText size={12} />
                        <span>Download Label</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleShipGlobalAction("track")}
                      disabled={actionLoading || !selectedOrder.shipglobal?.trackingNumber}
                      className="px-3 py-1.5 border border-neutral-300 hover:bg-neutral-100 text-neutral-800 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Refresh Tracking
                    </button>
                    <button
                      type="button"
                      onClick={() => setSgCancelModalOpen(true)}
                      disabled={
                        actionLoading ||
                        !selectedOrder.shipglobal?.trackingNumber ||
                        selectedOrder.shipglobal?.cancellationStatus === "CANCELLED"
                      }
                      className="px-3 py-1.5 border border-red-300 hover:bg-red-50 text-red-700 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Cancel Shipment
                    </button>
                  </div>

                  {Array.isArray(selectedOrder.shipglobal?.trackingHistory) && selectedOrder.shipglobal.trackingHistory.length > 0 && (
                    <div className="pt-2 border-t border-neutral-200 space-y-1.5">
                      <div className="text-3xs font-bold uppercase text-neutral-500">Live Tracking History</div>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                        {selectedOrder.shipglobal.trackingHistory.map((ev, i) => (
                          <div key={i} className="text-2xs bg-white p-2 rounded border border-neutral-200 flex justify-between gap-2">
                            <span>
                              <strong>{ev.status}</strong> {ev.location ? `(${ev.location})` : ""} {ev.details}
                            </span>
                            {ev.timestamp && <span className="font-mono text-3xs text-neutral-400 shrink-0">{new Date(ev.timestamp).toLocaleString()}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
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

        {/* ShipGlobal Shipment Cancellation Confirmation Dialog */}
        {sgCancelModalOpen && selectedOrder && (
          <div className="fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200 space-y-4 text-neutral-900">
              <div className="flex items-center gap-2.5 text-red-600">
                <AlertTriangle size={20} />
                <h4 className="font-bold text-base">Confirm ShipGlobal Shipment Cancellation</h4>
              </div>
              <p className="text-xs text-neutral-600 leading-relaxed">
                This will cancel tracking #{" "}
                <span className="font-mono font-bold text-neutral-900">{selectedOrder.shipglobal?.trackingNumber}</span> in ShipGlobal.
                <strong className="block mt-1.5 text-red-700">
                  Cancelling the ShipGlobal shipment does NOT automatically refund the customer&apos;s Razorpay or PayPal payment.
                </strong>
              </p>
              <input
                type="text"
                value={sgCancelReason}
                onChange={(e) => setSgCancelReason(e.target.value)}
                placeholder="Reason for shipment cancellation (optional)"
                className="w-full px-3 py-2 border border-neutral-300 rounded-xl text-xs"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setSgCancelModalOpen(false)}
                  className="px-4 py-2 border border-neutral-300 rounded-xl text-xs font-bold text-neutral-700 hover:bg-neutral-100 cursor-pointer"
                >
                  Keep Shipment
                </button>
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => handleShipGlobalAction("cancel")}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  {actionLoading ? "Cancelling..." : "Confirm Cancel Shipment"}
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
