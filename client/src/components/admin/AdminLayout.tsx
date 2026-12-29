import React, { useState, useEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Activity,
  Package,
  Plus,
  Layers,
  Settings,
  ShoppingCart,
  Users,
  Image as ImageIcon,
  Star,
  FileText,
  Clock,
  ExternalLink,
  LogOut,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  Search,
  CheckCircle2,
  Sliders,
  ShieldCheck,
  Bell,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  EyeOff,
  AlertTriangle
} from "lucide-react";
import { useAdminAuth } from "../../context/AdminAuthContext";

type DesktopSidebarMode = "expanded" | "collapsed" | "hidden";
const SIDEBAR_STORAGE_KEY = "drmedex_admin_sidebar_mode";
const SIDEBAR_LAST_VISIBLE_KEY = "drmedex_admin_sidebar_last_visible";
const SIDEBAR_WIDTH_STORAGE_KEY = "drmedex_admin_sidebar_width";
const DEFAULT_SIDEBAR_WIDTH = 256;
const COLLAPSED_SIDEBAR_WIDTH = 72;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 380;

function getMaxAllowedSidebarWidth(): number {
  if (typeof window === "undefined") return MAX_SIDEBAR_WIDTH;
  return Math.max(MIN_SIDEBAR_WIDTH + 40, Math.min(MAX_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.4)));
}

function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.round(Math.min(getMaxAllowedSidebarWidth(), Math.max(MIN_SIDEBAR_WIDTH, width)));
}

