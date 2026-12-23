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
  UserCheck,
  AlertCircle,
  Activity,
  Laptop,
  Globe,
  Trash2,
  CheckCircle2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  KeyRound,
  Shield
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";

interface CustomerRecord {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  createdAt: string;
  lastSignInAt?: string | null;
  emailConfirmed: boolean;
  institution?: string;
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
  accountStatus: string;
}

export const AdminCustomersPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  // Active Tab: "directory" vs "activity"
  const [activeTab, setActiveTab] = useState<"directory" | "activity">("activity");

  // State: Customers
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [custPage, setCustPage] = useState(1);
  const [custTotalPages, setCustTotalPages] = useState(1);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [custSearch, setCustSearch] = useState("");
  const [activeCustSearch, setActiveCustSearch] = useState("");
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);

  // State: Login Activity
  const [activities, setActivities] = useState<LoginActivityRecord[]>([]);
  const [actPage, setActPage] = useState(1);
  const [actTotalPages, setActTotalPages] = useState(1);
  const [totalActivities, setTotalActivities] = useState(0);
  const [actSearch, setActSearch] = useState("");
  const [activeActSearch, setActiveActSearch] = useState("");
  const [actSortBy, setActSortBy] = useState<"date" | "name" | "customerId">("date");
  const [actSortOrder, setActSortOrder] = useState<"asc" | "desc">("desc");
  const [isLoadingActivities, setIsLoadingActivities] = useState(false);

  // Cleanup feedback state
  const [isCleaning, setIsCleaning] = useState(false);
  const [statusNotification, setStatusNotification] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Fetch Customers (Registered Accounts)
  const loadCustomers = useCallback(async (page: number, search: string) => {
    setIsLoadingCustomers(true);
    setErrorMessage(null);
    try {
      const q = new URLSearchParams({
        page: page.toString(),
        limit: "15",
        ...(search ? { search } : {})
      });
      const res = await adminFetch(`/api/admin/customers?${q.toString()}`);
      if (!res.ok) {
        throw new Error(`Failed to load customers (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (data.success) {
        setCustomers(data.customers || []);
        setCustTotalPages(data.totalPages || 1);
        setTotalCustomers(data.total || 0);
      }
    } catch (err: any) {
      console.error("Customers load error:", err);
      setErrorMessage(err.message || "Failed to load customers.");
    } finally {
      setIsLoadingCustomers(false);
    }
  }, [adminFetch]);

  // Fetch Login Activities (Audited Events)
  const loadActivities = useCallback(async (page: number, search: string) => {
    setIsLoadingActivities(true);
    setErrorMessage(null);
    try {
      const q = new URLSearchParams({
        page: page.toString(),
        limit: "25",
        sortBy: actSortBy,
        order: actSortOrder,
        ...(search ? { search } : {})
      });
      const res = await adminFetch(`/api/admin/login-activity?${q.toString()}`);
      if (!res.ok) {
        throw new Error(`Failed to load activity (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (data.success) {
        setActivities(data.activities || []);
        setActTotalPages(data.totalPages || 1);
        setTotalActivities(data.total || 0);
      }
    } catch (err: any) {
      console.error("Activity load error:", err);
      setErrorMessage(err.message || "Failed to load login activity.");
    } finally {
      setIsLoadingActivities(false);
    }
  }, [adminFetch, actSortBy, actSortOrder]);

  // Initial and reactive load
  useEffect(() => {
    loadCustomers(custPage, activeCustSearch);
  }, [custPage, activeCustSearch, loadCustomers]);

  useEffect(() => {
    loadActivities(actPage, activeActSearch);
  }, [actPage, activeActSearch, actSortBy, actSortOrder, loadActivities]);

  const handleCustSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCustPage(1);
    setActiveCustSearch(custSearch.trim());
  };

  const handleActSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActPage(1);
    setActiveActSearch(actSearch.trim());
  };

  // Run 30-day activity cleanup
  const handleRun30DayCleanup = async () => {
    if (!window.confirm("Clean up login activity older than 30 days? Registered customer accounts will NOT be deleted.")) {
      return;
    }
    setIsCleaning(true);
    setStatusNotification(null);
    try {
      const res = await adminFetch("/api/admin/cleanup-expired-activity", {
        method: "POST"
      });
      const data = await res.json();
      if (data.success) {
        setStatusNotification({
          type: "success",
          text: `Cleanup finished. Purged ${data.purgedCount || 0} events older than 30 days. Accounts safely retained.`
        });
        loadActivities(1, activeActSearch);
      } else {
        setStatusNotification({ type: "error", text: data.message || "Cleanup failed." });
      }
    } catch (e: any) {
      setStatusNotification({ type: "error", text: e.message || "Network error during cleanup." });
    } finally {
      setIsCleaning(false);
    }
  };

  const formatDate = (isoString?: string | null) => {
    if (!isoString) return "Never";
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric"
      });
    } catch {
      return isoString;
    }
  };

  const formatTimestamp = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;
    } catch {
      return isoString;
    }
  };

  const formatRelativeTime = (isoString?: string | null) => {
    if (!isoString) return "Never";
    try {
      const now = new Date();
      const past = new Date(isoString);
      const diffMs = now.getTime() - past.getTime();
      const diffMinutes = Math.floor(diffMs / (1000 * 60));
      if (diffMinutes < 1) return "Just now";
      if (diffMinutes < 60) return `${diffMinutes}m ago`;
      const diffHours = Math.floor(diffMinutes / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays === 1) return "Yesterday";
      if (diffDays < 30) return `${diffDays}d ago`;
      return formatDate(isoString);
    } catch {
      return "Recently";
    }
  };

  return (
    <AdminLayout
      title="Customer Management & Login Activity"
      subtitle="Audited login events, device telemetry, and customer accounts with permanent retention."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              loadCustomers(custPage, activeCustSearch);
              loadActivities(actPage, activeActSearch);
            }}
            disabled={isLoadingCustomers || isLoadingActivities}
            className="flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-0 rounded-lg border border-neutral-300 text-xs font-bold text-neutral-800 bg-white hover:bg-neutral-100 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={isLoadingCustomers || isLoadingActivities ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleRun30DayCleanup}
            disabled={isCleaning}
            className="flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-0 rounded-lg bg-[#C62828] hover:bg-[#B71C1C] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
            title="Clean up login activity older than 30 days"
          >
            <Trash2 size={13} className={isCleaning ? "animate-spin" : ""} />
            <span>Clean Expired Activity</span>
          </button>
        </div>
      }
      breadcrumbs={[
        { label: "Dashboard", href: "/admin" },
        { label: "Customers" }
      ]}
    >
      <div className="space-y-6">
        {/* Metric Badges */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-neutral-200 shadow-xs text-neutral-900">
            <div className="flex items-center justify-between text-neutral-500 mb-1">
              <span className="text-xs font-bold font-mono uppercase tracking-wider">Permanent Accounts</span>
              <div className="w-8 h-8 rounded-lg bg-[#F2F7EE] border border-[#7AA05A]/40 flex items-center justify-center text-[#2D5A4A]">
                <Users size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black font-mono text-neutral-900 mt-2">{totalCustomers}</div>
            <div className="text-[11px] text-neutral-500 mt-1">Stored permanently in database</div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-neutral-200 shadow-xs text-neutral-900">
            <div className="flex items-center justify-between text-neutral-500 mb-1">
              <span className="text-xs font-bold font-mono uppercase tracking-wider">Recent Login Events</span>
              <div className="w-8 h-8 rounded-lg bg-[#F2F7EE] border border-[#7AA05A]/40 flex items-center justify-center text-[#2D5A4A]">
                <Activity size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black font-mono text-neutral-900 mt-2">{totalActivities}</div>
            <div className="text-[11px] text-neutral-500 mt-1">Logged within last 30 days</div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-neutral-200 shadow-xs text-neutral-900">
            <div className="flex items-center justify-between text-neutral-500 mb-1">
              <span className="text-xs font-bold font-mono uppercase tracking-wider">Retention Policy</span>
              <div className="w-8 h-8 rounded-lg bg-[#F2F7EE] border border-[#7AA05A]/40 flex items-center justify-center text-[#2D5A4A]">
                <ShieldCheck size={16} />
              </div>
            </div>
            <div className="text-sm font-bold text-neutral-900 mt-2">30-Day Activity Window</div>
            <div className="text-[11px] text-neutral-500 mt-1">
              Activity auto-purged; Customer profiles never deleted
            </div>
          </div>
        </div>

        {/* Tab Selector */}
        <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-3">
          <button
            type="button"
            onClick={() => setActiveTab("activity")}
            className={`px-4 py-2 min-h-[40px] sm:min-h-0 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === "activity"
                ? "bg-[#7AA05A] text-white shadow-xs"
                : "bg-white text-neutral-700 hover:text-black border border-neutral-200"
            }`}
          >
            <Activity size={14} />
            <span>Customer Login Activity ({totalActivities})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("directory")}
            className={`px-4 py-2 min-h-[40px] sm:min-h-0 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === "directory"
                ? "bg-[#7AA05A] text-white shadow-xs"
                : "bg-white text-neutral-700 hover:text-black border border-neutral-200"
            }`}
          >
            <Users size={14} />
            <span>Registered Accounts Directory ({totalCustomers})</span>
          </button>
        </div>

        {/* Status Notification */}
        {statusNotification && (
          <div
            className={`p-3.5 rounded-xl text-xs flex items-center justify-between gap-2 shadow-xs ${
              statusNotification.type === "success"
                ? "bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40"
                : "bg-red-50 text-[#B91C1C] border border-red-200"
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 size={16} className={statusNotification.type === "success" ? "text-[#7AA05A] shrink-0" : "text-[#C62828] shrink-0"} />
              <span>{statusNotification.text}</span>
            </div>
            <button
              onClick={() => setStatusNotification(null)}
              className="text-current opacity-60 hover:opacity-100 text-xs font-bold cursor-pointer p-1"
            >
              ✕
            </button>
          </div>
        )}

        {errorMessage && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-[#B91C1C] flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0 text-[#C62828]" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* TAB 1: CUSTOMER LOGIN ACTIVITY (30-DAY RETENTION) */}
        {activeTab === "activity" && (
          <div className="space-y-4">
            {/* Search Bar */}
            <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-xs">
              <form onSubmit={handleActSearchSubmit} className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3.5 top-3 text-neutral-400" />
                  <input
                    type="text"
                    value={actSearch}
                    onChange={(e) => setActSearch(e.target.value)}
                    placeholder="Search activity by customer name, email, IP, or device..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white text-black border border-neutral-300 placeholder:text-neutral-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7AA05A]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 min-h-[40px] sm:min-h-0 bg-[#7AA05A] hover:bg-[#668B49] text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    Search Activity
                  </button>
                  {activeActSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setActSearch("");
                        setActiveActSearch("");
                        setActPage(1);
                      }}
                      className="px-3 py-2 min-h-[40px] sm:min-h-0 border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Login Activity Table */}
            <div className="bg-white text-neutral-900 rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock size={15} className="text-[#7AA05A]" />
                  <span className="font-bold text-xs text-neutral-900">
                    Recently Logged In (Latest Activity First)
                  </span>
                </div>
                <span className="text-[11px] text-neutral-500 font-medium">
                  Retained for latest 30 days
                </span>
              </div>

              {isLoadingActivities ? (
                <div className="py-20 flex flex-col items-center justify-center text-neutral-500">
                  <Loader2 size={24} className="animate-spin text-[#7AA05A] mb-2" />
                  <p className="text-xs font-semibold">Loading login activity...</p>
                </div>
              ) : activities.length === 0 ? (
                <div className="py-16 text-center text-neutral-500">
                  <Activity size={32} className="mx-auto text-neutral-300 mb-2" />
                  <p className="text-sm font-bold text-neutral-900">No Login Activity Found</p>
                  <p className="text-xs text-neutral-500 mt-1">
                    {activeActSearch ? `No events matched "${activeActSearch}".` : "No login events recorded within the 30-day window."}
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile & Tablet Cards */}
                  <div className="lg:hidden divide-y divide-neutral-200">
                    {activities.map((act) => (
                      <div key={act.id} className="p-4 space-y-2.5 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-neutral-900 text-sm truncate">{act.fullName}</div>
                            <div className="text-[11px] text-neutral-600 font-mono truncate">{act.email}</div>
                            {act.phone && (
                              <div className="text-[11px] text-neutral-500 font-mono">{act.phone}</div>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                            {act.outcome || "SUCCESS"}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-600 pt-1">
                          <span className="font-semibold text-neutral-800">{formatRelativeTime(act.timestamp)}</span>
                          <span>{act.authMethod === "recovery_reset" ? "Password Recovery" : act.authMethod === "google" ? "Google OAuth" : "Email / Password"}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-neutral-500 font-mono">
                          <span>{act.device || "Desktop"}</span>
                          <span>{act.ip || "127.0.0.1"}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left text-xs text-neutral-900">
                      <thead>
                        <tr className="bg-neutral-100 border-b border-neutral-200 text-neutral-600 uppercase tracking-wider text-[11px] font-bold font-mono">
                          <th
                            className="py-3 px-4 cursor-pointer hover:text-black select-none transition-colors"
                            onClick={() => {
                              if (actSortBy === "customerId") {
                                setActSortOrder((o) => (o === "asc" ? "desc" : "asc"));
                              } else {
                                setActSortBy("customerId");
                                setActSortOrder("asc");
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Customer</span>
                              {actSortBy === "customerId" ? (
                                actSortOrder === "asc" ? <ArrowUp size={12} className="text-[#2D5A4A]" /> : <ArrowDown size={12} className="text-[#2D5A4A]" />
                              ) : (
                                <ArrowUpDown size={11} className="text-neutral-400" />
                              )}
                            </div>
                          </th>
                          <th className="py-3 px-4">Email</th>
                          <th className="py-3 px-4">Phone</th>
                          <th
                            className="py-3 px-4 cursor-pointer hover:text-black select-none transition-colors"
                            onClick={() => {
                              if (actSortBy === "date") {
                                setActSortOrder((o) => (o === "asc" ? "desc" : "asc"));
                              } else {
                                setActSortBy("date");
                                setActSortOrder("desc");
                              }
                            }}
                          >
                            <div className="flex items-center gap-1">
                              <span>Timestamp</span>
                              {actSortBy === "date" ? (
                                actSortOrder === "asc" ? <ArrowUp size={12} className="text-[#2D5A4A]" /> : <ArrowDown size={12} className="text-[#2D5A4A]" />
                              ) : (
                                <ArrowUpDown size={11} className="text-neutral-400" />
                              )}
                            </div>
                          </th>
                          <th className="py-3 px-4">Auth Method</th>
                          <th className="py-3 px-4">Device &amp; IP</th>
                          <th className="py-3 px-4">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 text-neutral-800">
                        {activities.map((act) => (
                          <tr key={act.id} className="hover:bg-neutral-50 transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-bold text-neutral-900 text-xs">
                                {act.fullName}
                              </div>
                              <div className="text-[10px] text-neutral-500 font-mono mt-0.5">
                                ID: {act.customerId.substring(0, 16)}...
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <div className="flex items-center gap-1.5 text-neutral-700 font-mono text-[11px]">
                                <Mail size={12} className="text-neutral-400 shrink-0" />
                                <span>{act.email}</span>
                              </div>
                            </td>

                            <td className="py-3 px-4 text-neutral-700 text-xs">
                              {act.phone ? (
                                <div className="flex items-center gap-1.5 font-mono text-[11px] text-neutral-700">
                                  <Phone size={11} className="text-neutral-400 shrink-0" />
                                  <span>{act.phone}</span>
                                </div>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-neutral-800">
                              <div className="font-semibold text-xs text-neutral-900">
                                {formatRelativeTime(act.timestamp)}
                              </div>
                              <div className="text-[10px] text-neutral-500 flex items-center gap-1 mt-0.5">
                                <Calendar size={11} />
                                <span>{formatTimestamp(act.timestamp)}</span>
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-neutral-100 text-neutral-800 border border-neutral-200">
                                <KeyRound size={10} className="text-neutral-500" />
                                <span>{act.authMethod === "recovery_reset" ? "Password Recovery" : act.authMethod === "google" ? "Google OAuth" : "Email / Password"}</span>
                              </span>
                            </td>

                            <td className="py-3 px-4 text-neutral-800">
                              <div className="flex items-center gap-1.5 font-medium text-xs">
                                <Laptop size={12} className="text-neutral-500 shrink-0" />
                                <span>{act.device || "Desktop"}</span>
                              </div>
                              <div className="flex items-center gap-1 text-[10px] text-neutral-500 font-mono mt-0.5">
                                <Globe size={10} />
                                <span>{act.ip || "127.0.0.1"}</span>
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                <span>{act.outcome || "SUCCESS"}</span>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* Activity Pagination Footer */}
              {actTotalPages > 1 && (
                <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
                  <div>
                    Page <span className="font-bold text-neutral-900">{actPage}</span> of <span className="font-bold text-neutral-900">{actTotalPages}</span> ({totalActivities} events)
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={actPage <= 1}
                      onClick={() => setActPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={actPage >= actTotalPages}
                      onClick={() => setActPage((p) => Math.min(actTotalPages, p + 1))}
                      className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: REGISTERED ACCOUNTS DIRECTORY */}
        {activeTab === "directory" && (
          <div className="space-y-4">
            {/* Search Bar */}
            <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-xs">
              <form onSubmit={handleCustSearchSubmit} className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3.5 top-3 text-neutral-400" />
                  <input
                    type="text"
                    value={custSearch}
                    onChange={(e) => setCustSearch(e.target.value)}
                    placeholder="Search by name, email, institution, or phone..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white text-black border border-neutral-300 placeholder:text-neutral-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7AA05A]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 min-h-[40px] sm:min-h-0 bg-[#7AA05A] hover:bg-[#668B49] text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    Search Accounts
                  </button>
                  {activeCustSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustSearch("");
                        setActiveCustSearch("");
                        setCustPage(1);
                      }}
                      className="px-3 py-2 min-h-[40px] sm:min-h-0 border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Customer Directory Table / Mobile Cards */}
            <div className="bg-white text-neutral-900 rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
              {isLoadingCustomers ? (
                <div className="py-20 flex flex-col items-center justify-center text-neutral-500">
                  <Loader2 size={24} className="animate-spin text-[#7AA05A] mb-2" />
                  <p className="text-xs font-semibold">Loading customer accounts...</p>
                </div>
              ) : customers.length === 0 ? (
                <div className="py-16 text-center text-neutral-500">
                  <Users size={32} className="mx-auto text-neutral-300 mb-2" />
                  <p className="text-sm font-bold text-neutral-900">No Customers Found</p>
                  <p className="text-xs text-neutral-500 mt-1">
                    {activeCustSearch ? `No results matched "${activeCustSearch}".` : "No registered customer accounts yet."}
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile & Tablet Cards */}
                  <div className="lg:hidden divide-y divide-neutral-200">
                    {customers.map((customer) => (
                      <div key={customer.id} className="p-4 space-y-2.5 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-neutral-900 text-sm truncate">{customer.fullName}</div>
                            <div className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5 truncate">
                              <Building size={11} className="text-neutral-400 shrink-0" />
                              <span className="truncate">{customer.institution || "Healthcare Professional"}</span>
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                            Permanent
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-neutral-700 truncate">{customer.email}</div>
                        {customer.phone && (
                          <div className="text-[11px] font-mono text-neutral-500">{customer.phone}</div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 pt-1 border-t border-neutral-100">
                          <span>Joined: {formatDate(customer.createdAt)}</span>
                          <span>Last login: {formatRelativeTime(customer.lastSignInAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left text-xs text-neutral-900">
                      <thead>
                        <tr className="bg-neutral-100 border-b border-neutral-200 text-neutral-600 uppercase tracking-wider text-[11px] font-bold font-mono">
                          <th className="py-3 px-4">Customer / Organization</th>
                          <th className="py-3 px-4">Contact</th>
                          <th className="py-3 px-4">Account Status</th>
                          <th className="py-3 px-4">Registered</th>
                          <th className="py-3 px-4">Last Sign In</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 text-neutral-800">
                        {customers.map((customer) => (
                          <tr key={customer.id} className="hover:bg-neutral-50 transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-bold text-neutral-900 text-xs">
                                {customer.fullName}
                              </div>
                              <div className="text-[11px] text-neutral-500 flex items-center gap-1.5 mt-0.5">
                                <Building size={12} className="text-neutral-400 shrink-0" />
                                <span>{customer.institution || "Healthcare Professional"}</span>
                              </div>
                            </td>

                            <td className="py-3 px-4 space-y-1">
                              <div className="flex items-center gap-1.5 text-neutral-700 font-mono text-[11px]">
                                <Mail size={12} className="text-neutral-400 shrink-0" />
                                <span>{customer.email}</span>
                              </div>
                              {customer.phone && (
                                <div className="flex items-center gap-1.5 text-neutral-600 font-mono text-[11px]">
                                  <Phone size={12} className="text-neutral-400 shrink-0" />
                                  <span>{customer.phone}</span>
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                <span>Permanent Account</span>
                              </div>
                              {customer.emailConfirmed && (
                                <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-neutral-600 font-medium">
                                  <ShieldCheck size={11} className="text-emerald-600" />
                                  <span>Email Verified</span>
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4 text-neutral-600">
                              <div className="flex items-center gap-1 text-[11px]">
                                <Calendar size={12} className="text-neutral-400 shrink-0" />
                                <span>{formatDate(customer.createdAt)}</span>
                              </div>
                            </td>

                            <td className="py-3 px-4 text-neutral-600">
                              <div className="flex items-center gap-1 text-[11px]">
                                <Clock size={12} className="text-neutral-400 shrink-0" />
                                <span>{formatRelativeTime(customer.lastSignInAt)}</span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* Directory Pagination Footer */}
              {custTotalPages > 1 && (
                <div className="p-3.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs text-neutral-600">
                  <div>
                    Page <span className="font-bold text-neutral-900">{custPage}</span> of <span className="font-bold text-neutral-900">{custTotalPages}</span> ({totalCustomers} accounts)
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={custPage <= 1}
                      onClick={() => setCustPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={custPage >= custTotalPages}
                      onClick={() => setCustPage((p) => Math.min(custTotalPages, p + 1))}
                      className="px-2.5 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 disabled:opacity-30 disabled:cursor-not-allowed font-medium transition-colors cursor-pointer"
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
    </AdminLayout>
  );
};
