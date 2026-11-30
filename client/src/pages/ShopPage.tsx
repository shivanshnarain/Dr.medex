import React, { useState, useEffect, useMemo } from "react";
import { useSearchParams, useParams, useNavigate } from "react-router-dom";
import { Search, AlertCircle, RefreshCw, ChevronDown, MoreHorizontal, X } from "lucide-react";
import { Product, Category } from "../types";
import { ProductCard } from "../components/ProductCard";
import { QuickViewModal } from "../components/QuickViewModal";
import { B2BQuoteModal } from "../components/B2BQuoteModal";
import { CategorySelectorModal } from "../components/CategorySelectorModal";
import { useCurrency } from "../context/CurrencyContext";
import {
  getProducts,
  getCategories,
  getCachedProductsSync,
  fallbackCategories
} from "../services/productService";

export const ShopPage: React.FC = () => {
  const { categorySlug } = useParams<{ categorySlug?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { currentCurrency, currentCountry, formatPrice } = useCurrency();

  const [products, setProducts] = useState<Product[]>(() => getCachedProductsSync() || []);
  const [categories, setCategories] = useState<Category[]>(() => fallbackCategories);
  const [isLoading, setIsLoading] = useState(() => !getCachedProductsSync());
  const [apiError, setApiError] = useState<string | null>(null);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [isCategorySelectorOpen, setIsCategorySelectorOpen] = useState(false);

  // Modals
  const [quickViewProduct, setQuickViewProduct] = useState<Product | null>(null);
  const [quoteProduct, setQuoteProduct] = useState<Product | null>(null);
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);

  // Active filters from URL or local state
  const rawCategory = categorySlug || searchParams.get("category") || "";
  const selectedCategory = rawCategory;
  const selectedSubcategory = searchParams.get("subcategory") || "";
  const searchQuery = searchParams.get("search") || "";
  const [selectedRating, setSelectedRating] = useState<number | null>(null);
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [sortBy, setSortBy] = useState("featured");
  const [maxPriceINR, setMaxPriceINR] = useState<number>(700000);

  const handleOpenQuote = (prod: Product) => {
    setQuoteProduct(prod);
    setIsQuoteModalOpen(true);
  };

  // Load products & categories via resilient product service
  const loadData = async () => {
    if (products.length === 0) {
      setIsLoading(true);
    }
    setApiError(null);
    try {
      const [prodRes, catRes] = await Promise.all([
        getProducts(),
        getCategories()
      ]);

      if (prodRes && Array.isArray(prodRes.products) && prodRes.products.length > 0) {
        setProducts(prodRes.products);
      }
      if (catRes && Array.isArray(catRes.categories) && catRes.categories.length > 0) {
        setCategories(catRes.categories);
      }

      if ((!prodRes || prodRes.products.length === 0) && products.length === 0) {
        setApiError("No product catalog records are currently available.");
      }
    } catch (e: any) {
      console.error("Error loading shop data:", e);
      if (products.length === 0) {
        setApiError("Unable to establish connection with medical catalog service.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleUpdate = () => {
      loadData();
    };
    window.addEventListener("drmedex_catalogue_updated", handleUpdate);
    return () => {
      window.removeEventListener("drmedex_catalogue_updated", handleUpdate);
    };
  }, []);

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

    // Website visibility rule: ONLY CORRECT products display on the public storefront
    list = list.filter((p) => p.reviewStatus === "CORRECT");

    // Dynamic Inventory rule: If a product has zero available inventory, do not show it as an available product in customer-facing listing
    list = list.filter((p) => {
      const stock = Number(p.stock !== undefined ? p.stock : (p.stockQuantity !== undefined ? p.stockQuantity : 1));
      return stock > 0 && p.stockStatus !== "OUT_OF_STOCK";
    });

    if (selectedCategory) {
      const activeCat = categories.find(
        (c) => c.slug === selectedCategory || c.id === selectedCategory
      );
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

  const activeCategoryObject = categories.find((c) => c.slug === selectedCategory || c.id === selectedCategory);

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
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-xl sm:text-2.5xl md:text-3xl font-black text-[#111111] tracking-tight">
              {activeCategoryObject ? activeCategoryObject.name : "Shop All Equipment"}
            </h1>
            <button
              type="button"
              onClick={() => setIsCategorySelectorOpen(true)}
              className="w-10 h-10 rounded-xl bg-white border border-[#EAEAEA] hover:border-[#7AA05A] text-neutral-700 hover:text-[#111111] shadow-2xs flex items-center justify-center transition-all cursor-pointer group shrink-0"
              aria-label="Choose equipment category"
              title="Tap ⋯ to choose a category"
            >
              <MoreHorizontal size={22} className="group-hover:scale-110 transition-transform text-neutral-800" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5">
            <p className="text-xs text-neutral-500 font-medium">
              Tap <span className="font-bold text-neutral-700">⋯</span> to choose a category
            </p>
            <span className="text-2xs font-mono font-semibold text-neutral-500 bg-white px-2.5 py-1 rounded-lg border border-[#EAEAEA] shadow-2xs">
              {filteredProducts.length} {filteredProducts.length === 1 ? "Product" : "Products"}
            </span>
          </div>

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
          {isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="h-80 bg-white rounded-xl animate-pulse border border-[#EAEAEA]" />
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
                onClick={loadData}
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
              {filteredProducts.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  onQuickView={setQuickViewProduct}
                  onOpenQuote={handleOpenQuote}
                />
              ))}
            </div>
          )}
        </main>
      </div>

      {/* Category Selection 3-Dot Modal */}
      <CategorySelectorModal
        isOpen={isCategorySelectorOpen}
        onClose={() => setIsCategorySelectorOpen(false)}
        categories={categories}
        selectedCategory={selectedCategory}
        selectedSubcategory={selectedSubcategory}
        onSelectCategory={(catSlug) => {
          navigate(`/category/${catSlug}`);
        }}
        onSelectSubcategory={(catSlug, subSlug) => {
          if (subSlug) {
            navigate(`/category/${catSlug}?subcategory=${subSlug}`);
          } else {
            navigate(`/category/${catSlug}`);
          }
        }}
        onSelectAllEquipment={() => {
          navigate("/shop-all");
        }}
        onSelectHome={() => {
          navigate("/");
        }}
      />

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
