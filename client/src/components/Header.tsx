import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  Search,
  ShoppingCart,
  User,
  Heart,
  Globe,
  ChevronDown,
  Menu,
  X,
  ArrowRight,
  Check,
  ChevronRight,
  Package,
  LogOut,
  ShieldCheck,
  MoreVertical
} from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";
import { useCart } from "../context/CartContext";
import { useWishlist } from "../context/WishlistContext";
import { useAuth } from "../context/AuthContext";
import { useAdminAuth } from "../context/AdminAuthContext";
import { CustomerAuthModal } from "./auth/CustomerAuthModal";
import { Product, Category } from "../types";
import { getCategories, clearCategoriesCache } from "../services/productService";
import rawFallbackCategories from "../data/fallbackCategories.json";
import { Logo } from "./Logo";
import { optimizeCloudinaryUrl } from "../lib/imageUtils";
import { getAvatarById } from "../data/avatars";

interface SearchCategoryMatch {
  id: string;
  name: string;
  slug: string;
  isSubcategory?: boolean;
  parentCategory?: string;
  link: string;
}

export const Header: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const { currentCountry, currentCurrency, countries, setCountry, formatPrice } = useCurrency();
  const { itemCount, openDrawer } = useCart();
  const { wishlistCount } = useWishlist();
  const { user, logout } = useAuth();
  const { isAuthenticated: isAdminAuthenticated, adminUser } = useAdminAuth();

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCountryModalOpen, setIsCountryModalOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");

  // Customer Authentication Modal State
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<"signin" | "signup">("signin");
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // Mobile Three-dot / Overflow Menu State
  const [isOverflowMenuOpen, setIsOverflowMenuOpen] = useState(false);
  const overflowMenuRef = useRef<HTMLDivElement>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [searchCategories, setSearchCategories] = useState<SearchCategoryMatch[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const mobileSearchContainerRef = useRef<HTMLDivElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const countryModalRef = useRef<HTMLDivElement>(null);

  // Lock body scrolling when mobile navigation drawer is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isMobileMenuOpen]);

  // Close mobile drawer and mobile search on route navigation
  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsMobileSearchOpen(false);
    setShowSearchDropdown(false);
  }, [location.pathname, location.search]);

  // Mega menu state & positioning
  const [activeMegaMenu, setActiveMegaMenu] = useState<string | null>(null);
  const megaMenuTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floatingDropdownRef = useRef<HTMLDivElement>(null);
  const categoryButtonRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number } | null>(null);

  // Mobile menu accordion state
  const [expandedMobileCategory, setExpandedMobileCategory] = useState<string | null>(null);

  // Scroll direction state for hiding header on scroll down on mobile
  const [isHeaderHidden, setIsHeaderHidden] = useState(false);
  const isHiddenRef = useRef(false);
  const lowestScrollYRef = useRef(0);
  const highestScrollYRef = useRef(0);
  const lastScrollYRef = useRef(0);
  const touchStartYRef = useRef(0);
  const touchStartScrollYRef = useRef(0);

  // Keep isHiddenRef continuously synchronized with state
  useEffect(() => {
    isHiddenRef.current = isHeaderHidden;
  }, [isHeaderHidden]);

  useEffect(() => {
    // Cross-browser scroll position helper
    const getScrollY = (): number => {
      if (typeof window === "undefined") return 0;
      return (
        window.scrollY ??
        window.pageYOffset ??
        document.documentElement?.scrollTop ??
        document.body?.scrollTop ??
        0
      );
    };

    // Always reset header to visible on route transition
    setIsHeaderHidden(false);
    isHiddenRef.current = false;
    const initialY = getScrollY();
    lowestScrollYRef.current = initialY;
    highestScrollYRef.current = initialY;
    lastScrollYRef.current = initialY;

    // Strict requirements:
    // UPWARD THRESHOLD: 2.5px — slight upward gesture (2-3px) triggers immediate reveal
    // DOWNWARD THRESHOLD: 12px — intentional downward scroll hides header, avoiding jitter on thumb lift
    // TOP ZONE: 20px — header is strictly locked visible at page top
    const UPWARD_THRESHOLD = 2.5;
    const DOWNWARD_THRESHOLD = 12;
    const TOP_ZONE = 20;

    let rafId: number | null = null;
    const isDesktopViewport = () => typeof window !== "undefined" && window.innerWidth >= 1024;

    const processScroll = () => {
      rafId = null;

      // On desktop (lg+), header is permanently sticky and visible — skip state churn cleanly
      if (isDesktopViewport()) {
        if (isHiddenRef.current) {
          isHiddenRef.current = false;
          setIsHeaderHidden(false);
        }
        return;
      }

      const rawScrollY = getScrollY();
      const currentScrollY = Math.max(0, rawScrollY);

      // 1. Force visible at the top of the page (0-20px) without forcing layout read
      if (currentScrollY <= TOP_ZONE) {
        if (isHiddenRef.current) {
          isHiddenRef.current = false;
          setIsHeaderHidden(false);
        }
        lowestScrollYRef.current = currentScrollY;
        highestScrollYRef.current = currentScrollY;
        lastScrollYRef.current = currentScrollY;
        return;
      }

      // Prevent iOS rubber-band bounce at page bottom from triggering false reveal
      if (currentScrollY > 100) {
        const maxScroll = Math.max(
          0,
          (document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) - window.innerHeight
        );
        if (maxScroll > 0 && rawScrollY > maxScroll) {
          return;
        }
      }

      // 2. State-based direction tracking
      if (isHiddenRef.current) {
        if (currentScrollY > lowestScrollYRef.current) {
          lowestScrollYRef.current = currentScrollY;
        }

        const upwardMovement = lowestScrollYRef.current - currentScrollY;
        if (upwardMovement >= UPWARD_THRESHOLD) {
          isHiddenRef.current = false;
          setIsHeaderHidden(false);
          highestScrollYRef.current = currentScrollY;
        }
      } else {
        if (currentScrollY < highestScrollYRef.current) {
          highestScrollYRef.current = currentScrollY;
        }

        const downwardMovement = currentScrollY - highestScrollYRef.current;
        if (downwardMovement >= DOWNWARD_THRESHOLD && currentScrollY > 70) {
          isHiddenRef.current = true;
          setIsHeaderHidden(true);
          lowestScrollYRef.current = currentScrollY;
        }
      }

      lastScrollYRef.current = currentScrollY;
    };

    const handleScroll = () => {
      if (isDesktopViewport()) return;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(processScroll);
    };

    // Mobile touch listener for instant physical finger response
    const handleTouchStart = (e: TouchEvent) => {
      if (isDesktopViewport()) return;
      if (e.touches && e.touches.length > 0) {
        touchStartYRef.current = e.touches[0].clientY;
        touchStartScrollYRef.current = getScrollY();
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (isDesktopViewport()) return;
      if (!e.touches || e.touches.length === 0) return;
      const currentTouchY = e.touches[0].clientY;
      const touchDeltaY = currentTouchY - touchStartYRef.current; // Positive = pulling finger down = scrolling up

      // If user drags finger down by >= 3px (scrolling page up) while scrolled down:
      if (touchDeltaY >= 3 && touchStartScrollYRef.current > 20) {
        if (isHiddenRef.current) {
          isHiddenRef.current = false;
          setIsHeaderHidden(false);
          highestScrollYRef.current = getScrollY();
          lowestScrollYRef.current = getScrollY();
        }
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, [location.pathname]);

  // Live search handler (fetches on ANY input, even single characters like 'F', 'OT', etc.)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchCategories([]);
      setTotalMatches(0);
      setShowSearchDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`/api/search/live?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success) {
            setSearchResults(data.products || []);
            setSearchCategories(data.categories || []);
            setTotalMatches(data.totalCount || 0);
            setShowSearchDropdown(true);
          }
        }
      } catch (err) {
        console.error("Live search fetch error:", err);
      } finally {
        setIsSearching(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Click outside and keydown to close dropdowns
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node) &&
        (!mobileSearchContainerRef.current || !mobileSearchContainerRef.current.contains(e.target as Node))
      ) {
        setShowSearchDropdown(false);
      }
      if (countryModalRef.current && !countryModalRef.current.contains(e.target as Node)) {
        setIsCountryModalOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
      if (overflowMenuRef.current && !overflowMenuRef.current.contains(e.target as Node)) {
        setIsOverflowMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setShowSearchDropdown(false);
        setIsMobileSearchOpen(false);
        setIsCountryModalOpen(false);
        setIsUserMenuOpen(false);
        setIsOverflowMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setShowSearchDropdown(false);
      navigate(`/shop-all?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  const updateDropdownPosition = useCallback((categoryId: string) => {
    const el = categoryButtonRefs.current[categoryId];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dropdownWidth = 280;
    let left = rect.left + rect.width / 2 - dropdownWidth / 2;

    const viewportWidth = window.innerWidth;
    if (left < 12) left = 12;
    if (left + dropdownWidth > viewportWidth - 12) {
      left = Math.max(12, viewportWidth - dropdownWidth - 12);
    }

    const top = rect.bottom + 4;
    setDropdownPos({ top, left });
  }, []);

  const toggleMegaMenu = useCallback((id: string) => {
    setActiveMegaMenu((prev) => {
      const next = prev === id ? null : id;
      if (next) {
        requestAnimationFrame(() => updateDropdownPosition(next));
      }
      return next;
    });
  }, [updateDropdownPosition]);

  const handleMegaMenuEnter = (id: string) => {
    if (megaMenuTimeoutRef.current) {
      clearTimeout(megaMenuTimeoutRef.current);
      megaMenuTimeoutRef.current = null;
    }
    setActiveMegaMenu(id);
    requestAnimationFrame(() => updateDropdownPosition(id));
  };

  const handleMegaMenuLeave = () => {
    megaMenuTimeoutRef.current = setTimeout(() => {
      setActiveMegaMenu(null);
    }, 200);
  };

  // Close mega menu on outside click
  useEffect(() => {
    if (!activeMegaMenu) return;

    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      const currentCategoryEl = categoryButtonRefs.current[activeMegaMenu];
      if (currentCategoryEl && currentCategoryEl.contains(target)) {
        return;
      }
      if (floatingDropdownRef.current && floatingDropdownRef.current.contains(target)) {
        return;
      }
      setActiveMegaMenu(null);
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [activeMegaMenu]);

  // Keep dropdown aligned during scroll or resize
  useEffect(() => {
    if (!activeMegaMenu) return;

    const handleScrollOrResize = () => {
      updateDropdownPosition(activeMegaMenu);
    };

    window.addEventListener("scroll", handleScrollOrResize, { passive: true });
    window.addEventListener("resize", handleScrollOrResize, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScrollOrResize);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [activeMegaMenu, updateDropdownPosition]);

  // Dynamic Categories from API with graceful instant fallback
  const [categories, setCategories] = useState<Category[]>(() => {
    return ((rawFallbackCategories as unknown) as Category[]).filter(
      (c) => c.status !== "INACTIVE" && (c as any).active !== false && c.id !== "physiotherapy"
    );
  });

  useEffect(() => {
    let isMounted = true;
    const fetchCats = async () => {
      try {
        const { categories: fetchedCats } = await getCategories();
        if (isMounted && Array.isArray(fetchedCats) && fetchedCats.length > 0) {
          const activeOnly = fetchedCats.filter(
            (c) => c.status !== "INACTIVE" && (c as any).active !== false && (c.id !== "physiotherapy" || c.status === "ACTIVE")
          );
          setCategories(activeOnly);
        }
      } catch (err) {
        console.warn("[Header] Failed to fetch dynamic categories:", err);
      }
    };
    fetchCats();
    const handleUpdate = () => {
      clearCategoriesCache();
      fetchCats();
    };
    window.addEventListener("focus", fetchCats);
    window.addEventListener("drmedex_catalogue_updated", handleUpdate);
    return () => {
      isMounted = false;
      window.removeEventListener("focus", fetchCats);
      window.removeEventListener("drmedex_catalogue_updated", handleUpdate);
    };
  }, []);

  interface NavCategoryItem {
    id: string;
    label: string;
    fullLabel: string;
    to: string;
    categoryTo: string;
    categorySlug: string;
    hasSubmenu: boolean;
    subcategories?: Array<{ label: string; slug: string; to: string; categoryTo: string }>;
  }

  // Canonical definition of the exact six navbar categories and their required order
  interface CanonicalNavSpec {
    canonicalLabel: string;
    matchSlugs: string[];
    fallbackSlug: string;
  }

  const NAVBAR_CANONICAL_CATEGORIES: CanonicalNavSpec[] = [
    {
      canonicalLabel: "Electrosurgical",
      matchSlugs: ["electrosurgical-units", "electrosurgical"],
      fallbackSlug: "electrosurgical-units"
    },
    {
      canonicalLabel: "Cryo Surgical",
      matchSlugs: ["cryo-surgical", "cryosurgical-equipment"],
      fallbackSlug: "cryo-surgical"
    },
    {
      canonicalLabel: "OT Lights",
      matchSlugs: ["ot-lights"],
      fallbackSlug: "ot-lights"
    },
    {
      canonicalLabel: "OT Tables",
      matchSlugs: ["examination-ot-tables", "ot-tables"],
      fallbackSlug: "examination-ot-tables"
    },
    {
      canonicalLabel: "OBG",
      matchSlugs: ["obstetrics-and-gynaecology", "obg"],
      fallbackSlug: "obstetrics-and-gynaecology"
    },
    {
      canonicalLabel: "General Medical",
      matchSlugs: ["medical-equipment", "general-medical-equipment"],
      fallbackSlug: "medical-equipment"
    }
  ];

  // Strictly filter and order the navbar to ONLY the six specified original categories in exact order
  const navCategories: NavCategoryItem[] = React.useMemo(() => {
    const fallbackList = (rawFallbackCategories as unknown) as Category[];

    return NAVBAR_CANONICAL_CATEGORIES.map((spec) => {
      // Find matching live category from fetched categories (or fallbackList if missing)
      const matched =
        categories.find((c) => {
          const s = (c.slug || c.id || "").toLowerCase().trim();
          return spec.matchSlugs.includes(s);
        }) ||
        fallbackList.find((c) => {
          const s = (c.slug || c.id || "").toLowerCase().trim();
          return spec.matchSlugs.includes(s);
        });

      const slug = matched?.slug || matched?.id || spec.fallbackSlug;
      const subs = Array.isArray(matched?.subcategories)
        ? matched!.subcategories
            .filter((sub) => {
              const subName = (sub.name || "").toLowerCase();
              // Prevent any cross-category "Electrosurgical Surgical Light" or unwanted light subcategory under Electrosurgical
              if (spec.canonicalLabel === "Electrosurgical" && (subName.includes("light") || subName.includes("lamp"))) {
                return false;
              }
              // Dynamically prune empty subcategories (e.g. Cryotherapy Systems and Replacement Nozzles with 0 products)
              if (spec.canonicalLabel === "Cryosurgical" && (sub.id === "cryo-systems" || sub.id === "cryo-nozzles" || sub.slug === "cryotherapy-systems" || sub.slug === "cryo-replacement-nozzles")) {
                return false;
              }
              return true;
            })
            .map((sub) => ({
              label: sub.name,
              slug: sub.slug,
              to: `/?category=${slug}&subcategory=${sub.slug}`,
              categoryTo: `/category/${slug}?subcategory=${sub.slug}`
            }))
        : [];

      return {
        id: slug,
        label: spec.canonicalLabel,
        fullLabel: matched?.name || spec.canonicalLabel,
        to: `/?category=${slug}`,
        categoryTo: `/category/${slug}`,
        categorySlug: slug,
        hasSubmenu: subs.length > 0,
        subcategories: subs
      };
    });
  }, [categories]);

  // Check active state
  const isNavActive = React.useCallback((item: NavCategoryItem) => {
    if (item.categorySlug) {
      const sp = new URLSearchParams(location.search);
      const searchCat = sp.get("category");
      if (searchCat) {
        const sc = searchCat.toLowerCase().trim();
        const ic = item.categorySlug.toLowerCase().trim();
        const spec = NAVBAR_CANONICAL_CATEGORIES.find((s) => s.canonicalLabel === item.label);
        if (spec && spec.matchSlugs.includes(sc)) return true;
        return sc === ic || item.id.toLowerCase() === sc;
      }
      const pathMatch = location.pathname.match(/^\/category\/([^/]+)/i);
      if (pathMatch && pathMatch[1]) {
        const pc = decodeURIComponent(pathMatch[1]).toLowerCase().trim();
        const ic = item.categorySlug.toLowerCase().trim();
        const spec = NAVBAR_CANONICAL_CATEGORIES.find((s) => s.canonicalLabel === item.label);
        if (spec && spec.matchSlugs.includes(pc)) return true;
        return pc === ic || item.id.toLowerCase() === pc;
      }
    }
    return false;
  }, [location.pathname, location.search]);

  const activeSubcategorySlug = React.useMemo(() => {
    const sp = new URLSearchParams(location.search);
    return (sp.get("subcategory") || "").toLowerCase().trim();
  }, [location.search]);

  // Move active category to top of hamburger drawer list while preserving default order for inactive ones
  const drawerCategories = React.useMemo(() => {
    const activeItem = navCategories.find((item) => isNavActive(item));
    if (!activeItem) return navCategories;
    return [activeItem, ...navCategories.filter((item) => item.id !== activeItem.id)];
  }, [navCategories, isNavActive]);

  // Auto-expand the active category inside the hamburger menu whenever opened or route changes
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const activeItem = navCategories.find((item) => isNavActive(item));
    setExpandedMobileCategory(activeItem ? activeItem.id : null);

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isMobileMenuOpen, navCategories, isNavActive]);

  // Filter countries for modal
  const filteredCountries = countries.filter(
    (c) =>
      c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
      c.currency.toLowerCase().includes(countrySearch.toLowerCase()) ||
      c.code.toLowerCase().includes(countrySearch.toLowerCase())
  );

  const shouldHideHeader =
    isHeaderHidden &&
    !isMobileMenuOpen &&
    !showSearchDropdown &&
    !isCountryModalOpen &&
    !isUserMenuOpen &&
    !isOverflowMenuOpen;

  return (
    <header
      className={`w-full z-40 sticky top-0 bg-white select-none transition-transform duration-200 ease-out motion-reduce:transition-none ${
        shouldHideHeader
          ? "-translate-y-full pointer-events-none lg:translate-y-0 lg:pointer-events-auto shadow-none"
          : "translate-y-0 shadow-xs"
      }`}
    >
      {/* ==============================================================
          TOP ROW: LOGO (LEFT) | CENTERED SEARCH BAR | UTILITY ICONS (RIGHT)
      ============================================================== */}
      <div className="max-w-[1400px] mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3">
        <div className="flex items-center justify-between gap-2 sm:gap-4 lg:gap-8 min-w-0">
          
          {/* LEFT: DR.MEDEX Logo & Mobile Hamburger */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
            <button
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="lg:hidden w-9 h-9 flex items-center justify-center text-neutral-700 hover:text-black hover:bg-neutral-100 rounded-xl transition-colors focus:outline-none shrink-0"
              aria-label="Toggle Navigation Menu"
            >
              {isMobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>

            <Logo variant="light-bg" showIcon={false} />
          </div>

          {/* CENTER: Large Rounded Search Bar with Green Action Button (Desktop/Tablet) */}
          <div ref={searchContainerRef} className="flex-1 max-w-2xl mx-auto relative hidden sm:block">
            <form onSubmit={handleSearchSubmit} className="relative w-full">
              <div className="relative flex items-center bg-[#F7F7F7] hover:bg-[#F2F2F2] focus-within:bg-white rounded-full border border-[#E5E5E5] focus-within:border-[#167A4A] focus-within:ring-2 focus-within:ring-[#167A4A]/20 transition-all pl-4 pr-1.5 py-1">
                <Search
                  size={18}
                  className="text-neutral-400 shrink-0 mr-3 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => {
                    if (searchResults.length > 0 || searchCategories.length > 0) {
                      setShowSearchDropdown(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setShowSearchDropdown(false);
                    }
                  }}
                  placeholder="Search medical equipment, models, specifications..."
                  className="w-full bg-transparent py-1.5 text-xs sm:text-sm text-neutral-900 placeholder-neutral-500 font-medium focus:outline-none"
                />

                {isSearching ? (
                  <div className="w-8 h-8 flex items-center justify-center shrink-0">
                    <div className="w-4 h-4 border-2 border-[#167A4A] border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : (
                  <button
                    type="submit"
                    aria-label="Search Catalog"
                    className="w-8 h-8 rounded-full bg-[#167A4A] hover:bg-[#13673e] text-white flex items-center justify-center shrink-0 shadow-xs transition-colors cursor-pointer"
                  >
                    <Search size={15} />
                  </button>
                )}
              </div>
            </form>

            {/* LIVE SEARCH RESULTS DROPDOWN (Desktop) */}
            {showSearchDropdown && (searchResults.length > 0 || searchCategories.length > 0) && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-2xl shadow-xl border border-[#E5E5E5] overflow-hidden z-50 animate-in fade-in duration-150">
                <div className="p-3 border-b border-neutral-100 bg-[#F7F7F7] flex items-center justify-between text-[11px] font-bold text-neutral-500 uppercase tracking-wider">
                  <span>Search Results</span>
                  <span>{totalMatches} matching items</span>
                </div>

                <div className="max-h-96 overflow-y-auto divide-y divide-neutral-100">
                  {/* Products Section */}
                  {searchResults.length > 0 && (
                    <div>
                      <div className="px-4 py-2 text-[10px] font-bold text-neutral-400 uppercase tracking-widest bg-white">
                        Products
                      </div>
                      {searchResults.map((prod) => (
                        <Link
                          key={prod.id}
                          to={`/product/${prod.slug}`}
                          onClick={() => setShowSearchDropdown(false)}
                          className="px-4 py-3 flex items-center gap-3 hover:bg-neutral-50 transition-colors group"
                        >
                          <img
                            src={optimizeCloudinaryUrl(prod.images?.[0] || "/placeholder.jpg", 600)}
                            alt={prod.title}
                            loading="lazy"
                            decoding="async"
                            className="w-11 h-11 rounded-lg object-contain bg-neutral-50 shrink-0 border border-neutral-200 p-1"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src =
                                "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=300&q=80";
                            }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-neutral-900 leading-snug break-words group-hover:text-[#167A4A] transition-colors">
                              {prod.title}
                            </div>
                            <div className="text-[11px] text-neutral-500 flex items-center gap-2 mt-0.5">
                              <span className="font-semibold text-neutral-400 uppercase text-[10px]">
                                {prod.brand || "DR.MEDEX"}
                              </span>
                              <span>•</span>
                              <span className="capitalize text-neutral-600">
                                {prod.category?.replace(/-/g, " ")}
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono text-xs font-black text-neutral-900">
                            {formatPrice(prod.basePrice)}
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}

                  {/* Categories Section */}
                  {searchCategories.length > 0 && (
                    <div className="bg-[#FAFAFA] border-t border-neutral-100">
                      <div className="px-4 py-2 text-[10px] font-bold text-neutral-400 uppercase tracking-widest">
                        Categories
                      </div>
                      <div className="px-3 pb-3 flex flex-wrap gap-2">
                        {searchCategories.map((cat) => (
                          <Link
                            key={cat.id}
                            to={cat.link}
                            onClick={() => setShowSearchDropdown(false)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-[#EAF5EF] border border-neutral-200 hover:border-[#167A4A]/40 text-xs font-semibold text-neutral-800 hover:text-[#167A4A] transition-colors"
                          >
                            <span>{cat.name}</span>
                            <ArrowRight size={12} className="text-neutral-400 group-hover:text-[#167A4A]" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-3 bg-neutral-50 border-t border-neutral-100 text-center">
                  <button
                    onClick={handleSearchSubmit}
                    className="text-xs font-bold text-[#167A4A] hover:text-[#13673e] hover:underline flex items-center justify-center gap-1.5 mx-auto"
                  >
                    <span>View all search results</span>
                    <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Top Row Actions — Strictly Circular Account + Cart on Mobile */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 text-neutral-800">
            {/* Country / Currency Selector Dropdown (Hidden on mobile header, kept in drawer) */}
            <div className="relative hidden sm:block" ref={countryModalRef}>
              <button
                onClick={() => setIsCountryModalOpen(!isCountryModalOpen)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full hover:bg-neutral-100 text-neutral-800 transition-all text-xs font-semibold group cursor-pointer border border-transparent hover:border-neutral-200"
                title="Select Country & Currency"
                aria-label="Country and Currency Selector"
                aria-expanded={isCountryModalOpen}
              >
                <Globe size={16} className="text-[#2D5A4A] group-hover:text-[#0D4C3C] transition-colors" />
                <span className="tracking-wide font-mono text-xs font-bold text-[#2D5A4A]">{currentCurrency}</span>
                <ChevronDown size={13} className={`text-neutral-400 group-hover:text-neutral-700 transition-transform ${isCountryModalOpen ? "rotate-180" : ""}`} />
              </button>

              {/* Anchored Popover directly below trigger on desktop */}
              {isCountryModalOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-[340px] sm:w-[380px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl p-5 shadow-2xl border border-neutral-200 z-[100] flex flex-col max-h-[80vh] sm:max-h-[500px] animate-in fade-in duration-150"
                  role="dialog"
                  aria-label="Country and Currency Selection"
                >
                  <div className="flex items-center justify-between pb-3.5 border-b border-neutral-100">
                    <div>
                      <h3 className="text-sm font-black text-neutral-900 flex items-center gap-2">
                        <Globe size={16} className="text-[#2D5A4A]" />
                        <span>Select Country & Currency</span>
                      </h3>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Base prices convert dynamically using live exchange rates.
                      </p>
                    </div>
                    <button
                      onClick={() => setIsCountryModalOpen(false)}
                      className="p-1.5 text-neutral-400 hover:text-black hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer"
                      aria-label="Close"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Search Bar */}
                  <div className="my-3 relative">
                    <input
                      type="text"
                      value={countrySearch}
                      onChange={(e) => setCountrySearch(e.target.value)}
                      placeholder="Search country or currency..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#7AA05A] text-neutral-900"
                    />
                    <Search size={14} className="absolute left-2.5 top-2.5 text-neutral-400" />
                  </div>

                  {/* Country List with Moss Green scrollbar */}
                  <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 min-h-0 [scrollbar-color:#7AA05A_#F3F4F6] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-[#F3F4F6] [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#7AA05A] hover:[&::-webkit-scrollbar-thumb]:bg-[#688a4c] [&::-webkit-scrollbar-thumb]:rounded-full">
                    {filteredCountries.map((c) => {
                      const isSelected = currentCountry.code === c.code;
                      return (
                        <button
                          key={c.code}
                          type="button"
                          onClick={() => {
                            setCountry(c.code);
                            setIsCountryModalOpen(false);
                          }}
                          className={`w-full p-2.5 rounded-xl flex items-center justify-between text-left transition-all cursor-pointer ${
                            isSelected
                              ? "bg-[#7AA05A]/15 border border-[#7AA05A]/30 text-[#2D5A4A]"
                              : "hover:bg-neutral-50 border border-transparent text-neutral-800"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-lg leading-none shrink-0">{c.flag}</span>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-neutral-900 truncate">{c.name}</div>
                              <div className="text-[10px] text-neutral-500">
                                <span className="font-semibold text-neutral-700">{c.currency}</span> ({c.symbol})
                              </div>
                            </div>
                          </div>
                          {isSelected && <Check size={15} className="text-[#0D4C3C] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Footer & Done Button */}
                  <div className="pt-3 mt-2 border-t border-neutral-100 flex items-center justify-between text-[11px] text-neutral-500">
                    <span className="text-[10px] text-neutral-400">Automatic freight at checkout</span>
                    <button
                      type="button"
                      onClick={() => setIsCountryModalOpen(false)}
                      className="px-4 py-1.5 rounded-lg bg-[#7AA05A] hover:bg-[#688a4c] text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Subtle Divider (Desktop only) */}
            <span className="w-px h-4 bg-neutral-200 hidden sm:block mx-1" />

            {/* Mobile Search Toggle Icon — immediately to the LEFT of Login/Admin on mobile */}
            <button
              type="button"
              onClick={() => {
                setIsMobileSearchOpen((prev) => {
                  const nextState = !prev;
                  if (nextState) {
                    setTimeout(() => {
                      mobileSearchInputRef.current?.focus();
                    }, 120);
                  } else {
                    setShowSearchDropdown(false);
                  }
                  return nextState;
                });
              }}
              className="sm:hidden w-9 h-9 rounded-full flex items-center justify-center hover:bg-neutral-100 text-neutral-800 hover:text-[#2D5A4A] transition-all cursor-pointer shrink-0"
              aria-label={isMobileSearchOpen ? "Close search" : "Open search"}
              aria-expanded={isMobileSearchOpen}
            >
              {isMobileSearchOpen ? <X size={19} /> : <Search size={19} />}
            </button>

            {/* Circular Login/Account Icon (No dropdown arrow on mobile) */}
            {user ? (() => {
              const customerAvatar = getAvatarById(user.avatarId);
              return (
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                  className="w-9 h-9 sm:w-auto sm:h-auto rounded-full flex items-center justify-center sm:gap-1.5 sm:px-2.5 sm:py-1 hover:bg-neutral-100 text-neutral-800 transition-all text-xs font-semibold group border border-transparent hover:border-neutral-200 cursor-pointer"
                  title={`Customer Account: ${user.fullName || user.email}`}
                  aria-label="Customer Account Menu"
                  aria-expanded={isUserMenuOpen}
                >
                  <img
                    src={customerAvatar.src}
                    alt={user.fullName || "Customer Avatar"}
                    className="w-7 h-7 sm:w-6 sm:h-6 rounded-full object-cover border border-[#2D5A4A]/20 shrink-0"
                  />
                  <span className="hidden md:inline text-neutral-700 group-hover:text-[#2D5A4A] font-medium max-w-[130px] truncate">
                    Hi, {user.fullName ? user.fullName.split(" ")[0].replace(/^Dr\.?\s*/i, "") : user.email?.split("@")[0]}
                  </span>
                  <ChevronDown
                    size={12}
                    className={`hidden sm:inline-block text-neutral-400 group-hover:text-neutral-600 transition-transform ${
                      isUserMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {/* Compact Customer Menu Dropdown */}
                {isUserMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl shadow-xl border border-neutral-200 py-2 z-50 animate-in fade-in slide-in-from-top-1 duration-150">
                    <div className="px-4 py-3 border-b border-neutral-100 flex items-center gap-3">
                      <img
                        src={customerAvatar.src}
                        alt={user.fullName || "Customer Avatar"}
                        className="w-10 h-10 rounded-full object-cover border border-[#7AA05A]/40 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#2D5A4A] mb-0.5">
                          WELCOME TO DR.MEDEX
                        </div>
                        <p className="text-xs font-bold text-neutral-900 truncate">
                          {user.fullName || "Customer"}
                        </p>
                        <p className="text-[11px] font-medium text-neutral-500 truncate">
                          {user.email}
                        </p>
                        {user.phone && (
                          <p className="text-[11px] font-medium text-neutral-500 truncate">
                            {user.phone}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/account"
                        onClick={() => setIsUserMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 hover:bg-neutral-50 hover:text-[#2D5A4A] font-medium transition-colors"
                      >
                        <User size={14} className="text-neutral-400" />
                        <span>Account Dashboard</span>
                      </Link>
                      <Link
                        to="/account?tab=orders"
                        onClick={() => setIsUserMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 hover:bg-neutral-50 hover:text-[#2D5A4A] font-medium transition-colors"
                      >
                        <Package size={14} className="text-neutral-400" />
                        <span>Orders & RFQ Quotes</span>
                      </Link>
                      <Link
                        to="/wishlist"
                        onClick={() => setIsUserMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 hover:bg-neutral-50 hover:text-[#2D5A4A] font-medium transition-colors"
                      >
                        <Heart size={14} className="text-neutral-400" />
                        <span>Saved Equipment</span>
                      </Link>
                    </div>

                    <div className="border-t border-neutral-100 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          setIsUserMenuOpen(false);
                          await logout();
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50 font-semibold transition-colors cursor-pointer"
                      >
                        <LogOut size={14} />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              );
            })() : isAdminAuthenticated ? (
              <Link
                to="/admin"
                className="w-9 h-9 sm:w-auto sm:h-auto rounded-full flex items-center justify-center sm:gap-1.5 sm:px-2.5 sm:py-1 bg-[#167A4A]/10 text-[#167A4A] hover:bg-[#167A4A]/20 transition-all text-xs font-bold border border-[#167A4A]/30 cursor-pointer"
                title={`Admin Platform: ${adminUser?.name || "Administrator"}`}
              >
                <ShieldCheck size={16} className="text-[#167A4A]" />
                <span className="hidden md:inline">Admin</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthModalTab("signin");
                  setIsAuthModalOpen(true);
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-neutral-100 text-neutral-800 hover:text-[#2D5A4A] transition-all cursor-pointer shrink-0"
                title="Sign In / Customer Account"
                aria-label="Sign In or Register"
              >
                <User size={19} />
              </button>
            )}

            {/* Wishlist / Favorite Icon with Count Badge (Desktop only) */}
            <Link
              to="/wishlist"
              className={`relative p-2 rounded-full hover:bg-neutral-100 transition-all hidden sm:flex ${
                location.pathname === "/wishlist" ? "text-[#2D5A4A]" : "text-neutral-800 hover:text-[#2D5A4A]"
              }`}
              title="Saved Equipment (Wishlist)"
              aria-label="Wishlist"
            >
              <Heart size={18} />
              {wishlistCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#7AA05A] text-white text-[10px] font-black flex items-center justify-center shadow-xs">
                  {wishlistCount}
                </span>
              )}
            </Link>

            {/* Shopping Cart Icon with Circular Quantity Badge */}
            <button
              onClick={openDrawer}
              className="relative w-9 h-9 rounded-full flex items-center justify-center hover:bg-neutral-100 text-neutral-800 hover:text-[#2D5A4A] transition-all cursor-pointer shrink-0"
              title="Shopping Cart"
              aria-label="Shopping Cart"
            >
              <ShoppingCart size={19} />
              {itemCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#7AA05A] text-white text-[10px] font-black flex items-center justify-center shadow-xs">
                  {itemCount}
                </span>
              )}
            </button>

            {/* Three-Dot / Overflow Menu Button (Header Quick Access - Desktop only) */}
            <div className="relative hidden sm:block" ref={overflowMenuRef}>
              <button
                type="button"
                onClick={() => setIsOverflowMenuOpen(!isOverflowMenuOpen)}
                className={`p-2 rounded-full transition-all cursor-pointer ${
                  isOverflowMenuOpen
                    ? "bg-neutral-100 text-[#2D5A4A]"
                    : "hover:bg-neutral-100 text-neutral-700 hover:text-black"
                }`}
                title="Quick navigation & preferences"
                aria-label="More navigation actions"
                aria-expanded={isOverflowMenuOpen}
              >
                <MoreVertical size={19} />
              </button>

              {/* Overflow Menu Dropdown */}
              {isOverflowMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-64 sm:w-72 max-w-[calc(100vw-1.5rem)] max-h-[80vh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-neutral-200 py-2.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150 text-neutral-900"
                  role="menu"
                  aria-label="Header Menu"
                >
                  {/* 1. Login / Account */}
                  <div className="px-3 pb-2.5 border-b border-neutral-100">
                    <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1.5 px-1 flex items-center justify-between">
                      <span>1. Account</span>
                      {user && (
                        <span className="text-3xs text-[#7AA05A] font-extrabold uppercase">Verified</span>
                      )}
                    </div>
                    {user ? (
                      <div className="space-y-1">
                        <div className="px-2.5 py-1.5 bg-neutral-50 rounded-xl border border-neutral-100">
                          <p className="text-xs font-bold text-neutral-900 truncate">
                            {user.fullName || "Customer"}
                          </p>
                          <p className="text-[10px] text-neutral-500 truncate">{user.email}</p>
                        </div>
                        <Link
                          to="/account"
                          onClick={() => setIsOverflowMenuOpen(false)}
                          className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-neutral-700 hover:text-[#2D5A4A] hover:bg-neutral-50 rounded-lg font-semibold transition-colors"
                        >
                          <User size={14} className="text-[#2D5A4A]" />
                          <span>Account Dashboard</span>
                        </Link>
                        <button
                          type="button"
                          onClick={async () => {
                            setIsOverflowMenuOpen(false);
                            await logout();
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 rounded-lg font-semibold transition-colors cursor-pointer"
                        >
                          <LogOut size={14} />
                          <span>Sign Out</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          setAuthModalTab("signin");
                          setIsAuthModalOpen(true);
                        }}
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold text-white bg-[#7AA05A] hover:bg-[#688a4c] rounded-xl transition-colors cursor-pointer shadow-xs"
                      >
                        <User size={14} className="text-white" />
                        <span>Login / Account</span>
                      </button>
                    )}
                  </div>

                  {/* 2. Currency Selector */}
                  <div className="px-3 py-2.5 border-b border-neutral-100">
                    <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1.5 px-1">
                      2. Currency Selector
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOverflowMenuOpen(false);
                        setIsCountryModalOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-neutral-50 hover:bg-[#7AA05A]/10 text-xs font-semibold text-neutral-800 transition-colors border border-neutral-200/80 cursor-pointer group"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Globe size={15} className="text-[#2D5A4A] shrink-0" />
                        <span className="truncate">{currentCountry.name}</span>
                      </span>
                      <span className="font-mono font-bold text-[#2D5A4A] shrink-0 ml-1">
                        {currentCountry.flag} {currentCurrency}
                      </span>
                    </button>
                  </div>

                  {/* 3. Wishlist / Favourites */}
                  <div className="px-3 pt-2.5 pb-2 border-b border-neutral-100">
                    <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1.5 px-1">
                      3. Wishlist / Favourites
                    </div>
                    <Link
                      to="/wishlist"
                      onClick={() => setIsOverflowMenuOpen(false)}
                      className="flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-neutral-50 text-xs font-semibold text-neutral-800 transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Heart size={15} className="text-[#7AA05A]" />
                        <span>Saved Equipment</span>
                      </span>
                      {wishlistCount > 0 ? (
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#7AA05A] text-white">
                          {wishlistCount}
                        </span>
                      ) : (
                        <span className="text-[10px] text-neutral-400">0 items</span>
                      )}
                    </Link>
                  </div>

                  {/* 4. Dynamic Equipment Categories */}
                  <div className="px-3 pt-2 pb-1">
                    <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider mb-1.5 px-1">
                      4. Equipment Categories
                    </div>
                    <div className="space-y-0.5">
                      {navCategories.map((item) => {
                        const active = isNavActive(item);
                        return (
                          <Link
                            key={item.id}
                            to={active ? "/" : item.to}
                            onClick={() => setIsOverflowMenuOpen(false)}
                            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#7AA05A]/10 hover:text-[#2D5A4A] text-xs font-semibold text-neutral-800 transition-colors"
                          >
                            <span>{item.label}</span>
                            <ChevronRight size={13} className="text-neutral-400" />
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ==============================================================
            SEARCH BAR PLACEMENT: Directly below top header on mobile (Revealed on toggle)
        ============================================================== */}
        {isMobileSearchOpen && (
          <div className="mt-2.5 sm:hidden relative animate-in fade-in slide-in-from-top-1 duration-200" ref={mobileSearchContainerRef}>
            <form onSubmit={handleSearchSubmit} className="relative w-full">
              <div className="flex items-center bg-[#F7F7F7] hover:bg-[#F2F2F2] focus-within:bg-white rounded-full border border-[#E5E5E5] focus-within:border-[#167A4A] focus-within:ring-2 focus-within:ring-[#167A4A]/20 transition-all pl-3.5 pr-1 py-1 shadow-xs">
                <Search size={16} className="text-neutral-400 mr-2 shrink-0 pointer-events-none" />
                <input
                  ref={mobileSearchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => {
                    if (searchResults.length > 0 || searchCategories.length > 0) {
                      setShowSearchDropdown(true);
                    }
                  }}
                  placeholder="Search medical equipment, models, specifications..."
                  className="w-full bg-transparent text-xs text-neutral-900 placeholder-neutral-500 focus:outline-none font-medium py-1 min-w-0"
                />
                {isSearching ? (
                  <div className="w-7 h-7 flex items-center justify-center shrink-0">
                    <div className="w-3.5 h-3.5 border-2 border-[#167A4A] border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : (
                  <button
                    type="submit"
                    aria-label="Search Catalog"
                    className="w-7 h-7 rounded-full bg-[#167A4A] hover:bg-[#13673e] text-white flex items-center justify-center shrink-0 shadow-xs transition-colors cursor-pointer"
                  >
                    <Search size={13} />
                  </button>
                )}
              </div>
            </form>

            {/* Mobile Search Results Dropdown */}
            {showSearchDropdown && (searchResults.length > 0 || searchCategories.length > 0) && (
              <div className="absolute left-0 right-0 mt-2 bg-white rounded-2xl shadow-xl border border-[#E5E5E5] overflow-hidden z-50 animate-in fade-in duration-150">
                <div className="p-2.5 border-b border-neutral-100 bg-[#F7F7F7] flex items-center justify-between text-[11px] font-bold text-neutral-500 uppercase tracking-wider">
                  <span>Search Results</span>
                  <span>{totalMatches} matching items</span>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100">
                  {searchResults.map((prod) => (
                    <Link
                      key={prod.id}
                      to={`/product/${prod.slug}`}
                      onClick={() => {
                        setShowSearchDropdown(false);
                        setIsMobileSearchOpen(false);
                      }}
                      className="px-3 py-2.5 flex items-center gap-2.5 hover:bg-neutral-50 transition-colors"
                    >
                      <img
                        src={optimizeCloudinaryUrl(prod.images?.[0] || "/placeholder.jpg", 600)}
                        alt={prod.title}
                        loading="lazy"
                        decoding="async"
                        className="w-9 h-9 rounded-lg object-contain bg-neutral-50 shrink-0 border border-neutral-200 p-0.5"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src =
                            "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=300&q=80";
                        }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-bold text-neutral-900 leading-snug break-words">
                          {prod.title}
                        </div>
                        <div className="text-[10px] text-neutral-500 capitalize">
                          {prod.category?.replace(/-/g, " ")}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                <div className="p-2 bg-neutral-50 border-t border-neutral-100 text-center">
                  <button
                    onClick={(e) => {
                      handleSearchSubmit(e);
                      setIsMobileSearchOpen(false);
                    }}
                    className="text-xs font-bold text-[#167A4A] hover:underline"
                  >
                    View all ({totalMatches}) results
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==============================================================
          CATEGORY NAVIGATION BELOW SEARCH: Horizontal Scrollable Row (Desktop/Tablet Only, Hidden on Mobile)
      ============================================================== */}
      <div className="hidden sm:block bg-[#7AA05A] relative w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-6 lg:px-8">
          <nav
            className="flex items-center justify-start lg:justify-center gap-1 xl:gap-2 py-1.5 whitespace-nowrap min-w-max lg:min-w-0"
            aria-label="Product Categories Navigation"
          >
            {navCategories.map((item) => {
              const active = isNavActive(item);
              const isMegaOpen = activeMegaMenu === item.id && item.hasSubmenu;

              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    categoryButtonRefs.current[item.id] = el;
                  }}
                  className="relative shrink-0 flex items-center"
                  onMouseEnter={() => item.hasSubmenu && handleMegaMenuEnter(item.id)}
                  onMouseLeave={() => item.hasSubmenu && handleMegaMenuLeave()}
                >
                  {/* Single unified active/hover background container for both label and arrow */}
                  <div
                    className={`group inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tracking-normal transition-all rounded-lg cursor-pointer select-none ${
                      isMegaOpen || active
                        ? "text-white font-bold bg-white/20 shadow-xs"
                        : "text-white/95 hover:text-white hover:bg-white/15 font-medium"
                    }`}
                  >
                    <Link
                      to={active ? "/" : item.to}
                      className="inline-flex items-center text-inherit hover:underline"
                    >
                      <span>{item.label}</span>
                    </Link>

                    {item.hasSubmenu && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleMegaMenu(item.id);
                        }}
                        className="inline-flex items-center justify-center p-0.5 text-inherit cursor-pointer focus:outline-none"
                        title={`Toggle ${item.label} subcategories`}
                        aria-expanded={isMegaOpen}
                        aria-label={`Toggle ${item.label} subcategories`}
                      >
                        <ChevronDown
                          size={12}
                          className={`transition-transform duration-200 shrink-0 ${
                            isMegaOpen ? "rotate-180 text-white" : "text-white/80 group-hover:text-white"
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>
      </div>

      {/* ==============================================================
          FLOATING CATEGORY DROPDOWN PANEL (Portal to document.body)
      ============================================================== */}
      {activeMegaMenu && typeof document !== "undefined" && (() => {
        const activeItem = navCategories.find((cat) => cat.id === activeMegaMenu && cat.hasSubmenu);
        if (!activeItem || !activeItem.subcategories || activeItem.subcategories.length === 0 || !dropdownPos) {
          return null;
        }

        return createPortal(
          <div
            ref={floatingDropdownRef}
            style={{
              position: "fixed",
              top: `${dropdownPos.top}px`,
              left: `${dropdownPos.left}px`,
              width: "280px",
              zIndex: 9999
            }}
            onMouseEnter={() => {
              if (megaMenuTimeoutRef.current) {
                clearTimeout(megaMenuTimeoutRef.current);
                megaMenuTimeoutRef.current = null;
              }
            }}
            onMouseLeave={handleMegaMenuLeave}
            className="animate-in fade-in slide-in-from-top-1 duration-150"
            role="menu"
            aria-label={`${activeItem.label} subcategories menu`}
          >
            <div className="bg-white rounded-2xl shadow-2xl border border-neutral-200/90 p-2 overflow-hidden text-neutral-900">
              {/* Clean, compact subcategory list without redundant headings or section counters */}
              <div className="space-y-0.5 max-h-[60vh] overflow-y-auto [scrollbar-width:thin]">
                {activeItem.subcategories.map((sub) => {
                  const isSubActive = location.search.includes(`subcategory=${sub.to.split("subcategory=")[1] || ""}`);
                  return (
                    <Link
                      key={sub.to}
                      to={sub.to}
                      onClick={() => setActiveMegaMenu(null)}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors group ${
                        isSubActive
                          ? "bg-[#7AA05A] text-white"
                          : "text-neutral-800 hover:text-[#2D5A4A] hover:bg-[#7AA05A]/10"
                      }`}
                      role="menuitem"
                    >
                      <span>{sub.label}</span>
                      <ChevronRight
                        size={13}
                        className={isSubActive ? "text-white" : "text-neutral-400 group-hover:text-[#2D5A4A] group-hover:translate-x-0.5 transition-all"}
                      />
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* ==============================================================
          MOBILE NAVIGATION DRAWER (Portal to document.body)
      ============================================================== */}
      {isMobileMenuOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50 overflow-hidden lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation Menu">
          {/* Backdrop */}
          <div
            onClick={() => setIsMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity duration-300"
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <div className="fixed inset-y-0 left-0 max-w-[85vw] w-[300px] bg-white shadow-2xl flex flex-col justify-between z-50 border-r border-[#E5E5E5] animate-in slide-in-from-left duration-300">
            {/* Header: Logo and Close (X) button */}
            <div className="p-4 border-b border-neutral-100 flex items-center justify-between bg-white shrink-0">
              <Logo variant="light-bg" showIcon={false} />
              <button
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-2 text-neutral-500 hover:text-black hover:bg-neutral-100 rounded-xl transition-colors cursor-pointer"
                aria-label="Close Navigation"
              >
                <X size={20} />
              </button>
            </div>

            {/* Scrollable Navigation Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-1">
              <div className="space-y-1 text-xs font-semibold text-neutral-800">
                {/* Quick Navigation: Home & Shop All */}
                <div className="border-b border-neutral-100 pb-1.5 mb-1.5 space-y-0.5">
                  <Link
                    to="/"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={`block py-2 px-3 rounded-xl transition-colors ${
                      location.pathname === "/"
                        ? "bg-[#7AA05A]/15 text-[#7AA05A] font-bold"
                        : "hover:bg-neutral-50 text-neutral-800"
                    }`}
                  >
                    Home
                  </Link>
                  <Link
                    to="/shop-all"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={`block py-2 px-3 rounded-xl transition-colors ${
                      location.pathname === "/shop-all" && !location.search.includes("category=")
                        ? "bg-[#7AA05A]/15 text-[#7AA05A] font-bold"
                        : "hover:bg-neutral-50 text-neutral-800"
                    }`}
                  >
                    Shop All Equipment
                  </Link>
                </div>

                <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider px-3 pt-1 pb-1">
                  Equipment Categories
                </div>

                {drawerCategories.map((item) => {
                  const active = isNavActive(item);
                  const isExpanded = expandedMobileCategory === item.id;

                  return (
                    <div key={item.id} className="border-b border-neutral-100 pb-1">
                      <div className="flex items-center justify-between gap-1">
                        <Link
                          to={item.categoryTo}
                          onClick={() => setIsMobileMenuOpen(false)}
                          className={`flex-1 flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl transition-colors ${
                            active
                              ? "bg-[#EAF5EF] text-[#145A38] border border-[#1F7A4D]/25 font-bold"
                              : "hover:bg-neutral-50 text-neutral-800"
                          }`}
                        >
                          <span className="truncate">{item.fullLabel}</span>
                          {active && (
                            <Check size={15} strokeWidth={2.5} className="text-[#167A4A] shrink-0" aria-hidden="true" />
                          )}
                        </Link>
                        {item.hasSubmenu && (
                          <button
                            type="button"
                            onClick={() => setExpandedMobileCategory(isExpanded ? null : item.id)}
                            className="p-2 text-neutral-500 hover:text-neutral-800 rounded-lg cursor-pointer shrink-0"
                            aria-expanded={isExpanded}
                            aria-label={`Toggle ${item.fullLabel} subcategories`}
                          >
                            <ChevronDown
                              size={16}
                              className={`transition-transform duration-200 ${isExpanded ? "rotate-180 text-[#167A4A]" : ""}`}
                            />
                          </button>
                        )}
                      </div>

                      {/* Mobile Submenu Accordion: Includes "All {Category Name}" + real subcategories */}
                      {isExpanded && (
                        <div className="pl-3 pr-2 py-1.5 space-y-0.5 bg-neutral-50/90 rounded-xl my-1">
                          <Link
                            to={item.categoryTo}
                            onClick={() => setIsMobileMenuOpen(false)}
                            className={`flex items-center justify-between py-1.5 px-2.5 rounded-lg text-[11px] transition-colors ${
                              active && !activeSubcategorySlug
                                ? "bg-[#EAF5EF] text-[#145A38] font-bold"
                                : "font-medium text-neutral-700 hover:text-[#167A4A] hover:bg-white"
                            }`}
                          >
                            <span>All {item.fullLabel}</span>
                            {active && !activeSubcategorySlug && (
                              <Check size={13} strokeWidth={2.5} className="text-[#167A4A] shrink-0" aria-hidden="true" />
                            )}
                          </Link>

                          {item.subcategories &&
                            item.subcategories.map((sub) => {
                              const subActive = active && activeSubcategorySlug === sub.slug.toLowerCase().trim();
                              return (
                                <Link
                                  key={sub.categoryTo}
                                  to={sub.categoryTo}
                                  onClick={() => setIsMobileMenuOpen(false)}
                                  className={`flex items-center justify-between py-1.5 px-2.5 rounded-lg text-[11px] transition-colors ${
                                    subActive
                                      ? "bg-[#EAF5EF] text-[#145A38] font-bold"
                                      : "font-medium text-neutral-700 hover:text-[#167A4A] hover:bg-white"
                                  }`}
                                >
                                  <span>• {sub.label}</span>
                                  {subActive && (
                                    <Check size={13} strokeWidth={2.5} className="text-[#167A4A] shrink-0" aria-hidden="true" />
                                  )}
                                </Link>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Additional Links */}
                <Link
                  to="/wishlist"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="flex items-center justify-between py-2 px-3 rounded-xl hover:bg-neutral-50 text-neutral-800 transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Heart size={16} className="text-[#167A4A]" />
                    <span>Saved Equipment</span>
                  </span>
                  {wishlistCount > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#EAF5EF] text-[#167A4A]">
                      {wishlistCount}
                    </span>
                  )}
                </Link>

                {/* MY DETAILS option directly below Saved Equipment */}
                <Link
                  to="/account"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="flex items-center justify-between py-2 px-3 rounded-xl hover:bg-neutral-50 text-neutral-800 transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <User size={16} className="text-[#167A4A]" />
                    <span>MY DETAILS</span>
                  </span>
                </Link>
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 py-3 border-t border-neutral-100 bg-neutral-50/70 text-[11px] font-medium text-neutral-500 text-center shrink-0">
              DR.MEDEX Global Certified Medical Equipment
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Customer Authentication Modal */}
      <CustomerAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        initialTab={authModalTab}
        onSuccess={() => setIsAuthModalOpen(false)}
      />
    </header>
  );
};
