import { useSyncExternalStore } from "react";
import { getApiUrl } from "./apiConfig";

interface CacheEntry<T = any> {
  data: T;
  fetchedAt: number;
}

export type StartupSyncOverallStatus = "idle" | "initializing" | "ready" | "partial" | "failed";
export type StartupServiceId =
  | "dashboard"
  | "products"
  | "categories"
  | "catalogueImages"
  | "productConfig"
  | "orders"
  | "customers"
  | "reviews"
  | "notifications"
  | "websiteContent"
  | "settings"
  | "storage"
  | "integrations"
  | "paypalHealth";

export interface StartupServiceState {
  id: StartupServiceId;
  label: string;
  critical: boolean;
  status: "idle" | "syncing" | "ready" | "failed";
  error: string | null;
  lastSuccessAt: number | null;
  usedFallback: boolean;
}

export interface AdminStartupSyncSnapshot {
  sessionKey: string | null;
  overallStatus: StartupSyncOverallStatus;
  startedAt: number | null;
  completedAt: number | null;
  totalServices: number;
  completedServices: number;
  failedServices: StartupServiceState[];
  services: Record<StartupServiceId, StartupServiceState>;
}

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<any>>();
const FALLBACK_PREFIX = "drmedex_admin_fallback_v2:";
const LAST_SUCCESS_TS_PREFIX = "drmedex_admin_ts_v2:";
const SERVICE_LAST_OK_KEY = "drmedex_admin_service_ts_v2";
const LEGACY_PREFIX = "drmedex_admin_data_v1:";

// Clean up any legacy pre-v2 auto-expiring persistent cache keys once on module load
try {
  if (typeof localStorage !== "undefined") {
    const staleKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_PREFIX)) staleKeys.push(k);
    }
    staleKeys.forEach((k) => localStorage.removeItem(k));
  }
} catch {}

/**
 * Within a single active Admin session, initialized data remains valid across
 * all sidebar navigation until manual refresh, browser reload, or logout.
 */
export const DEFAULT_ADMIN_CACHE_TTL_MS = Number.POSITIVE_INFINITY;

const SERVICE_DEFS: { id: StartupServiceId; label: string; critical: boolean }[] = [
  { id: "dashboard", label: "Dashboard & Operations", critical: true },
  { id: "products", label: "All Products", critical: true },
  { id: "categories", label: "Product Categories", critical: true },
  { id: "catalogueImages", label: "Catalogue Images", critical: true },
  { id: "productConfig", label: "Product Configuration", critical: false },
  { id: "orders", label: "All Orders", critical: true },
  { id: "customers", label: "Customers", critical: false },
  { id: "reviews", label: "Reviews", critical: false },
  { id: "notifications", label: "Notifications", critical: false },
  { id: "websiteContent", label: "Website Content", critical: false },
  { id: "settings", label: "Settings", critical: false },
  { id: "storage", label: "Storage Overview", critical: false },
  { id: "integrations", label: "API & Integration Center", critical: false },
  { id: "paypalHealth", label: "PayPal Health", critical: false }
];

