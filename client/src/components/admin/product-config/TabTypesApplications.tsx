import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, Save, Search } from "lucide-react";
import { Product } from "../../../types";
import { ClinicalApplicationItem, ProductSelectorBox, ProductTypeItem } from "./configTypes";

interface Props {
  productTypes: ProductTypeItem[];
  applications: ClinicalApplicationItem[];
  products: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

export const TabTypesApplications: React.FC<Props> = ({
  productTypes,
  applications,
  products,
  adminFetch,
  onNotify,
  onRefresh
}) => {
  const [types, setTypes] = useState<ProductTypeItem[]>(productTypes);
  const [apps, setApps] = useState<ClinicalApplicationItem[]>(applications);
  const [newTypeName, setNewTypeName] = useState("");
  const [newAppName, setNewAppName] = useState("");
  const [appSearch, setAppSearch] = useState("");
  const [savingList, setSavingList] = useState(false);

  // Per-product assignment
  const [selectedProdId, setSelectedProdId] = useState<string>(() => products[0]?.id || "");
  const [assignedType, setAssignedType] = useState<string>("");
  const [assignedApps, setAssignedApps] = useState<Set<string>>(new Set());
  const [savingProd, setSavingProd] = useState(false);

  useEffect(() => {
    setTypes(productTypes);
  }, [productTypes]);

  useEffect(() => {
    setApps(applications);
  }, [applications]);

  useEffect(() => {
    const p = products.find((x) => x.id === selectedProdId);
    if (p) {
      setAssignedType(String(p.productType || ""));
      setAssignedApps(new Set(Array.isArray(p.applications) ? p.applications : []));
    }
  }, [selectedProdId, products]);

  const persistCentralLists = async (nextTypes: ProductTypeItem[], nextApps: ClinicalApplicationItem[], msg: string) => {
    setSavingList(true);
    try {
      const res = await adminFetch("/api/admin/product-config/attributes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productTypes: nextTypes, applications: nextApps })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed saving attributes.");
      setTypes(json.productTypes || nextTypes);
      setApps(json.applications || nextApps);
      onNotify("success", msg);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Save failed.");
    } finally {
      setSavingList(false);
    }
  };

  const handleAddType = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTypeName.trim();
    if (!clean) return;
    if (types.some((t) => t.name.toLowerCase() === clean.toLowerCase())) {
      onNotify("error", `Product Type "${clean}" already exists.`);
      return;
    }
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const next = [...types, { id: slug, name: clean, slug, active: true, displayOrder: types.length + 1 }];
    setNewTypeName("");
    await persistCentralLists(next, apps, `Product Type "${clean}" added.`);
  };

