import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, History, Save, Search, X } from "lucide-react";
import { CategoryWithCounts, InventoryRecord } from "./configTypes";

interface Props {
  categories: CategoryWithCounts[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
}

const STATUS_BADGE: Record<string, string> = {
  IN_STOCK: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]",
  LOW_STOCK: "bg-amber-50 text-amber-900 border-amber-300",
  OUT_OF_STOCK: "bg-red-50 text-red-700 border-red-300",
  MADE_TO_ORDER: "bg-blue-50 text-blue-800 border-blue-300",
  DISCONTINUED: "bg-neutral-100 text-neutral-600 border-neutral-300"
};

export const TabInventoryAvailability: React.FC<Props> = ({ categories, adminFetch, onNotify }) => {
  const [items, setItems] = useState<InventoryRecord[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [edits, setEdits] = useState<Record<string, { stockQuantity: number; reorderThreshold: number; stockStatus: string; warehouseLocation: string }>>({});
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState("Cycle count stock reconciliation");
  const [movementsOpen, setMovementsOpen] = useState(false);
  const [movements, setMovements] = useState<any[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        category: catFilter,
        stockStatus: statusFilter,
        page: String(page),
        limit: "25"
      });
      const res = await adminFetch(`/api/admin/product-config/inventory?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setItems(json.items || []);
        setSummary(json.summary || null);
        setTotalPages(json.totalPages || 1);
      }
    } finally {
      setLoading(false);
    }
  }, [adminFetch, search, catFilter, statusFilter, page]);

  useEffect(() => {
    const t = setTimeout(() => fetchInventory(), 120);
    return () => clearTimeout(t);
  }, [fetchInventory]);

  const handleSaveRow = async (row: InventoryRecord) => {
    const patch = edits[row.productId];
    if (!patch) return;
    setSavingId(row.productId);
    try {
      const res = await adminFetch(`/api/admin/product-config/inventory/${encodeURIComponent(row.productId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...patch, reason: "Single product stock update" })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Update failed.");
      setEdits((prev) => {
        const next = { ...prev };
        delete next[row.productId];
        return next;
      });
      onNotify("success", `Updated stock for ${row.sku}: ${json.inventory?.stockQuantity} units (${json.inventory?.stockStatus}).`);
      await fetchInventory();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed updating inventory.");
    } finally {
      setSavingId(null);
    }
  };

  const handleBulkSubmit = async () => {
    const rows = Object.entries(edits).map(([productId, val]) => ({ productId, ...val }));
    if (rows.length === 0) return;
    setSavingId("BULK");
    try {
      const res = await adminFetch("/api/admin/product-config/inventory/bulk", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: rows, reason: bulkReason, confirmed: true })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Bulk update failed.");
      setEdits({});
      setConfirmBulkOpen(false);
      onNotify("success", `Bulk updated ${json.updatedCount} product inventory record(s).`);
      await fetchInventory();
    } catch (err: any) {
      onNotify("error", err?.message || "Bulk stock update failed.");
    } finally {
      setSavingId(null);
    }
  };

  const loadMovements = async () => {
    setMovementsOpen(true);
    const res = await adminFetch("/api/admin/product-config/inventory/movements?limit=60");
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) setMovements(json.movements || []);
  };

  const pendingEditsCount = Object.keys(edits).length;

  return (
    <div className="space-y-5">
      {/* Stock Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-neutral-200 bg-white">
            <span className="text-[10px] uppercase text-neutral-500 block">Total Units</span>
            <strong className="text-lg font-mono text-black">{summary.totalAvailableUnits}</strong>
          </div>
          <div className="p-3 rounded-xl border border-neutral-200 bg-[#F3F8EE]/60">
            <span className="text-[10px] uppercase text-[#2D5A4A] block">In Stock</span>
            <strong className="text-lg font-mono text-[#2D5A4A]">{summary.inStock}</strong>
          </div>
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/70">
            <span className="text-[10px] uppercase text-amber-800 block">Low Stock Alerts</span>
            <strong className="text-lg font-mono text-amber-900">{summary.lowStock}</strong>
          </div>
          <div className="p-3 rounded-xl border border-red-200 bg-red-50/70">
            <span className="text-[10px] uppercase text-red-700 block">Out of Stock Alerts</span>
            <strong className="text-lg font-mono text-red-800">{summary.outOfStock}</strong>
          </div>
          <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/70">
            <span className="text-[10px] uppercase text-blue-800 block">Made to Order</span>
            <strong className="text-lg font-mono text-blue-900">{summary.madeToOrder}</strong>
          </div>
          <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50">
            <span className="text-[10px] uppercase text-neutral-600 block">Discontinued</span>
            <strong className="text-lg font-mono text-neutral-700">{summary.discontinued}</strong>
          </div>
        </div>
      )}

      {/* Search & Controls */}
      <div className="p-4 border border-neutral-200 rounded-xl bg-white flex flex-col lg:flex-row gap-3 justify-between">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1 text-xs">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search inventory by name, SKU, or model..."
              className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg"
            />
          </div>
          <select
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
          >
            <option value="ALL">All Stock Statuses</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="LOW_STOCK">Low Stock</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
            <option value="MADE_TO_ORDER">Made to Order</option>
            <option value="DISCONTINUED">Discontinued</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={loadMovements}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white font-bold cursor-pointer"
          >
            <History size={13} /> Movement History
          </button>
          {pendingEditsCount > 0 && (
            <button
              type="button"
              onClick={() => setConfirmBulkOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer"
            >
              <Save size={13} /> Apply Bulk Update ({pendingEditsCount})
            </button>
          )}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
              <tr>
                <th className="px-3.5 py-2.5">Product / SKU / Model</th>
                <th className="px-3.5 py-2.5">Category / Variant</th>
                <th className="px-3.5 py-2.5">Stock Qty</th>
                <th className="px-3.5 py-2.5">Res / Sold / Avail</th>
                <th className="px-3.5 py-2.5">Reorder At</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5">Warehouse</th>
                <th className="px-3.5 py-2.5 text-right">Save</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-neutral-500">
                    Loading centralized inventory...
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const e = edits[row.productId] || {
                    stockQuantity: row.stockQuantity,
                    reorderThreshold: row.reorderThreshold,
                    stockStatus: row.stockStatus,
                    warehouseLocation: row.warehouseLocation
                  };
                  const dirty = Boolean(edits[row.productId]);
                  return (
                    <tr key={row.productId} className={dirty ? "bg-[#F3F8EE]/40" : "hover:bg-neutral-50"}>
                      <td className="px-3.5 py-2.5 max-w-[240px]">
                        <div className="font-bold text-black truncate">{row.title}</div>
                        <div className="text-[11px] font-mono text-neutral-500">
                          {row.sku} · {row.modelNumber}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div>{row.categoryName}</div>
                        <div className="text-[11px] text-neutral-500">{row.variant}</div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <input
                          type="number"
                          min={0}
                          value={e.stockQuantity}
                          onChange={(ev) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.productId]: { ...e, stockQuantity: Math.max(0, Number(ev.target.value) || 0) }
                            }))
                          }
                          className="w-20 px-2 py-1 border border-neutral-300 rounded font-mono bg-white"
                        />
                      </td>
                      <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                        {row.reservedStock} / {row.soldQuantity} / <strong className="text-[#2D5A4A]">{Math.max(0, e.stockQuantity - row.reservedStock)}</strong>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <input
                          type="number"
                          min={0}
                          value={e.reorderThreshold}
                          onChange={(ev) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.productId]: { ...e, reorderThreshold: Math.max(0, Number(ev.target.value) || 0) }
                            }))
                          }
                          className="w-16 px-2 py-1 border border-neutral-300 rounded font-mono bg-white"
                        />
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          value={e.stockStatus}
                          onChange={(ev) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.productId]: { ...e, stockStatus: ev.target.value }
                            }))
                          }
                          className={`px-2 py-1 rounded-full text-[10px] font-bold border ${STATUS_BADGE[e.stockStatus] || STATUS_BADGE.IN_STOCK}`}
                        >
                          <option value="IN_STOCK">IN STOCK</option>
                          <option value="LOW_STOCK">LOW STOCK</option>
                          <option value="OUT_OF_STOCK">OUT OF STOCK</option>
                          <option value="MADE_TO_ORDER">MADE TO ORDER</option>
                          <option value="DISCONTINUED">DISCONTINUED</option>
                        </select>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <input
                          type="text"
                          value={e.warehouseLocation}
                          onChange={(ev) =>
                            setEdits((prev) => ({
                              ...prev,
                              [row.productId]: { ...e, warehouseLocation: ev.target.value }
                            }))
                          }
                          className="w-32 px-2 py-1 border border-neutral-300 rounded bg-white text-[11px]"
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={!dirty || savingId === row.productId}
                          onClick={() => handleSaveRow(row)}
                          className="px-2.5 py-1 rounded bg-[#2D5A4A] text-white font-bold disabled:opacity-30 cursor-pointer"
                        >
                          {savingId === row.productId ? "..." : "Save"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="p-3 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between text-xs">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="space-x-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer">
              Prev
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="px-3 py-1 rounded border border-neutral-300 bg-white font-bold disabled:opacity-40 cursor-pointer">
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Bulk Stock Update Confirmation Modal */}
      {confirmBulkOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <h4 className="text-sm font-extrabold flex items-center gap-2 text-black">
              <AlertTriangle size={16} className="text-amber-600" /> Confirm Bulk Stock Update ({pendingEditsCount} items)
            </h4>
            <input
              type="text"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Audit reason (e.g. Q4 physical audit)"
              className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmBulkOpen(false)} className="px-3.5 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" disabled={savingId === "BULK"} onClick={handleBulkSubmit} className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
                {savingId === "BULK" ? "Saving..." : "Confirm Bulk Update"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stock Movement Ledger Drawer */}
      {movementsOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[82vh] flex flex-col p-5 space-y-3 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
              <h4 className="text-sm font-extrabold text-black">Inventory Movement &amp; Adjustment Audit Log</h4>
              <button type="button" onClick={() => setMovementsOpen(false)} className="p-1 rounded hover:bg-neutral-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="overflow-y-auto flex-1 divide-y divide-neutral-200">
              {movements.length === 0 ? (
                <p className="py-8 text-center text-neutral-500">No inventory movements recorded yet.</p>
              ) : (
                movements.map((m, idx) => (
                  <div key={m.id || idx} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-black">{m.productTitle || m.productId} ({m.sku || "—"})</div>
                      <div className="text-[11px] text-neutral-600">{m.type} · {m.reason} · by {m.actor}</div>
                    </div>
                    <div className="text-right font-mono">
                      <span className={`font-bold ${Number(m.delta) >= 0 ? "text-[#2D5A4A]" : "text-red-700"}`}>
                        {Number(m.delta) >= 0 ? `+${m.delta}` : m.delta}
                      </span>
                      <div className="text-[10px] text-neutral-500">{new Date(m.createdAt).toLocaleString()}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
