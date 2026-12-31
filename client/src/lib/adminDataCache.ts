import { getApiUrl } from "./apiConfig";

interface CacheEntry<T = any> {
  data: T;
  fetchedAt: number;
}

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<any>>();
const STORAGE_PREFIX = "drmedex_admin_data_v1:";

export const DEFAULT_ADMIN_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

export function readAdminCache<T>(key: string, maxAgeMs?: number): T | null {
  const mem = memoryCache.get(key);
  if (mem) {
    if (maxAgeMs === undefined || Date.now() - mem.fetchedAt <= maxAgeMs) {
      return mem.data as T;
    }
  }
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed && parsed.data !== undefined) {
      memoryCache.set(key, parsed);
      if (maxAgeMs === undefined || Date.now() - parsed.fetchedAt <= maxAgeMs) {
        return parsed.data;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function getAdminCacheTimestamp(key: string): number | null {
  const mem = memoryCache.get(key);
  if (mem) return mem.fetchedAt;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry;
    return parsed?.fetchedAt || null;
  } catch {
    return null;
  }
}

export function writeAdminCache<T>(key: string, data: T): T {
  const entry: CacheEntry<T> = { data, fetchedAt: Date.now() };
  memoryCache.set(key, entry);
  try {
    const serialized = JSON.stringify(entry);
    // Guard localStorage quota (~2.5MB cap per cached slice)
    if (serialized.length < 2_500_000) {
      localStorage.setItem(STORAGE_PREFIX + key, serialized);
    }
  } catch {
    // Quota exceeded — keep fast in-memory cache without failing
  }
  return data;
}

export function invalidateAdminCache(prefixOrKey?: string): void {
  if (!prefixOrKey) {
    memoryCache.clear();
    inFlightRequests.clear();
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) toRemove.push(k);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    } catch {}
    return;
  }

  for (const k of Array.from(memoryCache.keys())) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      memoryCache.delete(k);
    }
  }
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const fullKey = localStorage.key(i);
      if (fullKey && fullKey.startsWith(STORAGE_PREFIX)) {
        const shortKey = fullKey.slice(STORAGE_PREFIX.length);
        if (shortKey === prefixOrKey || shortKey.startsWith(prefixOrKey)) {
          toRemove.push(fullKey);
        }
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {}
}

/**
 * Request-deduplicated cached Admin fetch.
 * - Returns cached data immediately if fresh unless `forceRefresh: true`.
 * - Coalesces concurrent requests for the same key into one network call.
 */
export async function fetchWithAdminCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs?: number; forceRefresh?: boolean } = {}
): Promise<T> {
  const { ttlMs = DEFAULT_ADMIN_CACHE_TTL_MS, forceRefresh = false } = options;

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
      const result = await fetcher();
      writeAdminCache(key, result);
      return result;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

let prewarmTriggered = false;

/**
 * Background pre-warm once after Admin authentication so All Products,
 * Categories, Orders, and Integrations open immediately.
 */
export async function prewarmAdminSessionData(
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>
): Promise<void> {
  if (prewarmTriggered) return;
  prewarmTriggered = true;

  try {
    await Promise.allSettled([
      fetchWithAdminCache("products_all", async () => {
        const res = await adminFetch("/api/admin/products?limit=1000");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        return d?.success && Array.isArray(d.products) ? d : null;
      }),
      fetchWithAdminCache("categories_all", async () => {
        const res = await fetch(getApiUrl("/api/categories?includeInactive=true"));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        return d?.success && Array.isArray(d.categories) ? d.categories : null;
      }),
      fetchWithAdminCache("orders_p1_ALL_ALL__newest", async () => {
        const res = await adminFetch("/api/admin/orders?page=1&limit=15&status=ALL&paymentStatus=ALL");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        return d?.success ? d : null;
      }),
      fetchWithAdminCache("integrations_overview", async () => {
        const res = await adminFetch("/api/admin/integrations/overview");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        return d?.success ? d : null;
      })
    ]);
  } catch {
    // Silent background warmup
  }
}

export function resetPrewarmFlag(): void {
  prewarmTriggered = false;
}
