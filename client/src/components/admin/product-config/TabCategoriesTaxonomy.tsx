import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Edit2, Layers, Plus, Trash2, ArrowRightLeft } from "lucide-react";
import { Product } from "../../../types";
import { CategoryWithCounts } from "./configTypes";

interface Props {
  categories: CategoryWithCounts[];
  hierarchy: Record<string, any>;
  products: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

export const TabCategoriesTaxonomy: React.FC<Props> = ({
  categories,
  hierarchy,
  products,
  adminFetch,
  onNotify,
  onRefresh
}) => {
  const [newCatName, setNewCatName] = useState("");
  const [newCatCode, setNewCatCode] = useState("");
  const [newCatDesc, setNewCatDesc] = useState("");
  const [busy, setBusy] = useState(false);

  const [editingCat, setEditingCat] = useState<CategoryWithCounts | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [editCatDesc, setEditCatDesc] = useState("");
  const [editCatStatus, setEditCatStatus] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");

  // Subcategory form
  const [subParentSlug, setSubParentSlug] = useState("");
  const [newSubName, setNewSubName] = useState("");
  const [newSubDesc, setNewSubDesc] = useState("");
  const [editingSub, setEditingSub] = useState<{ parent: string; id: string; name: string; description: string; status: string } | null>(null);

  // Safe Delete + Reassign Modal
  const [deleteTarget, setDeleteTarget] = useState<CategoryWithCounts | null>(null);
  const [reassignTargetSlug, setReassignTargetSlug] = useState("");

  // Quick Product Assignment
  const [assignCatSlug, setAssignCatSlug] = useState("");
  const [assignSubSlug, setAssignSubSlug] = useState("");
  const [assignProductIds, setAssignProductIds] = useState<Set<string>>(new Set());
  const [assignSearch, setAssignSearch] = useState("");

  const orderedCategories = useMemo(
    () =>
      [...categories].sort(
        (a, b) => Number(a.displayOrder ?? 999) - Number(b.displayOrder ?? 999) || a.name.localeCompare(b.name)
      ),
    [categories]
  );

  const productCountByCat = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      const k = String(p.category || "").toLowerCase();
      if (k) map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [products]);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/primary-category", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCatName.trim(), code: newCatCode.trim(), shortDescription: newCatDesc.trim() })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to add category.");
      setNewCatName("");
      setNewCatCode("");
      setNewCatDesc("");
      onNotify("success", `Category "${json.category?.name}" created and synced to MongoDB.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Error creating category.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCategoryEdit = async () => {
    if (!editingCat || !editCatName.trim()) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/catalogue/primary-category/${encodeURIComponent(editingCat.id || editingCat.slug)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editCatName.trim(), shortDescription: editCatDesc.trim(), status: editCatStatus })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update category.");
      setEditingCat(null);
      onNotify("success", `Updated category "${json.category?.name}".`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed updating category.");
    } finally {
      setBusy(false);
    }
  };

  const handleMoveOrder = async (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= orderedCategories.length) return;
    const copy = [...orderedCategories];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/categories/reorder", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: copy.map((c) => c.id || c.slug) })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Reorder failed.");
      onNotify("success", "Category display order saved.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Reorder error.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSafeDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await adminFetch(
        `/api/admin/catalogue/primary-category/${encodeURIComponent(deleteTarget.id || deleteTarget.slug)}/reassign-delete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reassignToCategoryId: reassignTargetSlug,
            confirmed: true
          })
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Safe delete failed.");
      setDeleteTarget(null);
      setReassignTargetSlug("");
      onNotify(
        "success",
        `Deleted "${deleteTarget.name}" (${json.reassignedCount || 0} product(s) safely reassigned).`
      );
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Could not delete category.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subParentSlug || !newSubName.trim()) return;
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/subcategory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentCategory: subParentSlug,
          name: newSubName.trim(),
          description: newSubDesc.trim()
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to add subcategory.");
      setNewSubName("");
      setNewSubDesc("");
      onNotify("success", `Subcategory "${json.subcategory?.name}" added.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed creating subcategory.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSubEdit = async () => {
    if (!editingSub || !editingSub.name.trim()) return;
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/subcategory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentCategory: editingSub.parent,
          subcategoryId: editingSub.id,
          name: editingSub.name.trim(),
          description: editingSub.description,
          status: editingSub.status
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Subcategory update failed.");
      setEditingSub(null);
      onNotify("success", `Updated subcategory "${json.subcategory?.name}".`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Subcategory update error.");
    } finally {
      setBusy(false);
    }
  };

  const handleAssignProducts = async () => {
    if (!assignCatSlug || assignProductIds.size === 0) return;
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/assign-products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: Array.from(assignProductIds),
          categorySlug: assignCatSlug,
          subcategorySlug: assignSubSlug
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Assignment failed.");
      setAssignProductIds(new Set());
      onNotify("success", `Assigned ${json.updatedCount} product(s) to "${json.category?.name}".`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Product assignment failed.");
    } finally {
      setBusy(false);
    }
  };

  const visibleAssignProducts = useMemo(() => {
    const q = assignSearch.trim().toLowerCase();
    return products
      .filter(
        (p) =>
          !q ||
          String(p.title || "").toLowerCase().includes(q) ||
          String(p.sku || "").toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [products, assignSearch]);

  const activeParentSubcategories = useMemo(() => {
    const entry = hierarchy[subParentSlug] || Object.values(hierarchy).find((h: any) => h?.slug === subParentSlug);
    return Array.isArray(entry?.subcategories) ? entry.subcategories : [];
  }, [hierarchy, subParentSlug]);

  const assignTargetSubcategories = useMemo(() => {
    const entry = hierarchy[assignCatSlug] || Object.values(hierarchy).find((h: any) => h?.slug === assignCatSlug);
    return Array.isArray(entry?.subcategories) ? entry.subcategories : [];
  }, [hierarchy, assignCatSlug]);

  return (
    <div className="space-y-6">
      {/* 1. Create Primary Medical Category */}
      <form onSubmit={handleAddCategory} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
          <Layers size={16} className="text-[#2D5A4A]" /> Add Primary Equipment Category
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input
            type="text"
            required
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Category Name (e.g. Diagnostic Equipment)"
            className="sm:col-span-2 px-3 py-2 border border-neutral-300 rounded-lg"
          />
          <input
            type="text"
            maxLength={4}
            value={newCatCode}
            onChange={(e) => setNewCatCode(e.target.value.toUpperCase())}
            placeholder="SKU Code (e.g. DIG)"
            className="px-3 py-2 border border-neutral-300 rounded-lg font-mono uppercase"
          />
          <button
            type="submit"
            disabled={busy || !newCatName.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white font-bold cursor-pointer disabled:opacity-50"
          >
            <Plus size={14} /> Add Category
          </button>
        </div>
        <input
          type="text"
          value={newCatDesc}
          onChange={(e) => setNewCatDesc(e.target.value)}
          placeholder="Short clinical category description (optional)..."
          className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-xs"
        />
      </form>

      {/* 2. Categories Table with Reorder, Edit & Safe Reassign Delete */}
      <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
        <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between">
          <span className="text-xs font-extrabold uppercase tracking-wider text-neutral-700">
            Active &amp; Stored Categories ({orderedCategories.length})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
              <tr>
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">Category / Slug</th>
                <th className="px-4 py-2.5">Subcategories</th>
                <th className="px-4 py-2.5">Products</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {orderedCategories.map((c, idx) => {
                const count =
                  c.totalProducts ??
                  productCountByCat.get(String(c.slug || "").toLowerCase()) ??
                  productCountByCat.get(String(c.id || "").toLowerCase()) ??
                  0;
                const hEntry = hierarchy[c.slug] || hierarchy[c.id] || {};
                const subCount = Array.isArray(hEntry.subcategories) ? hEntry.subcategories.length : 0;
                const isInactive = c.status === "INACTIVE" || c.active === false;
                return (
                  <tr key={c.id || c.slug} className="hover:bg-neutral-50">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0 || busy}
                          onClick={() => handleMoveOrder(idx, -1)}
                          aria-label={`Move ${c.name} up`}
                          className="p-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedCategories.length - 1 || busy}
                          onClick={() => handleMoveOrder(idx, 1)}
                          aria-label={`Move ${c.name} down`}
                          className="p-1 rounded border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowDown size={11} />
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-black">{c.name}</div>
                      <div className="text-[11px] font-mono text-neutral-500">/{c.slug}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">{subCount}</td>
                    <td className="px-4 py-2.5 font-mono font-bold text-[#2D5A4A]">{count}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isInactive
                            ? "bg-neutral-100 text-neutral-600 border-neutral-300"
                            : "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                        }`}
                      >
                        {isInactive ? "INACTIVE" : "ACTIVE"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCat(c);
                          setEditCatName(c.name);
                          setEditCatDesc(c.shortDescription || c.description || "");
                          setEditCatStatus(isInactive ? "INACTIVE" : "ACTIVE");
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white font-bold cursor-pointer"
                      >
                        <Edit2 size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget({ ...c, totalProducts: count });
                          setReassignTargetSlug("");
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 bg-red-50 text-red-700 font-bold cursor-pointer"
                      >
                        <Trash2 size={11} /> Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Subcategories Management */}
      <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <h3 className="text-sm font-extrabold text-black">Subcategory Management</h3>
        <form onSubmit={handleAddSubcategory} className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <select
            value={subParentSlug}
            onChange={(e) => setSubParentSlug(e.target.value)}
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
          >
            <option value="">-- Select Parent Category --</option>
            {orderedCategories.map((c) => (
              <option key={c.id || c.slug} value={c.slug || c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newSubName}
            onChange={(e) => setNewSubName(e.target.value)}
            placeholder="Subcategory Name (e.g. Ceiling Mounted OT Lights)"
            className="px-3 py-2 border border-neutral-300 rounded-lg"
          />
          <input
            type="text"
            value={newSubDesc}
            onChange={(e) => setNewSubDesc(e.target.value)}
            placeholder="Description (optional)"
            className="px-3 py-2 border border-neutral-300 rounded-lg"
          />
          <button
            type="submit"
            disabled={busy || !subParentSlug || !newSubName.trim()}
            className="px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50"
          >
            Add Subcategory
          </button>
        </form>

        {subParentSlug && (
          <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg">
            {activeParentSubcategories.length === 0 ? (
              <p className="p-4 text-xs text-neutral-500">No subcategories defined under this category yet.</p>
            ) : (
              activeParentSubcategories.map((sub: any) => (
                <div key={sub.id || sub.slug} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <strong className="text-black">{sub.name}</strong>
                    <span className="ml-2 font-mono text-[11px] text-neutral-500">/{sub.slug}</span>
                    {sub.description && <p className="text-[11px] text-neutral-600">{sub.description}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingSub({
                        parent: subParentSlug,
                        id: sub.id || sub.slug,
                        name: sub.name,
                        description: sub.description || "",
                        status: sub.status === "INACTIVE" ? "INACTIVE" : "ACTIVE"
                      })
                    }
                    className="px-2.5 py-1 rounded border border-neutral-300 font-bold cursor-pointer"
                  >
                    Edit Subcategory
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* 4. Bulk Product Assignment to Categories & Subcategories */}
      <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <ArrowRightLeft size={15} className="text-[#2D5A4A]" /> Assign Products to Category / Subcategory
          </h3>
          <button
            type="button"
            disabled={busy || !assignCatSlug || assignProductIds.size === 0}
            onClick={handleAssignProducts}
            className="px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            Assign Selected ({assignProductIds.size})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input
            type="text"
            value={assignSearch}
            onChange={(e) => setAssignSearch(e.target.value)}
            placeholder="Filter products by name or SKU..."
            className="px-3 py-2 border border-neutral-300 rounded-lg"
          />
          <select
            value={assignCatSlug}
            onChange={(e) => {
              setAssignCatSlug(e.target.value);
              setAssignSubSlug("");
            }}
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
          >
            <option value="">-- Target Category --</option>
            {orderedCategories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={assignSubSlug}
            onChange={(e) => setAssignSubSlug(e.target.value)}
            className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
          >
            <option value="">-- Target Subcategory (Optional) --</option>
            {assignTargetSubcategories.map((s: any) => (
              <option key={s.slug || s.id} value={s.slug || s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="max-h-52 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100">
          {visibleAssignProducts.map((p) => {
            const checked = assignProductIds.has(p.id);
            return (
              <label key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-neutral-50 cursor-pointer">
                <div className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setAssignProductIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      })
                    }
                    className="accent-[#2D5A4A]"
                  />
                  <span className="font-semibold truncate">{p.title || p.productName}</span>
                </div>
                <span className="font-mono text-[11px] text-neutral-500 shrink-0">
                  {p.sku} · {p.categoryName || p.category}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* Category Edit Modal */}
      {editingCat && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <h4 className="text-sm font-extrabold text-black">Edit Category: {editingCat.name}</h4>
            <div className="space-y-3">
              <div>
                <label className="block font-bold mb-1">Category Name</label>
                <input
                  type="text"
                  value={editCatName}
                  onChange={(e) => setEditCatName(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">Short Description</label>
                <input
                  type="text"
                  value={editCatDesc}
                  onChange={(e) => setEditCatDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">Status</label>
                <select
                  value={editCatStatus}
                  onChange={(e) => setEditCatStatus(e.target.value as any)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingCat(null)} className="px-3.5 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={handleSaveCategoryEdit} className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
                Save Category
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subcategory Edit Modal */}
      {editingSub && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <h4 className="text-sm font-extrabold text-black">Edit Subcategory</h4>
            <div className="space-y-3">
              <input
                type="text"
                value={editingSub.name}
                onChange={(e) => setEditingSub((s) => (s ? { ...s, name: e.target.value } : null))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
              <input
                type="text"
                value={editingSub.description}
                onChange={(e) => setEditingSub((s) => (s ? { ...s, description: e.target.value } : null))}
                placeholder="Description"
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
              <select
                value={editingSub.status}
                onChange={(e) => setEditingSub((s) => (s ? { ...s, status: e.target.value } : null))}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingSub(null)} className="px-3.5 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={handleSaveSubEdit} className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
                Save Subcategory
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Category Delete + Required Reassignment Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <h4 className="text-sm font-extrabold text-red-700">Delete Category: {deleteTarget.name}</h4>
            {(deleteTarget.totalProducts ?? 0) > 0 ? (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-semibold">
                  This category currently holds {deleteTarget.totalProducts} medical product(s). Select another active category to reassign all products before deletion.
                </div>
                <select
                  value={reassignTargetSlug}
                  onChange={(e) => setReassignTargetSlug(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="">-- Choose target category for reassignment --</option>
                  {orderedCategories
                    .filter((c) => c.id !== deleteTarget.id && c.slug !== deleteTarget.slug)
                    .map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <p className="text-neutral-700">
                This category currently has 0 assigned products. Confirm permanent removal from taxonomy?
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-3.5 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || ((deleteTarget.totalProducts ?? 0) > 0 && !reassignTargetSlug)}
                onClick={handleConfirmSafeDelete}
                className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-40"
              >
                Confirm &amp; Delete Category
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
