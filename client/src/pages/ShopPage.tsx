import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useSearchParams, useParams, useNavigate } from "react-router-dom";
import { Search, AlertCircle, RefreshCw, X } from "lucide-react";
import { Product, Category } from "../types";
import { ProductCard } from "../components/ProductCard";
import { QuickViewModal } from "../components/QuickViewModal";
import { B2BQuoteModal } from "../components/B2BQuoteModal";
import { useCurrency } from "../context/CurrencyContext";
import {
  getProducts,
  getProductsByCategory,
  getCategories,
  getCachedProductsSync,
  getCachedCategoryProductsSync,
  fallbackCategories
} from "../services/productService";

const CATEGORY_SLUG_ALIASES: Record<string, string> = {
  "cryosurgical-equipment": "cryo-surgical",
  "general-medical-equipment": "medical-equipment",
  "obstetrics-gynaecology": "obstetrics-and-gynaecology",
  "ot-surgical-lights": "ot-lights"
};

function findCategoryBySlugOrAlias(categories: Category[], rawSlug: string): Category | undefined {
  if (!rawSlug) return undefined;
  const clean = rawSlug.toLowerCase().trim();
  const mapped = CATEGORY_SLUG_ALIASES[clean] || clean;
  return categories.find(
    (c) =>
      c.slug.toLowerCase() === clean ||
      c.id.toLowerCase() === clean ||
      c.slug.toLowerCase() === mapped ||
      c.id.toLowerCase() === mapped
  );
}

