/**
 * Regression & Security Verification Suite:
 * DR.MEDEX Admin Panel Simplification, Performance & Functionality Upgrade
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
  const authHeaders = {
    Authorization: `Bearer ${adminToken}`,
    "Content-Type": "application/json"
  };

  try {
    // Test 1: Strict admin auth protection on upgraded & legacy admin routes
    {
      const unauthEndpoints = [
        { method: "GET", url: "/api/admin/notifications/stats" },
        { method: "GET", url: "/api/admin/notifications/history" },
        { method: "GET", url: "/api/admin/notifications/subscribers" },
        { method: "POST", url: "/api/admin/notifications/send" },
        { method: "GET", url: "/api/admin/metrics" },
        { method: "GET", url: "/api/admin/product-configuration" },
        { method: "PUT", url: "/api/admin/product-configuration" },
        { method: "GET", url: "/api/admin/policy-pages" },
        { method: "PUT", url: "/api/admin/policy-pages/terms-conditions" },
        { method: "PUT", url: "/api/policies" }
      ];
      for (const ep of unauthEndpoints) {
        const res = await fetch(`${baseUrl}${ep.url}`, {
          method: ep.method,
          headers: ep.method !== "GET" ? { "Content-Type": "application/json" } : undefined,
          body: ep.method !== "GET" ? "{}" : undefined
        });
        assert.strictEqual(res.status, 401, `Expected 401 on unauthenticated ${ep.method} ${ep.url}, got ${res.status}`);
      }
      passed++;
    }

    // Test 2: Product Configuration GET & PUT persistence + restore
    {
      const initialRes = await fetch(`${baseUrl}/api/admin/product-configuration`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(initialRes.status, 200);
      const initialJson = await initialRes.json();
      assert.strictEqual(initialJson.success, true);
      const originalConfig = initialJson.config;

      try {
        const updateRes = await fetch(`${baseUrl}/api/admin/product-configuration`, {
          method: "PUT",
          headers: authHeaders,
          body: JSON.stringify({
            ...originalConfig,
            productsPerPage: 36,
            defaultSortOrder: "price_asc",
            showOutOfStockProducts: false
          })
        });
        assert.strictEqual(updateRes.status, 200);
        const updatedJson = await updateRes.json();
        assert.strictEqual(updatedJson.config.productsPerPage, 36);
        assert.strictEqual(updatedJson.config.defaultSortOrder, "price_asc");
        assert.strictEqual(updatedJson.config.showOutOfStockProducts, false);

        const publicCfgRes = await fetch(`${baseUrl}/api/storefront-config`);
        assert.strictEqual(publicCfgRes.status, 200);
        const publicCfgJson = await publicCfgRes.json();
        assert.strictEqual(publicCfgJson.config.productsPerPage, 36);
      } finally {
        // Restore original config cleanly
        await fetch(`${baseUrl}/api/admin/product-configuration`, {
          method: "PUT",
          headers: authHeaders,
          body: JSON.stringify(originalConfig)
        });
      }
      passed++;
    }

    // Test 3: Policy Pages CMS Draft vs Published & Public Policy endpoint
    {
      const listRes = await fetch(`${baseUrl}/api/admin/policy-pages`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(listRes.status, 200);
      const listJson = await listRes.json();
      assert.strictEqual(listJson.success, true);
      assert.ok(Array.isArray(listJson.pages) && listJson.pages.length >= 6, "Expected all default policy pages");

      const originalTerms = listJson.pages.find((p) => p.slug === "terms-conditions");
      assert.ok(originalTerms, "Expected 'terms-conditions' policy page");

      try {
        const draftUpdateRes = await fetch(`${baseUrl}/api/admin/policy-pages/terms-conditions`, {
          method: "PUT",
          headers: authHeaders,
          body: JSON.stringify({
            ...originalTerms,
            title: "DRAFT TEST ONLY — DO NOT PUBLISH",
            status: "draft"
          })
        });
        assert.strictEqual(draftUpdateRes.status, 200);

        // Public /api/policies/pages returns published pages array and NEVER exposes draft overrides
        const publicPoliciesRes = await fetch(`${baseUrl}/api/policies/pages`);
        assert.strictEqual(publicPoliciesRes.status, 200);
        const publicPoliciesJson = await publicPoliciesRes.json();
        assert.ok(Array.isArray(publicPoliciesJson.pages), "Public policy pages should be an array");
        const pubTerms = publicPoliciesJson.pages.find((p) => p.slug === "terms-conditions");
        assert.strictEqual(pubTerms, undefined, "Draft policy page must NOT be returned on public endpoint");
      } finally {
        // Restore original terms record
        await fetch(`${baseUrl}/api/admin/policy-pages/terms-conditions`, {
          method: "PUT",
          headers: authHeaders,
          body: JSON.stringify(originalTerms)
        });
      }
      passed++;
    }

    // Test 4: Customers endpoint deduplication, real totals, zero secrets
    {
      const res = await fetch(`${baseUrl}/api/admin/customers`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.success, true);
      assert.ok(Array.isArray(data.customers), "customers must be an array");
      const raw = JSON.stringify(data.customers).toLowerCase();
      assert.ok(!raw.includes("passwordhash"), "Must never leak passwordHash");
      assert.ok(!raw.includes("service_role"), "Must never leak service role keys");
      const seenEmails = new Set();
      for (const c of data.customers) {
        if (c.email) {
          const norm = c.email.toLowerCase();
          assert.ok(!seenEmails.has(norm), `Duplicate customer email detected: ${norm}`);
          seenEmails.add(norm);
        }
        assert.ok(typeof c.ordersCount === "number", "Customer record must expose numeric ordersCount");
        assert.ok(typeof c.totalSpentINR === "number", "Customer record must expose numeric totalSpentINR");
      }
      passed++;
    }

    // Test 5: Orders payment status guard prevents marking unverified order PAID without proof
    {
      const ordersRes = await fetch(`${baseUrl}/api/admin/orders?sortBy=newest&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(ordersRes.status, 200);
      const ordersJson = await ordersRes.json();
      assert.strictEqual(ordersJson.success, true);
      if (Array.isArray(ordersJson.orders) && ordersJson.orders.length > 0) {
        const unverified = ordersJson.orders.find(
          (o) =>
            o.payment?.status !== "PAID" &&
            !o.payment?.gatewayPaymentId &&
            !o.payment?.paypalCaptureId &&
            !o.payment?.razorpayPaymentId
        );
        if (unverified) {
          const rejRes = await fetch(`${baseUrl}/api/admin/orders/${encodeURIComponent(unverified.orderId)}/payment-status`, {
            method: "PUT",
            headers: authHeaders,
            body: JSON.stringify({ paymentStatus: "PAID", note: "Attempt without proof" })
          });
          assert.strictEqual(
            rejRes.status,
            400,
            "Marking an unverified order PAID without gateway verification proof must return 400"
          );
        }
      }
      passed++;
    }

    // Test 6: Notifications stats, history, subscriber key redaction & validation
    {
      const [statsRes, histRes, subsRes] = await Promise.all([
        fetch(`${baseUrl}/api/admin/notifications/stats`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        }),
        fetch(`${baseUrl}/api/admin/notifications/history`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        }),
        fetch(`${baseUrl}/api/admin/notifications/subscribers`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        })
      ]);
      assert.strictEqual(statsRes.status, 200);
      assert.strictEqual(histRes.status, 200);
      assert.strictEqual(subsRes.status, 200);
      const subsJson = await subsRes.json();
      assert.strictEqual(subsJson.success, true);
      assert.ok(Array.isArray(subsJson.subscribers), "subscribers must be an array");
      for (const s of subsJson.subscribers) {
        assert.strictEqual(s.keys, undefined, "Push subscription cryptographic keys must never be exposed");
      }

      // Missing title/message validation must reject cleanly (400) without writing
      const badSend = await fetch(`${baseUrl}/api/admin/notifications/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ category: "website", title: "" })
      });
      assert.strictEqual(badSend.status, 400);

      // Verify all 6 notification categories in AdminNotificationsPage + routing & duplicate guard in notificationService
      const notifSvcSrc = fs.readFileSync(
        path.resolve(__dirname, "../services/notificationService.js"),
        "utf8"
      );
      const notifPageSrc = fs.readFileSync(
        path.resolve(__dirname, "../../client/src/pages/AdminNotificationsPage.tsx"),
        "utf8"
      );
      for (const cat of ["order", "shipping", "product", "website", "account", "marketing"]) {
        assert.ok(notifPageSrc.includes(`value="${cat}"`), `AdminNotificationsPage missing category option: ${cat}`);
      }
      assert.ok(notifSvcSrc.includes('"shipping"'), "notificationService missing shipping routing");
      assert.ok(notifSvcSrc.includes('"account"'), "notificationService missing account routing");
      assert.ok(notifSvcSrc.includes("Duplicate broadcast"), "notificationService missing duplicate broadcast guard");
      passed++;
    }

    // Test 7: Frontend Sidebar Simplification & Non-blocking Cache Architecture
    {
      const layoutSrc = fs.readFileSync(
        path.resolve(__dirname, "../../client/src/components/admin/AdminLayout.tsx"),
        "utf8"
      );
      const appSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/App.tsx"), "utf8");
      const productsSrc = fs.readFileSync(
        path.resolve(__dirname, "../../client/src/pages/AdminProductsPage.tsx"),
        "utf8"
      );
      const integrationsSrc = fs.readFileSync(
        path.resolve(__dirname, "../../client/src/pages/AdminIntegrationsPage.tsx"),
        "utf8"
      );

      // Removed sidebar items must not be present
      assert.ok(!layoutSrc.includes('to="/admin/media"'), "Sidebar must NOT include Media Library");
      assert.ok(!layoutSrc.includes('to="/admin/storage"'), "Sidebar must NOT include Storage Management");
      assert.ok(!layoutSrc.includes('to="/admin/audit-logs"'), "Sidebar must NOT include Audit Trail");
      assert.ok(!layoutSrc.includes('to="/admin/migration"'), "Sidebar must NOT include Auth Migration");

      // Required 10-group entries must be present
      for (const route of [
        'to="/admin"',
        'to="/admin/products"',
        'to="/admin/products/new"',
        'to="/admin/categories"',
        'to="/admin/product-configuration"',
        'to="/admin/orders"',
        'to="/admin/customers"',
        'to="/admin/reviews"',
        'to="/admin/notifications"',
        'to="/admin/website-content"',
        'to="/admin/settings"',
        'to="/admin/paypal-health"',
        'to="/admin/integrations"'
      ]) {
        assert.ok(layoutSrc.includes(route), `AdminLayout missing required link: ${route}`);
      }

      // Dead standalone routes removed cleanly from App.tsx
      assert.ok(!appSrc.includes('path="/admin/media"'), "App.tsx should remove /admin/media");
      assert.ok(!appSrc.includes('path="/admin/storage"'), "App.tsx should remove /admin/storage");
      assert.ok(!appSrc.includes('path="/admin/audit-logs"'), "App.tsx should remove /admin/audit-logs");
      assert.ok(!appSrc.includes('path="/admin/migration"'), "App.tsx should remove /admin/migration");

      // Non-blocking cache hydration in All Products & consolidated Integration Center tools
      assert.ok(productsSrc.includes("readAdminCache"), "AdminProductsPage must hydrate via readAdminCache");
      assert.ok(!productsSrc.includes("Loading DB"), "AdminProductsPage must not show legacy 'Loading DB' blocker");
      assert.ok(
        integrationsSrc.includes("Authentication &amp; Migration Readiness"),
        "AdminIntegrationsPage must include consolidated Auth Migration readiness section"
      );
      assert.ok(
        integrationsSrc.includes("Cloudinary Media Storage &amp; Orphan Diagnostics"),
        "AdminIntegrationsPage must include consolidated Cloudinary storage diagnostics"
      );
      passed++;
    }

    console.log(`\nALL ${passed}/7 ADMIN SIMPLIFICATION & UPGRADE REGRESSION TESTS PASSED!`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("ADMIN SIMPLIFICATION UPGRADE TEST FAILED:", err);
    process.exit(1);
  });