interface AdminLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  breadcrumbs?: { label: string; href?: string }[];
  titleClassName?: string;
  subtitleClassName?: string;
  mainClassName?: string;
  headerClassName?: string;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  children,
  title,
  subtitle,
  actions,
  breadcrumbs,
  titleClassName,
  subtitleClassName,
  mainClassName,
  headerClassName
}) => {
  const { adminUser, isAuthenticated, isLoading, logout, adminFetch } = useAdminAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Mobile sidebar state
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Desktop collapsible / hideable / resizable sidebar state (persisted in localStorage)
  const [sidebarMode, setSidebarMode] = useState<DesktopSidebarMode>(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "collapsed" || saved === "hidden" || saved === "expanded") {
        return saved;
      }
    } catch {}
    return "expanded";
  });

  const [lastVisibleMode, setLastVisibleMode] = useState<"expanded" | "collapsed">(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_LAST_VISIBLE_KEY);
      if (saved === "collapsed" || saved === "expanded") {
        return saved;
      }
      const mode = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (mode === "collapsed") return "collapsed";
    } catch {}
    return "expanded";
  });

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 0) {
          return clampSidebarWidth(parsed);
        }
      }
    } catch {}
    return DEFAULT_SIDEBAR_WIDTH;
  });

  const [isResizing, setIsResizing] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const resizeOriginRef = useRef<{ startX: number; startWidth: number }>({
    startX: 0,
    startWidth: DEFAULT_SIDEBAR_WIDTH
  });
  const sidebarWidthRef = useRef<number>(sidebarWidth);
  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(min-width: 1024px)");
    const syncViewport = () => {
      setIsDesktopViewport(mql.matches);
      if (mql.matches) {
        setSidebarWidth((prev) => clampSidebarWidth(prev));
      }
    };
    syncViewport();
    mql.addEventListener("change", syncViewport);
    return () => mql.removeEventListener("change", syncViewport);
  }, []);

  const updateSidebarMode = (nextMode: DesktopSidebarMode) => {
    setSidebarMode(nextMode);
    if (nextMode === "expanded" || nextMode === "collapsed") {
      setLastVisibleMode(nextMode);
      try {
        localStorage.setItem(SIDEBAR_LAST_VISIBLE_KEY, nextMode);
      } catch {}
    }
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, nextMode);
    } catch {}
  };

  const restorePreviousSidebarMode = () => {
    updateSidebarMode(lastVisibleMode);
  };

  const persistSidebarWidth = (width: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)));
    } catch {}
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDesktopViewport || sidebarMode !== "expanded") return;
    e.preventDefault();
    e.stopPropagation();
    resizeOriginRef.current = {
      startX: e.clientX,
      startWidth: sidebarWidthRef.current
    };
    setIsResizing(true);
  };

  useEffect(() => {
    if (!isResizing) return;

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onPointerMove = (ev: PointerEvent) => {
      const delta = ev.clientX - resizeOriginRef.current.startX;
      const nextWidth = clampSidebarWidth(resizeOriginRef.current.startWidth + delta);
      sidebarWidthRef.current = nextWidth;
      setSidebarWidth(nextWidth);
    };

    const stopResizing = () => {
      setIsResizing(false);
      persistSidebarWidth(sidebarWidthRef.current);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);
    window.addEventListener("blur", stopResizing);

    return () => {
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
      window.removeEventListener("blur", stopResizing);
    };
  }, [isResizing]);

  // Close mobile drawer when route changes or Escape pressed
  useEffect(() => {
    setIsMobileSidebarOpen(false);
  }, [location.pathname, location.search]);

  // Prevent background scrolling when mobile drawer is open and support Escape key
  useEffect(() => {
    if (!isMobileSidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMobileSidebarOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isMobileSidebarOpen]);

  // Products submenu state (expanded by default if on a products page)
  const isProductsActive =
    location.pathname.startsWith("/admin/products") ||
    location.pathname.startsWith("/admin/categories") ||
    location.pathname.startsWith("/admin/product-configuration");
  const [isProductsExpanded, setIsProductsExpanded] = useState(true);

  // Audit modal state
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  // Global search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [devMaintAlerts, setDevMaintAlerts] = useState<any[]>([]);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const mobileSearchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAuditModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsAuditModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAuditModalOpen]);

  // Protected route check: redirect unauthenticated access to standard customer sign-in with safe return URL
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      const returnUrl = encodeURIComponent(location.pathname + location.search);
      navigate(`/account/signin?redirect=${returnUrl}`, { state: { from: location }, replace: true });
    }
  }, [isLoading, isAuthenticated, navigate, location]);

  // Persistent Admin Notification Check for Developer Maintenance Required
  useEffect(() => {
    if (!isAuthenticated || location.pathname === "/admin/integrations") {
      if (location.pathname === "/admin/integrations") setDevMaintAlerts([]);
      return;
    }
    let cancelled = false;
    adminFetch("/api/admin/integrations/overview")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json?.developerMaintenanceRequired && Array.isArray(json.developerAlerts)) {
          setDevMaintAlerts(json.developerAlerts);
        } else if (!cancelled) {
          setDevMaintAlerts([]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, adminFetch, location.pathname]);

  // Debounced real-time global admin search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await adminFetch(`/api/admin/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success) {
            setSearchResults(data.results || []);
            setSelectedIndex(0);
          }
        }
      } catch (err) {
        console.error("Global search error:", err);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, adminFetch]);

  // Click outside listener for search dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktopSearch = searchContainerRef.current?.contains(target);
      const inMobileSearch = mobileSearchContainerRef.current?.contains(target);
      if (!inDesktopSearch && !inMobileSearch) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (searchResults.length > 0 ? (prev + 1) % searchResults.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (searchResults.length > 0 ? (prev - 1 + searchResults.length) % searchResults.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (searchResults.length > 0 && searchResults[selectedIndex]) {
        const target = searchResults[selectedIndex];
        setIsSearchOpen(false);
        setSearchQuery("");
        navigate(target.url);
      } else if (searchQuery.trim()) {
        setIsSearchOpen(false);
        navigate(`/admin/products?search=${encodeURIComponent(searchQuery.trim())}`);
      }
    } else if (e.key === "Escape") {
      setIsSearchOpen(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch (e) {
      console.error("Logout error:", e);
    } finally {
      localStorage.removeItem("drmedex_admin_session_token");
      localStorage.removeItem("drmedex_admin_user");
      localStorage.removeItem("drmedex_admin_token");
      localStorage.removeItem("drmedex_customer_profile");
      navigate("/admin/login", { replace: true });
    }
  };

  const loadAuditLogs = async () => {
    setIsLoadingLogs(true);
    setIsAuditModalOpen(true);
    try {
      const res = await adminFetch("/api/admin/audit-logs");
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setAuditLogs(data.logs || []);
        }
      }
    } catch (e) {
      console.error("Failed to load audit logs:", e);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center text-[#2D5A4A]">
        <div className="w-10 h-10 border-3 border-[#2D5A4A] border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-xs font-mono font-bold tracking-widest uppercase text-[#2D5A4A]">
          Loading DR.MEDEX Platform...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  const isCurrentRoute = (path: string) => {
    if (path === "/admin") return location.pathname === "/admin";
    return location.pathname === path || location.pathname.startsWith(path + "/");
  };

  const isCollapsed = sidebarMode === "collapsed" && !isMobileSidebarOpen;
  const isAllProductsRoute =
    location.pathname === "/admin/products" ||
    (location.pathname.startsWith("/admin/products/") && location.pathname.endsWith("/edit"));
  const activeSidebarWidth = sidebarMode === "collapsed" ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth;
  const activeMainPadding = sidebarMode === "hidden" ? 0 : activeSidebarWidth;

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-neutral-900 flex antialiased overflow-x-clip">
      {/* ============================================================ */}
      {/* 1. CLEAN WHITE & MOSS GREEN COLLAPSIBLE / MOBILE SIDEBAR     */}
      {/* ============================================================ */}
      <aside
        aria-label="Admin Navigation Sidebar"
        data-sidebar-mode={sidebarMode}
        data-sidebar-width={isDesktopViewport ? activeSidebarWidth : undefined}
        style={isDesktopViewport ? { width: `${activeSidebarWidth}px` } : undefined}
        className={`fixed inset-y-0 left-0 z-50 w-[min(85vw,18rem)] lg:w-64 bg-white border-r border-neutral-200 flex flex-col justify-between admin-safe-top admin-safe-bottom ${
          isResizing ? "transition-none" : "transition-all duration-200"
        } ${
          sidebarMode === "hidden" ? "lg:-translate-x-full" : "lg:translate-x-0"
        } text-neutral-900 shadow-sm ${
          isMobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Sidebar Header / Brand + Collapse/Hide Controls */}
        <div
          className={`h-16 border-b border-neutral-200 flex items-center bg-white shrink-0 ${
            isCollapsed ? "px-2 justify-center" : "px-4 justify-between"
          }`}
        >
          {isCollapsed ? (
            <button
              type="button"
              onClick={() => updateSidebarMode("expanded")}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="w-10 h-10 rounded-lg bg-[#F2F7EE] border border-[#7AA05A]/50 text-[#2D5A4A] flex flex-col items-center justify-center shadow-2xs hover:bg-[#7AA05A] hover:text-white transition-all cursor-pointer"
            >
              <PanelLeftOpen size={17} />
            </button>
          ) : (
            <Link to="/admin" className="flex flex-col items-start justify-center min-w-0">
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-black uppercase tracking-wider bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/50 leading-none">
                ADMIN CONSOLE
              </span>
              <span className="text-base font-black tracking-widest uppercase leading-none mt-1 truncate">
                <span className="text-[#2D5A4A]">DR.</span>
                <span className="text-[#7AA05A]">MEDEX</span>
              </span>
            </Link>
          )}

          {/* Desktop Collapse & Hide Controls */}
          {!isCollapsed && (
            <div className="hidden lg:flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => updateSidebarMode("collapsed")}
                title="Collapse sidebar to icons"
                aria-label="Collapse sidebar"
                className="p-1.5 text-neutral-500 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-md transition-colors cursor-pointer"
              >
                <PanelLeftClose size={16} />
              </button>
              <button
                type="button"
                onClick={() => updateSidebarMode("hidden")}
                title="Hide sidebar"
                aria-label="Hide sidebar"
                className="p-1.5 text-neutral-500 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-md transition-colors cursor-pointer"
              >
                <EyeOff size={15} />
              </button>
            </div>
          )}

          {/* Mobile Drawer Close Button (44px touch target) */}
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(false)}
            aria-label="Close navigation drawer"
            className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center text-neutral-600 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-lg transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Navigation Items (Scrollable) */}
        <div className={`flex-1 overflow-y-auto py-4 sm:py-5 space-y-5 bg-white ${isCollapsed ? "px-2" : "px-3.5"}`}>
          {/* Main Group */}
          <div>
            {!isCollapsed && (
              <div className="text-[10px] font-bold font-mono tracking-widest uppercase text-neutral-400 px-3 mb-2">
                Management
              </div>
            )}
            <nav className="space-y-1">
              {/* Dashboard */}
              <Link
                to="/admin"
                title="Dashboard"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`flex items-center admin-touch-target ${isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"} rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <LayoutDashboard size={16} className={isCurrentRoute("/admin") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Dashboard</span>
              </Link>

              {/* Products Group (Expandable) */}
              <div>
                <button
                  type="button"
                  title="Products Menu"
                  onClick={() => setIsProductsExpanded(!isProductsExpanded)}
                  className={`w-full flex items-center admin-touch-target ${
                    isCollapsed ? "justify-center px-2 py-2.5" : "justify-between px-3 py-2.5"
                  } rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    isProductsActive
                      ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold"
                      : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Package size={16} className={isProductsActive ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                    <span className={isCollapsed ? "sr-only" : ""}>Products</span>
                  </div>
                  {!isCollapsed && (
                    isProductsExpanded ? <ChevronDown size={14} className="text-neutral-600" /> : <ChevronRight size={14} className="text-neutral-600" />
                  )}
                </button>

                {/* Submenu */}
                {isProductsExpanded && (
                  <div
                    className={
                      isCollapsed
                        ? "mt-1 pt-1 border-t border-neutral-200 space-y-1 flex flex-col items-center"
                        : "mt-1 ml-4 pl-3 border-l border-[#7AA05A]/30 space-y-1"
                    }
                  >
                    <Link
                      to="/admin/products"
                      title="All Products"
                      onClick={() => setIsMobileSidebarOpen(false)}
                      className={`${
                        isCollapsed ? "p-2 flex items-center justify-center" : "flex items-center px-3 py-2 admin-touch-target"
                      } rounded-md text-xs font-medium transition-colors ${
                        isAllProductsRoute
                          ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-2 border-[#7AA05A]"
                          : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                      }`}
                    >
                      {isCollapsed ? <Package size={14} className="shrink-0" /> : null}
                      <span className={isCollapsed ? "sr-only" : ""}>All Products</span>
                    </Link>

                    <Link
                      to="/admin/products/new"
                      title="Add Product"
                      onClick={() => setIsMobileSidebarOpen(false)}
                      className={`flex items-center ${
                        isCollapsed ? "justify-center p-2" : "justify-between px-3 py-2 admin-touch-target"
                      } rounded-md text-xs font-medium transition-colors ${
                        location.pathname === "/admin/products/new"
                          ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-2 border-[#7AA05A]"
                          : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                      }`}
                    >
                      <span className={isCollapsed ? "sr-only" : ""}>Add Product</span>
                      <Plus size={isCollapsed ? 14 : 13} className="text-[#C62828] shrink-0" />
                    </Link>

                    <Link
                      to="/admin/categories"
                      title="Categories & Taxonomy"
                      onClick={() => setIsMobileSidebarOpen(false)}
                      className={`flex items-center ${
                        isCollapsed ? "justify-center p-2" : "justify-between px-3 py-2 admin-touch-target"
                      } rounded-md text-xs font-medium transition-colors ${
                        location.pathname === "/admin/categories"
                          ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-2 border-[#7AA05A]"
                          : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                      }`}
                    >
                      {isCollapsed ? <Layers size={14} className="shrink-0" /> : null}
                      <span className={isCollapsed ? "sr-only" : ""}>Categories</span>
                      {!isCollapsed && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40 rounded font-bold">
                          Taxonomy
                        </span>
                      )}
                    </Link>

                    <Link
                      to="/admin/product-configuration"
                      title="Product Configuration"
                      onClick={() => setIsMobileSidebarOpen(false)}
                      className={`flex items-center ${
                        isCollapsed ? "justify-center p-2" : "gap-2 px-3 py-2 admin-touch-target"
                      } rounded-md text-xs font-medium transition-colors ${
                        isCurrentRoute("/admin/product-configuration")
                          ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-2 border-[#7AA05A]"
                          : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                      }`}
                    >
                      {isCollapsed ? <Sliders size={14} className="shrink-0" /> : null}
                      <span className={isCollapsed ? "sr-only" : ""}>Product Configuration</span>
                    </Link>
                  </div>
                )}
              </div>

              {/* Orders */}
              <Link
                to="/admin/orders"
                title="All Orders"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "justify-between px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  location.pathname.startsWith("/admin/orders")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <div className="flex items-center gap-3">
                  <ShoppingCart size={16} className={location.pathname.startsWith("/admin/orders") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                  <span className={isCollapsed ? "sr-only" : ""}>All Orders</span>
                </div>
                {!isCollapsed && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40 rounded font-bold">
                    Live
                  </span>
                )}
              </Link>

              {/* Customers */}
              <Link
                to="/admin/customers"
                title="Customers"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/customers")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Users size={16} className={isCurrentRoute("/admin/customers") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Customers</span>
              </Link>

              {/* Media Library */}
              <Link
                to="/admin/media"
                title="Media Library"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/media")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <ImageIcon size={16} className={isCurrentRoute("/admin/media") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Media Library</span>
              </Link>

              {/* Reviews */}
              <Link
                to="/admin/reviews"
                title="Reviews"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/reviews")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Star size={16} className={isCurrentRoute("/admin/reviews") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Reviews</span>
              </Link>

              {/* Push Notifications */}
              <Link
                to="/admin/notifications"
                title="Notifications"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/notifications")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Bell size={16} className={isCurrentRoute("/admin/notifications") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Notifications</span>
              </Link>
            </nav>
          </div>

          {/* System Group */}
          <div>
            {!isCollapsed && (
              <div className="text-[10px] font-bold font-mono tracking-widest uppercase text-neutral-400 px-3 mb-2">
                System
              </div>
            )}
            <nav className="space-y-1">
              {/* Storage Management */}
              <Link
                to="/admin/storage"
                title="Storage Management"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/storage")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Database size={16} className="text-[#2D5A4A] shrink-0" />
                <span className={isCollapsed ? "sr-only" : ""}>Storage Management</span>
              </Link>

              {/* Website Content */}
              <Link
                to="/admin/website-content"
                title="Website Content"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/website-content")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <FileText size={16} className={isCurrentRoute("/admin/website-content") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Website Content</span>
              </Link>

              {/* Settings */}
              <Link
                to="/admin/settings"
                title="Settings"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/settings")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Settings size={16} className={isCurrentRoute("/admin/settings") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Settings</span>
              </Link>

              {/* Audit Trail */}
              <Link
                to="/admin/audit-logs"
                title="Audit Trail"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/audit-logs")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Clock size={16} className={isCurrentRoute("/admin/audit-logs") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Audit Trail</span>
              </Link>

              {/* PayPal Health & Diagnostics */}
              <Link
                to="/admin/paypal-health"
                title="PayPal Health & Diagnostics"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/paypal-health")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <Activity size={16} className={isCurrentRoute("/admin/paypal-health") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>PayPal Health</span>
              </Link>

              {/* Authentication & Service Migration */}
              <Link
                to="/admin/migration"
                title="Auth Migration"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/migration")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <ShieldCheck size={16} className={isCurrentRoute("/admin/migration") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                <span className={isCollapsed ? "sr-only" : ""}>Auth Migration</span>
              </Link>

              {/* API & Integration Center */}
              <Link
                to="/admin/integrations"
                title="API & Integration Center"
                onClick={() => setIsMobileSidebarOpen(false)}
                className={`w-full flex items-center admin-touch-target ${
                  isCollapsed ? "justify-center px-2 py-2.5" : "justify-between px-3 py-2.5"
                } rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentRoute("/admin/integrations")
                    ? "bg-[#F2F7EE] text-[#2D5A4A] font-bold border-l-[3px] border-[#7AA05A]"
                    : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-100"
                }`}
              >
                <div className="flex items-center gap-3">
                  <Sliders size={16} className={isCurrentRoute("/admin/integrations") ? "text-[#2D5A4A] shrink-0" : "text-neutral-600 shrink-0"} />
                  <span className={isCollapsed ? "sr-only" : ""}>API & Integration Center</span>
                </div>
                {!isCollapsed && devMaintAlerts.length > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-red-100 text-red-700 font-bold">
                    {devMaintAlerts.length}
                  </span>
                )}
              </Link>
            </nav>
          </div>
        </div>

        {/* Sidebar Footer (Storefront Link + Profile + Collapse/Hide footer in collapsed mode) */}
        <div className={`border-t border-neutral-200 space-y-2.5 bg-white ${isCollapsed ? "p-2" : "p-4"}`}>
          {isCollapsed ? (
            <>
              <button
                type="button"
                onClick={() => updateSidebarMode("hidden")}
                title="Hide sidebar completely"
                aria-label="Hide sidebar"
                className="w-full flex items-center justify-center p-2 rounded-lg text-neutral-600 hover:text-black hover:bg-neutral-100 transition-colors cursor-pointer"
              >
                <EyeOff size={15} />
              </button>
              <a
                href="https://dr-medex.vercel.app"
                target="_blank"
                rel="noopener noreferrer"
                title="Live Storefront"
                className="w-full flex items-center justify-center p-2 rounded-lg text-neutral-800 bg-neutral-50 border border-neutral-300 hover:bg-neutral-100 transition-colors"
              >
                <ExternalLink size={14} className="text-neutral-600" />
              </a>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign Out"
                className="w-full flex items-center justify-center p-2 text-neutral-500 hover:text-black hover:bg-neutral-100 rounded-md transition-colors cursor-pointer"
              >
                <LogOut size={15} className="text-neutral-700" />
              </button>
            </>
          ) : (
            <>
              <a
                href="https://dr-medex.vercel.app"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold text-neutral-800 bg-neutral-50 border border-neutral-300 hover:bg-neutral-100 transition-colors shadow-2xs"
              >
                <span>Live Storefront</span>
                <ExternalLink size={13} className="text-neutral-600" />
              </a>

              <div className="pt-2 border-t border-neutral-200 flex items-center justify-between">
                <div className="truncate pr-2">
                  <div className="text-xs font-bold text-neutral-900 truncate">{adminUser?.name || "Admin"}</div>
                  <div className="text-[10px] text-neutral-500 font-mono truncate">{adminUser?.email}</div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign Out"
                  className="p-1.5 text-neutral-500 hover:text-black hover:bg-neutral-100 rounded-md transition-colors cursor-pointer"
                >
                  <LogOut size={15} className="text-neutral-700" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Safari-Style Draggable Right-Edge Resize Divider (Desktop Expanded Mode) */}
        {sidebarMode === "expanded" && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            title="Drag to resize sidebar (double-click to reset)"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={() => {
              setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              persistSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                const step = e.key === "ArrowRight" ? 12 : -12;
                const next = clampSidebarWidth(sidebarWidthRef.current + step);
                setSidebarWidth(next);
                persistSidebarWidth(next);
              }
            }}
            className={`hidden lg:flex absolute top-0 right-0 bottom-0 w-2.5 -mr-1.5 z-50 cursor-col-resize items-center justify-center group select-none touch-none ${
              isResizing ? "bg-[#2D5A4A]/10" : ""
            }`}
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                isResizing
                  ? "bg-[#2D5A4A]"
                  : "bg-transparent group-hover:bg-[#2D5A4A]/60"
              }`}
            />
          </div>
        )}
      </aside>

      {/* Mobile Backdrop */}
      {isMobileSidebarOpen && (
        <div
          onClick={() => setIsMobileSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-2xs lg:hidden"
        />
      )}

      {/* ============================================================ */}
      {/* 2. MAIN ADMIN CONTENT CONTAINER                              */}
      {/* ============================================================ */}
      <div
        style={isDesktopViewport ? { paddingLeft: `${activeMainPadding}px` } : undefined}
        className={`flex-1 flex flex-col min-w-0 ${
          isResizing ? "transition-none" : "transition-[padding] duration-200"
        }`}
      >
        {/* Top Header Bar — Clean White with Moss Green Accent */}
        <header className="min-h-[4rem] bg-white border-b border-neutral-200 sticky top-0 z-30 text-neutral-900 shadow-2xs admin-safe-top">
          <div className="h-16 flex items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              {/* Mobile Hamburger Drawer Button (44px touch target) */}
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={isMobileSidebarOpen}
                className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center text-neutral-700 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <Menu size={20} />
              </button>

              {/* Desktop Reopen / Cycle Sidebar Toggle */}
              {sidebarMode === "hidden" ? (
                <button
                  type="button"
                  onClick={restorePreviousSidebarMode}
                  aria-label="Show Sidebar"
                  className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23463a] text-white text-xs font-bold shadow-2xs transition-all cursor-pointer shrink-0"
                >
                  <PanelLeftOpen size={15} />
                  <span>Show Sidebar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => updateSidebarMode(sidebarMode === "expanded" ? "collapsed" : "expanded")}
                  title={sidebarMode === "expanded" ? "Collapse sidebar" : "Expand sidebar"}
                  aria-label={sidebarMode === "expanded" ? "Collapse sidebar" : "Expand sidebar"}
                  className="hidden lg:inline-flex p-1.5 text-neutral-600 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  {sidebarMode === "expanded" ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
                </button>
              )}

              {/* Breadcrumb Navigation */}
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 sm:gap-2 text-xs text-neutral-500 font-medium min-w-0 truncate">
                <Link to="/admin" className="hover:text-[#2D5A4A] text-neutral-600 transition-colors shrink-0">Admin</Link>
                <span className="text-neutral-300 shrink-0">/</span>
                {breadcrumbs && breadcrumbs.length > 0 ? (
                  breadcrumbs.map((b, i) => (
                    <React.Fragment key={i}>
                      {b.href ? (
                        <Link to={b.href} className="hover:text-[#2D5A4A] text-neutral-600 transition-colors truncate">{b.label}</Link>
                      ) : (
                        <span className="text-neutral-900 font-semibold truncate">{b.label}</span>
                      )}
                      {i < breadcrumbs.length - 1 && <span className="text-neutral-300 shrink-0">/</span>}
                    </React.Fragment>
                  ))
                ) : (
                  <span className="text-neutral-900 font-semibold truncate">{title}</span>
                )}
              </nav>
            </div>

            {/* Right Header Actions: Mobile Search Toggle, Desktop Global Search, Storefront, Audit Log, Admin Profile */}
            <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
              {/* Mobile Search Trigger (44px touch target) */}
              <button
                type="button"
                onClick={() => {
                  setIsMobileSearchOpen((v) => !v);
                  setIsSearchOpen(true);
                }}
                aria-label="Toggle admin search"
                aria-expanded={isMobileSearchOpen}
                className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center text-neutral-600 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-lg transition-colors cursor-pointer"
              >
                <Search size={18} />
              </button>

              {/* Desktop Functional Global Admin Search */}
              <div ref={searchContainerRef} className="hidden md:flex items-center relative">
                <Search size={14} className="absolute left-3 text-neutral-400 z-10" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsSearchOpen(true);
                  }}
                  onFocus={() => {
                    if (searchQuery.trim()) setIsSearchOpen(true);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Global admin search..."
                  aria-label="Global admin search"
                  className="pl-9 pr-8 py-1.5 bg-neutral-100 border border-neutral-300 rounded-lg text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-[#7AA05A] focus:ring-1 focus:ring-[#7AA05A] focus:bg-white w-48 lg:w-64 xl:w-72 transition-all"
                />
                {isSearching && (
                  <div className="absolute right-3 w-3 h-3 border-2 border-[#7AA05A] border-t-transparent rounded-full animate-spin" />
                )}
                {searchQuery && !isSearching && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchResults([]);
                      setIsSearchOpen(false);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 text-neutral-400 hover:text-black p-0.5 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}

                {/* Search Results Dropdown */}
                {isSearchOpen && searchQuery.trim() && (
                  <div className="absolute top-full right-0 w-80 lg:w-96 mt-2 bg-white border border-neutral-200 rounded-xl shadow-xl overflow-hidden z-50 max-h-96 overflow-y-auto divide-y divide-neutral-100 text-neutral-900">
                    {isSearching && searchResults.length === 0 ? (
                      <div className="p-4 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                        <div className="w-3 h-3 border-2 border-[#7AA05A] border-t-transparent rounded-full animate-spin" />
                        <span>Searching catalogue &amp; system...</span>
                      </div>
                    ) : searchResults.length === 0 ? (
                      <div className="p-4 text-center text-xs text-neutral-500">
                        No admin records found matching &ldquo;{searchQuery}&rdquo;
                      </div>
                    ) : (
                      searchResults.map((item, idx) => {
                        const isSelected = idx === selectedIndex;
                        return (
                          <div
                            key={`${item.type}-${item.id}-${idx}`}
                            onClick={() => {
                              setIsSearchOpen(false);
                              setSearchQuery("");
                              navigate(item.url);
                            }}
                            onMouseEnter={() => setSelectedIndex(idx)}
                            className={`px-4 py-3 flex items-start gap-3 cursor-pointer transition-colors ${
                              isSelected ? "bg-[#F2F7EE] border-l-4 border-[#7AA05A]" : "hover:bg-neutral-50"
                            }`}
                          >
                            <div className="mt-0.5 text-neutral-600 shrink-0">
                              {item.type === "product" && <Package size={14} className="text-[#7AA05A]" />}
                              {(item.type === "category" || item.type === "subcategory" || item.type === "equipment-type") && (
                                <Layers size={14} className="text-[#2D5A4A]" />
                              )}
                              {item.type === "order" && <ShoppingCart size={14} className="text-[#7AA05A]" />}
                              {item.type === "customer" && <Users size={14} className="text-[#2D5A4A]" />}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-neutral-900 truncate">{item.title}</span>
                                <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 border border-neutral-200 shrink-0">
                                  {item.type}
                                </span>
                              </div>
                              <div className="text-[11px] text-neutral-500 truncate mt-0.5">{item.subtitle}</div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Storefront Button */}
              <a
                href="https://dr-medex.vercel.app"
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-800 bg-neutral-50 border border-neutral-300 hover:border-[#7AA05A] hover:text-[#2D5A4A] transition-colors"
              >
                <span>Storefront</span>
                <ExternalLink size={12} className="text-[#7AA05A]" />
              </a>

              {/* Notifications / Audit Log (44px mobile touch target) */}
              <button
                type="button"
                onClick={loadAuditLogs}
                className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center p-2 text-neutral-600 hover:text-[#2D5A4A] hover:bg-[#F2F7EE] rounded-lg transition-colors relative cursor-pointer"
                title="Audit Log & Notifications"
                aria-label="Open Audit Log & Notifications"
              >
                <Clock size={17} />
                <span className="absolute top-2.5 right-2.5 lg:top-1.5 lg:right-1.5 w-2 h-2 bg-[#7AA05A] rounded-full ring-2 ring-white" />
              </button>

              {/* Administrator Profile */}
              <div className="flex items-center gap-1.5 sm:gap-2 pl-2 sm:pl-3 border-l border-neutral-200">
                <div className="w-8 h-8 rounded-full bg-[#2D5A4A] border border-[#7AA05A]/40 flex items-center justify-center font-bold text-xs text-white shadow-2xs shrink-0">
                  {adminUser?.name ? adminUser.name.charAt(0).toUpperCase() : "R"}
                </div>
                <div className="hidden xl:block text-left">
                  <div className="text-xs font-bold text-neutral-900 leading-none">{adminUser?.name || "Roshan"}</div>
                  <div className="text-[10px] text-neutral-500 font-mono leading-tight mt-0.5">{adminUser?.role || "DR.MEDEX Super Admin"}</div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign Out"
                  aria-label="Sign out of Admin Console"
                  className="min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 flex items-center justify-center p-1.5 text-neutral-500 hover:text-[#C62828] hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                >
                  <LogOut size={15} />
                </button>
              </div>
            </div>
          </div>

          {/* Expandable Mobile Global Search Bar (< md) */}
          {isMobileSearchOpen && (
            <div ref={mobileSearchContainerRef} className="md:hidden px-3 pb-3 pt-1 border-t border-neutral-100 bg-white relative">
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsSearchOpen(true);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search products, orders, customers..."
                  aria-label="Mobile global admin search"
                  className="w-full pl-9 pr-9 py-2.5 bg-neutral-100 border border-neutral-300 rounded-xl text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-[#7AA05A] focus:bg-white"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchResults([]);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-black"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {isSearchOpen && searchQuery.trim() && (
                <div className="mt-2 bg-white border border-neutral-200 rounded-xl shadow-lg max-h-72 overflow-y-auto divide-y divide-neutral-100">
                  {isSearching && searchResults.length === 0 ? (
                    <div className="p-3 text-center text-xs text-neutral-500">Searching...</div>
                  ) : searchResults.length === 0 ? (
                    <div className="p-3 text-center text-xs text-neutral-500">
                      No matching records for &ldquo;{searchQuery}&rdquo;
                    </div>
                  ) : (
                    searchResults.map((item, idx) => (
                      <button
                        type="button"
                        key={`mob-${item.type}-${item.id}-${idx}`}
                        onClick={() => {
                          setIsSearchOpen(false);
                          setIsMobileSearchOpen(false);
                          setSearchQuery("");
                          navigate(item.url);
                        }}
                        className="w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 hover:bg-[#F2F7EE]"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-neutral-900 truncate">{item.title}</span>
                            <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 shrink-0">
                              {item.type}
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500 truncate mt-0.5">{item.subtitle}</div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </header>

        {/* Page Heading & Actions Strip — Clean White */}
        <div className={`border-b border-neutral-200 px-3.5 sm:px-6 lg:px-8 py-4 sm:py-5 ${headerClassName || "bg-white text-neutral-900"}`}>
          <div className="max-w-[1600px] mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
            <div className="min-w-0">
              <h1 className={`text-lg sm:text-2xl font-black tracking-tight break-words ${titleClassName || "text-neutral-900"}`}>
                {title}
              </h1>
              {subtitle && (
                <p className={`text-xs mt-1 leading-relaxed ${subtitleClassName || "text-neutral-500"}`}>
                  {subtitle}
                </p>
              )}
            </div>

            {actions && <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">{actions}</div>}
          </div>
        </div>

        {/* Main Page Content Body — Clean Neutral Surface */}
        <main className={`flex-1 px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6 lg:py-8 ${mainClassName || "bg-[#F8F9FA]"}`}>
          <div className="max-w-[1600px] mx-auto min-w-0 space-y-4">
            {devMaintAlerts.length > 0 && (
              <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 text-red-800">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Developer Maintenance Required: </span>
                    <span>
                      {devMaintAlerts[0]?.providerName} ({devMaintAlerts[0]?.errorTitle}). Contact developer to resolve and restore normal operation.
                    </span>
                  </div>
                </div>
                <Link
                  to="/admin/integrations?tab=support"
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold text-[11px]"
                >
                  Open Integration Center
                </Link>
              </div>
            )}
            {children}
          </div>
        </main>
      </div>

      {/* ============================================================ */}
      {/* 3. AUDIT TRAIL MODAL (RESPONSIVE SHEET ON MOBILE)            */}
      {/* ============================================================ */}
      {isAuditModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Administrative Audit Trail"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsAuditModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white text-neutral-900 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full border border-neutral-200 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[85vh] admin-safe-bottom">
            <div className="px-4 sm:px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <div className="flex items-center gap-2">
                <Clock size={16} className="text-[#2D5A4A]" />
                <h3 className="font-bold text-sm uppercase tracking-wider font-mono text-neutral-900">
                  Administrative Audit Trail
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAuditModalOpen(false)}
                aria-label="Close audit trail modal"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center text-neutral-500 hover:text-black p-1 rounded-lg cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto flex-1 divide-y divide-neutral-100">
              {isLoadingLogs ? (
                <div className="py-12 text-center text-xs text-neutral-500">Loading audit records...</div>
              ) : auditLogs.length === 0 ? (
                <div className="py-12 text-center text-xs text-neutral-500">No actions recorded in audit session yet.</div>
              ) : (
                auditLogs.map((log: any, idx: number) => (
                  <div key={idx} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-1 sm:gap-4 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-neutral-900 font-mono break-words">{log.action}</div>
                      <div className="text-[11px] text-neutral-500 mt-0.5 break-all">
                        By {log.adminEmail} • Target: {log.targetId || "System"}
                      </div>
                    </div>
                    <div className="text-[10px] font-mono text-neutral-400 shrink-0">
                      {new Date(log.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-4 sm:px-6 py-3 border-t border-neutral-200 bg-neutral-50 flex justify-end">
              <button
                type="button"
                onClick={() => setIsAuditModalOpen(false)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 bg-[#2D5A4A] hover:bg-[#23463a] text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                Close Audit Log
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
