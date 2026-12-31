import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Bell,
  Send,
  Users,
  CheckCircle2,
  AlertCircle,
  Clock,
  RefreshCw,
  Loader2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Inbox,
  Trash2,
  RotateCcw
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface NotificationHistoryItem {
  notificationId: string;
  title: string;
  message: string;
  category: string;
  targetAudience: string;
  url: string;
  sentBy: string;
  deliveryStatus?: string;
  failedTargets?: { endpoint: string; reason: string }[];
  stats: {
    targeted: number;
    sent: number;
    failed: number;
    unsubscribed: number;
  };
  createdAt: string;
}

interface SubscriberRecord {
  id: string;
  endpointHost: string;
  endpoint: string;
  customerEmail?: string | null;
  userId?: string | null;
  preferences?: Record<string, boolean>;
  updatedAt?: string | null;
}

interface SubscribersStats {
  total: number;
  orderSubscribers: number;
  websiteSubscribers: number;
  supportSubscribers: number;
  marketingSubscribers: number;
  customersLinked: number;
}

type NotificationCategory = "order" | "shipping" | "product" | "website" | "account" | "marketing";

export const AdminNotificationsPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const cachedState = readAdminCache<any>("notifications_overview");
  const [stats, setStats] = useState<SubscribersStats>(
    cachedState?.stats || {
      total: 0,
      orderSubscribers: 0,
      websiteSubscribers: 0,
      supportSubscribers: 0,
      marketingSubscribers: 0,
      customersLinked: 0
    }
  );
  const [history, setHistory] = useState<NotificationHistoryItem[]>(cachedState?.history || []);
  const [subscribers, setSubscribers] = useState<SubscriberRecord[]>(cachedState?.subscribers || []);
  const [activeTab, setActiveTab] = useState<"compose" | "history" | "failed" | "subscribers">("compose");

  const [isLoading, setIsLoading] = useState(!cachedState);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  // Compose state
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState<NotificationCategory>("website");
  const [targetAudience, setTargetAudience] = useState<"all" | "customers_with_orders" | "marketing_optin">("all");
  const [destinationUrl, setDestinationUrl] = useState("/");
  const [outcomeMessage, setOutcomeMessage] = useState<{
    type: "success" | "error";
    text: string;
    details?: string;
  } | null>(null);

  const fetchStatsAndHistory = useCallback(
    async (forceRefresh = false) => {
      if (!cachedState) setIsLoading(true);
      if (forceRefresh) setIsRefreshing(true);
      try {
        const data = await fetchWithAdminCache(
          "notifications_overview",
          async () => {
            const [statsRes, histRes, subRes] = await Promise.all([
              adminFetch("/api/admin/notifications/stats"),
              adminFetch("/api/admin/notifications/history"),
              adminFetch("/api/admin/notifications/subscribers?limit=50")
            ]);
            const statsData = statsRes.ok ? await statsRes.json().catch(() => ({})) : {};
            const histData = histRes.ok ? await histRes.json().catch(() => ({})) : {};
            const subData = subRes.ok ? await subRes.json().catch(() => ({})) : {};
            return {
              stats: statsData.stats || stats,
              history: Array.isArray(histData.history) ? histData.history : [],
              subscribers: Array.isArray(subData.subscribers) ? subData.subscribers : []
            };
          },
          { forceRefresh }
        );
        if (data.stats) setStats(data.stats);
        setHistory(data.history || []);
        setSubscribers(data.subscribers || []);
      } catch (err) {
        console.error("[AdminNotifications] Fetch error:", err);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch]
  );

  useEffect(() => {
    fetchStatsAndHistory(false);
    return subscribeAdminCacheKey("notifications_overview", () => {
      const fresh = readAdminCache<any>("notifications_overview");
      if (fresh) {
        if (fresh.stats) setStats(fresh.stats);
        setHistory(fresh.history || []);
        setSubscribers(fresh.subscribers || []);
        setIsLoading(false);
      }
    });
  }, [fetchStatsAndHistory]);

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      setOutcomeMessage({ type: "error", text: "Provide both a notification title and message." });
      return;
    }

    setIsSending(true);
    setOutcomeMessage(null);
    try {
      const res = await adminFetch("/api/admin/notifications/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          message: message.trim(),
          category,
          targetAudience: category === "marketing" ? "marketing_optin" : targetAudience,
          url: destinationUrl.trim() || "/"
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || `Server returned HTTP ${res.status}`);
      }
      const deliveryLabel = data.notification?.deliveryStatus || data.deliveryStatus || "Accepted";
      setOutcomeMessage({
        type: "success",
        text: `Notification Status: ${deliveryLabel}`,
        details: `Targeted: ${data.stats?.targeted || 0} | Sent: ${data.stats?.sent || 0} | Failed: ${data.stats?.failed || 0} | Expired: ${data.stats?.unsubscribed || 0}`
      });
      setTitle("");
      setMessage("");
      invalidateAdminCache("notifications_overview");
      fetchStatsAndHistory(true);
    } catch (err: any) {
      setOutcomeMessage({
        type: "error",
        text: err?.message || "Failed to dispatch notification."
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleRetryFailed = async (notificationId: string) => {
    setRetryingId(notificationId);
    setOutcomeMessage(null);
    try {
      const res = await adminFetch(`/api/admin/notifications/retry/${encodeURIComponent(notificationId)}`, {
        method: "POST"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Retry failed.");
      }
      setOutcomeMessage({
        type: "success",
        text: `Retry completed: ${data.sent || 0} sent, ${data.failed || 0} failed (out of ${data.retried || 0}).`
      });
      invalidateAdminCache("notifications_overview");
      fetchStatsAndHistory(true);
    } catch (err: any) {
      setOutcomeMessage({ type: "error", text: err?.message || "Retry request failed." });
    } finally {
      setRetryingId(null);
    }
  };

  const handleRemoveSubscriber = async (endpoint: string) => {
    try {
      const res = await adminFetch("/api/admin/notifications/subscribers", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint })
      });
      if (res.ok) {
        invalidateAdminCache("notifications_overview");
        fetchStatsAndHistory(true);
      }
    } catch {}
  };

  const failedHistory = useMemo(
    () => history.filter((h) => (h.stats?.failed || 0) > 0 || (h.failedTargets && h.failedTargets.length > 0)),
    [history]
  );

  const getDeliveryBadge = (item: NotificationHistoryItem) => {
    if (item.deliveryStatus) {
      if (item.deliveryStatus.includes("Failed")) return { label: "Failed", cls: "bg-red-50 text-red-700 border-red-300" };
      if (item.deliveryStatus.includes("Partially")) return { label: "Partially Sent", cls: "bg-amber-50 text-amber-900 border-amber-300" };
      if (item.deliveryStatus.includes("Pending")) return { label: "Pending", cls: "bg-neutral-100 text-neutral-700 border-neutral-300" };
      return { label: "Sent / Accepted", cls: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" };
    }
    if ((item.stats?.targeted || 0) === 0) return { label: "Pending", cls: "bg-neutral-100 text-neutral-700 border-neutral-300" };
    if ((item.stats?.failed || 0) > 0 && (item.stats?.sent || 0) === 0) return { label: "Failed", cls: "bg-red-50 text-red-700 border-red-300" };
    if ((item.stats?.failed || 0) > 0) return { label: "Partially Sent", cls: "bg-amber-50 text-amber-900 border-amber-300" };
    return { label: "Sent / Accepted", cls: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" };
  };

  return (
    <AdminLayout
      title="Notifications"
      titleClassName="text-[#2D5A4A]"
      subtitle="Web Push broadcasts, category preferences, delivery status tracking, retries, and subscriber management."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Notifications" }]}
      actions={
        <button
          type="button"
          onClick={() => fetchStatsAndHistory(true)}
          disabled={isRefreshing}
          className="flex items-center gap-2 px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] bg-white text-black text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
          <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
        </button>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {/* Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-neutral-200">
            <div className="flex items-center justify-between text-neutral-500 text-[11px] font-bold uppercase">
              <span>Active Subscribers</span>
              <Bell size={15} className="text-[#2D5A4A]" />
            </div>
            <div className="text-2xl font-black mt-1.5 font-mono">{stats.total}</div>
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200">
            <div className="flex items-center justify-between text-neutral-500 text-[11px] font-bold uppercase">
              <span>Order &amp; Shipping</span>
              <ShoppingBag size={15} className="text-[#7AA05A]" />
            </div>
            <div className="text-2xl font-black mt-1.5 font-mono">{stats.orderSubscribers}</div>
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200">
            <div className="flex items-center justify-between text-neutral-500 text-[11px] font-bold uppercase">
              <span>Marketing Opt-In</span>
              <Sparkles size={15} className="text-amber-600" />
            </div>
            <div className="text-2xl font-black mt-1.5 font-mono">{stats.marketingSubscribers}</div>
          </div>
          <div className="bg-white p-4 rounded-xl border border-neutral-200">
            <div className="flex items-center justify-between text-neutral-500 text-[11px] font-bold uppercase">
              <span>Linked Accounts</span>
              <Users size={15} className="text-neutral-700" />
            </div>
            <div className="text-2xl font-black mt-1.5 font-mono">{stats.customersLinked}</div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="border-b border-neutral-200 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {[
              { key: "compose" as const, label: "Compose Notification" },
              { key: "history" as const, label: `Delivery History (${history.length})` },
              { key: "failed" as const, label: `Failed Deliveries (${failedHistory.length})` },
              { key: "subscribers" as const, label: `Subscribers (${stats.total})` }
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`px-4 py-2.5 text-xs font-bold border-b-2 transition cursor-pointer ${
                  activeTab === t.key ? "border-[#2D5A4A] text-[#2D5A4A]" : "border-transparent text-neutral-600 hover:text-black"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {outcomeMessage && (
          <div
            className={`p-3.5 rounded-xl text-xs font-semibold flex items-start gap-2.5 border ${
              outcomeMessage.type === "success"
                ? "bg-[#F3F8EE] border-[#7AA05A] text-[#2D5A4A]"
                : "bg-red-50 border-red-300 text-red-800"
            }`}
          >
            {outcomeMessage.type === "success" ? <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> : <AlertCircle size={16} className="shrink-0 mt-0.5" />}
            <div>
              <div>{outcomeMessage.text}</div>
              {outcomeMessage.details && <div className="font-mono text-[11px] mt-1">{outcomeMessage.details}</div>}
            </div>
          </div>
        )}

        {/* Compose */}
        {activeTab === "compose" && (
          <form onSubmit={handleSendNotification} className="bg-white rounded-xl border border-neutral-200 p-6 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block font-bold mb-1">Notification Title *</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={140}
                  required
                  placeholder="e.g. New Electrosurgical Unit Available"
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:border-[#2D5A4A]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block font-bold mb-1">Message Body *</label>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={3}
                  maxLength={400}
                  required
                  placeholder="Concise equipment announcement or logistics notice..."
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:border-[#2D5A4A]"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as NotificationCategory)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="order">Order updates</option>
                  <option value="shipping">Shipping updates</option>
                  <option value="product">Product announcements</option>
                  <option value="website">Website announcements</option>
                  <option value="account">Account notifications</option>
                  <option value="marketing">Promotional notifications (Opt-In Required)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Target Audience</label>
                <select
                  value={category === "marketing" ? "marketing_optin" : targetAudience}
                  disabled={category === "marketing"}
                  onChange={(e) => setTargetAudience(e.target.value as any)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white disabled:bg-neutral-100"
                >
                  <option value="all">All Active Category Subscribers</option>
                  <option value="customers_with_orders">Customers with Orders</option>
                  <option value="marketing_optin">Marketing Opt-In Only</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block font-bold mb-1">Destination URL (optional)</label>
                <input
                  type="text"
                  value={destinationUrl}
                  onChange={(e) => setDestinationUrl(e.target.value)}
                  placeholder="/shop-all or /track-order"
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-neutral-200">
              <span className="text-[11px] text-neutral-500 flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-[#2D5A4A]" />
                Respects explicit promotional consent &amp; prevents 10s duplicate broadcasts.
              </span>
              <button
                type="submit"
                disabled={isSending}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>{isSending ? "Sending..." : "Send Broadcast"}</span>
              </button>
            </div>
          </form>
        )}

        {/* History & Failed Deliveries */}
        {(activeTab === "history" || activeTab === "failed") && (
          <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
            {(activeTab === "failed" ? failedHistory : history).length === 0 ? (
              <div className="p-10 text-center text-xs text-neutral-500">
                <Inbox size={26} className="mx-auto mb-2 text-neutral-300" />
                {isLoading ? "Loading notification history..." : activeTab === "failed" ? "No failed deliveries logged." : "No broadcasts sent yet."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="py-3 px-4">Notification</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Delivery Status</th>
                      <th className="py-3 px-4">Stats</th>
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {(activeTab === "failed" ? failedHistory : history).map((item) => {
                      const badge = getDeliveryBadge(item);
                      const hasFailedTargets = Array.isArray(item.failedTargets) && item.failedTargets.length > 0;
                      return (
                        <tr key={item.notificationId} className="hover:bg-neutral-50">
                          <td className="py-3 px-4 max-w-xs">
                            <div className="font-bold text-black">{item.title}</div>
                            <div className="text-[11px] text-neutral-600 line-clamp-1">{item.message}</div>
                          </td>
                          <td className="py-3 px-4 uppercase font-bold text-[10px]">{item.category}</td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px]">
                            {item.stats?.sent || 0} sent / {item.stats?.targeted || 0} targeted
                            {(item.stats?.failed || 0) > 0 && (
                              <span className="text-red-700 ml-1.5">({item.stats.failed} failed)</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-neutral-600 whitespace-nowrap">
                            {new Date(item.createdAt).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {hasFailedTargets ? (
                              <button
                                type="button"
                                onClick={() => handleRetryFailed(item.notificationId)}
                                disabled={retryingId === item.notificationId}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 hover:border-[#2D5A4A] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw size={11} className={retryingId === item.notificationId ? "animate-spin" : ""} />
                                <span>{retryingId === item.notificationId ? "Retrying..." : "Retry Failed"}</span>
                              </button>
                            ) : (
                              <span className="text-neutral-400 text-[11px]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Subscribers */}
        {activeTab === "subscribers" && (
          <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
            {subscribers.length === 0 ? (
              <div className="p-10 text-center text-xs text-neutral-500">
                No active push subscribers registered.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="py-3 px-4">Endpoint Host</th>
                      <th className="py-3 px-4">Customer / Email</th>
                      <th className="py-3 px-4">Consent Preferences</th>
                      <th className="py-3 px-4">Updated</th>
                      <th className="py-3 px-4 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {subscribers.map((sub) => (
                      <tr key={sub.id} className="hover:bg-neutral-50">
                        <td className="py-3 px-4 font-mono text-[11px] text-black">{sub.endpointHost}</td>
                        <td className="py-3 px-4 text-neutral-700">{sub.customerEmail || sub.userId || "Guest browser"}</td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1 text-[10px]">
                            {sub.preferences?.orderUpdates !== false && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F3F8EE] text-[#2D5A4A]">Orders</span>
                            )}
                            {sub.preferences?.websiteAnnouncements !== false && (
                              <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700">Announcements</span>
                            )}
                            {sub.preferences?.marketing === true && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">Marketing Opt-In</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-neutral-600 whitespace-nowrap">
                          {sub.updatedAt ? new Date(sub.updatedAt).toLocaleDateString() : "—"}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveSubscriber(sub.endpoint)}
                            className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                            title="Remove subscription"
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