function loadSavedServiceTimestamps(): Partial<Record<StartupServiceId, number>> {
  try {
    const raw = localStorage.getItem(SERVICE_LAST_OK_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveServiceTimestamp(id: StartupServiceId, ts: number): void {
  try {
    const prev = loadSavedServiceTimestamps();
    prev[id] = ts;
    localStorage.setItem(SERVICE_LAST_OK_KEY, JSON.stringify(prev));
  } catch {}
}

function buildInitialServices(): Record<StartupServiceId, StartupServiceState> {
  const savedTs = loadSavedServiceTimestamps();
  const rec = {} as Record<StartupServiceId, StartupServiceState>;
  for (const def of SERVICE_DEFS) {
    rec[def.id] = {
      id: def.id,
      label: def.label,
      critical: def.critical,
      status: "idle",
      error: null,
      lastSuccessAt: typeof savedTs[def.id] === "number" ? savedTs[def.id]! : null,
      usedFallback: false
    };
  }
  return rec;
}

let startupSnapshot: AdminStartupSyncSnapshot = {
  sessionKey: null,
  overallStatus: "idle",
  startedAt: null,
  completedAt: null,
  totalServices: SERVICE_DEFS.length,
  completedServices: 0,
  failedServices: [],
  services: buildInitialServices()
};

const syncListeners = new Set<() => void>();
const cacheListeners = new Set<(key: string) => void>();

function emitSyncUpdate(): void {
  syncListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

function emitCacheUpdate(key: string): void {
  cacheListeners.forEach((fn) => {
    try {
      fn(key);
    } catch {}
  });
}

function updateServiceState(id: StartupServiceId, patch: Partial<StartupServiceState>): void {
  const current = startupSnapshot.services[id];
  const nextService = { ...current, ...patch };
  const nextServices = { ...startupSnapshot.services, [id]: nextService };
  const all = Object.values(nextServices);
  const completedCount = all.filter((s) => s.status === "ready" || s.status === "failed").length;
  const failedList = all.filter((s) => s.status === "failed");
  const syncingAny = all.some((s) => s.status === "syncing");

  let overall: StartupSyncOverallStatus = startupSnapshot.overallStatus;
  if (syncingAny) {
    overall = "initializing";
  } else if (completedCount === SERVICE_DEFS.length) {
    if (failedList.length === 0) overall = "ready";
    else if (failedList.length === SERVICE_DEFS.length) overall = "failed";
    else overall = "partial";
  }

  startupSnapshot = {
    ...startupSnapshot,
    services: nextServices,
    completedServices: completedCount,
    failedServices: failedList,
    overallStatus: overall,
    completedAt: !syncingAny && completedCount === SERVICE_DEFS.length ? Date.now() : startupSnapshot.completedAt
  };
  emitSyncUpdate();
}

export function getAdminStartupSnapshot(): AdminStartupSyncSnapshot {
  return startupSnapshot;
}

export function subscribeAdminStartupSync(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

export function subscribeAdminCacheKey(key: string, listener: () => void): () => void {
  const wrapped = (changedKey: string) => {
    if (changedKey === key || changedKey === "*") listener();
  };
  cacheListeners.add(wrapped);
  return () => {
    cacheListeners.delete(wrapped);
  };
}

export function useAdminStartupSync(): AdminStartupSyncSnapshot {
  return useSyncExternalStore(subscribeAdminStartupSync, getAdminStartupSnapshot, getAdminStartupSnapshot);
}

/**
 * Format honest fallback status message when a service is temporarily unavailable.
 * Never returns "0" for missing metrics.
 */
export function formatUnavailableWithTimestamp(timestamp: number | string | null | undefined): string {
  if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0) {
    return `Temporarily unavailable — last successful check: ${new Date(timestamp).toLocaleString()}`;
  }
  if (typeof timestamp === "string" && timestamp.trim()) {
    const parsed = Date.parse(timestamp);
    if (!Number.isNaN(parsed)) {
      return `Temporarily unavailable — last successful check: ${new Date(parsed).toLocaleString()}`;
    }
  }
  return "Not yet recorded";
}

/**
 * Reads data ONLY from the current runtime session memoryCache (unless `maxAgeMs` expires it).
 * Because memoryCache is fresh on every browser load/re-login and stays intact across sidebar navigation,
 * page reloads automatically trigger a new startup sync while sidebar navigation stays instant.
 */
export function readAdminCache<T>(key: string, maxAgeMs: number = DEFAULT_ADMIN_CACHE_TTL_MS): T | null {
  const mem = memoryCache.get(key);
  if (mem) {
    if (!Number.isFinite(maxAgeMs) || Date.now() - mem.fetchedAt <= maxAgeMs) {
      return mem.data as T;
    }
  }
  return null;
}

/**
 * Explicitly reads preserved last-known fallback from localStorage ONLY when live recovery fails.
 */
export function readAdminFallback<T>(key: string): { data: T; fetchedAt: number } | null {
  const mem = memoryCache.get(key);
  if (mem) return { data: mem.data as T, fetchedAt: mem.fetchedAt };
  try {
    const raw = localStorage.getItem(FALLBACK_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed && parsed.data !== undefined && typeof parsed.fetchedAt === "number") {
      return { data: parsed.data, fetchedAt: parsed.fetchedAt };
    }
  } catch {}
  return null;
}

export function getAdminCacheTimestamp(key: string): number | null {
  const mem = memoryCache.get(key);
  if (mem) return mem.fetchedAt;
  try {
    const raw = localStorage.getItem(LAST_SUCCESS_TS_PREFIX + key);
    const num = raw ? Number(raw) : NaN;
    return Number.isFinite(num) ? num : null;
  } catch {
    return null;
  }
}

export function writeAdminCache<T>(key: string, data: T): T {
  const now = Date.now();
  const entry: CacheEntry<T> = { data, fetchedAt: now };
  memoryCache.set(key, entry);
  try {
    localStorage.setItem(LAST_SUCCESS_TS_PREFIX + key, String(now));
    const serialized = JSON.stringify(entry);
    if (serialized.length < 1_800_000) {
      localStorage.setItem(FALLBACK_PREFIX + key, serialized);
    }
  } catch {
    // Keep memory cache fast even if localStorage quota is tight
  }
  emitCacheUpdate(key);
  return data;
}

export function invalidateAdminCache(prefixOrKey?: string): void {
  if (!prefixOrKey) {
    memoryCache.clear();
    inFlightRequests.clear();
    emitCacheUpdate("*");
    return;
  }

  for (const k of Array.from(memoryCache.keys())) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      memoryCache.delete(k);
    }
  }
  emitCacheUpdate(prefixOrKey);
}

async function fetchWithTimeout(
  fetcher: (signal: AbortSignal) => Promise<any>,
  timeoutMs: number
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Request-deduplicated cached Admin fetch.
 * - Returns active-session cached data immediately unless `forceRefresh: true`.
 * - Coalesces concurrent requests (including React StrictMode / simultaneous startup sync + page mount)
 *   into a single network request.
 */
export async function fetchWithAdminCache<T>(
  key: string,
  fetcher: (signal?: AbortSignal) => Promise<T>,
  options: { ttlMs?: number; forceRefresh?: boolean; timeoutMs?: number } = {}
): Promise<T> {
  const { ttlMs = DEFAULT_ADMIN_CACHE_TTL_MS, forceRefresh = false, timeoutMs = 18000 } = options;

  if (!forceRefresh) {
    const fresh = readAdminCache<T>(key, ttlMs);
    if (fresh !== null) {
      return fresh;
    }
  }

  if (!forceRefresh && inFlightRequests.has(key)) {
    return inFlightRequests.get(key) as Promise<T>;
  }

  const promise = (async () => {
    try {
      const result = await fetchWithTimeout((sig) => fetcher(sig), timeoutMs);
      if (result !== null && result !== undefined) {
        writeAdminCache(key, result);
      }
      return result;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

type AdminFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

let activeStartupSessionKey: string | null = null;
let activeStartupPromise: Promise<AdminStartupSyncSnapshot> | null = null;

async function runSingleServiceSync(
  serviceId: StartupServiceId,
  adminFetch: AdminFetchFn,
  forceRefresh: boolean
): Promise<void> {
  updateServiceState(serviceId, { status: "syncing", error: null, usedFallback: false });

  const execWithRetry = async <T,>(fn: () => Promise<T>, retries = 1): Promise<T> => {
    try {
      return await fn();
    } catch (err: any) {
      if (retries > 0 && !String(err?.message || "").includes("HTTP 401") && !String(err?.message || "").includes("HTTP 403")) {
        await new Promise((r) => setTimeout(r, 350));
        return execWithRetry(fn, retries - 1);
      }
      throw err;
    }
  };

  try {
    await execWithRetry(async () => {
      switch (serviceId) {
        case "dashboard": {
          await fetchWithAdminCache(
            "dashboard_overview",
            async (signal) => {
              const res = await adminFetch(`/api/admin/dashboard${forceRefresh ? `?_t=${Date.now()}&refresh=1` : ""}`, { signal });
              if (!res.ok) throw new Error(`Dashboard HTTP ${res.status}`);
              const j = await res.json();
              if (!j?.success) throw new Error(j?.message || "Dashboard response invalid");
              if (Array.isArray(j.categories) && j.categories.length > 0 && !readAdminCache("categories_all")) {
                writeAdminCache("categories_all", j.categories);
              }
              return j;
            },
            { forceRefresh }
          );
          break;
        }

        case "products": {
          await fetchWithAdminCache(
            "products_all",
            async (signal) => {
              const res = await adminFetch(`/api/admin/products?limit=1000${forceRefresh ? `&_t=${Date.now()}&refresh=1` : ""}`, { signal });
              if (!res.ok) throw new Error(`Products HTTP ${res.status}`);
              const j = await res.json();
              if (!j?.success || !Array.isArray(j.products)) throw new Error(j?.message || "Products response invalid");
              return j;
            },
            { forceRefresh }
          );
          break;
        }

        case "categories": {
          await Promise.all([
            fetchWithAdminCache(
              "categories_all",
              async (signal) => {
                const res = await fetch(getApiUrl(`/api/categories?includeInactive=true${forceRefresh ? `&_t=${Date.now()}` : ""}`), { signal });
                if (!res.ok) throw new Error(`Public categories HTTP ${res.status}`);
                const j = await res.json();
                if (!j?.success || !Array.isArray(j.categories)) throw new Error("Invalid public categories response");
                return j.categories;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "categories_admin_stats",
              async (signal) => {
                const res = await adminFetch("/api/admin/categories", { signal });
                if (!res.ok) throw new Error(`Admin categories HTTP ${res.status}`);
                const j = await res.json();
                if (!j?.success || !Array.isArray(j.categories)) throw new Error("Invalid admin categories response");
                return j.categories;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "catalogue_hierarchy",
              async (signal) => {
                const res = await adminFetch("/api/admin/catalogue/hierarchy", { signal });
                if (!res.ok) throw new Error(`Hierarchy HTTP ${res.status}`);
                const j = await res.json();
                return j?.success && j.hierarchy ? j.hierarchy : {};
              },
              { forceRefresh }
            )
          ]);
          break;
        }

        case "catalogueImages": {
          await fetchWithAdminCache(
            "catalogue_images_initial",
            async (signal) => {
              const res = await adminFetch(
                `/api/admin/catalogue-images?offset=0&limit=16&reviewStatus=CORRECT&includeUsage=0${forceRefresh ? "&refresh=1" : ""}`,
                { signal }
              );
              if (!res.ok) throw new Error(`Catalogue Images HTTP ${res.status}`);
              const j = await res.json();
              if (!j?.success) throw new Error(j?.message || "Catalogue Images failed");
              return {
                items: j.items || [],
                catalogueMetrics: j.catalogueMetrics || null,
                cloudinaryAccount: j.cloudinaryAccount || null,
                totals: j.totals || null
              };
            },
            { forceRefresh }
          );
          break;
        }

        case "productConfig": {
          await fetchWithAdminCache(
            "product_config",
            async (signal) => {
              const res = await adminFetch("/api/admin/product-configuration", { signal });
              if (!res.ok) throw new Error(`Product Configuration HTTP ${res.status}`);
              const j = await res.json();
              if (!j?.success || !j.config) throw new Error("Invalid product configuration");
              return j.config;
            },
            { forceRefresh }
          );
          break;
        }

        case "orders": {
          await Promise.all([
            fetchWithAdminCache(
              "orders_p1_ALL_ALL____newest",
              async (signal) => {
                const res = await adminFetch("/api/admin/orders?page=1&limit=15&status=ALL&paymentStatus=ALL&sortBy=newest", { signal });
                if (!res.ok) throw new Error(`Orders HTTP ${res.status}`);
                const j = await res.json();
                if (!j?.success) throw new Error("Orders response invalid");
                return j;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "orders_shiprocket_status",
              async (signal) => {
                const res = await adminFetch("/api/admin/orders/shiprocket/status", { signal });
                if (!res.ok) return null;
                return res.json();
              },
              { forceRefresh }
            ).catch(() => null)
          ]);
          break;
        }

        case "customers": {
          await Promise.all([
            fetchWithAdminCache(
              "customers_p1_all_recent_",
              async (signal) => {
                const res = await adminFetch("/api/admin/customers?page=1&limit=15&status=all&sortBy=recent", { signal });
                if (!res.ok) throw new Error(`Customers HTTP ${res.status}`);
                const j = await res.json();
                if (!j?.success) throw new Error("Customers response invalid");
                return j;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "customer_activity_p1_",
              async (signal) => {
                const res = await adminFetch("/api/admin/customer-activity?page=1&limit=20", { signal });
                if (!res.ok) return { success: true, activities: [], total: 0, totalPages: 1 };
                return res.json();
              },
              { forceRefresh }
            ).catch(() => null)
          ]);
          break;
        }

        case "reviews": {
          await fetchWithAdminCache(
            "reviews_ALL",
            async (signal) => {
              const res = await adminFetch("/api/admin/reviews?status=ALL", { signal });
              if (!res.ok) throw new Error(`Reviews HTTP ${res.status}`);
              const j = await res.json();
              if (!j?.success) throw new Error("Reviews response invalid");
              return j;
            },
            { forceRefresh }
          );
          break;
        }

        case "notifications": {
          await fetchWithAdminCache(
            "notifications_overview",
            async (signal) => {
              const [statsRes, histRes, subRes] = await Promise.all([
                adminFetch("/api/admin/notifications/stats", { signal }),
                adminFetch("/api/admin/notifications/history", { signal }),
                adminFetch("/api/admin/notifications/subscribers?limit=50", { signal })
              ]);
              if (!statsRes.ok && !histRes.ok) {
                throw new Error(`Notifications HTTP ${statsRes.status || histRes.status}`);
              }
              const statsData = statsRes.ok ? await statsRes.json().catch(() => ({})) : {};
              const histData = histRes.ok ? await histRes.json().catch(() => ({})) : {};
              const subData = subRes.ok ? await subRes.json().catch(() => ({})) : {};
              return {
                stats: statsData.stats || { totalSubscribers: 0, orderSubscribers: 0, websiteSubscribers: 0, marketingSubscribers: 0, totalSentNotifications: 0 },
                history: Array.isArray(histData.history) ? histData.history : [],
                subscribers: Array.isArray(subData.subscribers) ? subData.subscribers : []
              };
            },
            { forceRefresh }
          );
          break;
        }

        case "websiteContent": {
          await fetchWithAdminCache(
            "website_content_overview",
            async (signal) => {
              const [companyRes, polRes, pagesRes] = await Promise.all([
                adminFetch("/api/admin/company-settings", { signal }),
                fetch(getApiUrl("/api/policies"), { signal }),
                adminFetch("/api/admin/policy-pages", { signal })
              ]);
              if (!companyRes.ok && !pagesRes.ok) {
                throw new Error(`Website Content HTTP ${companyRes.status || pagesRes.status}`);
              }
              const cData = companyRes.ok ? await companyRes.json().catch(() => null) : null;
              const pData = polRes.ok ? await polRes.json().catch(() => null) : null;
              const pgData = pagesRes.ok ? await pagesRes.json().catch(() => null) : null;
              return {
                companySettings: cData?.success && cData.settings ? cData.settings : null,
                policies: pData?.success && pData.policies ? pData.policies : null,
                policyPages: pgData?.success && Array.isArray(pgData.pages) ? pgData.pages : []
              };
            },
            { forceRefresh }
          );
          break;
        }

        case "settings": {
          await Promise.all([
            fetchWithAdminCache(
              "settings_fx",
              async (signal) => {
                const res = await fetch(getApiUrl("/api/currency/rates"), { signal });
                return res.ok ? res.json() : null;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "settings_shipping",
              async (signal) => {
                const res = await adminFetch("/api/admin/shipping-config", { signal });
                if (!res.ok) throw new Error(`Shipping config HTTP ${res.status}`);
                const j = await res.json();
                return j?.config || null;
              },
              { forceRefresh }
            ),
            fetchWithAdminCache(
              "settings_markets",
              async (signal) => {
                const res = await adminFetch("/api/admin/markets", { signal });
                if (!res.ok) throw new Error(`Markets HTTP ${res.status}`);
                const j = await res.json();
                return j?.success && Array.isArray(j.markets) ? j.markets : [];
              },
              { forceRefresh }
            )
          ]);
          break;
        }

        case "storage": {
          await fetchWithAdminCache(
            "storage_summary",
            async (signal) => {
              const res = await adminFetch("/api/admin/storage/summary", { signal });
              const j = await res.json().catch(() => ({}));
              if (!res.ok || !j?.success) {
                throw new Error(j?.message || `Storage metrics HTTP ${res.status}`);
              }
              return {
                measuredAt: j.measuredAt || null,
                pendingDeletionsCount: j.pendingDeletionsCount || 0,
                databaseStorage: j.databaseStorage,
                imageStorage: j.imageStorage
              };
            },
            { forceRefresh, timeoutMs: 14000 }
          );
          break;
        }

        case "integrations": {
          await fetchWithAdminCache(
            "integrations_overview",
            async (signal) => {
              const res = await adminFetch("/api/admin/integrations/overview", { signal });
              const j = await res.json().catch(() => ({}));
              if (!res.ok || !j?.success) {
                throw new Error(j?.message || `Integration Center HTTP ${res.status}`);
              }
              return j;
            },
            { forceRefresh, timeoutMs: 14000 }
          );
          break;
        }

        case "paypalHealth": {
          await fetchWithAdminCache(
            "paypal_health_overview",
            async (signal) => {
              const [sumRes, incRes] = await Promise.all([
                adminFetch("/api/admin/paypal-health/summary", { signal }),
                adminFetch("/api/admin/integrations/incidents?provider=paypal", { signal }).catch(() => null)
              ]);
              if (!sumRes.ok) {
                throw new Error(`PayPal Health HTTP ${sumRes.status}`);
              }
              const sumJson = await sumRes.json().catch(() => null);
              const incJson = incRes && incRes.ok ? await incRes.json().catch(() => null) : null;
              const cachedInt = readAdminCache<any>("integrations_overview");
              const paypalRow = Array.isArray(cachedInt?.integrations)
                ? cachedInt.integrations.find((i: any) => i.id === "paypal") || null
                : null;
              return {
                report: sumJson?.success ? sumJson.report : null,
                provider: paypalRow,
                incidents: Array.isArray(incJson?.incidents) ? incJson.incidents : []
              };
            },
            { forceRefresh, timeoutMs: 14000 }
          );
          break;
        }
      }
    }, 1);

    const now = Date.now();
    saveServiceTimestamp(serviceId, now);
    updateServiceState(serviceId, {
      status: "ready",
      error: null,
      lastSuccessAt: now,
      usedFallback: false
    });
  } catch (err: any) {
    const errMsg = err?.name === "AbortError" ? "Request timed out" : err?.message || "Service request failed";
    const keyMap: Record<StartupServiceId, string> = {
      dashboard: "dashboard_overview",
      products: "products_all",
      categories: "categories_admin_stats",
      catalogueImages: "catalogue_images_initial",
      productConfig: "product_config",
      orders: "orders_p1_ALL_ALL____newest",
      customers: "customers_p1_all_recent_",
      reviews: "reviews_ALL",
      notifications: "notifications_overview",
      websiteContent: "website_content_overview",
      settings: "settings_markets",
      storage: "storage_summary",
      integrations: "integrations_overview",
      paypalHealth: "paypal_health_overview"
    };
    const fb = readAdminFallback(keyMap[serviceId]);
    if (fb && !memoryCache.has(keyMap[serviceId])) {
      memoryCache.set(keyMap[serviceId], { data: fb.data, fetchedAt: fb.fetchedAt });
      emitCacheUpdate(keyMap[serviceId]);
    }
    updateServiceState(serviceId, {
      status: "failed",
      error: errMsg,
      usedFallback: Boolean(fb)
    });
  }
}

/**
 * Runs ONE complete, centralized startup initialization sequence per authenticated Admin session.
 * - Safe against React StrictMode, rerenders, and sidebar navigation.
 * - Wave 1 (core DB: Dashboard, Products, Categories, Catalogue Images) loads first in parallel.
 * - Wave 2 (Orders, Product Config, Customers, Reviews, Notifications, Content, Settings, Storage, Integrations, PayPal Health)
 *   loads immediately afterward without blocking the UI.
 */
export async function runAdminStartupSync(
  adminFetch: AdminFetchFn,
  options: { sessionKey: string; forceRefresh?: boolean }
): Promise<AdminStartupSyncSnapshot> {
  const { sessionKey, forceRefresh = false } = options;

  if (!forceRefresh && activeStartupSessionKey === sessionKey && activeStartupPromise) {
    return activeStartupPromise;
  }
  if (!forceRefresh && activeStartupSessionKey === sessionKey && (startupSnapshot.overallStatus === "ready" || startupSnapshot.overallStatus === "partial")) {
    return startupSnapshot;
  }

  activeStartupSessionKey = sessionKey;
  if (forceRefresh) {
    memoryCache.clear();
    inFlightRequests.clear();
  }

  const resetServices = buildInitialServices();
  for (const def of SERVICE_DEFS) {
    resetServices[def.id].status = "syncing";
  }

  startupSnapshot = {
    sessionKey,
    overallStatus: "initializing",
    startedAt: Date.now(),
    completedAt: null,
    totalServices: SERVICE_DEFS.length,
    completedServices: 0,
    failedServices: [],
    services: resetServices
  };
  emitSyncUpdate();

  const execPromise = (async () => {
    try {
      // Wave 1: Critical Dashboard, Products, Categories & Catalogue Images in parallel
      await Promise.allSettled([
        runSingleServiceSync("dashboard", adminFetch, forceRefresh),
        runSingleServiceSync("products", adminFetch, forceRefresh),
        runSingleServiceSync("categories", adminFetch, forceRefresh),
        runSingleServiceSync("catalogueImages", adminFetch, forceRefresh)
      ]);

      // Wave 2: All remaining management modules & external integration health in parallel
      // (Integrations runs alongside PayPal Health; if integrations finishes first PayPal Health reuses it cleanly)
      await Promise.allSettled([
        runSingleServiceSync("productConfig", adminFetch, forceRefresh),
        runSingleServiceSync("orders", adminFetch, forceRefresh),
        runSingleServiceSync("customers", adminFetch, forceRefresh),
        runSingleServiceSync("reviews", adminFetch, forceRefresh),
        runSingleServiceSync("notifications", adminFetch, forceRefresh),
        runSingleServiceSync("websiteContent", adminFetch, forceRefresh),
        runSingleServiceSync("settings", adminFetch, forceRefresh),
        runSingleServiceSync("storage", adminFetch, forceRefresh),
        runSingleServiceSync("integrations", adminFetch, forceRefresh).then(() =>
          runSingleServiceSync("paypalHealth", adminFetch, forceRefresh)
        )
      ]);

      // Hydrate PayPal Health & Catalogue Images Cloudinary usage if Integrations or Storage arrived
      const storageSnap = readAdminCache<any>("storage_summary");
      const catGal = readAdminCache<any>("catalogue_images_initial");
      if (storageSnap?.imageStorage?.connected && catGal && !catGal.cloudinaryAccount) {
        writeAdminCache("catalogue_images_initial", {
          ...catGal,
          cloudinaryAccount: {
            measuredAt: storageSnap.measuredAt,
            plan: storageSnap.imageStorage.plan,
            totalAccountObjects: storageSnap.imageStorage.totalStoredImages,
            totalOriginalAssets: storageSnap.imageStorage.totalOriginalAssets,
            derivedTransformAssets: storageSnap.imageStorage.derivedTransformAssets,
            transformationsUsage: storageSnap.imageStorage.transformationsUsed,
            verifiedProductImages: catGal.catalogueMetrics?.verifiedOriginalImages ?? 0,
            storageBytes: storageSnap.imageStorage.storageUsedBytes,
            bandwidthBytes: storageSnap.imageStorage.bandwidthUsedBytes,
            creditsUsed: storageSnap.imageStorage.creditsUsed,
            creditsLimit: storageSnap.imageStorage.creditsLimit
          }
        });
      }
    } finally {
      activeStartupPromise = null;
    }
    return startupSnapshot;
  })();

  activeStartupPromise = execPromise;
  return execPromise;
}

export async function retryAdminServiceSync(
  serviceId: StartupServiceId,
  adminFetch: AdminFetchFn
): Promise<void> {
  await runSingleServiceSync(serviceId, adminFetch, true);
}

export async function retryFailedAdminServices(adminFetch: AdminFetchFn): Promise<void> {
  const failed = startupSnapshot.failedServices.map((s) => s.id);
  if (failed.length === 0) return;
  await Promise.allSettled(failed.map((id) => runSingleServiceSync(id, adminFetch, true)));
}

/**
 * Legacy helper name kept compatible — delegates to runAdminStartupSync.
 */
export async function prewarmAdminSessionData(
  adminFetch: AdminFetchFn,
  sessionKey = "default-admin-session"
): Promise<AdminStartupSyncSnapshot> {
  return runAdminStartupSync(adminFetch, { sessionKey });
}

export function resetPrewarmFlag(): void {
  activeStartupSessionKey = null;
  activeStartupPromise = null;
  startupSnapshot = {
    sessionKey: null,
    overallStatus: "idle",
    startedAt: null,
    completedAt: null,
    totalServices: SERVICE_DEFS.length,
    completedServices: 0,
    failedServices: [],
    services: buildInitialServices()
  };
  emitSyncUpdate();
}
