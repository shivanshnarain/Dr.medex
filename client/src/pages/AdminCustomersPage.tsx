import React, { useState, useEffect, useCallback } from "react";
import {
  Users,
  Search,
  Mail,
  Phone,
  ShieldCheck,
  Calendar,
  Clock,
  Building,
  RefreshCw,
  Loader2,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Activity,
  Laptop,
  Globe,
  Trash2,
  CheckCircle2,
  ShoppingBag,
  X
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface CustomerRecord {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  createdAt: string;
  lastSignInAt?: string | null;
  emailConfirmed: boolean;
  institution?: string;
  ordersCount?: number;
  totalSpentINR?: number;
  lastOrderAt?: string | null;
}

interface LoginActivityRecord {
  id: string;
  customerId: string;
  email: string;
  fullName: string;
  phone?: string;
  authMethod?: string;
  outcome?: string;
  timestamp: string;
  ip: string;
  device: string;
}

export const AdminCustomersPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const [activeTab, setActiveTab] = useState<"directory" | "activity">("directory");

  // Customers Directory State
  const initialCustCache = readAdminCache<any>("customers_p1_all_recent_");
  const [customers, setCustomers] = useState<CustomerRecord[]>(() => initialCustCache?.customers || []);
  const [custPage, setCustPage] = useState(1);
  const [custTotalPages, setCustTotalPages] = useState(() => initialCustCache?.totalPages || 1);
  const [totalCustomers, setTotalCustomers] = useState(() => initialCustCache?.total ?? initialCustCache?.totalCount ?? 0);
  const [custSearch, setCustSearch] = useState("");
  const [custStatus, setCustStatus] = useState<"all" | "verified" | "pending" | "with_orders">("all");
  const [custSortBy, setCustSortBy] = useState<"recent" | "name" | "orders">("recent");
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(!initialCustCache);

  // Selected Customer Profile & Orders Drawer/Modal
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [customerOrders, setCustomerOrders] = useState<any[]>([]);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Login Activity State
  const initialActCache = readAdminCache<any>("customer_activity_p1_");
  const [activities, setActivities] = useState<LoginActivityRecord[]>(() => initialActCache?.activities || []);
  const [actPage, setActPage] = useState(1);
  const [actTotalPages, setActTotalPages] = useState(() => initialActCache?.totalPages || 1);
  const [totalActivities, setTotalActivities] = useState(() => initialActCache?.total || 0);
  const [actSearch, setActSearch] = useState("");
  const [isLoadingActivities, setIsLoadingActivities] = useState(!initialActCache);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [statusNotification, setStatusNotification] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadCustomers = useCallback(
    async (forceRefresh = false) => {
      const cacheKey = `customers_p${custPage}_${custStatus}_${custSortBy}_${custSearch.trim()}`;
      const cached = !forceRefresh ? readAdminCache<any>(cacheKey) : null;
      if (cached) {
        setCustomers(cached.customers || []);
        setCustTotalPages(cached.totalPages || 1);
        setTotalCustomers(cached.total ?? cached.totalCount ?? 0);
        setIsLoadingCustomers(false);
      } else if (customers.length === 0) {
        setIsLoadingCustomers(true);
      }
      if (forceRefresh) setIsRefreshing(true);

      setErrorMessage(null);
      try {
        const data = await fetchWithAdminCache(
          cacheKey,
          async () => {
            const q = new URLSearchParams({
              page: custPage.toString(),
              limit: "15",
              status: custStatus,
              sortBy: custSortBy,
              ...(custSearch.trim() ? { search: custSearch.trim() } : {})
            });
            const res = await adminFetch(`/api/admin/customers?${q.toString()}`);
            if (!res.ok) throw new Error(`Failed to load customers (HTTP ${res.status})`);
            return res.json();
          },
          { forceRefresh }
        );
        if (data?.success) {
          setCustomers(data.customers || []);
          setCustTotalPages(data.totalPages || 1);
          setTotalCustomers(data.total ?? data.totalCount ?? 0);
        }
      } catch (err: any) {
        setErrorMessage(err?.message || "Failed to load customers.");
      } finally {
        setIsLoadingCustomers(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch, custPage, custStatus, custSortBy, custSearch, customers.length]
  );

  const loadActivities = useCallback(
    async (forceRefresh = false) => {
      const cacheKey = `customer_activity_p${actPage}_${actSearch.trim()}`;
      const cached = !forceRefresh ? readAdminCache<any>(cacheKey) : null;
      if (cached) {
        setActivities(cached.activities || []);
        setActTotalPages(cached.totalPages || 1);
        setTotalActivities(cached.total || 0);
        setIsLoadingActivities(false);
      } else if (activities.length === 0) {
        setIsLoadingActivities(true);
      }
      if (forceRefresh) setIsRefreshing(true);

      try {
        const data = await fetchWithAdminCache(
          cacheKey,
          async () => {
            const q = new URLSearchParams({
              page: actPage.toString(),
              limit: "20",
              ...(actSearch.trim() ? { search: actSearch.trim() } : {})
            });
            const res = await adminFetch(`/api/admin/customer-activity?${q.toString()}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
          },
          { forceRefresh }
        );
        if (data?.success) {
          setActivities(data.activities || []);
          setActTotalPages(data.totalPages || 1);
          setTotalActivities(data.total || 0);
        }
      } catch {
        // Silent fallback if offline
      } finally {
        setIsLoadingActivities(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch, actPage, actSearch, activities.length]
  );

  useEffect(() => {
    loadCustomers(false);
    return subscribeAdminCacheKey("customers_p1_all_recent_", () => {
      const c = readAdminCache<any>("customers_p1_all_recent_");
      if (c?.success && custPage === 1 && custStatus === "all" && custSortBy === "recent" && !custSearch.trim()) {
        setCustomers(c.customers || []);
        setCustTotalPages(c.totalPages || 1);
        setTotalCustomers(c.total ?? c.totalCount ?? 0);
        setIsLoadingCustomers(false);
      }
    });
  }, [loadCustomers, custPage, custStatus, custSortBy, custSearch]);

  useEffect(() => {
    loadActivities(false);
    return subscribeAdminCacheKey("customer_activity_p1_", () => {
      const a = readAdminCache<any>("customer_activity_p1_");
      if (a?.success && actPage === 1 && !actSearch.trim()) {
        setActivities(a.activities || []);
        setActTotalPages(a.totalPages || 1);
        setTotalActivities(a.total || 0);
        setIsLoadingActivities(false);
      }
    });
  }, [loadActivities, actPage, actSearch]);

  const handleInspectCustomer = async (cust: CustomerRecord) => {
    setSelectedCustomer(cust);
    setCustomerOrders([]);
    setLoadingProfile(true);
    try {
      const targetId = cust.id || cust.email;
      const res = await adminFetch(`/api/admin/customers/${encodeURIComponent(targetId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.success) {
          if (data.customer) setSelectedCustomer(data.customer);
          setCustomerOrders(Array.isArray(data.orders) ? data.orders : []);
        }
      }
    } finally {
      setLoadingProfile(false);
    }
  };

  const handleRun30DayCleanup = async () => {
    if (!window.confirm("Clean up login activity older than 30 days? Customer accounts and orders remain untouched.")) {
      return;
    }
    setIsCleaning(true);
    setStatusNotification(null);
    try {
      const res = await adminFetch("/api/admin/customer-activity/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 30 })
      });
      const data = await res.json();
      if (data.success) {
        invalidateAdminCache("customer_activity_");
        setStatusNotification({
          type: "success",
          text: `Cleanup finished. Purged ${data.purgedCount || 0} activity entries older than 30 days.`
        });
        loadActivities(true);
      }
    } catch (e: any) {
      setStatusNotification({ type: "error", text: e.message || "Cleanup failed." });
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <AdminLayout
      title="Customers"
      titleClassName="text-[#2D5A4A]"
      subtitle="Customer directory, verified contact information, associated database orders, and login activity."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Customers" }]}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => {
              loadCustomers(true);
              loadActivities(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] bg-white text-black text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
          <button
            type="button"
            onClick={handleRun30DayCleanup}
            disabled={isCleaning}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-bold cursor-pointer"
          >
            <Trash2 size={13} />
            <span>Clean 30d Activity</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {/* Tabs */}
        <div className="border-b border-neutral-200 flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("directory")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 cursor-pointer ${
              activeTab === "directory" ? "border-[#2D5A4A] text-[#2D5A4A]" : "border-transparent text-neutral-600 hover:text-black"
            }`}
          >
            <Users size={14} />
            <span>Customers ({totalCustomers})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("activity")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 cursor-pointer ${
              activeTab === "activity" ? "border-[#2D5A4A] text-[#2D5A4A]" : "border-transparent text-neutral-600 hover:text-black"
            }`}
          >
            <Activity size={14} />
            <span>Login Activity ({totalActivities})</span>
          </button>
        </div>

        {statusNotification && (
          <div
            className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between border ${
              statusNotification.type === "success"
                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <span className="flex items-center gap-2">
              <CheckCircle2 size={15} />
              {statusNotification.text}
            </span>
            <button type="button" onClick={() => setStatusNotification(null)} className="cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {errorMessage && (
          <div className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-xs text-red-800 flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* TAB 1: CUSTOMERS DIRECTORY */}
        {activeTab === "directory" && (
          <div className="space-y-4">
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="relative lg:col-span-2">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={custSearch}
                  onChange={(e) => {
                    setCustSearch(e.target.value);
                    setCustPage(1);
                  }}
                  placeholder="Search customers by name, email, phone, or institution..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
                />
              </div>
              <select
                value={custStatus}
                onChange={(e) => {
                  setCustStatus(e.target.value as any);
                  setCustPage(1);
                }}
                aria-label="Filter customers"
                className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
              >
                <option value="all">All Accounts</option>
                <option value="verified">Email Verified</option>
                <option value="pending">Verification Pending</option>
                <option value="with_orders">With Orders</option>
              </select>
              <select
                value={custSortBy}
                onChange={(e) => setCustSortBy(e.target.value as any)}
                aria-label="Sort customers"
                className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
              >
                <option value="recent">Sort: Newest Registered</option>
                <option value="orders">Sort: Most Orders</option>
                <option value="name">Sort: Name A–Z</option>
              </select>
            </div>

            <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
              {isLoadingCustomers && customers.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-neutral-500">
                  <Loader2 size={24} className="animate-spin text-[#2D5A4A] mb-2" />
                  <p className="text-xs">Loading customers...</p>
                </div>
              ) : customers.length === 0 ? (
                <div className="py-14 text-center text-xs text-neutral-500">
                  No customer records matched your filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="py-3 px-4">Customer / Facility</th>
                        <th className="py-3 px-4">Contact</th>
                        <th className="py-3 px-4">Account Status</th>
                        <th className="py-3 px-4 text-center">Orders</th>
                        <th className="py-3 px-4">Registered</th>
                        <th className="py-3 px-4 text-right">Profile &amp; Orders</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {customers.map((customer) => (
                        <tr key={customer.email || customer.id} className="hover:bg-neutral-50">
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-black">{customer.fullName}</div>
                            <div className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
                              <Building size={11} />
                              <span>{customer.institution || "Healthcare Provider"}</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 space-y-0.5">
                            <div className="flex items-center gap-1.5 font-mono text-[11px] text-neutral-800">
                              <Mail size={11} className="text-neutral-400" />
                              <span>{customer.email}</span>
                            </div>
                            {customer.phone && (
                              <div className="flex items-center gap-1.5 font-mono text-[11px] text-neutral-600">
                                <Phone size={11} className="text-neutral-400" />
                                <span>{customer.phone}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                customer.emailConfirmed
                                  ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                                  : "bg-amber-50 text-amber-800 border-amber-300"
                              }`}
                            >
                              <ShieldCheck size={11} />
                              <span>{customer.emailConfirmed ? "Verified Account" : "Pending"}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-center font-mono font-bold text-[#2D5A4A]">
                            {customer.ordersCount ?? 0}
                          </td>
                          <td className="py-3.5 px-4 text-neutral-600 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <Calendar size={11} />
                              {customer.createdAt ? new Date(customer.createdAt).toLocaleDateString() : "—"}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleInspectCustomer(customer)}
                              className="px-3 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer"
                            >
                              Inspect Profile →
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {custTotalPages > 1 && (
                <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
                  <div>
                    Page <strong className="text-black">{custPage}</strong> of <strong className="text-black">{custTotalPages}</strong> ({totalCustomers} unique accounts)
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={custPage <= 1}
                      onClick={() => setCustPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={custPage >= custTotalPages}
                      onClick={() => setCustPage((p) => Math.min(custTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: LOGIN ACTIVITY */}
        {activeTab === "activity" && (
          <div className="space-y-4">
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={actSearch}
                  onChange={(e) => {
                    setActSearch(e.target.value);
                    setActPage(1);
                  }}
                  placeholder="Search login activity by name, email, IP, or device..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
                />
              </div>
            </div>

            <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
              {isLoadingActivities && activities.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-neutral-500">
                  <Loader2 size={24} className="animate-spin text-[#2D5A4A] mb-2" />
                  <p className="text-xs">Loading login activity...</p>
                </div>
              ) : activities.length === 0 ? (
                <div className="py-14 text-center text-xs text-neutral-500">
                  No login events recorded in the 30-day window.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="py-3 px-4">Customer</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4">Timestamp</th>
                        <th className="py-3 px-4">Device &amp; IP</th>
                        <th className="py-3 px-4">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {activities.map((act) => (
                        <tr key={act.id} className="hover:bg-neutral-50">
                          <td className="py-3 px-4 font-bold text-black">{act.fullName}</td>
                          <td className="py-3 px-4 font-mono text-[11px] text-neutral-700">{act.email}</td>
                          <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} />
                              {new Date(act.timestamp).toLocaleString()}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-neutral-700">
                            <span className="inline-flex items-center gap-1 mr-2">
                              <Laptop size={11} /> {act.device || "Desktop"}
                            </span>
                            <span className="font-mono text-[11px] text-neutral-500 inline-flex items-center gap-1">
                              <Globe size={11} /> {act.ip || "—"}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F3F8EE] text-[#2D5A4A] border border-[#7AA05A]">
                              {act.outcome || "SUCCESS"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {actTotalPages > 1 && (
                <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
                  <div>
                    Page <strong className="text-black">{actPage}</strong> of <strong className="text-black">{actTotalPages}</strong>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={actPage <= 1}
                      onClick={() => setActPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={actPage >= actTotalPages}
                      onClick={() => setActPage((p) => Math.min(actTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Customer Profile & Associated Orders Inspector Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col border border-neutral-300 shadow-2xl overflow-hidden text-xs">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <div>
                <h3 className="text-sm font-extrabold text-black">{selectedCustomer.fullName}</h3>
                <p className="text-[11px] font-mono text-neutral-500">{selectedCustomer.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="text-neutral-500 hover:text-black cursor-pointer"
                aria-label="Close customer profile"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Contact &amp; Organization</span>
                  <strong className="text-black block mt-0.5">{selectedCustomer.institution || "Healthcare Provider"}</strong>
                  <div className="font-mono text-neutral-700 mt-0.5">{selectedCustomer.phone || "No phone saved"}</div>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Account &amp; Registration</span>
                  <strong className="text-[#2D5A4A] block mt-0.5">
                    {selectedCustomer.emailConfirmed ? "Email Verified" : "Pending Verification"}
                  </strong>
                  <div className="text-neutral-600 mt-0.5">
                    Registered: {selectedCustomer.createdAt ? new Date(selectedCustomer.createdAt).toLocaleDateString() : "—"}
                  </div>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Total Database Orders</span>
                  <strong className="text-lg font-mono text-black">{customerOrders.length || selectedCustomer.ordersCount || 0}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Aggregate Spend (Base INR)</span>
                  <strong className="text-lg font-mono text-[#2D5A4A]">
                    ₹{Number(selectedCustomer.totalSpentINR || 0).toLocaleString()}
                  </strong>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-black flex items-center gap-1.5">
                  <ShoppingBag size={14} className="text-[#2D5A4A]" />
                  <span>Associated Order History ({customerOrders.length})</span>
                </div>
                {loadingProfile ? (
                  <div className="p-6 text-center text-neutral-500">Loading customer order history...</div>
                ) : customerOrders.length === 0 ? (
                  <div className="p-5 border border-neutral-200 rounded-lg bg-neutral-50 text-neutral-600 text-center">
                    No database orders associated with this customer account yet.
                  </div>
                ) : (
                  <div className="border border-neutral-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                        <tr>
                          <th className="py-2 px-3">Order #</th>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3">Total</th>
                          <th className="py-2 px-3">Payment</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {customerOrders.map((o: any) => (
                          <tr key={o.orderNumber}>
                            <td className="py-2 px-3 font-mono font-bold">#{o.orderNumber}</td>
                            <td className="py-2 px-3">{o.createdAt ? new Date(o.createdAt).toLocaleDateString() : "—"}</td>
                            <td className="py-2 px-3 font-mono">
                              {o.pricing?.currency || "INR"} {Number(o.pricing?.grandTotal || 0).toLocaleString()}
                            </td>
                            <td className="py-2 px-3">{o.payment?.status || "PENDING"}</td>
                            <td className="py-2 px-3 font-bold">{o.orderStatus || o.status || "PLACED"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
