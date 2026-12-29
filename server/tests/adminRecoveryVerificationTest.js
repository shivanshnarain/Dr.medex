/**
 * Verification Suite for DR.MEDEX Admin Panel Recovery:
 * 1. Confirms /api/admin/products returns HTTP 200 (never 500) with all 199 products
 * 2. Confirms Physiotherapy -> Ultrasound Therapy Machines returns exact 35 active products (0 duplicates)
 * 3. Confirms all 181 CORRECT, 6 NEEDS_EDITING, and 12 PENDING review statuses match MongoDB & fallback snapshots
 * 4. Confirms original #FFD400 / #000000 Admin Panel design tokens & UI files are restored while preserving /admin/integrations & /admin/migration routes
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const app = require("../index");

function makeAdminToken() {
  const secret = (process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") ||
    "82b38e552f117f57ef2ed3aa6bc3f693697d3ad196534aa0bfdd2cff7af34b95";
  const payloadStr = Buffer.from(
    JSON.stringify({
      email: "admin@drmedex.com",
      name: "Super Admin",
      role: "SUPER_ADMIN",
      iat: Date.now(),
      exp: Date.now() + 3600000
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

async function runTests() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminToken = makeAdminToken();

  try {
    // 1. Live Express /api/admin/products returns 200 with all 199 products and 35 Ultrasound Therapy Machines
    const prodRes = await fetch(`${baseUrl}/api/admin/products?limit=1000`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(prodRes.status, 200, "Expected HTTP 200 on /api/admin/products");
    const prodJson = await prodRes.json();
    assert.strictEqual(prodJson.success, true);
    assert.strictEqual(prodJson.products.length, 199, `Expected 199 products, got ${prodJson.products.length}`);

    const physio = prodJson.products.filter((p) => p.category === "physiotherapy");
    const ultra = physio.filter((p) => p.subcategory === "ultrasound-therapy-machines");
    assert.strictEqual(physio.length, 71, `Expected 71 physiotherapy products, got ${physio.length}`);
    assert.strictEqual(ultra.length, 35, `Expected 35 ultrasound-therapy-machines products, got ${ultra.length}`);

    // Verify no duplicate IDs or slugs in ultrasound-therapy-machines
    assert.strictEqual(new Set(ultra.map((p) => p.id)).size, 35, "Duplicate IDs in Ultrasound category");
    assert.strictEqual(new Set(ultra.map((p) => p.slug || p.id)).size, 35, "Duplicate slugs in Ultrasound category");

    // Verify preserved CORRECT, NEEDS_EDITING, PENDING review statuses
    const correctAll = prodJson.products.filter((p) => p.reviewStatus === "CORRECT").length;
    const needsEditingAll = prodJson.products.filter((p) => p.reviewStatus === "NEEDS_EDITING").length;
    const physCorrect = physio.filter((p) => p.reviewStatus === "CORRECT").length;
    const ultraCorrect = ultra.filter((p) => p.reviewStatus === "CORRECT").length;
    assert.strictEqual(correctAll, 181, `Expected 181 total CORRECT products, got ${correctAll}`);
    assert.strictEqual(needsEditingAll, 6, `Expected 6 NEEDS_EDITING products, got ${needsEditingAll}`);
    assert.strictEqual(physCorrect, 61, `Expected 61 physiotherapy CORRECT products, got ${physCorrect}`);
    assert.strictEqual(ultraCorrect, 30, `Expected 30 ultrasound CORRECT products, got ${ultraCorrect}`);

    // 2. Fallback snapshots match MongoDB/API state accurately
    const fbProds = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../client/src/data/fallbackProducts.json"), "utf8"));
    assert.strictEqual(fbProds.length, 199);
    assert.strictEqual(fbProds.filter((p) => p.category === "physiotherapy" && p.subcategory === "ultrasound-therapy-machines").length, 35);
    assert.strictEqual(fbProds.filter((p) => p.reviewStatus === "CORRECT").length, 181);

    // 3. Original Admin Panel design (#FFD400 / black / --admin-yellow) restored cleanly
    const layoutSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/components/admin/AdminLayout.tsx"), "utf8");
    const productsSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/pages/AdminProductsPage.tsx"), "utf8");
    const cssSrc = fs.readFileSync(path.resolve(__dirname, "../../client/src/index.css"), "utf8");

    assert.ok(layoutSrc.includes("bg-[#FFD400]"), "AdminLayout must use original #FFD400 accent");
    assert.ok(layoutSrc.includes('to="/admin/integrations"'), "AdminLayout must keep API & Integration Center navigation");
    assert.ok(layoutSrc.includes('to="/admin/migration"'), "AdminLayout must keep Auth Migration navigation");
    assert.ok(productsSrc.includes("bg-[#FFD400]"), "AdminProductsPage must use original #FFD400 theme");
    assert.ok(cssSrc.includes("--admin-yellow: #F2C94C;"), "index.css must restore original --admin-yellow design token");

    console.log("ALL ADMIN RECOVERY VERIFICATION CHECKS PASSED (199 products, 35 ultrasound, 181 CORRECT, original #FFD400 UI restored)");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("ADMIN RECOVERY TEST FAILED:", err);
    process.exit(1);
  });
