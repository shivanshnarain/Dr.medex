import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Star,
  ShieldCheck,
  CheckCircle,
  XCircle,
  Trash2,
  Sparkles,
  Loader2,
  RefreshCw,
  ExternalLink,
  Search,
  AlertTriangle,
  X
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Review } from "../types";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

export const AdminReviewsPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const cachedAll = readAdminCache<any>("reviews_ALL");
  const [reviews, setReviews] = useState<Review[]>(() => cachedAll?.reviews || []);
  const [counts, setCounts] = useState(() => cachedAll?.counts || { total: 0, pending: 0, quarantined: 0, approved: 0, rejected: 0 });
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [ratingFilter, setRatingFilter] = useState<string>("ALL");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [inspectedReview, setInspectedReview] = useState<Review | null>(null);
  const [isLoading, setIsLoading] = useState(!cachedAll);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadReviews = useCallback(async (forceRefresh = false) => {
    const cacheKey = `reviews_${filterStatus}`;
    const cached = !forceRefresh ? readAdminCache<any>(cacheKey) : null;
    if (cached) {
      setReviews(cached.reviews || []);
      if (cached.counts) setCounts(cached.counts);
      setIsLoading(false);
    } else if (reviews.length === 0) {
      setIsLoading(true);
    }
    if (forceRefresh) setIsRefreshing(true);

    try {
      const data = await fetchWithAdminCache(
        cacheKey,
        async () => {
          const res = await adminFetch(`/api/admin/reviews?status=${filterStatus}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        },
        { forceRefresh }
      );
      if (data?.success) {
        setReviews(data.reviews || []);
        if (data.counts) setCounts(data.counts);
        if (forceRefresh) {
          setStatusMessage({ type: "success", text: `Refreshed ${(data.reviews || []).length} customer reviews.` });
        }
      }
    } catch (err) {
      console.error("Failed to load reviews for admin:", err);
      setStatusMessage({ type: "error", text: "Failed to load reviews from server." });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [adminFetch, filterStatus, reviews.length]);

  useEffect(() => {
    loadReviews(false);
    return subscribeAdminCacheKey("reviews_ALL", () => {
      if (filterStatus === "ALL") {
        const fresh = readAdminCache<any>("reviews_ALL");
        if (fresh?.success) {
          setReviews(fresh.reviews || []);
          if (fresh.counts) setCounts(fresh.counts);
          setIsLoading(false);
        }
      }
    });
  }, [loadReviews, filterStatus]);

  const filteredReviews = React.useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return reviews.filter((rev) => {
      if (ratingFilter !== "ALL" && Number(rev.rating) !== Number(ratingFilter)) return false;
      if (!q) return true;
      const hay = `${rev.customerName || rev.author || ""} ${rev.facility || ""} ${rev.productId || ""} ${rev.reviewTitle || ""} ${rev.reviewText || rev.comment || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [reviews, ratingFilter, searchTerm]);

  // Update status (Approve / Reject / Quarantine)
  const handleUpdateStatus = async (reviewId: string, newStatus: "APPROVED" | "REJECTED" | "QUARANTINED") => {
    setActionLoadingId(reviewId);
    setStatusMessage(null);
    try {
      const res = await adminFetch(`/api/admin/reviews/${reviewId}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        invalidateAdminCache("reviews_");
        setStatusMessage({
          type: "success",
          text: `Review status updated to ${newStatus}.`
        });
        loadReviews(true);
      } else {
        setStatusMessage({ type: "error", text: data.message || "Failed to update review status." });
      }
    } catch (err) {
      setStatusMessage({ type: "error", text: "Network error updating review status." });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Toggle verified purchase
  const handleToggleVerified = async (reviewId: string, currentVal: boolean) => {
    setActionLoadingId(reviewId);
    setStatusMessage(null);
    try {
      const res = await adminFetch(`/api/admin/reviews/${reviewId}/verified`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verifiedPurchase: !currentVal })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        invalidateAdminCache("reviews_");
        setStatusMessage({
          type: "success",
          text: `Verified purchase set to ${!currentVal ? "True" : "False"}.`
        });
        loadReviews(true);
      } else {
        setStatusMessage({ type: "error", text: data.message || "Failed to toggle verified purchase." });
      }
    } catch (err) {
      setStatusMessage({ type: "error", text: "Network error toggling verified purchase." });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Delete review
  const handleDelete = async (reviewId: string) => {
    if (!window.confirm("Are you sure you want to permanently delete this review?")) return;
    setActionLoadingId(reviewId);
    setStatusMessage(null);
    try {
      const res = await adminFetch(`/api/admin/reviews/${reviewId}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (res.ok && data.success) {
        invalidateAdminCache("reviews_");
        setStatusMessage({ type: "success", text: "Review permanently deleted." });
        loadReviews(true);
      } else {
        setStatusMessage({ type: "error", text: data.message || "Failed to delete review." });
      }
    } catch (err) {
      setStatusMessage({ type: "error", text: "Network error deleting review." });
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <AdminLayout
      title="Clinical Reviews & Feedback"
      subtitle="Moderation portal for healthcare practitioner evaluations."
      actions={
        <button
          type="button"
          onClick={() => loadReviews(true)}
          disabled={isRefreshing}
          className="px-3.5 py-2 bg-white border border-neutral-300 hover:border-[#2D5A4A] text-neutral-800 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
        </button>
      }
    >
      <div className="space-y-6">
        {/* Status Message */}
        {statusMessage && (
          <div
            className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-xs ${
              statusMessage.type === "success"
                ? "bg-emerald-50 text-emerald-900 border border-emerald-300"
                : "bg-red-50 text-red-900 border border-red-300"
            }`}
          >
            <span>{statusMessage.text}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-2xs uppercase font-bold text-neutral-600 hover:text-black cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Stats & Filters Row */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: "All Reviews", statusKey: "ALL", count: counts.total, color: "text-neutral-900" },
            { label: "Pending", statusKey: "PENDING", count: counts.pending, color: "text-[#D97706]" },
            { label: "Quarantined", statusKey: "QUARANTINED", count: counts.quarantined || 0, color: "text-orange-600" },
            { label: "Approved Public", statusKey: "APPROVED", count: counts.approved, color: "text-emerald-700" },
            { label: "Rejected", statusKey: "REJECTED", count: counts.rejected, color: "text-red-700" }
          ].map((item) => (
            <button
              key={item.statusKey}
              type="button"
              onClick={() => setFilterStatus(item.statusKey)}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                filterStatus === item.statusKey
                  ? "bg-white border-black shadow-xs ring-1 ring-black text-neutral-900"
                  : "bg-white border-neutral-300 hover:border-black text-neutral-900"
              }`}
            >
              <div className="text-2xs text-neutral-500 font-bold uppercase tracking-wider">{item.label}</div>
              <div className={`text-2xl font-black mt-1 font-mono ${item.color}`}>{item.count}</div>
            </button>
          ))}
        </div>

        {/* Search & Rating Filter Bar */}
        <div className="bg-white rounded-xl border border-neutral-300 p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search reviews by author, facility, product ID, or keyword..."
              className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
            />
          </div>
          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value)}
            aria-label="Filter reviews by rating"
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white text-xs font-bold"
          >
            <option value="ALL">All Star Ratings</option>
            <option value="5">5 Stars</option>
            <option value="4">4 Stars</option>
            <option value="3">3 Stars</option>
            <option value="2">2 Stars</option>
            <option value="1">1 Star</option>
          </select>
        </div>

        {/* Reviews Table / Card List */}
        <div className="bg-white text-neutral-900 rounded-2xl border border-neutral-300 shadow-xs overflow-hidden">
          <div className="p-5 border-b border-neutral-200 flex items-center justify-between flex-wrap gap-3 bg-neutral-50">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase text-neutral-900 tracking-tight">
                Showing: {filterStatus} Reviews ({filteredReviews.length})
              </h3>
            </div>
            <span className="text-2xs text-neutral-500 font-mono">
              Firebase Cloud Firestore · Duplicate reviews prevented per customer/product
            </span>
          </div>

          {isLoading ? (
            <div className="p-12 text-center text-neutral-500 flex flex-col items-center justify-center gap-2">
              <Loader2 size={24} className="animate-spin text-[#2D5A4A]" />
              <span className="text-xs">Loading reviews...</span>
            </div>
          ) : filteredReviews.length === 0 ? (
            <div className="p-12 text-center text-neutral-600 space-y-1">
              <div className="font-bold text-sm text-neutral-900">No reviews found matching active filters</div>
              <p className="text-xs text-neutral-500">
                Customer evaluations submitted through product detail pages appear here for verification.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200">
              {filteredReviews.map((rev) => {
                const isActionBusy = actionLoadingId === rev.id;
                const authorDisplay = rev.customerName || rev.author || "Practitioner";
                const commentDisplay = rev.reviewText || rev.comment || "";

                return (
                  <div key={rev.id} className="p-6 space-y-3 hover:bg-neutral-50 transition-colors">
                    {/* Top Row: Author, Status Badge, Star Rating, Actions */}
                    <div className="flex items-start justify-between flex-wrap gap-4">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-neutral-900">{authorDisplay}</span>
                          {rev.facility && (
                            <span className="text-xs text-neutral-500">({rev.facility})</span>
                          )}

                          {/* Status Pill */}
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-3xs font-extrabold uppercase tracking-wider ${
                              rev.status === "APPROVED"
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                                : rev.status === "REJECTED"
                                ? "bg-red-50 text-red-800 border border-red-300"
                                : rev.status === "QUARANTINED"
                                ? "bg-orange-50 text-orange-800 border border-orange-300"
                                : "bg-amber-50 text-amber-800 border border-amber-300"
                            }`}
                          >
                            {rev.status}
                          </span>

                          {/* Verified Purchase Toggle */}
                          <button
                            type="button"
                            onClick={() => handleToggleVerified(rev.id, Boolean(rev.verifiedPurchase))}
                            disabled={isActionBusy}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-3xs font-bold cursor-pointer transition-colors ${
                              rev.verifiedPurchase
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                                : "bg-neutral-100 text-neutral-600 border border-neutral-300 hover:border-black"
                            }`}
                            title="Click to toggle Verified Purchase status"
                          >
                            <ShieldCheck size={11} />
                            <span>{rev.verifiedPurchase ? "Verified Purchase: YES" : "Verified: NO"}</span>
                          </button>

                          {/* AI Assisted Tag */}
                          {rev.aiAssisted && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-neutral-100 text-neutral-700 rounded-md text-3xs font-medium border border-neutral-200">
                              <Sparkles size={10} className="text-[#D97706]" />
                              <span>AI Assisted Draft</span>
                            </span>
                          )}
                        </div>

                        {/* Product Title Link */}
                        <div className="text-2xs text-neutral-500 font-mono mt-1 flex items-center gap-1.5">
                          <span>Product ID: {rev.productId}</span>
                          {rev.productSlug && (
                            <Link
                              to={`/product/${rev.productSlug}`}
                              target="_blank"
                              className="text-neutral-900 hover:underline inline-flex items-center gap-0.5 font-medium"
                            >
                              <span>View Product</span>
                              <ExternalLink size={10} />
                            </Link>
                          )}
                        </div>
                      </div>

                      {/* Right Side: Rating & Moderate Actions */}
                      <div className="flex items-center gap-3">
                        <div className="flex text-[#FFD400]">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              size={14}
                              fill={i < rev.rating ? "currentColor" : "none"}
                              className={i < rev.rating ? "text-[#FFD400]" : "text-neutral-300"}
                            />
                          ))}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectedReview(rev)}
                            className="px-2.5 py-1.5 border border-neutral-300 hover:border-[#2D5A4A] rounded-lg text-2xs font-bold cursor-pointer"
                          >
                            View Details
                          </button>
                          {rev.status !== "APPROVED" && (
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(rev.id, "APPROVED")}
                              disabled={isActionBusy}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-2xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
                            >
                              <CheckCircle size={12} />
                              <span>Approve</span>
                            </button>
                          )}

                          {rev.status !== "QUARANTINED" && (
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(rev.id, "QUARANTINED")}
                              disabled={isActionBusy}
                              className="px-2.5 py-1.5 border border-amber-300 text-amber-800 hover:bg-amber-50 rounded-lg text-2xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <AlertTriangle size={12} />
                              <span>Quarantine</span>
                            </button>
                          )}

                          {rev.status !== "REJECTED" && (
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(rev.id, "REJECTED")}
                              disabled={isActionBusy}
                              className="px-3 py-1.5 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg text-2xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
                            >
                              <XCircle size={12} />
                              <span>Reject</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleDelete(rev.id)}
                            disabled={isActionBusy}
                            className="p-1.5 text-neutral-400 hover:text-[#DC2626] rounded-lg transition-colors cursor-pointer"
                            title="Delete review"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Headline */}
                    {rev.reviewTitle && (
                      <h4 className="text-xs font-bold text-neutral-900">{rev.reviewTitle}</h4>
                    )}

                    {/* Feedback Tags */}
                    {Array.isArray(rev.customerFeedbackPoints) && rev.customerFeedbackPoints.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {rev.customerFeedbackPoints.map((pt, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 bg-neutral-100 text-neutral-700 rounded-md text-3xs font-medium border border-neutral-200"
                          >
                            {pt}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Review Feedback Text */}
                    <p className="text-xs text-neutral-800 leading-relaxed italic bg-neutral-50 p-3 rounded-xl border border-neutral-200">
                      &ldquo;{commentDisplay}&rdquo;
                    </p>

                    <div className="text-3xs text-neutral-500 font-mono">
                      Created: {rev.createdAt || rev.date} • Document ID: {rev.id}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {/* Review Details & Moderation Modal */}
      {inspectedReview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-neutral-300 shadow-2xl overflow-hidden text-xs">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <strong className="text-sm text-black">Review Details &amp; Moderation</strong>
              <button type="button" onClick={() => setInspectedReview(null)} className="text-neutral-500 hover:text-black cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="border border-neutral-200 rounded-lg p-2.5">
                  <span className="text-neutral-500 block">Author</span>
                  <strong className="text-black">{inspectedReview.customerName || inspectedReview.author || "Practitioner"}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-2.5">
                  <span className="text-neutral-500 block">Rating / Status</span>
                  <strong className="text-black">{inspectedReview.rating}/5 ★ · {inspectedReview.status}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-2.5 col-span-2">
                  <span className="text-neutral-500 block">Product / Facility</span>
                  <strong className="text-black font-mono">{inspectedReview.productId}</strong>
                  {inspectedReview.facility && <span className="text-neutral-600 ml-2">({inspectedReview.facility})</span>}
                </div>
              </div>
              {inspectedReview.reviewTitle && <div className="font-bold text-black">{inspectedReview.reviewTitle}</div>}
              <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-neutral-800 leading-relaxed">
                {inspectedReview.reviewText || inspectedReview.comment}
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => {
                    handleUpdateStatus(inspectedReview.id, "APPROVED");
                    setInspectedReview(null);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer"
                >
                  Approve Review
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleUpdateStatus(inspectedReview.id, "QUARANTINED");
                    setInspectedReview(null);
                  }}
                  className="px-3.5 py-2 rounded-lg border border-amber-300 text-amber-800 font-bold cursor-pointer"
                >
                  Quarantine
                </button>
                <button
                  type="button"
                  onClick={() => setInspectedReview(null)}
                  className="px-3.5 py-2 rounded-lg border border-neutral-300 font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