  const handleMoveType = async (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= types.length) return;
    const copy = [...types];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    const reordered = copy.map((t, i) => ({ ...t, displayOrder: i + 1 }));
    await persistCentralLists(reordered, apps, "Product Type order updated.");
  };

  const handleAddApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newAppName.trim();
    if (!clean) return;
    if (apps.some((a) => a.name.toLowerCase() === clean.toLowerCase())) {
      onNotify("error", `Application "${clean}" already exists.`);
      return;
    }
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const next = [...apps, { id: slug, name: clean, slug, active: true }];
    setNewAppName("");
    await persistCentralLists(types, next, `Clinical Application "${clean}" added.`);
  };

  const handleSaveProductAssignment = async () => {
    if (!selectedProdId) return;
    setSavingProd(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(selectedProdId)}/attributes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productType: assignedType, applications: Array.from(assignedApps) })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Assignment failed.");
      onNotify("success", "Product Type & Clinical Applications assigned cleanly to product.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Assignment failed.");
    } finally {
      setSavingProd(false);
    }
  };

  const visibleApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return apps.filter((a) => !q || a.name.toLowerCase().includes(q));
  }, [apps, appSearch]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Product Types Manager */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
          <h3 className="text-sm font-extrabold text-black">Medical Product Types</h3>
          <form onSubmit={handleAddType} className="flex gap-2 text-xs">
            <input
              type="text"
              value={newTypeName}
              onChange={(e) => setNewTypeName(e.target.value)}
              placeholder="e.g. Surgical Equipment"
              className="flex-1 px-3 py-2 border border-neutral-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={savingList || !newTypeName.trim()}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              <Plus size={13} /> Add
            </button>
          </form>

          <div className="max-h-72 overflow-y-auto divide-y divide-neutral-200 border border-neutral-200 rounded-lg text-xs">
            {types.map((t, idx) => (
              <div key={t.id} className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button type="button" disabled={idx === 0 || savingList} onClick={() => handleMoveType(idx, -1)} className="p-1 border border-neutral-200 rounded cursor-pointer disabled:opacity-40">
                    <ArrowUp size={11} />
                  </button>
                  <button type="button" disabled={idx === types.length - 1 || savingList} onClick={() => handleMoveType(idx, 1)} className="p-1 border border-neutral-200 rounded cursor-pointer disabled:opacity-40">
                    <ArrowDown size={11} />
                  </button>
                  <span className={`font-semibold ${t.active ? "text-black" : "line-through text-neutral-400"}`}>{t.name}</span>
                </div>
                <button
                  type="button"
                  disabled={savingList}
                  onClick={() => {
                    const next = types.map((x) => (x.id === t.id ? { ...x, active: !x.active } : x));
                    persistCentralLists(next, apps, `Product Type "${t.name}" ${!t.active ? "activated" : "deactivated"}.`);
                  }}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                    t.active ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-neutral-100 text-neutral-600 border-neutral-300"
                  }`}
                >
                  {t.active ? "Active" : "Inactive"}
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Clinical Applications Manager */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
          <h3 className="text-sm font-extrabold text-black">Clinical Applications ({apps.length})</h3>
          <form onSubmit={handleAddApp} className="flex gap-2 text-xs">
            <input
              type="text"
              value={newAppName}
              onChange={(e) => setNewAppName(e.target.value)}
              placeholder="e.g. Neurosurgery, Orthopaedics"
              className="flex-1 px-3 py-2 border border-neutral-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={savingList || !newAppName.trim()}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              <Plus size={13} /> Add
            </button>
          </form>

          <div className="relative text-xs">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={appSearch}
              onChange={(e) => setAppSearch(e.target.value)}
              placeholder="Search clinical applications..."
              className="w-full pl-8 pr-3 py-1.5 border border-neutral-300 rounded-lg"
            />
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-neutral-200 border border-neutral-200 rounded-lg text-xs">
            {visibleApps.map((a) => (
              <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-2">
                <span className={`font-medium ${a.active ? "text-black" : "line-through text-neutral-400"}`}>{a.name}</span>
                <button
                  type="button"
                  disabled={savingList}
                  onClick={() => {
                    const next = apps.map((x) => (x.id === a.id ? { ...x, active: !x.active } : x));
                    persistCentralLists(types, next, `Application "${a.name}" updated.`);
                  }}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                    a.active ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-neutral-100 text-neutral-600 border-neutral-300"
                  }`}
                >
                  {a.active ? "Active" : "Inactive"}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Assign Multi-Application & Product Type directly to Equipment */}
      <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-black">Assign Type &amp; Multiple Applications to Product</h3>
          <button
            type="button"
            disabled={savingProd || !selectedProdId}
            onClick={handleSaveProductAssignment}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Save size={13} /> Save Assignment
          </button>
        </div>

        <ProductSelectorBox products={products} selectedProductId={selectedProdId} onSelect={setSelectedProdId} />

        {selectedProdId && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2">
            <div>
              <label className="block font-bold mb-1">Product Type</label>
              <select
                value={assignedType}
                onChange={(e) => setAssignedType(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
              >
                <option value="">-- Select Type --</option>
                {types.filter((t) => t.active).map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block font-bold mb-1">
                Assigned Clinical Applications ({assignedApps.size} selected)
              </label>
              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto border border-neutral-200 rounded-lg p-3 bg-neutral-50/50">
                {apps.filter((a) => a.active).map((a) => {
                  const active = assignedApps.has(a.name);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setAssignedApps((prev) => {
                          const next = new Set(prev);
                          if (next.has(a.name)) next.delete(a.name);
                          else next.add(a.name);
                          return next;
                        })
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                        active ? "bg-[#2D5A4A] text-white border-[#2D5A4A]" : "bg-white text-neutral-700 border-neutral-300 hover:border-[#2D5A4A]"
                      }`}
                    >
                      {active && <Check size={11} />}
                      <span>{a.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