export const ShopPage: React.FC = () => {
  const { categorySlug } = useParams<{ categorySlug?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { currentCurrency, currentCountry, formatPrice } = useCurrency();

  // Active filters from URL or local state
  const rawCategory = categorySlug || searchParams.get("category") || "";
  const selectedCategory = rawCategory;
  const selectedSubcategory = searchParams.get("subcategory") || "";
  const searchQuery = searchParams.get("search") || "";

  const [categories, setCategories] = useState<Category[]>(() => fallbackCategories);
  const [products, setProducts] = useState<Product[]>(
    () => (rawCategory ? getCachedCategoryProductsSync(CATEGORY_SLUG_ALIASES[rawCategory.toLowerCase()] || rawCategory) : getCachedProductsSync()) || []
  );
  const [isLoading, setIsLoading] = useState(() => {
    const initial = rawCategory
      ? getCachedCategoryProductsSync(CATEGORY_SLUG_ALIASES[rawCategory.toLowerCase()] || rawCategory)
      : getCachedProductsSync();
    return !initial || initial.length === 0;
  });
  const [apiError, setApiError] = useState<string | null>(null);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  // Modals
  const [quickViewProduct, setQuickViewProduct] = useState<Product | null>(null);
  const [quoteProduct, setQuoteProduct] = useState<Product | null>(null);
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);

  const [selectedRating, setSelectedRating] = useState<number | null>(null);
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [sortBy, setSortBy] = useState("featured");
  const [maxPriceINR, setMaxPriceINR] = useState<number>(700000);

  const handleOpenQuote = (prod: Product) => {
    setQuoteProduct(prod);
    setIsQuoteModalOpen(true);
  };

  // Load lightweight products & categories with stale-request cancellation
  const loadData = useCallback(async (forceRefresh = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestSeqRef.current;

    const matchedCat = findCategoryBySlugOrAlias(categories, selectedCategory);
    const categoryKey = matchedCat ? (matchedCat.id || matchedCat.slug) : "";
    const cached = !forceRefresh
      ? (categoryKey ? getCachedCategoryProductsSync(categoryKey) : getCachedProductsSync())
      : null;

    if (cached && cached.length > 0) {
      setProducts(cached);
      setIsLoading(false);
    } else if (products.length === 0 || (selectedCategory && !cached)) {
      setIsLoading(true);
    }
    setApiError(null);

    try {
      const catPromise = getCategories(forceRefresh);
      const prodPromise = categoryKey
        ? getProductsByCategory(categoryKey, { signal: controller.signal, forceRefresh })
        : getProducts(forceRefresh, { signal: controller.signal }).then((r) => r.products);

      const [loadedProducts, catRes] = await Promise.all([prodPromise, catPromise]);
      if (controller.signal.aborted || reqId !== requestSeqRef.current) return;

      if (Array.isArray(loadedProducts) && loadedProducts.length > 0) {
        setProducts(loadedProducts);
      } else if (categoryKey && Array.isArray(loadedProducts) && loadedProducts.length === 0) {
        // Fallback to full summary catalogue if category endpoint returned empty
        const fullRes = await getProducts(forceRefresh, { signal: controller.signal });
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        if (fullRes?.products?.length) {
          setProducts(fullRes.products);
        }
      }

      if (catRes && Array.isArray(catRes.categories) && catRes.categories.length > 0) {
        setCategories(catRes.categories);
      }

      if ((!loadedProducts || loadedProducts.length === 0) && products.length === 0) {
        setApiError("No product catalog records are currently available.");
      }
    } catch (e: any) {
      if (e?.name === "AbortError" || controller.signal.aborted || reqId !== requestSeqRef.current) {
        return;
      }
      console.error("Error loading shop data:", e);
      if (products.length === 0) {
        setApiError("Unable to establish connection with medical catalog service.");
      }
    } finally {
      if (!controller.signal.aborted && reqId === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [selectedCategory]);

  useEffect(() => {
    loadData(false);
    const handleUpdate = () => {
      loadData(true);
    };
    window.addEventListener("drmedex_catalogue_updated", handleUpdate);
    return () => {
      abortControllerRef.current?.abort();
      window.removeEventListener("drmedex_catalogue_updated", handleUpdate);
    };
  }, [loadData]);

  // Reconcile stale subcategory filter when switching category
  useEffect(() => {
    if (selectedCategory && selectedSubcategory && categories.length > 0) {
      const activeCat = categories.find(
        (c) => c.slug === selectedCategory || c.id === selectedCategory
      );
      if (activeCat) {
        const subcategoryBelongs = activeCat.subcategories.some(
          (s) => s.slug === selectedSubcategory || s.id === selectedSubcategory
        );
        if (!subcategoryBelongs) {
          const params = new URLSearchParams(searchParams);
          params.delete("subcategory");
          setSearchParams(params, { replace: true });
        }
      }
    }
  }, [selectedCategory, selectedSubcategory, categories, searchParams, setSearchParams]);

  // Filter and sort products
  const filteredProducts = useMemo(() => {
    let list = [...products];

    // Published visibility rule: products remain available per active/inactive status
    list = list.filter((p) => (p.status || "ACTIVE") === "ACTIVE" && p.status !== "ARCHIVED" && !p.isRetired);

    // Dynamic Inventory rule: If a product has zero available inventory, do not show it as an available product in customer-facing listing
    list = list.filter((p) => {
      const stock = Number(p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 1));
      return stock > 0 && p.stockStatus !== "OUT_OF_STOCK";
    });

    if (selectedCategory) {
      const activeCat = findCategoryBySlugOrAlias(categories, selectedCategory);
      if (activeCat) {
        list = list.filter((p) => p.category === activeCat.id || p.category === activeCat.slug);
      } else {
        // Check if selectedCategory is a subcategory slug/id
        const parentWithSub = categories.find((c) =>
          (c.subcategories || []).some((s) => s.slug === selectedCategory || s.id === selectedCategory)
        );
        if (parentWithSub) {
          list = list.filter(
            (p) =>
              p.subcategory === selectedCategory ||
              p.subcategory === selectedCategory.replace(/-/g, " ") ||
              (Array.isArray(p.subcategories) && p.subcategories.includes(selectedCategory))
          );
        } else {
          list = list.filter((p) => p.category === selectedCategory);
        }
      }
    }

    if (selectedSubcategory) {
      const isSurgery =
        selectedSubcategory === "electrosurgical-surgery" ||
        selectedSubcategory === "electro-surgical-skin-cautery" ||
        selectedSubcategory === "cautery";
      const isGen =
        selectedSubcategory === "electrosurgical-generator" ||
        selectedSubcategory === "generators" ||
        selectedSubcategory === "electrosurgical-generators";
      const isCryoGun =
        selectedSubcategory === "cryo-guns" ||
        selectedSubcategory === "cryo-gun";

      list = list.filter((p) => {
        if (isSurgery) {
          return (
            p.subcategory === "electrosurgical-surgery" ||
            p.subcategory === "electro-surgical-skin-cautery" ||
            p.subcategory === "cautery"
          );
        }
        if (isGen) {
          return (
            p.subcategory === "electrosurgical-generator" ||
            p.subcategory === "generators" ||
            p.subcategory === "electrosurgical-generators"
          );
        }
        if (isCryoGun) {
          return p.subcategory === "cryo-guns" || p.subcategory === "cryo-gun";
        }
        return (
          p.subcategory === selectedSubcategory ||
          p.subcategory === selectedSubcategory.replace(/-/g, " ") ||
          (Array.isArray(p.subcategories) && p.subcategories.includes(selectedSubcategory))
        );
      });
    }

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.shortDescription.toLowerCase().includes(q) ||
          (p.applications && p.applications.some((a) => a.toLowerCase().includes(q)))
      );
    }

    return list;
  }, [products, selectedCategory, selectedSubcategory, searchQuery, categories]);

  const activeCategoryObject = findCategoryBySlugOrAlias(categories, selectedCategory);

  const activeSubcategoryObject = useMemo(() => {
    if (!activeCategoryObject || !selectedSubcategory) return null;
    return (
      activeCategoryObject.subcategories?.find(
        (s) => s.slug === selectedSubcategory || s.id === selectedSubcategory
      ) || null
    );
  }, [activeCategoryObject, selectedSubcategory]);

  const handleSubcategoryClick = (subSlug: string) => {
    const params = new URLSearchParams(searchParams);
    if (!subSlug || selectedSubcategory === subSlug) {
      params.delete("subcategory");
    } else {
      params.set("subcategory", subSlug);
    }
    setSearchParams(params);
  };

  const handleResetFilters = () => {
    setSelectedRating(null);
    setOnlyInStock(false);
    setMaxPriceINR(700000);
    setSortBy("featured");
    navigate("/shop-all");
  };

  return (
    <div className="w-full bg-[#FAFAFA] min-h-screen py-6 sm:py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        {/* Compact Category Heading Area */}
        <div className="mb-6 sm:mb-8">
          <h1 className="text-xl sm:text-2.5xl md:text-3xl font-black text-[#2D5A4A] tracking-tight">
            {activeCategoryObject ? activeCategoryObject.name : "Shop All Equipment"}
          </h1>
          <p className="text-xs text-neutral-500 font-normal mt-1">
            Tap the three lines to choose a category
          </p>

          {/* Active Subcategory Indicator */}
          {selectedSubcategory && activeSubcategoryObject && (
            <div className="mt-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EAF5EF] text-[#145A38] border border-[#1F7A4D]/20 shadow-2xs">
                <span>{activeSubcategoryObject.name}</span>
                <button
                  type="button"
                  onClick={() => handleSubcategoryClick(selectedSubcategory)}
                  className="p-0.5 hover:text-red-600 rounded-full transition-colors cursor-pointer"
                  aria-label="Clear subcategory filter"
                >
                  <X size={12} />
                </button>
              </span>
              <button
                type="button"
                onClick={() => handleSubcategoryClick(selectedSubcategory)}
                className="text-2xs font-semibold text-neutral-500 hover:text-neutral-800 underline transition-colors cursor-pointer"
              >
                Show all {activeCategoryObject?.name || "equipment"}
              </button>
            </div>
          )}
        </div>

        {/* Product Grid Area: Clean full width directly below heading area */}
        <main className="w-full">
          {isLoading && filteredProducts.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="bg-white rounded-2xl border border-[#EAEAEA] p-3 sm:p-4 flex flex-col gap-3 animate-pulse">
                  <div className="w-full aspect-square rounded-[16px] bg-neutral-100" />
                  <div className="h-3 w-2/5 rounded bg-neutral-100" />
                  <div className="h-4 w-full rounded bg-neutral-100" />
                  <div className="h-4 w-3/4 rounded bg-neutral-100" />
                  <div className="h-4 w-1/3 rounded bg-neutral-100 mt-auto" />
                  <div className="h-9 w-full rounded-full bg-neutral-100" />
                </div>
              ))}
            </div>
          ) : apiError && products.length === 0 ? (
            <div className="bg-white rounded-xl border border-red-200 p-16 text-center space-y-4 shadow-xs">
              <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full border border-red-200 flex items-center justify-center mx-auto">
                <AlertCircle size={28} />
              </div>
              <h3 className="text-base font-bold text-[#111111]">Catalogue Service Unavailable</h3>
              <p className="text-xs text-neutral-500 max-w-sm mx-auto leading-relaxed">
                {apiError}
              </p>
              <button
                type="button"
                onClick={() => loadData(true)}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#167A4A] hover:bg-[#13673e] text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Retry Connection</span>
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white rounded-xl border border-[#EAEAEA] p-16 text-center space-y-4">
              <div className="w-16 h-16 bg-[#FAFAFA] rounded-full border border-[#EAEAEA] flex items-center justify-center mx-auto text-neutral-400">
                <Search size={24} />
              </div>
              <h3 className="text-base font-bold text-[#111111]">No medical devices match your criteria</h3>
              <p className="text-xs text-neutral-500 max-w-sm mx-auto leading-relaxed">
                {selectedSubcategory
                  ? `No products currently match "${activeSubcategoryObject?.name || selectedSubcategory}". Try showing all products in ${activeCategoryObject?.name || "this category"}.`
                  : "Try adjusting your category selection or search query."}
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-6 py-2.5 bg-[#111111] hover:bg-[#1F7A4D] text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {filteredProducts.map((p, idx) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  priority={idx < 4}
                  highPriority={idx < 2}
                  onQuickView={setQuickViewProduct}
                  onOpenQuote={handleOpenQuote}
                />
              ))}
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      <QuickViewModal
        product={quickViewProduct}
        onClose={() => setQuickViewProduct(null)}
        onOpenQuote={handleOpenQuote}
      />

      <B2BQuoteModal
        product={quoteProduct}
        isOpen={isQuoteModalOpen}
        onClose={() => setIsQuoteModalOpen(false)}
      />
    </div>
  );
};
