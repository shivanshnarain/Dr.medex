import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Layers,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Power,
  Edit2,
  Trash2,
  Plus,
  X,
  Search,
  FolderTree,
  Stethoscope,
  ArrowRight
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { Category } from "../types";
import { clearCategoriesCache, clearProductsCache } from "../services/productService";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface CategoryWithCounts extends Category {
  totalProducts?: number;
  publishedProducts?: number;
}

interface SubcategoryRecord {
  id: string;
  name: string;
  parentCategoryId: string;
  parentCategoryName: string;
  equipmentTypesCount: number;
  equipmentTypes: any[];
}

interface EquipmentTypeRecord {
  id: string;
  name: string;
  defaultCode?: string;
  parentSubcategoryId: string;
  parentSubcategoryName: string;
  parentCategoryId: string;
  parentCategoryName: string;
}

export const AdminCategoriesPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get("tab");
  const initialTab = tabParam === "subcategories" || tabParam === "equipment-types" ? tabParam : "primary";
  const [activeTab, setActiveTab] = useState<"primary" | "subcategories" | "equipment-types">(initialTab);

  const [filterQuery, setFilterQuery] = useState(searchParams.get("search") || "");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [sortBy, setSortBy] = useState<"name_asc" | "name_desc" | "products_desc" | "subs_desc">("name_asc");

  const cachedCats = useMemo(() => readAdminCache<CategoryWithCounts[]>("categories_admin_stats") || [], []);
  const cachedHier = useMemo(() => readAdminCache<Record<string, any>>("catalogue_hierarchy") || {}, []);

  const [categories, setCategories] = useState<CategoryWithCounts[]>(cachedCats);
  const [hierarchy, setHierarchy] = useState<Record<string, any>>(cachedHier);
  const [isLoading, setIsLoading] = useState(cachedCats.length === 0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error" | "warning"; text: string } | null>(null);

  // Add Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addType, setAddType] = useState<"primary" | "subcategory" | "equipment">("primary");
  const [addName, setAddName] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [addParentCategory, setAddParentCategory] = useState("");
  const [addParentSubcategory, setAddParentSubcategory] = useState("");
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Edit Modal State
  const [editingItem, setEditingItem] = useState<{
    type: "primary" | "subcategory" | "equipment";
    id: string;
    name: string;
    description?: string;
    code?: string;
    parentCategory?: string;
    parentSubcategory?: string;
  } | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCode, setEditCode] = useState("");
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Delete Confirmation Modal State
  const [deletingItem, setDeletingItem] = useState<{
    type: "primary" | "subcategory" | "equipment";
    id: string;
    name: string;
    parentCategory?: string;
    parentSubcategory?: string;
  } | null>(null);
  const [isSubmittingDelete, setIsSubmittingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteInspection, setDeleteInspection] = useState<any>(null);
  const [isLoadingInspection, setIsLoadingInspection] = useState(false);

  const fetchData = useCallback(
    async (forceRefresh = false) => {
      if (categories.length === 0) setIsLoading(true);
      if (forceRefresh) setIsRefreshing(true);
      try {
        const [hierData, catData] = await Promise.all([
          fetchWithAdminCache(
            "catalogue_hierarchy",
            async () => {
              const res = await adminFetch("/api/admin/catalogue/hierarchy");
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const json = await res.json();
              return json.success && json.hierarchy ? json.hierarchy : {};
            },
            { forceRefresh }
          ),
          fetchWithAdminCache(
            "categories_admin_stats",
            async () => {
              const res = await adminFetch("/api/admin/categories");
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const json = await res.json();
              return json.success && Array.isArray(json.categories) ? json.categories : [];
            },
            { forceRefresh }
          )
        ]);
        setHierarchy(hierData || {});
        setCategories(catData || []);
        if (forceRefresh) {
          setBanner({ type: "success", text: `Refreshed ${(catData || []).length} categories from database.` });
        }
      } catch (err: any) {
        setBanner({ type: "error", text: err?.message || "Failed to load category taxonomy." });
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch, categories.length]
  );

  useEffect(() => {
    fetchData(false);
    const unsubCat = subscribeAdminCacheKey("categories_admin_stats", () => {
      const fresh = readAdminCache<CategoryWithCounts[]>("categories_admin_stats");
      if (Array.isArray(fresh)) {
        setCategories(fresh);
        setIsLoading(false);
      }
    });
    const unsubHier = subscribeAdminCacheKey("catalogue_hierarchy", () => {
      const freshH = readAdminCache<Record<string, any>>("catalogue_hierarchy");
      if (freshH) setHierarchy(freshH);
    });
    return () => {
      unsubCat();
      unsubHier();
    };
  }, [fetchData]);

  const invalidateAllTaxonomyCaches = () => {
    clearCategoriesCache();
    clearProductsCache();
    invalidateAdminCache("categories");
    invalidateAdminCache("catalogue_hierarchy");
    invalidateAdminCache("products_all");
    invalidateAdminCache("dashboard_overview");
    window.dispatchEvent(new CustomEvent("drmedex_catalogue_updated"));
  };

  const handleTabChange = (tab: "primary" | "subcategories" | "equipment-types") => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      prev.set("tab", tab);
      return prev;
    });
  };

  const flatSubcategories: SubcategoryRecord[] = useMemo(() => {
    const list: SubcategoryRecord[] = [];
    for (const [catKey, cat] of Object.entries(hierarchy)) {
      const catName = cat.name || catKey;
      const catId = cat.id || catKey;
      if (Array.isArray(cat.subcategories)) {
        for (const sub of cat.subcategories) {
          list.push({
            id: sub.id,
            name: sub.name,
            parentCategoryId: catId,
            parentCategoryName: catName,
            equipmentTypesCount: Array.isArray(sub.equipmentTypes) ? sub.equipmentTypes.length : 0,
            equipmentTypes: sub.equipmentTypes || []
          });
        }
      }
    }
    return list;
  }, [hierarchy]);

  const flatEquipmentTypes: EquipmentTypeRecord[] = useMemo(() => {
    const list: EquipmentTypeRecord[] = [];
    for (const [catKey, cat] of Object.entries(hierarchy)) {
      const catName = cat.name || catKey;
      const catId = cat.id || catKey;
      if (Array.isArray(cat.subcategories)) {
        for (const sub of cat.subcategories) {
          if (Array.isArray(sub.equipmentTypes)) {
            for (const eq of sub.equipmentTypes) {
              list.push({
                id: eq.id || eq.name,
                name: eq.name,
                defaultCode: eq.defaultCode || eq.code,
                parentSubcategoryId: sub.id,
                parentSubcategoryName: sub.name,
                parentCategoryId: catId,
                parentCategoryName: catName
              });
            }
          }
        }
      }
    }
    return list;
  }, [hierarchy]);

  const q = filterQuery.trim().toLowerCase();

  const filteredPrimaryCategories = useMemo(() => {
    let list = categories.filter((c) => {
      const isAct = c.status === "ACTIVE" || c.active === true;
      if (statusFilter === "ACTIVE" && !isAct) return false;
      if (statusFilter === "INACTIVE" && isAct) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.shortDescription && c.shortDescription.toLowerCase().includes(q))
      );
    });
    list = [...list].sort((a, b) => {
      if (sortBy === "name_desc") return b.name.localeCompare(a.name);
      if (sortBy === "products_desc") return (b.totalProducts || 0) - (a.totalProducts || 0);
      if (sortBy === "subs_desc") {
        const subA = (hierarchy[a.id]?.subcategories?.length ?? a.subcategories?.length) || 0;
        const subB = (hierarchy[b.id]?.subcategories?.length ?? b.subcategories?.length) || 0;
        return subB - subA;
      }
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [categories, statusFilter, sortBy, q, hierarchy]);

  const filteredSubcategories = useMemo(() => {
    const list = flatSubcategories.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.parentCategoryName.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) =>
      sortBy === "name_desc" ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)
    );
  }, [flatSubcategories, q, sortBy]);

  const filteredEquipmentTypes = useMemo(() => {
    const list = flatEquipmentTypes.filter(
      (e) =>
        !q ||
        e.name.toLowerCase().includes(q) ||
        (e.defaultCode && e.defaultCode.toLowerCase().includes(q)) ||
        e.parentSubcategoryName.toLowerCase().includes(q) ||
        e.parentCategoryName.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) =>
      sortBy === "name_desc" ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)
    );
  }, [flatEquipmentTypes, q, sortBy]);

  const handleToggleStatus = async (cat: CategoryWithCounts) => {
    const isCurrentlyActive = cat.status === "ACTIVE" || cat.active === true;
    const newStatus = isCurrentlyActive ? "INACTIVE" : "ACTIVE";
    const newActive = !isCurrentlyActive;

    setTogglingId(cat.id);
    setBanner(null);
    try {
      const res = await adminFetch(`/api/admin/categories/${cat.id}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, active: newActive })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setCategories((prev) =>
            prev.map((c) => (c.id === cat.id ? { ...c, status: newStatus, active: newActive } : c))
          );
          invalidateAllTaxonomyCaches();
          setBanner({ type: "success", text: `Category "${cat.name}" status updated to ${newStatus}.` });
        }
      } else {
        setBanner({ type: "error", text: "Failed to update category status." });
      }
    } catch {
      setBanner({ type: "error", text: "Network error updating category status." });
    } finally {
      setTogglingId(null);
    }
  };

  const handleOpenAdd = (type: "primary" | "subcategory" | "equipment", defaultParent?: string, defaultSub?: string) => {
    setAddType(type);
    setAddName("");
    setAddCode("");
    setAddDescription("");
    setAddParentCategory(defaultParent || categories[0]?.id || "");
    setAddParentSubcategory(defaultSub || "");
    setAddError(null);
    setIsAddModalOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const clean = addName.trim();
    if (clean.length < 2) {
      setAddError("Name must be at least 2 characters.");
      return;
    }

    if (
      addType === "primary" &&
      categories.some((c) => c.name.trim().toLowerCase() === clean.toLowerCase())
    ) {
      setAddError(`Category "${clean}" already exists.`);
      return;
    }

    setIsSubmittingAdd(true);
    try {
      let endpoint = "";
      let body: any = {};

      if (addType === "primary") {
        endpoint = "/api/admin/catalogue/primary-category";
        body = {
          name: clean,
          code: addCode.trim() || undefined,
          shortDescription: addDescription.trim() || undefined
        };
      } else if (addType === "subcategory") {
        if (!addParentCategory) {
          setAddError("Select a parent primary category.");
          setIsSubmittingAdd(false);
          return;
        }
        endpoint = "/api/admin/catalogue/subcategory";
        body = { parentCategory: addParentCategory, name: clean };
      } else {
        if (!addParentCategory || !addParentSubcategory) {
          setAddError("Select both parent category and subcategory.");
          setIsSubmittingAdd(false);
          return;
        }
        endpoint = "/api/admin/catalogue/equipment-type";
        body = { parentCategory: addParentCategory, subcategory: addParentSubcategory, name: clean };
      }

      const res = await adminFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setIsAddModalOpen(false);
        invalidateAllTaxonomyCaches();
        setBanner({ type: "success", text: data.message || `"${clean}" created successfully.` });
        await fetchData(true);
      } else {
        setAddError(data.message || "Failed to create category record.");
      }
    } catch (err: any) {
      setAddError(err?.message || "Network error creating record.");
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  const handleOpenEdit = (item: {
    type: "primary" | "subcategory" | "equipment";
    id: string;
    name: string;
    description?: string;
    code?: string;
    parentCategory?: string;
    parentSubcategory?: string;
  }) => {
    setEditingItem(item);
    setEditName(item.name);
    setEditDescription(item.description || "");
    setEditCode(item.code || "");
    setEditError(null);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setEditError(null);
    const clean = editName.trim();
    if (clean.length < 2) {
      setEditError("Name must be at least 2 characters.");
      return;
    }

    if (
      editingItem.type === "primary" &&
      categories.some((c) => c.id !== editingItem.id && c.name.trim().toLowerCase() === clean.toLowerCase())
    ) {
      setEditError(`Another category named "${clean}" already exists.`);
      return;
    }

    setIsSubmittingEdit(true);
    try {
      let endpoint = "";
      let body: any = {};

      if (editingItem.type === "primary") {
        endpoint = `/api/admin/catalogue/primary-category/${editingItem.id}`;
        body = {
          name: clean,
          shortDescription: editDescription.trim(),
          code: editCode.trim() || undefined
        };
      } else if (editingItem.type === "subcategory") {
        endpoint = `/api/admin/catalogue/subcategory/${editingItem.parentCategory}/${editingItem.id}`;
        body = { name: clean };
      } else {
        endpoint = `/api/admin/catalogue/equipment-type/${editingItem.parentCategory}/${editingItem.parentSubcategory}/${editingItem.id}`;
        body = { name: clean, code: editCode.trim() || undefined };
      }

      const res = await adminFetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setEditingItem(null);
        invalidateAllTaxonomyCaches();
        setBanner({ type: "success", text: data.message || "Updated successfully." });
        await fetchData(true);
      } else {
        setEditError(data.message || "Failed to update record.");
      }
    } catch (err: any) {
      setEditError(err?.message || "Network error updating record.");
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  const handleOpenDelete = async (item: {
    type: "primary" | "subcategory" | "equipment";
    id: string;
    name: string;
    parentCategory?: string;
    parentSubcategory?: string;
  }) => {
    setDeletingItem(item);
    setDeleteError(null);
    setDeleteInspection(null);
    setIsLoadingInspection(true);
    try {
      const params = new URLSearchParams();
      if (item.parentCategory) params.set("parentCategory", item.parentCategory);
      if (item.parentSubcategory) params.set("parentSubcategory", item.parentSubcategory);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await adminFetch(`/api/admin/catalogue/dependencies/${item.type}/${encodeURIComponent(item.id)}${qs}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) setDeleteInspection(data.inspection);
    } finally {
      setIsLoadingInspection(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem) return;
    setDeleteError(null);
    setIsSubmittingDelete(true);
    try {
      const res = await adminFetch("/api/admin/catalogue/delete-cascade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: deletingItem.type,
          id: deletingItem.id,
          name: deletingItem.name,
          parentCategory: deletingItem.parentCategory,
          parentSubcategory: deletingItem.parentSubcategory,
          cascadeProducts: false,
          confirmed: true
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const deletedName = deletingItem.name;
        setDeletingItem(null);
        invalidateAllTaxonomyCaches();
        setBanner({
          type: "success",
          text: data.message || `"${deletedName}" deleted safely. Assigned products remain intact in the catalogue.`
        });
        await fetchData(true);
      } else {
        setDeleteError(data.message || `Deletion failed (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      setDeleteError(err?.message || "Network error during deletion.");
    } finally {
      setIsSubmittingDelete(false);
    }
  };

  const availableSubcategoriesForSelectedCat = useMemo(() => {
    if (!addParentCategory) return [];
    const cat = hierarchy[addParentCategory] || Object.values(hierarchy).find((c: any) => c.id === addParentCategory);
    return Array.isArray(cat?.subcategories) ? cat.subcategories : [];
  }, [hierarchy, addParentCategory]);

  return (
    <AdminLayout
      title="Categories & Taxonomy"
      titleClassName="text-[#2D5A4A]"
      subtitle="Manage primary categories, subcategories, equipment types, storefront visibility, and product assignments."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "Products", href: "/admin/products" }, { label: "Categories" }]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fetchData(true)}
            disabled={isRefreshing}
            className="px-3.5 py-2 border border-neutral-300 hover:border-[#2D5A4A] bg-white text-black rounded-lg text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              handleOpenAdd(
                activeTab === "equipment-types" ? "equipment" : activeTab === "subcategories" ? "subcategory" : "primary"
              )
            }
            className="px-4 py-2 bg-[#2D5A4A] hover:bg-[#23473A] text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span>
              {activeTab === "equipment-types"
                ? "Add Equipment Type"
                : activeTab === "subcategories"
                ? "Add Subcategory"
                : "Add Category"}
            </span>
          </button>
        </div>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {banner && (
          <div
            className={`p-3.5 rounded-lg border text-xs font-semibold flex items-center justify-between ${
              banner.type === "error"
                ? "bg-red-50 text-red-800 border-red-300"
                : "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="cursor-pointer" aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="border-b border-neutral-200 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {[
              { key: "primary" as const, label: `Primary Categories (${categories.length})`, icon: Layers },
              { key: "subcategories" as const, label: `Subcategories (${flatSubcategories.length})`, icon: FolderTree },
              { key: "equipment-types" as const, label: `Equipment Types (${flatEquipmentTypes.length})`, icon: Stethoscope }
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => handleTabChange(t.key)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition cursor-pointer ${
                    active ? "border-[#2D5A4A] text-[#2D5A4A]" : "border-transparent text-neutral-600 hover:text-black"
                  }`}
                >
                  <Icon size={14} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search, Filter & Sort Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border border-neutral-200 rounded-xl p-3.5 bg-white">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={`Search ${activeTab === "primary" ? "categories" : activeTab === "subcategories" ? "subcategories" : "equipment types"}...`}
              className="w-full pl-9 pr-8 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-black cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {activeTab === "primary" && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                aria-label="Filter categories by status"
                className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active on Storefront</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            )}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label="Sort categories"
              className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
            >
              <option value="name_asc">Name (A–Z)</option>
              <option value="name_desc">Name (Z–A)</option>
              {activeTab === "primary" && <option value="products_desc">Most Products</option>}
              {activeTab === "primary" && <option value="subs_desc">Most Subcategories</option>}
            </select>
          </div>
        </div>

        {/* Tables */}
        <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
          {activeTab === "primary" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">SKU Code</th>
                    <th className="py-3 px-4 text-center">Products</th>
                    <th className="py-3 px-4 text-center">Subcategories</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {isLoading ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-neutral-500">
                        Loading categories...
                      </td>
                    </tr>
                  ) : filteredPrimaryCategories.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-neutral-500">
                        No categories match your current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredPrimaryCategories.map((cat) => {
                      const isActive = cat.status === "ACTIVE" || cat.active === true;
                      const isToggling = togglingId === cat.id;
                      const hierItem = hierarchy[cat.id] || hierarchy[cat.slug] || {};
                      const code = hierItem.code || "MED";
                      const subCount = hierItem.subcategories?.length ?? cat.subcategories?.length ?? 0;

                      return (
                        <tr key={cat.id} className="hover:bg-neutral-50">
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-black">{cat.name}</div>
                            <div className="text-[11px] font-mono text-neutral-500">/{cat.slug || cat.id}</div>
                          </td>
                          <td className="py-3.5 px-4 font-mono font-bold text-[#2D5A4A]">{code}</td>
                          <td className="py-3.5 px-4 text-center">
                            <Link
                              to={`/admin/products?category=${encodeURIComponent(cat.slug || cat.id)}`}
                              className="inline-flex items-center gap-1 font-mono font-bold text-[#2D5A4A] hover:underline"
                              title="View products assigned to this category"
                            >
                              <span>{cat.totalProducts ?? 0}</span>
                              <span className="text-neutral-500 font-normal">({cat.publishedProducts ?? 0} live)</span>
                              <ArrowRight size={11} />
                            </Link>
                          </td>
                          <td className="py-3.5 px-4 text-center font-mono font-bold">
                            <button
                              type="button"
                              onClick={() => {
                                handleTabChange("subcategories");
                                setFilterQuery(cat.name);
                              }}
                              className="hover:text-[#2D5A4A] hover:underline cursor-pointer"
                            >
                              {subCount}
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                isActive
                                  ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                                  : "bg-neutral-100 text-neutral-600 border-neutral-300"
                              }`}
                            >
                              {isActive ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOpenAdd("subcategory", cat.id)}
                                className="px-2.5 py-1 rounded border border-neutral-300 text-[11px] font-bold hover:border-[#2D5A4A] cursor-pointer"
                              >
                                + Subcategory
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(cat)}
                                disabled={isToggling}
                                title={isActive ? "Deactivate category" : "Activate category"}
                                className="p-1.5 rounded border border-neutral-300 hover:border-[#2D5A4A] cursor-pointer"
                              >
                                <Power size={13} className={isToggling ? "animate-spin" : isActive ? "text-[#2D5A4A]" : "text-neutral-500"} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenEdit({
                                    type: "primary",
                                    id: cat.id,
                                    name: cat.name,
                                    description: cat.shortDescription,
                                    code
                                  })
                                }
                                title="Edit category"
                                className="p-1.5 rounded border border-neutral-300 hover:border-[#2D5A4A] cursor-pointer"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenDelete({
                                    type: "primary",
                                    id: cat.id,
                                    name: cat.name
                                  })
                                }
                                title="Delete category safely"
                                className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "subcategories" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">Subcategory</th>
                    <th className="py-3 px-4">Parent Category</th>
                    <th className="py-3 px-4">Slug</th>
                    <th className="py-3 px-4 text-center">Equipment Types</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredSubcategories.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-neutral-500">
                        No subcategories found.
                      </td>
                    </tr>
                  ) : (
                    filteredSubcategories.map((sub) => (
                      <tr key={`${sub.parentCategoryId}-${sub.id}`} className="hover:bg-neutral-50">
                        <td className="py-3.5 px-4 font-bold text-black">{sub.name}</td>
                        <td className="py-3.5 px-4 text-neutral-700">{sub.parentCategoryName}</td>
                        <td className="py-3.5 px-4 font-mono text-neutral-500">{sub.id}</td>
                        <td className="py-3.5 px-4 text-center font-mono font-bold">
                          <button
                            type="button"
                            onClick={() => {
                              handleTabChange("equipment-types");
                              setFilterQuery(sub.name);
                            }}
                            className="hover:text-[#2D5A4A] hover:underline cursor-pointer"
                          >
                            {sub.equipmentTypesCount}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenAdd("equipment", sub.parentCategoryId, sub.id)}
                              className="p-1.5 rounded border border-neutral-300 hover:border-[#2D5A4A] cursor-pointer"
                              title="Add equipment type"
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenEdit({
                                  type: "subcategory",
                                  id: sub.id,
                                  name: sub.name,
                                  parentCategory: sub.parentCategoryId
                                })
                              }
                              className="p-1.5 rounded border border-neutral-300 hover:border-[#2D5A4A] cursor-pointer"
                              title="Edit subcategory"
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenDelete({
                                  type: "subcategory",
                                  id: sub.id,
                                  name: sub.name,
                                  parentCategory: sub.parentCategoryId
                                })
                              }
                              className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                              title="Delete subcategory"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "equipment-types" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-3 px-4">Equipment Type</th>
                    <th className="py-3 px-4">SKU Prefix</th>
                    <th className="py-3 px-4">Subcategory</th>
                    <th className="py-3 px-4">Primary Category</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredEquipmentTypes.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-neutral-500">
                        No equipment types found.
                      </td>
                    </tr>
                  ) : (
                    filteredEquipmentTypes.map((eq) => (
                      <tr key={`${eq.parentCategoryId}-${eq.parentSubcategoryId}-${eq.id}`} className="hover:bg-neutral-50">
                        <td className="py-3.5 px-4 font-bold text-black">{eq.name}</td>
                        <td className="py-3.5 px-4 font-mono font-bold text-[#2D5A4A]">{eq.defaultCode || "EQP"}</td>
                        <td className="py-3.5 px-4 text-neutral-800">{eq.parentSubcategoryName}</td>
                        <td className="py-3.5 px-4 text-neutral-600">{eq.parentCategoryName}</td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenEdit({
                                  type: "equipment",
                                  id: eq.id,
                                  name: eq.name,
                                  code: eq.defaultCode,
                                  parentCategory: eq.parentCategoryId,
                                  parentSubcategory: eq.parentSubcategoryId
                                })
                              }
                              className="p-1.5 rounded border border-neutral-300 hover:border-[#2D5A4A] cursor-pointer"
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenDelete({
                                  type: "equipment",
                                  id: eq.id,
                                  name: eq.name,
                                  parentCategory: eq.parentCategoryId,
                                  parentSubcategory: eq.parentSubcategoryId
                                })
                              }
                              className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Add Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl max-w-lg w-full border border-neutral-300 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <h3 className="font-bold text-sm text-black">
                {addType === "primary" ? "Add Category" : addType === "subcategory" ? "Add Subcategory" : "Add Equipment Type"}
              </h3>
              <button type="button" onClick={() => setIsAddModalOpen(false)} className="text-neutral-500 hover:text-black cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddSubmit} className="p-6 space-y-4 text-xs">
              {addError && (
                <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-red-800 font-semibold">{addError}</div>
              )}
              {(addType === "subcategory" || addType === "equipment") && (
                <div>
                  <label className="block font-bold mb-1">Parent Category *</label>
                  <select
                    value={addParentCategory}
                    onChange={(e) => {
                      setAddParentCategory(e.target.value);
                      setAddParentSubcategory("");
                    }}
                    required
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  >
                    <option value="" disabled>Select Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {addType === "equipment" && (
                <div>
                  <label className="block font-bold mb-1">Parent Subcategory *</label>
                  <select
                    value={addParentSubcategory}
                    onChange={(e) => setAddParentSubcategory(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                  >
                    <option value="" disabled>Select Subcategory</option>
                    {availableSubcategoriesForSelectedCat.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block font-bold mb-1">Name *</label>
                <input
                  type="text"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
              {addType === "primary" && (
                <>
                  <div>
                    <label className="block font-bold mb-1">SKU Prefix Code (optional)</label>
                    <input
                      type="text"
                      value={addCode}
                      onChange={(e) => setAddCode(e.target.value.toUpperCase())}
                      maxLength={4}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Description (optional)</label>
                    <textarea
                      value={addDescription}
                      onChange={(e) => setAddDescription(e.target.value)}
                      rows={2}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    />
                  </div>
                </>
              )}
              <div className="pt-3 border-t border-neutral-200 flex justify-end gap-2">
                <button type="button" onClick={() => setIsAddModalOpen(false)} className="px-4 py-2 border border-neutral-300 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmittingAdd} className="px-4 py-2 bg-[#2D5A4A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                  {isSubmittingAdd ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl max-w-lg w-full border border-neutral-300 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <h3 className="font-bold text-sm text-black">Edit {editingItem.name}</h3>
              <button type="button" onClick={() => setEditingItem(null)} className="text-neutral-500 hover:text-black cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="p-6 space-y-4 text-xs">
              {editError && (
                <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-red-800 font-semibold">{editError}</div>
              )}
              <div>
                <label className="block font-bold mb-1">Name *</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </div>
              {editingItem.type === "primary" && (
                <>
                  <div>
                    <label className="block font-bold mb-1">SKU Prefix Code</label>
                    <input
                      type="text"
                      value={editCode}
                      onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                      maxLength={4}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Short Description</label>
                    <textarea
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      rows={3}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                    />
                  </div>
                </>
              )}
              {editingItem.type === "equipment" && (
                <div>
                  <label className="block font-bold mb-1">Default SKU Prefix</label>
                  <input
                    type="text"
                    value={editCode}
                    onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                    maxLength={4}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono"
                  />
                </div>
              )}
              <div className="pt-3 border-t border-neutral-200 flex justify-end gap-2">
                <button type="button" onClick={() => setEditingItem(null)} className="px-4 py-2 border border-neutral-300 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmittingEdit} className="px-4 py-2 bg-[#2D5A4A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                  {isSubmittingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Dependency-Aware Delete Modal */}
      {deletingItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl max-w-lg w-full border border-neutral-300 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <h3 className="font-bold text-sm text-black">Delete {deletingItem.name}?</h3>
              <button type="button" onClick={() => setDeletingItem(null)} className="text-neutral-500 hover:text-black cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="p-4 bg-neutral-50 border border-neutral-200 rounded-xl space-y-2">
                <div className="font-bold text-black">Assigned Product Protection Check</div>
                {isLoadingInspection ? (
                  <p className="text-neutral-600">Scanning affected products and child categories...</p>
                ) : deleteInspection ? (
                  <p className="text-neutral-800 leading-relaxed">
                    Assigned products affected: <strong>{deleteInspection.productCount}</strong>. Subcategories affected:{" "}
                    <strong>{deleteInspection.subcategoryCount || 0}</strong>. Confirming will safely remove only this category node while preserving all existing product records and images.
                  </p>
                ) : (
                  <p className="text-neutral-600">Ready to safely delete category node while preserving products.</p>
                )}
              </div>
              {deleteError && (
                <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-red-800 font-semibold">{deleteError}</div>
              )}
              <div className="pt-2 border-t border-neutral-200 flex justify-end gap-2">
                <button type="button" onClick={() => setDeletingItem(null)} className="px-4 py-2 border border-neutral-300 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmittingDelete || isLoadingInspection}
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 bg-[#C62828] hover:bg-[#B71C1C] text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingDelete ? "Deleting..." : "Confirm Safe Delete"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
