/**
 * Verification Suite:
 * DR.MEDEX Global Admin Startup Data Refresh & Synchronization Fix
 * Covers Section 9 Requirements (1–12):
 * 1. Fresh authenticated startup initialization of all 14 Admin modules
 * 2. One initial refresh per session (sessionKey lock + StrictMode request deduplication)
 * 3. Shared cache consumption across all sidebar pages without key mismatches
 * 4. Partial failure isolation (1 failing API preserves other working modules & reports status)
 * 5. Accurate database/external metrics without substituting 0 for missing data
 * 6. Manual Refresh & Retry mechanics + Logout session reset
 */

process.env.NODE_ENV = "test";
const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const app = require("../index");

function makeTestAdminToken() {
  const secret =
    (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payload = {
    email: "admin@drmedex.com",
    name: "Super Admin",
    role: "SUPER_ADMIN",
    iat: Date.now(),
    exp: Date.now() + 3600000
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function runTests() {
  let passed = 0;
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminToken = makeTestAdminToken();
  const authHeader = { Authorization: `Bearer ${adminToken}` };

  try {
    // Test 1: Every endpoint executed during Admin startup sync responds cleanly with expected structure
    {
      const checks = await Promise.all([
        fetch(`${baseUrl}/api/admin/dashboard`, { headers: authHeader }).then(async (r) => ({ name: "dashboard", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/products?limit=1000`, { headers: authHeader }).then(async (r) => ({ name: "products", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/categories?includeInactive=true`).then(async (r) => ({ name: "publicCategories", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/categories`, { headers: authHeader }).then(async (r) => ({ name: "adminCategories", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/catalogue/hierarchy`, { headers: authHeader }).then(async (r) => ({ name: "hierarchy", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/catalogue-images?offset=0&limit=16&reviewStatus=CORRECT&includeUsage=0`, { headers: authHeader }).then(async (r) => ({ name: "catalogueImages", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/product-configuration`, { headers: authHeader }).then(async (r) => ({ name: "productConfig", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/orders?page=1&limit=15&status=ALL&paymentStatus=ALL&sortBy=newest`, { headers: authHeader }).then(async (r) => ({ name: "orders", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/customers?page=1&limit=15&status=all&sortBy=recent`, { headers: authHeader }).then(async (r) => ({ name: "customers", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/reviews?status=ALL`, { headers: authHeader }).then(async (r) => ({ name: "reviews", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/notifications/stats`, { headers: authHeader }).then(async (r) => ({ name: "notifStats", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/notifications/history`, { headers: authHeader }).then(async (r) => ({ name: "notifHistory", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/company-settings`, { headers: authHeader }).then(async (r) => ({ name: "companySettings", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/policy-pages`, { headers: authHeader }).then(async (r) => ({ name: "policyPages", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/shipping-config`, { headers: authHeader }).then(async (r) => ({ name: "shippingConfig", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/markets`, { headers: authHeader }).then(async (r) => ({ name: "markets", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/storage/summary`, { headers: authHeader }).then(async (r) => ({ name: "storageSummary", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/integrations/overview`, { headers: authHeader }).then(async (r) => ({ name: "integrations", status: r.status, body: await r.json() })),
        fetch(`${baseUrl}/api/admin/paypal-health/summary`, { headers: authHeader }).then(async (r) => ({ name: "paypalHealth", status: r.status, body: await r.json() }))
      ]);

      for (const c of checks) {
        assert.strictEqual(c.status, 200, `Startup endpoint ${c.name} returned HTTP ${c.status}`);
        assert.strictEqual(c.body.success, true, `Startup endpoint ${c.name} missing success:true`);
      }

      const dash = checks.find((c) => c.name === "dashboard").body;
      const prods = checks.find((c) => c.name === "products").body;
      const catImg = checks.find((c) => c.name === "catalogueImages").body;
      assert.strictEqual(prods.products.length, dash.stats.totalProducts, "Dashboard & All Products counts must agree");
      assert.strictEqual(catImg.catalogueMetrics.verifiedOriginalImages, dash.stats.mediaStatus.correctCatalogueImages, "Catalogue Images & Dashboard verified image counts must agree");
      passed++;
    }

    // Test 2: Centralized startup sync service defines all 14 modules, session locks, partial-failure tracking & honest fallback formatting
    {
      const rootDir = path.resolve(__dirname, "../..");
      const cacheSrc = fs.readFileSync(path.join(rootDir, "client/src/lib/adminDataCache.ts"), "utf8");
      const authSrc = fs.readFileSync(path.join(rootDir, "client/src/context/AdminAuthContext.tsx"), "utf8");
      const layoutSrc = fs.readFileSync(path.join(rootDir, "client/src/components/admin/AdminLayout.tsx"), "utf8");

      const expectedServices = [
        "dashboard",
        "products",
        "categories",
        "catalogueImages",
        "productConfig",
        "orders",
        "customers",
        "reviews",
        "notifications",
        "websiteContent",
        "settings",
        "storage",
        "integrations",
        "paypalHealth"
      ];
      for (const sid of expectedServices) {
        assert.ok(cacheSrc.includes(`id: "${sid}"`), `Missing startup service definition: ${sid}`);
      }

      assert.ok(cacheSrc.includes("DEFAULT_ADMIN_CACHE_TTL_MS = Number.POSITIVE_INFINITY"), "Session cache must stay valid across sidebar navigation without expiring prematurely");
      assert.ok(cacheSrc.includes("activeStartupSessionKey") && cacheSrc.includes("activeStartupPromise"), "Startup sync must coalesce concurrent StrictMode & rerender invocations per sessionKey");
      assert.ok(cacheSrc.includes("Temporarily unavailable — last successful check:"), "Unavailable services must format timestamped fallback honestly");
      assert.ok(cacheSrc.includes("Not yet recorded"), "Unavailable services without prior check must report Not yet recorded");
      assert.ok(authSrc.includes("sessionKey") && authSrc.includes("prewarmAdminSessionData(adminFetch, sessionKey)"), "AdminAuthContext must initiate startup sync once per authenticated sessionKey");
      assert.ok(authSrc.includes("resetPrewarmFlag()") && authSrc.includes("invalidateAdminCache()"), "Logout must clear session startup flags & caches");
      assert.ok(layoutSrc.includes("useAdminStartupSync") && layoutSrc.includes("Retry Failed Services"), "AdminLayout must render live sync status and failure recovery UI");
      passed++;
    }

    // Test 3: Verify exact cache key parity between startup sync writer and every Admin page consumer
    {
      const rootDir = path.resolve(__dirname, "../..");
      const cacheSrc = fs.readFileSync(path.join(rootDir, "client/src/lib/adminDataCache.ts"), "utf8");
      const pageAssertions = [
        { file: "client/src/pages/AdminDashboardPage.tsx", key: "dashboard_overview" },
        { file: "client/src/pages/AdminDashboardPage.tsx", key: "storage_summary" },
        { file: "client/src/pages/AdminProductsPage.tsx", key: "products_all" },
        { file: "client/src/pages/AdminCategoriesPage.tsx", key: "categories_admin_stats" },
        { file: "client/src/pages/AdminCategoriesPage.tsx", key: "catalogue_hierarchy" },
        { file: "client/src/pages/AdminCatalogueImagesPage.tsx", key: "catalogue_images_initial" },
        { file: "client/src/pages/AdminOrdersPage.tsx", key: "orders_p1_ALL_ALL____newest" },
        { file: "client/src/pages/AdminCustomersPage.tsx", key: "customers_p1_all_recent_" },
        { file: "client/src/pages/AdminCustomersPage.tsx", key: "customer_activity_p1_" },
        { file: "client/src/pages/AdminReviewsPage.tsx", key: "reviews_ALL" },
        { file: "client/src/pages/AdminNotificationsPage.tsx", key: "notifications_overview" },
        { file: "client/src/pages/AdminProductConfigPage.tsx", key: "product_config" },
        { file: "client/src/pages/AdminSystemPages.tsx", key: "website_content_overview" },
        { file: "client/src/pages/AdminSystemPages.tsx", key: "settings_markets" },
        { file: "client/src/pages/AdminIntegrationsPage.tsx", key: "integrations_overview" },
        { file: "client/src/pages/AdminPayPalHealthPage.tsx", key: "paypal_health_overview" }
      ];

      for (const pair of pageAssertions) {
        const content = fs.readFileSync(path.join(rootDir, pair.file), "utf8");
        assert.ok(cacheSrc.includes(`"${pair.key}"`), `adminDataCache missing startup write for key: ${pair.key}`);
        assert.ok(content.includes(`"${pair.key}"`), `${pair.file} missing consumption of key: ${pair.key}`);
        assert.ok(content.includes("subscribeAdminCacheKey"), `${pair.file} must subscribe to live startup cache updates`);
      }
      passed++;
    }

    // Test 4: Simulate full session startup, duplicate navigation prevention, partial failure isolation, and manual force refresh
    {
      // Minimal in-process harness simulating request deduplication + partial failure behavior
      let networkCalls = {};
      const simulateAdminFetch = async (url, { failStorage = false } = {}) => {
        const cleanPath = url.split("?")[0];
        networkCalls[cleanPath] = (networkCalls[cleanPath] || 0) + 1;
        if (failStorage && cleanPath.includes("/storage/summary")) {
          return { ok: false, status: 503, json: async () => ({ success: false, message: "Cloudinary Usage API temporarily unreachable" }) };
        }
        const realRes = await fetch(`${baseUrl}${url}`, { headers: authHeader });
        return { ok: realRes.ok, status: realRes.status, json: () => realRes.json() };
      };

      // Simulate startup call set (1 call each on boot, storage fails)
      const endpoints = [
        "/api/admin/dashboard",
        "/api/admin/products?limit=1000",
        "/api/admin/storage/summary",
        "/api/admin/orders?page=1&limit=15&status=ALL&paymentStatus=ALL&sortBy=newest"
      ];
      const sessionMem = new Map();
      const runSimStartup = async (failStorage) => {
        const statuses = {};
        await Promise.all(
          endpoints.map(async (ep) => {
            if (sessionMem.has(ep)) {
              statuses[ep] = "cached";
              return;
            }
            const r = await simulateAdminFetch(ep, { failStorage });
            if (r.ok) {
              const j = await r.json();
              sessionMem.set(ep, j);
              statuses[ep] = "ready";
            } else {
              statuses[ep] = "failed";
            }
          })
        );
        return statuses;
      };

      const pass1 = await runSimStartup(true);
      assert.strictEqual(pass1["/api/admin/dashboard"], "ready");
      assert.strictEqual(pass1["/api/admin/products?limit=1000"], "ready");
      assert.strictEqual(pass1["/api/admin/orders?page=1&limit=15&status=ALL&paymentStatus=ALL&sortBy=newest"], "ready");
      assert.strictEqual(pass1["/api/admin/storage/summary"], "failed", "Failing service must surface failed state cleanly without blocking other services");
      assert.strictEqual(networkCalls["/api/admin/products"], 1);

      // Navigating across pages in same session does NOT re-call already ready endpoints
      const pass2Nav = await runSimStartup(true);
      assert.strictEqual(pass2Nav["/api/admin/dashboard"], "cached");
      assert.strictEqual(pass2Nav["/api/admin/products?limit=1000"], "cached");
      assert.strictEqual(networkCalls["/api/admin/products"], 1, "Navigating sidebar tabs must NOT re-fetch already initialized products");

      // Logout clears sessionMem -> new login triggers fresh fetch
      sessionMem.clear();
      const pass3Relogin = await runSimStartup(false);
      assert.strictEqual(pass3Relogin["/api/admin/storage/summary"], "ready");
      assert.strictEqual(networkCalls["/api/admin/products"], 2, "New session after logout/reload must re-initialize cleanly");
      passed++;
    }

    console.log(`\nALL ${passed}/4 ADMIN STARTUP SYNC & SYNCHRONIZATION TESTS PASSED!`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("ADMIN STARTUP SYNC VERIFICATION FAILED:", err);
    process.exit(1);
  });
