import React, { useMemo, useState } from "react";
import { Edit2, Plus, Search, Trash2 } from "lucide-react";
import { Product } from "../../../types";
import { ProductModelRecord, ProductSelectorBox } from "./configTypes";

interface Props {
  models: ProductModelRecord[];
  products: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

const EMPTY_FORM = {
  id: "",
  productId: "",
  brand: "DR.MEDEX",
  modelName: "",
  modelNumber: "",
  internalSku: "",
  variantName: "",
  variantCode: "",
  mountingType: "",
  configurationType: "",
  status: "ACTIVE" as "ACTIVE" | "INACTIVE"
};

export const TabModelsVariants: React.FC<Props> = ({ models, products, adminFetch, onNotify, onRefresh }) => {
  const [form, setForm] = useState({ ...EMPTY_FORM, productId: products[0]?.id || "" });
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const visibleModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter(
      (m) =>
        !q ||
        m.modelName?.toLowerCase().includes(q) ||
        m.modelNumber?.toLowerCase().includes(q) ||
        m.internalSku?.toLowerCase().includes(q) ||
        m.variantName?.toLowerCase().includes(q) ||
        m.productTitle?.toLowerCase().includes(q)
    );
  }, [models, search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const endpoint = form.id
        ? `/api/admin/product-config/models/${encodeURIComponent(form.id)}`
        : "/api/admin/product-config/models";
      const res = await adminFetch(endpoint, {
        method: form.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed saving model.");
      onNotify("success", `Saved medical equipment model "${json.model?.modelName || json.model?.variantName}" (${json.model?.internalSku}).`);
      setForm({ ...EMPTY_FORM, productId: form.productId });
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Model save failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (m: ProductModelRecord) => {
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/models/${encodeURIComponent(m.id)}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed deleting model.");
      onNotify("success", `Removed model "${m.modelName || m.internalSku}".`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Delete error.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-black">
              {form.id ? "Edit Medical Equipment Model / Variant" : "Add Optional Equipment Model / Variant"}
            </h3>
            <p className="text-xs text-neutral-600">
              Supports multi-model surgical lines (Single/Double Dome, Ceiling/Mobile/Wall Mounted, Capacity tiers) with unique SKU validation. Products without variants remain clean without forced fields.
            </p>
          </div>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm({ ...EMPTY_FORM, productId: form.productId })}
              className="px-3 py-1 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <ProductSelectorBox
          products={products}
          selectedProductId={form.productId}
          onSelect={(pid) => setForm((f) => ({ ...f, productId: pid }))}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-bold mb-1">Manufacturer / Brand</label>
            <input type="text" value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Product Model Name *</label>
            <input type="text" value={form.modelName} onChange={(e) => setForm((f) => ({ ...f, modelName: e.target.value }))} placeholder="e.g. ALO-600 Double Dome" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Model Number</label>
            <input type="text" value={form.modelNumber} onChange={(e) => setForm((f) => ({ ...f, modelNumber: e.target.value }))} placeholder="e.g. ALO-600-DD" className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-bold mb-1">Unique Internal SKU *</label>
            <input type="text" required value={form.internalSku} onChange={(e) => setForm((f) => ({ ...f, internalSku: e.target.value.toUpperCase() }))} placeholder="e.g. DRM-OTL-600D" className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono uppercase" />
          </div>
          <div>
            <label className="block font-bold mb-1">Variant Name</label>
            <input type="text" value={form.variantName} onChange={(e) => setForm((f) => ({ ...f, variantName: e.target.value }))} placeholder="e.g. Double Dome 160k Lux" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Variant Code</label>
            <input type="text" value={form.variantCode} onChange={(e) => setForm((f) => ({ ...f, variantCode: e.target.value.toUpperCase() }))} placeholder="e.g. DD-160K" className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono uppercase" />
          </div>
          <div>
            <label className="block font-bold mb-1">Mounting Type (Optional)</label>
            <select value={form.mountingType} onChange={(e) => setForm((f) => ({ ...f, mountingType: e.target.value }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="">Not Applicable</option>
              <option value="Ceiling Mounted">Ceiling Mounted</option>
              <option value="Mobile / Portable">Mobile / Portable</option>
              <option value="Wall Mounted">Wall Mounted</option>
              <option value="Benchtop / Table">Benchtop / Table</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Configuration Type &amp; Status</label>
            <div className="flex gap-2">
              <input type="text" value={form.configurationType} onChange={(e) => setForm((f) => ({ ...f, configurationType: e.target.value }))} placeholder="e.g. Monopolar + Bipolar" className="flex-1 min-w-0 px-3 py-2 border border-neutral-300 rounded-lg" />
              <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as any }))} className="px-2 py-2 border border-neutral-300 rounded-lg bg-white font-bold">
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={busy || !form.productId || !form.internalSku} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50">
            <Plus size={14} /> {form.id ? "Update Model" : "Save Model / Variant"}
          </button>
        </div>
      </form>

      {/* Models List */}
      <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
        <div className="p-3.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold uppercase text-neutral-700">Configured Models &amp; Variants ({visibleModels.length})</span>
          <div className="relative text-xs w-full sm:w-64">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search models or SKUs..." className="w-full pl-8 pr-3 py-1.5 border border-neutral-300 rounded-lg bg-white" />
          </div>
        </div>
        {visibleModels.length === 0 ? (
          <p className="p-8 text-center text-xs text-neutral-500">No optional multi-variant models configured yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                <tr>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Brand / Model</th>
                  <th className="px-4 py-2.5">Internal SKU / Model #</th>
                  <th className="px-4 py-2.5">Mounting / Config</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {visibleModels.map((m) => (
                  <tr key={m.id} className="hover:bg-neutral-50">
                    <td className="px-4 py-2.5 font-semibold max-w-[200px] truncate">{m.productTitle || m.productId}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-bold">{m.modelName || m.variantName}</div>
                      <div className="text-[11px] text-neutral-500">{m.brand}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <div className="font-bold text-[#2D5A4A]">{m.internalSku}</div>
                      <div className="text-[11px] text-neutral-500">{m.modelNumber || "—"}</div>
                    </td>
                    <td className="px-4 py-2.5 text-neutral-600">{[m.mountingType, m.configurationType].filter(Boolean).join(" · ") || "Standard"}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${m.status === "ACTIVE" ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-neutral-100 text-neutral-600 border-neutral-300"}`}>
                        {m.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button type="button" onClick={() => setForm({ ...EMPTY_FORM, ...m })} className="px-2 py-1 rounded border border-neutral-300 font-bold cursor-pointer">
                        <Edit2 size={11} />
                      </button>
                      <button type="button" onClick={() => handleDelete(m)} className="px-2 py-1 rounded border border-red-300 bg-red-50 text-red-700 font-bold cursor-pointer">
                        <Trash2 size={11} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
