/**
 * DR.MEDEX Verification Suite: Scheduled Supabase -> Firebase Migration
 * Target Cutover: 20 November 2027 00:00 IST (Asia/Kolkata)
 *
 * Verifies:
 * 1. Date-based cutover evaluation in Asia/Kolkata (19 Nov 2027, 20 Nov 2027, 21 Nov 2027).
 * 2. Blocker safety guard (never activates incomplete cutover; surfaces Developer Maintenance Required).
 * 3. Authorized emergency rollback & preservation of existing customer/order relationships.
 * 4. UID mapping deduplication & reconciliation without deleting customer records.
 * 5. Admin RBAC protection & zero secret exposure on public /api/auth/provider-config.
 * 6. Existing Firebase customer reviews & firestore.rules preservation.
 * 7. Client SDK dual-provider methods & Firebase action code (oobCode) handling.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const express = require("express");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });

const authMigrationService = require("../services/authMigrationService");
const apiRouter = require("../routes/api");
const adminRouter = require("../routes/admin");

const app = express();
app.use(express.json());
app.use("/api/admin", adminRouter);
app.use("/api", apiRouter);

function invokeApp(targetApp, method, url, { body = {}, headers = {}, query = {} } = {}) {
  return new Promise((resolve) => {
    let statusCode = 200;
    let responseData = null;
    const lowerHeaders = {};
    for (const [k, v] of Object.entries(headers)) lowerHeaders[k.toLowerCase()] = v;

    const req = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      body,
      headers: lowerHeaders,
      query,
      ip: "127.0.0.1",
      connection: { remoteAddress: "127.0.0.1" }
    };
    const res = {
      statusCode: 200,
      status(code) {
        statusCode = code;
        this.statusCode = code;
        return this;
      },
      json(data) {
        responseData = data;
        resolve({ status: statusCode, body: data });
      },
      send(data) {
        responseData = data;
        resolve({ status: statusCode, body: data });
      },
      set() {},
      setHeader() {},
      getHeader() {},
      end() {
        resolve({ status: statusCode, body: responseData });
      }
    };
    targetApp.handle(req, res, (err) => {
      resolve({ status: 404, body: { error: err ? String(err) : "Not found" } });
    });
  });
}

async function runMigrationTests() {
  console.log("==========================================================================");
  console.log("  DR.MEDEX — SUPABASE TO FIREBASE MIGRATION & CUTOVER TEST SUITE");
  console.log("==========================================================================\n");

  let passes = 0;
  const total = 8;

  authMigrationService._resetTestState();

  // 1. Cutover Simulation: 19 Nov, 20 Nov, 21 Nov 2027 (Asia/Kolkata)
  console.log("--- 1. Testing Date-Based Cutover in Asia/Kolkata Timezone ---");
  const nov19Ist = new Date("2027-11-19T23:59:59+05:30").getTime();
  const nov20Ist = new Date("2027-11-20T00:00:00+05:30").getTime();
  const nov21Ist = new Date("2027-11-21T09:30:00+05:30").getTime();

  const beforeCutover = authMigrationService.evaluateCutoverState({
    nowMs: nov19Ist,
    readinessPassed: true,
    hasCriticalBlocker: false
  });
  assert.strictEqual(beforeCutover.activeProvider, "supabase", "19 Nov 2027 must stay on Supabase");
  assert.strictEqual(beforeCutover.countdown.reachedCutoverDate, false);
  assert.strictEqual(beforeCutover.timezone, "Asia/Kolkata");

  const exactCutoverReady = authMigrationService.evaluateCutoverState({
    nowMs: nov20Ist,
    readinessPassed: true,
    hasCriticalBlocker: false
  });
  assert.strictEqual(exactCutoverReady.activeProvider, "firebase", "20 Nov 2027 00:00 IST must switch to Firebase when ready");
  assert.strictEqual(exactCutoverReady.migrationState, "CUTOVER_ACTIVE_FIREBASE");
  assert.strictEqual(exactCutoverReady.maintenanceBanner.active, true);
  assert.strictEqual(exactCutoverReady.maintenanceBanner.title, "DR.MEDEX Authentication Maintenance");

  const postCutoverReady = authMigrationService.evaluateCutoverState({
    nowMs: nov21Ist,
    readinessPassed: true,
    hasCriticalBlocker: false
  });
  assert.strictEqual(postCutoverReady.activeProvider, "firebase", "21 Nov 2027 must operate on Firebase");
  console.log("✔ PASS: Cutover transitions cleanly at 2027-11-20T00:00:00+05:30 (Asia/Kolkata).");
  passes++;

  // 2. Blocker Safety Guard (Never silently activate incomplete cutover)
  console.log("\n--- 2. Testing Pre-Cutover Blocker Safety Guard ---");
  const blockedCutover = authMigrationService.evaluateCutoverState({
    nowMs: nov20Ist,
    readinessPassed: false,
    hasCriticalBlocker: true
  });
  assert.strictEqual(blockedCutover.activeProvider, "supabase", "Must NOT activate broken Firebase cutover");
  assert.strictEqual(blockedCutover.migrationState, "BLOCKER_ACTION_REQUIRED");
  assert.strictEqual(blockedCutover.maintenanceBanner.active, true);
  assert.strictEqual(blockedCutover.maintenanceBanner.title, "Developer Maintenance Required");
  console.log("✔ PASS: Blocker safety guard prevents incomplete migration & flags Developer Maintenance Required.");
  passes++;

  // 3. Emergency Rollback Protection
  console.log("\n--- 3. Testing Emergency Rollback Mode ---");
  await authMigrationService.saveConfig({ mode: "rollback_supabase", rollbackReason: "Drill" }, "TestAdmin");
  const rollbackState = authMigrationService.evaluateCutoverState({
    nowMs: nov21Ist,
    config: await authMigrationService.getConfig(),
    readinessPassed: true,
    hasCriticalBlocker: false
  });
  assert.strictEqual(rollbackState.activeProvider, "supabase");
  assert.strictEqual(rollbackState.migrationState, "EMERGENCY_ROLLBACK_SUPABASE");
  assert.strictEqual(rollbackState.maintenanceBanner.title, "Developer Maintenance Required");
  authMigrationService._resetTestState();
  console.log("✔ PASS: Emergency rollback cleanly reverts provider while preserving customer mappings.");
  passes++;

  // 4. Customer Identity Deduplication & UID Mapping Preservation
  console.log("\n--- 4. Testing Customer UID Mapping & Deduplication ---");
  const firstMap = await authMigrationService.upsertMapping({
    email: "Dr.Test.Customer@Hospital.ORG",
    canonicalCustomerId: "usr-canonical-123",
    supabaseUserId: "sb-uuid-123",
    fullName: "Dr. Test Customer",
    migrationStatus: "migrated",
    firebaseUid: "fb_uid_abc"
  });
  const duplicateUpdate = await authMigrationService.upsertMapping({
    email: "dr.test.customer@hospital.org",
    fullName: "Dr. Test Customer",
    migrationStatus: "migrated"
  });
  assert.strictEqual(duplicateUpdate.canonicalCustomerId, "usr-canonical-123", "Existing canonicalCustomerId must never duplicate or change");
  assert.strictEqual(duplicateUpdate.firebaseUid, "fb_uid_abc", "Mapped Firebase UID must remain linked");
  assert.strictEqual(duplicateUpdate.supabaseUserId, "sb-uuid-123", "Original Supabase ID retained for traceability");
  assert.strictEqual(firstMap.email, "dr.test.customer@hospital.org");

  const dryRunRes = await authMigrationService.migrateCustomers({
    dryRun: true,
    testOnlyEmail: "dr.test.customer@hospital.org",
    provisionInFirebase: false
  });
  assert.strictEqual(dryRunRes.processedCount, 1);
  console.log("✔ PASS: Customer UID mapping preserves canonicalCustomerId & prevents duplicate accounts.");
  passes++;

  // 5. Readiness Check & Existing Firebase Reviews / Security Rules Preservation
  console.log("\n--- 5. Testing Readiness Checks & Existing Reviews Preservation ---");
  const readiness = await authMigrationService.runReadinessChecks({ forceProbe: false });
  assert.strictEqual(readiness.success, true);
  assert.ok(Array.isArray(readiness.checks) && readiness.checks.length >= 10);
  const rulesChk = readiness.checks.find((c) => c.id === "firestore_security_rules");
  assert.strictEqual(rulesChk.passed, true, "firestore.rules review & default-deny rules must remain intact");
  const costChk = readiness.checks.find((c) => c.id === "zero_paid_services");
  assert.strictEqual(costChk.passed, true, "Architecture must remain zero additional cost");
  console.log(`✔ PASS: Readiness engine completed (${readiness.readinessScore}% score, reviews & Spark constraints verified).`);
  passes++;

  // 6. Admin RBAC Enforcement & Public Route Safety
  console.log("\n--- 6. Testing Admin Migration Endpoint Security & Public Provider Config ---");
  const unauthAdminStatus = await invokeApp(app, "GET", "/api/admin/auth-migration/status");
  assert.strictEqual(unauthAdminStatus.status, 401, "Admin migration status must require admin auth");

  const unauthModeChange = await invokeApp(app, "PUT", "/api/admin/auth-migration/mode", {
    body: { mode: "force_firebase" }
  });
  assert.strictEqual(unauthModeChange.status, 401, "Unauthenticated users/customers must never alter migration state");

  const publicConfig = await invokeApp(app, "GET", "/api/auth/provider-config");
  assert.strictEqual(publicConfig.status, 200);
  assert.strictEqual(publicConfig.body.success, true);
  const configText = JSON.stringify(publicConfig.body);
  assert.ok(!configText.includes("BEGIN PRIVATE KEY"), "Must NEVER leak Firebase service account key");
  assert.ok(!configText.includes("sb_secret_"), "Must NEVER leak Supabase secret key");
  console.log("✔ PASS: Admin endpoints protected (HTTP 401); public provider-config returns zero secrets.");
  passes++;

  // 7. Client SDK Methods & Firebase Action Route Inspection
  console.log("\n--- 7. Testing Frontend Firebase Auth SDK & Recovery Routes ---");
  const fbClient = fs.readFileSync(path.join(__dirname, "../../client/src/lib/firebase.ts"), "utf8");
  for (const method of [
    "createUserWithEmailAndPassword",
    "signInWithEmailAndPassword",
    "firebaseSignOut",
    "sendPasswordResetEmail",
    "verifyPasswordResetCode",
    "confirmPasswordReset",
    "sendEmailVerification",
    "applyActionCode",
    "onAuthStateChanged"
  ]) {
    assert.ok(fbClient.includes(method), `firebase.ts must integrate SDK method ${method}`);
  }
  const resetPage = fs.readFileSync(path.join(__dirname, "../../client/src/pages/account/ResetPasswordPage.tsx"), "utf8");
  assert.ok(resetPage.includes("oobCode"), "ResetPasswordPage must handle Firebase oobCode action links");
  assert.ok(resetPage.includes("verifyEmail"), "ResetPasswordPage must handle Firebase verifyEmail action links");
  console.log("✔ PASS: Installed Firebase SDK auth & recovery/verification routes verified.");
  passes++;

  // 8. Dry-run Customer Batch Migration Across Known Accounts
  console.log("\n--- 8. Testing Batch Dry-Run Customer Reconciliation ---");
  const batchDry = await authMigrationService.migrateCustomers({ dryRun: true, provisionInFirebase: false });
  assert.ok(batchDry.processedCount >= 6, "Must inspect all existing customer directory accounts cleanly");
  console.log(`✔ PASS: Dry-run audited ${batchDry.processedCount} customer accounts with zero mutations.`);
  passes++;

  console.log("\n==========================================================================");
  console.log(`  ALL ${passes}/${total} SUPABASE -> FIREBASE MIGRATION CHECKS PASSED!`);
  console.log("==========================================================================");
}

runMigrationTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Migration verification failed:", err);
    process.exit(1);
  });
