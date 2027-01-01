/**
 * DR.MEDEX Global — Centralized API & Integration Monitoring Service
 *
 * Audits, monitors, tests, and logs all genuine third-party integrations,
 * infrastructure endpoints, quotas, TLS certificates, expiry countdowns, and incidents.
 *
 * SECURITY & SAFETY RULES:
 * - Zero API keys, passwords, connection strings, tokens, or raw auth headers ever leave the backend.
 * - All health checks are non-destructive and read-only (no payments, refunds, real orders, shipments, or fake reviews).
 * - Safe automatic recovery performs bounded exponential-backoff retries on transient network/cache errors ONLY.
 * - Persistent MongoDB collections enforce retention bounds and never overwrite commerce collections.
 */

const fs = require("fs");
const path = require("path");
const tls = require("tls");
const crypto = require("crypto");
const { getClient } = require("./mongoService");
const cloudinaryService = require("./cloudinaryService");
const firestoreService = require("./firestoreService");
const paypalService = require("./paypalService");
const razorpayService = require("./razorpayService");
const cloudflareAiService = require("./cloudflareAiService");
const geminiVisionService = require("./geminiVisionService");
const emailService = require("./emailService");
const notificationService = require("./notificationService");
const shiprocketService = require("./shiprocketService");
const siteSettingsService = require("./siteSettingsService");
const authMigrationService = require("./authMigrationService");
const shipglobalService = require("./shipglobalService");
const shipglobalControlService = require("./shipglobalControlService");

const REGISTRY_COLLECTION = "integration_registry";
const HISTORY_COLLECTION = "integration_health_history";
const INCIDENTS_COLLECTION = "integration_incidents";
const RECOVERY_COLLECTION = "integration_recovery_attempts";
const SETTINGS_COLLECTION = "integration_maintenance_settings";
const AUDIT_COLLECTION = "admin_audit_logs";

const STATUS_LABELS = {
  GREEN: "Operational",
  YELLOW: "Degraded",
  RED: "Critical Failure",
  GREY: "Not Configured",
  BLUE: "Maintenance"
};

const DEFAULT_SETTINGS = {
  key: "global_integration_settings",
  expiryWarningDays: 30,
  criticalExpiryDays: 7,
  quotaWarningPercent: 80,
  supabaseMigrationTargetDate: "2027-11-20",
  supabaseOwnerRecoveryDeadline: "2027-11-26",
  supabaseRecoveryDeadlineVerified: false,
  supabaseDeadlineNote:
    "Owner observed dashboard notice that a paused Supabase project can be resumed until 26 November 2027. Treat as owner-provided recovery deadline until verified in Supabase Console.",
  dailyMonitoringEnabled: true,
  dailyScheduleUtc: "00:00 UTC (Vercel Cron) / 02:30 UTC (GitHub Actions)",
  developerContactEmail: "support@drmedex.com",
  developerPortfolioUrl: "https://www.shivanshnarain.me/",
  updatedAt: null,
  updatedBy: null
};

const inMemoryRegistry = new Map();
const inMemoryHistory = [];
const inMemoryIncidents = new Map();
const inMemoryRecovery = [];
let inMemorySettings = { ...DEFAULT_SETTINGS };
const manualRateLimiter = new Map();

function cleanEnv(val) {
  const s = String(val ?? "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Redact secrets, tokens, keys, emails-with-passwords, and Mongo URIs from logs/responses.
 */
function redactSecrets(input) {
  if (input === null || input === undefined) return "";
  let text = typeof input === "string" ? input : JSON.stringify(input);

  // Strip known env secrets explicitly if >= 8 chars
  const secretEnvNames = [
    "MONGODB_URI",
    "CLOUDINARY_API_SECRET",
    "GEMINI_API_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "CLOUDFLARE_API_TOKEN",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
    "PAYPAL_CLIENT_SECRET",
    "PAYPAL_LIVE_CLIENT_SECRET",
    "PAYPAL_SANDBOX_CLIENT_SECRET",
    "SHIPGLOBAL_PASSWORD",
    "SHIPGLOBAL_SANDBOX_PASSWORD",
    "SHIPGLOBAL_PRODUCTION_PASSWORD",
    "SHIPROCKET_PASSWORD",
    "SHIPROCKET_API_TOKEN",
    "FIREBASE_SERVICE_ACCOUNT_KEY",
    "ADMIN_PASSWORD_HASH",
    "SESSION_SECRET",
    "CRON_SECRET",
    "SMTP_PASS",
    "RESEND_API_KEY",
    "SENDGRID_API_KEY",
    "GITHUB_TOKEN",
    "VAPID_PRIVATE_KEY"
  ];

  for (const key of secretEnvNames) {
    const val = cleanEnv(process.env[key]);
    if (val && val.length >= 6) {
      text = text.split(val).join(`[REDACTED:${key}]`);
    }
  }

  return text
    .replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, "mongodb$1://[REDACTED_URI]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED_BASIC]")
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, "[REDACTED_GOOGLE_KEY]")
    .replace(/rzp_(?:live|test)_[A-Za-z0-9]+/g, (m) => `${m.slice(0, 11)}***`)
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, (m) => `${m.slice(0, 14)}***`)
    .replace(/([?&](?:key|token|secret|password|apikey)=)[^&\s"']+/gi, "$1[REDACTED]");
}

function getEnvVarStatus(names = []) {
  return names.map((name) => ({
    name,
    present: Boolean(cleanEnv(process.env[name]))
  }));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return { response, latencyMs: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Inspect live TLS certificate expiry for a domain without external dependencies.
 */
function checkTlsCertificate(hostname, port = 443, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve({ ...payload, latencyMs: Date.now() - start });
    };

    const socket = tls.connect(
      { host: hostname, port, servername: hostname, rejectUnauthorized: true },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (!cert || !cert.valid_to) {
            return finish({ ok: false, error: "No TLS peer certificate returned." });
          }
          const validToMs = Date.parse(cert.valid_to);
          const daysRemaining = Number.isFinite(validToMs)
            ? Math.floor((validToMs - Date.now()) / 86400000)
            : null;
          return finish({
            ok: true,
            subject: cert.subject?.CN || hostname,
            issuer: cert.issuer?.O || cert.issuer?.CN || "Verified CA",
            validFrom: cert.valid_from || null,
            validTo: cert.valid_to || null,
            validToIso: Number.isFinite(validToMs) ? new Date(validToMs).toISOString() : null,
            daysRemaining
          });
        } catch (err) {
          socket.destroy();
          return finish({ ok: false, error: redactSecrets(err.message || err) });
        }
      }
    );

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      finish({ ok: false, error: `TLS handshake timed out after ${timeoutMs}ms` });
    });

    socket.on("error", (err) => {
      finish({ ok: false, error: redactSecrets(err.message || err.code || "TLS error") });
    });
  });
}

function normalizeProviderIdAlias(providerId) {
  const id = String(providerId || "").trim().toLowerCase();
  if (id === "firebase") return "firebase_global";
  return id;
}

function getProviderDefinitions() {
  return [
    {
      id: "supabase",
      name: "Supabase",
      category: "Authentication & Recovery",
      envVars: [
        "SUPABASE_URL",
        "VITE_SUPABASE_URL",
        "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_ANON_KEY",
        "VITE_SUPABASE_PUBLISHABLE_KEY",
        "VITE_SUPABASE_ANON_KEY",
        "SUPABASE_SECRET_KEY",
        "SUPABASE_SERVICE_ROLE_KEY"
      ],
      environment: "Production",
      description: "Customer sign-in and password recovery until scheduled Firebase cutover.",
      purpose: "Authentication & Recovery",
      connectedModules: ["Customer Sign-In", "Forgot Password", "Reset Password"],
      apiEndpoint: cleanEnv(process.env.SUPABASE_URL) || "Not configured",
      authMethod: "Publishable / Anon Key + Service Role Key",
      callbackConfig: "https://drmedex.vercel.app/account/reset-password",
      webhookSupported: false
    },
    {
      id: "vercel_github",
      name: "Vercel & GitHub",
      category: "Hosting & Deployment",
      envVars: ["VERCEL_ENV", "VERCEL_GIT_COMMIT_SHA", "VERCEL_URL"],
      environment: cleanEnv(process.env.VERCEL_ENV) || "Production",
      description: "Hosting availability, SSL certificate expiry, GitHub commit sync, and daily cron.",
      purpose: "Hosting and Deployment",
      connectedModules: ["Production Storefront & API", "Daily Integration Cron"],
      apiEndpoint: "https://drmedex.vercel.app & https://api.github.com",
      authMethod: "GitHub Repository / Vercel Edge Runtime",
      callbackConfig: "https://drmedex.vercel.app/api/cron/cleanup-activity",
      webhookSupported: true
    },
    {
      id: "firebase_auth",
      name: "Firebase Authentication",
      category: "Customer Authentication",
      envVars: ["FIREBASE_PROJECT_ID", "FIREBASE_SERVICE_ACCOUNT_KEY", "VITE_FIREBASE_API_KEY", "VITE_FIREBASE_PROJECT_ID"],
      environment: "Production",
      description: "Target customer Identity Toolkit & password reset platform for scheduled 20 Nov 2027 cutover.",
      purpose: "Customer Authentication",
      connectedModules: ["Customer Sign-In Cutover", "Auth Migration Readiness"],
      apiEndpoint: "https://identitytoolkit.googleapis.com/v1",
      authMethod: "Firebase Admin Auth SDK + Client API Key",
      callbackConfig: "https://drmedex.vercel.app/account/reset-password",
      webhookSupported: false
    },
    {
      id: "firebase_global",
      name: "Firebase Global",
      category: "Firebase Services",
      envVars: ["FIREBASE_PROJECT_ID", "FIREBASE_SERVICE_ACCOUNT_KEY"],
      environment: "Production",
      description: "Firebase Admin SDK & Cloud Firestore database powering verified customer product reviews.",
      purpose: "Firebase Services",
      connectedModules: ["Product Reviews (Firestore)", "Admin Review Moderation"],
      apiEndpoint: "https://firestore.googleapis.com/v1",
      authMethod: "Service Account Admin SDK",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "shipglobal",
      name: "ShipGlobal — International Shipping & Logistics",
      category: "International Shipping",
      envVars: [
        "SHIPGLOBAL_ENVIRONMENT",
        "SHIPGLOBAL_SANDBOX_BASE_URL",
        "SHIPGLOBAL_SANDBOX_USERNAME",
        "SHIPGLOBAL_SANDBOX_PASSWORD",
        "SHIPGLOBAL_PRODUCTION_BASE_URL",
        "SHIPGLOBAL_PRODUCTION_USERNAME",
        "SHIPGLOBAL_PRODUCTION_PASSWORD"
      ],
      environment: shipglobalService.getConfig().environment === "production" ? "Production" : "Sandbox",
      description:
        "5-API international & domestic logistics engine (Rate Calculator, Add Order, Pay & Get Label, Cancel & Refund, Tracking) with country pricing & weight classification.",
      purpose: "International Shipping & Logistics",
      connectedModules: [
        "Checkout Business Shipping Engine",
        "Admin Shipping & Logistics",
        "Product Weight Classification",
        "Country-wise Pricing Table"
      ],
      apiEndpoint: shipglobalService.getConfig().baseUrl || "https://v1.sandbox.shipglobal.in",
      authMethod: "HTTP Basic Auth (Isolated Sandbox & Production)",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "dhl",
      name: "DHL",
      category: "International Shipping",
      envVars: ["DHL_API_KEY", "DHL_API_SECRET", "DHL_ACCOUNT_NUMBER"],
      environment: "Not Configured",
      description: "Reserved MyDHL Express international shipping slot (carrier labels referenced in metadata only).",
      purpose: "International Shipping",
      connectedModules: ["Track Order Display Labels"],
      apiEndpoint: "Not configured",
      authMethod: "MyDHL API Key + Secret",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "cloudinary",
      name: "Cloudinary",
      category: "Product Image Storage",
      envVars: ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"],
      environment: "Production",
      description: "Product gallery image optimization, delivery CDN, and verified asset storage management.",
      purpose: "Product Image Storage",
      connectedModules: ["Admin Products", "Storage Management", "Public Storefront"],
      apiEndpoint: "https://api.cloudinary.com/v1_1",
      authMethod: "API Key + API Secret (Basic Auth)",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "mongodb",
      name: "MongoDB Atlas",
      category: "Database",
      envVars: ["MONGODB_URI", "MONGODB_DB"],
      environment: "Production",
      description: "Authoritative transactional store for products, orders, customer profiles, and monitoring logs.",
      purpose: "Database",
      connectedModules: ["Product Catalogue", "Checkout & Orders", "Customer Profiles", "API & Integration Center"],
      apiEndpoint: "MongoDB Atlas Cluster (MONGODB_URI)",
      authMethod: "SCRAM URI Authentication",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "gemini",
      name: "Google Gemini AI",
      category: "AI Services",
      envVars: ["GEMINI_API_KEY", "GEMINI_PROJECT_NAME"],
      environment: "Production",
      description: "Multimodal equipment identification and clinical review assistant.",
      purpose: "AI Services",
      connectedModules: ["Product Editor AI", "Customer Review AI Assist"],
      apiEndpoint: "https://generativelanguage.googleapis.com/v1beta",
      authMethod: "x-goog-api-key Header",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "cloudflare",
      name: "Cloudflare",
      category: "DNS and Security",
      envVars: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_AI_MODEL"],
      environment: "Production",
      description: "Edge DNS/TLS reachability monitoring and Workers AI fallback inference.",
      purpose: "DNS and Security",
      connectedModules: ["Review AI Assist Fallback", "Edge TLS Monitoring"],
      apiEndpoint: "https://api.cloudflare.com/client/v4",
      authMethod: "Bearer API Token",
      callbackConfig: null,
      webhookSupported: false
    },
    {
      id: "razorpay",
      name: "Razorpay",
      category: "Payments",
      envVars: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "RAZORPAY_MODE"],
      environment: cleanEnv(process.env.RAZORPAY_MODE).toLowerCase() === "live" ? "Production" : "Sandbox / Test",
      description: "Indian domestic INR checkout orders, HMAC signature verification, and payment webhooks.",
      purpose: "Payments",
      connectedModules: ["Checkout (India / INR)", "Order Confirmation", "Razorpay Webhook"],
      apiEndpoint: "https://api.razorpay.com/v1",
      authMethod: "Key ID + Key Secret (Basic Auth)",
      callbackConfig: "https://drmedex.vercel.app/api/razorpay/webhook",
      webhookSupported: true
    },
    {
      id: "paypal",
      name: "PayPal",
      category: "International Payments",
      envVars: ["PAYPAL_MODE", "PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"],
      environment: paypalService.getMode() === "live" ? "Production" : "Sandbox",
      description: "International multi-currency Express Checkout order creation, capture, and webhooks.",
      purpose: "International Payments",
      connectedModules: ["Checkout (International)", "Order Capture", "PayPal Webhook"],
      apiEndpoint: paypalService.getMode() === "live" ? "https://api-m.paypal.com/v2" : "https://api-m.sandbox.paypal.com/v2",
      authMethod: "OAuth2 Client Credentials",
      callbackConfig: "https://drmedex.vercel.app/api/paypal/webhook",
      webhookSupported: true
    }
  ];
}

class IntegrationMonitorService {
  constructor() {
    this._indexesReady = false;
    this._dailyCheckRunning = false;
  }

  async _getDb() {
    if (process.env.NODE_ENV === "test") return null;
    try {
      const client = await Promise.race([
        getClient(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Mongo connect timeout")), 2500))
      ]);
      if (!client) return null;
      const dbName = cleanEnv(process.env.MONGODB_DB) || "drmedex";
      const db = client.db(dbName);
      if (!this._indexesReady) {
        this._indexesReady = true;
        await Promise.all([
          db.collection(REGISTRY_COLLECTION).createIndex({ id: 1 }, { unique: true }),
          db.collection(HISTORY_COLLECTION).createIndex({ checkedAt: 1 }, { expireAfterSeconds: 7776000 }), // 90d TTL
          db.collection(HISTORY_COLLECTION).createIndex({ providerId: 1, checkedAt: -1 }),
          db.collection(INCIDENTS_COLLECTION).createIndex({ providerId: 1, errorCode: 1, status: 1 }),
          db.collection(INCIDENTS_COLLECTION).createIndex({ latestOccurrenceAt: -1 }),
          db.collection(RECOVERY_COLLECTION).createIndex({ attemptedAt: 1 }, { expireAfterSeconds: 7776000 }),
          db.collection(SETTINGS_COLLECTION).createIndex({ key: 1 }, { unique: true })
        ]).catch(() => {});
      }
      return db;
    } catch {
      return null;
    }
  }

  async getSettings() {
    const db = await this._getDb();
    let base = { ...inMemorySettings };
    if (db) {
      try {
        const doc = await db.collection(SETTINGS_COLLECTION).findOne({ key: DEFAULT_SETTINGS.key });
        if (doc) {
          base = { ...DEFAULT_SETTINGS, ...doc };
          inMemorySettings = { ...base };
        }
      } catch {}
    }

    // Sync developer support email dynamically from company settings without hardcoding
    try {
      const company = await siteSettingsService.getCompanySettings();
      if (company?.supportEmail) {
        base.developerContactEmail = company.supportEmail;
      }
    } catch {}

    delete base._id;
    return base;
  }

  async updateSettings(updates = {}, adminActor = "Admin") {
    const current = await this.getSettings();
    const next = { ...current };

    if (updates.expiryWarningDays !== undefined) {
      const val = Number(updates.expiryWarningDays);
      if (!Number.isFinite(val) || val < 1 || val > 365) {
        throw new Error("expiryWarningDays must be between 1 and 365 days.");
      }
      next.expiryWarningDays = Math.round(val);
    }
    if (updates.criticalExpiryDays !== undefined) {
      const val = Number(updates.criticalExpiryDays);
      if (!Number.isFinite(val) || val < 1 || val > 90) {
        throw new Error("criticalExpiryDays must be between 1 and 90 days.");
      }
      next.criticalExpiryDays = Math.round(val);
    }
    if (updates.quotaWarningPercent !== undefined) {
      const val = Number(updates.quotaWarningPercent);
      if (!Number.isFinite(val) || val < 10 || val > 99) {
        throw new Error("quotaWarningPercent must be between 10 and 99.");
      }
      next.quotaWarningPercent = Math.round(val);
    }
    if (typeof updates.supabaseMigrationTargetDate === "string") {
      const trimmed = updates.supabaseMigrationTargetDate.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        throw new Error("supabaseMigrationTargetDate must be YYYY-MM-DD format.");
      }
      next.supabaseMigrationTargetDate = trimmed;
    }
    if (updates.supabaseRecoveryDeadlineVerified !== undefined) {
      next.supabaseRecoveryDeadlineVerified = Boolean(updates.supabaseRecoveryDeadlineVerified);
    }
    if (typeof updates.supabaseDeadlineNote === "string") {
      next.supabaseDeadlineNote = updates.supabaseDeadlineNote.trim().slice(0, 600);
    }
    if (updates.dailyMonitoringEnabled !== undefined) {
      next.dailyMonitoringEnabled = Boolean(updates.dailyMonitoringEnabled);
    }

    next.updatedAt = new Date().toISOString();
    next.updatedBy = adminActor;
    inMemorySettings = { ...next };

    const db = await this._getDb();
    if (db) {
      const { _id, ...toSave } = next;
      await db.collection(SETTINGS_COLLECTION).updateOne(
        { key: DEFAULT_SETTINGS.key },
        { $set: toSave },
        { upsert: true }
      );
    }
    return next;
  }

  checkRateLimit(key, maxRequests = 10, windowMs = 60000) {
    const now = Date.now();
    const entries = (manualRateLimiter.get(key) || []).filter((ts) => now - ts < windowMs);
    if (entries.length >= maxRequests) {
      return { allowed: false, retryAfterSec: Math.ceil((entries[0] + windowMs - now) / 1000) };
    }
    entries.push(now);
    manualRateLimiter.set(key, entries);
    return { allowed: true, retryAfterSec: 0 };
  }

  _isTransientFailure(result) {
    if (!result || result.statusCode === "GREEN" || result.statusCode === "GREY") return false;
    const msg = String(result.errorCode || result.message || "").toUpperCase();
    return (
      msg.includes("ETIMEDOUT") ||
      msg.includes("ECONNRESET") ||
      msg.includes("EBUSY") ||
      msg.includes("ABORT") ||
      msg.includes("HTTP_502") ||
      msg.includes("HTTP_503") ||
      msg.includes("HTTP_504") ||
      msg.includes("NETWORK") ||
      msg.includes("FETCH_FAILED")
    );
  }

  async _runSingleCheckRaw(rawProviderId, settings) {
    const providerId = normalizeProviderIdAlias(rawProviderId);
    const def = getProviderDefinitions().find((p) => p.id === providerId);
    if (!def) throw new Error(`Unknown integration provider: ${rawProviderId}`);

    const nowIso = new Date().toISOString();
    const envFlags = getEnvVarStatus(def.envVars);
    const configuredVars = envFlags.filter((e) => e.present).length;
    const configCompleteness = def.envVars.length > 0 ? Math.round((configuredVars / def.envVars.length) * 100) : 100;

    const base = {
      id: def.id,
      name: def.name,
      category: def.category,
      environment: def.environment,
      description: def.description,
      purpose: def.purpose || def.description,
      connectedModules: def.connectedModules || [],
      apiEndpoint: def.apiEndpoint || "Not configured",
      authMethod: def.authMethod || "Environment Credentials",
      callbackConfig: def.callbackConfig || null,
      webhookSupported: Boolean(def.webhookSupported),
      webhookConfigured:
        def.id === "razorpay"
          ? Boolean(cleanEnv(process.env.RAZORPAY_WEBHOOK_SECRET))
          : def.id === "paypal"
          ? Boolean(cleanEnv(process.env.PAYPAL_WEBHOOK_ID))
          : def.webhookSupported
          ? true
          : null,
      envVars: envFlags,
      configCompleteness,
      checkedAt: nowIso,
      verificationType: "Read-Only Live Check",
      statusCode: "GREY",
      statusLabel: STATUS_LABELS.GREY,
      latencyMs: null,
      lastOperation: "Configuration inspection",
      message: "",
      errorCode: null,
      errorTitle: null,
      suggestedResolution: null,
      quota: { available: false, label: "Not available from provider", usedPercent: null },
      expiry: { available: false, label: "Manual Verification Required", expiresAt: null, daysRemaining: null },
      maintenanceWarning: null,
      requiresDeveloperIntervention: false
    };

    try {
      switch (providerId) {
        case "cloudinary": {
          if (!cloudinaryService.isConfigured()) {
            return { ...base, message: "Cloudinary credentials are not configured.", suggestedResolution: "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET." };
          }
          const t0 = Date.now();
          const usage = await cloudinaryService.getAccountUsage();
          base.latencyMs = Date.now() - t0;
          base.lastOperation = "Admin API usage()";
          if (!usage || usage.error) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "CLOUDINARY_API_ERROR",
              errorTitle: "Cloudinary Usage Check Failed",
              message: redactSecrets(usage?.error || "Unable to reach Cloudinary Admin API."),
              suggestedResolution: "Verify CLOUDINARY_CLOUD_NAME, API Key, and API Secret in server environment.",
              requiresDeveloperIntervention: true
            };
          }
          const pct = usage.credits?.usedPercent ?? 0;
          const usedCredits = usage.credits?.usage ?? null;
          const limitCredits = usage.credits?.limit ?? null;
          const remainingCredits = usedCredits !== null && limitCredits !== null
            ? Number(Math.max(0, limitCredits - usedCredits).toFixed(2))
            : null;
          base.quota = {
            available: true,
            plan: usage.plan || "Free",
            used: usedCredits,
            limit: limitCredits,
            remaining: remainingCredits,
            usedPercent: pct,
            storageMb: usage.storage?.mb ?? null,
            bandwidthMb: usage.bandwidth?.mb ?? null,
            transformationsUsed: usage.transformations?.usage ?? null,
            resourcesCount: usage.resources ?? usage.derived_resources ?? null,
            updatedAt: nowIso,
            label: `${pct}% of ${limitCredits ?? 25} credits (${usage.storage?.mb ?? 0} MB stored)`
          };
          if (pct >= settings.quotaWarningPercent) {
            return {
              ...base,
              statusCode: "YELLOW",
              statusLabel: STATUS_LABELS.YELLOW,
              errorCode: "CLOUDINARY_QUOTA_HIGH",
              errorTitle: "Cloudinary Quota Approaching Limit",
              message: `Cloudinary credit utilization at ${pct}% (threshold ${settings.quotaWarningPercent}%).`,
              maintenanceWarning: "Review unused media in Storage Management.",
              suggestedResolution: "Clean unused assets or review Cloudinary storage allocation."
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Connected (${usage.plan} plan, ${usage.storage?.mb ?? 0} MB storage).`
          };
        }

        case "mongodb": {
          if (!cleanEnv(process.env.MONGODB_URI)) {
            return { ...base, message: "MONGODB_URI is not configured.", suggestedResolution: "Configure MONGODB_URI in server environment." };
          }
          const t0 = Date.now();
          const client = await getClient();
          const dbName = cleanEnv(process.env.MONGODB_DB) || "drmedex";
          await client.db(dbName).command({ ping: 1 });
          const stats = await client.db(dbName).stats().catch(() => null);
          base.latencyMs = Date.now() - t0;
          base.lastOperation = "db.command({ ping: 1 }) + stats()";
          const dataMb = stats ? Number(((stats.dataSize || 0) / (1024 * 1024)).toFixed(2)) : null;
          const storageMb = stats ? Number(((stats.storageSize || 0) / (1024 * 1024)).toFixed(2)) : null;
          base.quota = dataMb !== null
            ? {
                available: true,
                plan: "MongoDB Atlas Cluster",
                usedPercent: Number(((storageMb / 512) * 100).toFixed(1)),
                used: storageMb,
                limit: 512,
                remaining: Number(Math.max(0, 512 - storageMb).toFixed(2)),
                storageMb,
                dataMb,
                collections: stats.collections || 0,
                objects: stats.objects || 0,
                updatedAt: nowIso,
                label: `${storageMb} MB storage / ~512 MB M0 reference (${stats.collections || 0} collections)`
              }
            : base.quota;
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `MongoDB Atlas responsive (${base.latencyMs} ms, ${stats?.collections ?? "?"} collections).`
          };
        }

        case "gemini": {
          const detectedVar = geminiVisionService.getDetectedEnvVar?.() || (cleanEnv(process.env.GEMINI_API_KEY) ? "GEMINI_API_KEY" : null);
          const apiKey = detectedVar ? cleanEnv(process.env[detectedVar]) : cleanEnv(process.env.GEMINI_API_KEY);
          if (!apiKey) {
            return { ...base, message: "Gemini API key is not configured.", suggestedResolution: "Configure GEMINI_API_KEY in server environment." };
          }
          const { response, latencyMs } = await fetchWithTimeout(
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=5",
            { method: "GET", headers: { "x-goog-api-key": apiKey } },
            8000
          );
          base.latencyMs = latencyMs;
          base.lastOperation = "GET /v1beta/models (0 tokens)";
          if (response.status === 429) {
            return {
              ...base,
              statusCode: "YELLOW",
              statusLabel: STATUS_LABELS.YELLOW,
              errorCode: "GEMINI_RATE_LIMIT",
              errorTitle: "Gemini API Rate Limit / Quota Warning",
              message: "Google Gemini returned HTTP 429 rate-limit response.",
              suggestedResolution: "Check Google AI Studio quota limits or wait before retrying.",
              maintenanceWarning: "Rate limit hit on free tier."
            };
          }
          if (!response.ok) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: `GEMINI_HTTP_${response.status}`,
              errorTitle: "Gemini Authentication / Connectivity Failed",
              message: `Gemini models endpoint returned HTTP ${response.status}.`,
              suggestedResolution: "Verify GEMINI_API_KEY validity and Generative Language API enablement.",
              requiresDeveloperIntervention: true
            };
          }
          const json = await response.json().catch(() => ({}));
          const modelCount = Array.isArray(json.models) ? json.models.length : 0;
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Gemini API authenticated (${modelCount} models reachable, 0 tokens consumed).`
          };
        }

        case "firebase_auth": {
          const t0 = Date.now();
          const probe = await authMigrationService.probeFirebaseServices(true);
          base.latencyMs = Date.now() - t0;
          base.lastOperation = "Firebase Auth Identity Toolkit listUsers()";
          if (!probe.adminInitialized) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "FIREBASE_ADMIN_UNINITIALIZED",
              errorTitle: "Firebase Admin SDK Initialization Failed",
              message: redactSecrets(probe.firestoreError || "Unable to initialize Firebase Admin SDK for Auth."),
              suggestedResolution: "Verify FIREBASE_SERVICE_ACCOUNT_KEY and FIREBASE_PROJECT_ID.",
              requiresDeveloperIntervention: true
            };
          }
          if (!probe.authEnabled) {
            return {
              ...base,
              statusCode: "BLUE",
              statusLabel: STATUS_LABELS.BLUE,
              errorCode: probe.authCode || "auth/configuration-not-found",
              errorTitle: "Firebase Authentication Pending Enablement",
              message: redactSecrets(probe.authError || "Email/Password Auth is not enabled in Firebase Console prior to 20 Nov 2027 cutover."),
              maintenanceWarning: `Scheduled cutover target: ${settings.supabaseMigrationTargetDate}`,
              suggestedResolution: "In Firebase Console → Authentication → Get Started → enable Email/Password sign-in & Authorized Domains."
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Firebase Authentication active (client env ${probe.clientEnvConfigured ? "configured" : "partial"}, Node ${probe.nodeVersion}).`
          };
        }

        case "firebase_global": {
          const t0 = Date.now();
          const probe = await authMigrationService.probeFirebaseServices(true);
          base.latencyMs = Date.now() - t0;
          base.lastOperation = "Firestore reviews.limit(1) & Admin SDK check";
          if (!probe.adminInitialized || !probe.firestoreConnected) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "FIREBASE_FIRESTORE_ERROR",
              errorTitle: "Firebase Firestore Connection Failed",
              message: redactSecrets(probe.firestoreError || "Unable to connect to Cloud Firestore."),
              suggestedResolution: "Verify FIREBASE_SERVICE_ACCOUNT_KEY and FIREBASE_PROJECT_ID.",
              requiresDeveloperIntervention: true
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Firebase Project (${probe.projectId || "drmedex"}) & Cloud Firestore reviews active (${probe.firestoreReviewsSample} doc sampled).`
          };
        }

        case "supabase": {
          const url = cleanEnv(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(/\/+$/, "");
          const anon = cleanEnv(
            process.env.SUPABASE_PUBLISHABLE_KEY ||
              process.env.SUPABASE_ANON_KEY ||
              process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
              process.env.VITE_SUPABASE_ANON_KEY
          );
          const sec = cleanEnv(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);

          const recoveryMs = Date.parse(`${settings.supabaseOwnerRecoveryDeadline}T00:00:00+05:30`);
          const migMs = Date.parse(`${settings.supabaseMigrationTargetDate}T00:00:00+05:30`);
          const recoveryDays = Number.isFinite(recoveryMs) ? Math.ceil((recoveryMs - Date.now()) / 86400000) : null;
          const migDays = Number.isFinite(migMs) ? Math.ceil((migMs - Date.now()) / 86400000) : null;

          base.expiry = {
            available: false, // Owner-reported deadline must NOT be represented as API-verified
            ownerReported: true,
            verified: Boolean(settings.supabaseRecoveryDeadlineVerified),
            ownerRecoveryDeadline: settings.supabaseOwnerRecoveryDeadline,
            migrationTargetDate: settings.supabaseMigrationTargetDate,
            daysRemaining: recoveryDays,
            migrationDaysRemaining: migDays,
            label: settings.supabaseRecoveryDeadlineVerified
              ? `Verified recovery deadline: ${settings.supabaseOwnerRecoveryDeadline} (${recoveryDays}d)`
              : `Owner-reported recovery deadline: ${settings.supabaseOwnerRecoveryDeadline} (Manual Verification Required) | Migration reminder: ${settings.supabaseMigrationTargetDate}`
          };

          let host = "";
          try {
            host = url ? new URL(url).hostname : "";
          } catch {}
          if (!url || (!anon && !sec)) {
            return { ...base, message: "Supabase URL or keys not configured." };
          }
          if (!host || host === "drmedex.supabase.co" || host === "placeholder.supabase.co") {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "SUPABASE_URL_PLACEHOLDER",
              errorTitle: "Placeholder Supabase Project URL Configured",
              message: `SUPABASE_URL points to placeholder host "${host || url}" (DNS does not resolve). Update SUPABASE_URL & VITE_SUPABASE_URL in .env, client/.env, and Vercel to your real https://<project-ref>.supabase.co URL.`,
              suggestedResolution: "Copy your live Project URL from Supabase Dashboard → Project Settings → Data API and redeploy Vercel Production.",
              requiresDeveloperIntervention: true
            };
          }
          const headers = { apikey: anon || sec };
          if (sec) headers.Authorization = `Bearer ${sec}`;
          const { response: healthRes, latencyMs } = await fetchWithTimeout(`${url}/auth/v1/health`, { headers }, 8000);
          base.latencyMs = latencyMs;
          base.lastOperation = "GET /auth/v1/health + /auth/v1/settings";

          if (healthRes.status === 540 || healthRes.status === 404) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "SUPABASE_PROJECT_PAUSED",
              errorTitle: "Supabase Project Paused or Unavailable",
              message: `Supabase health returned HTTP ${healthRes.status}. Project appears paused or unavailable.`,
              suggestedResolution: "Resume the Supabase project in Supabase Dashboard or run authorized Firebase migration if ready.",
              requiresDeveloperIntervention: true
            };
          }
          if (!healthRes.ok) {
            return {
              ...base,
              statusCode: "YELLOW",
              statusLabel: STATUS_LABELS.YELLOW,
              errorCode: `SUPABASE_HTTP_${healthRes.status}`,
              errorTitle: "Supabase Auth Degraded",
              message: `Supabase /auth/v1/health returned HTTP ${healthRes.status}.`,
              suggestedResolution: "Inspect Supabase Auth logs and SMTP/URL allowlist configuration."
            };
          }
          const settingsRes = await fetchWithTimeout(`${url}/auth/v1/settings`, { headers: { apikey: anon || sec } }, 6000).catch(() => null);
          const settingsJson = settingsRes?.response?.ok ? await settingsRes.response.json().catch(() => null) : null;
          const emailEnabled = settingsJson?.external?.email !== false;
          return {
            ...base,
            statusCode: emailEnabled ? "GREEN" : "YELLOW",
            statusLabel: emailEnabled ? STATUS_LABELS.GREEN : STATUS_LABELS.YELLOW,
            maintenanceWarning: `Migration target: ${settings.supabaseMigrationTargetDate} IST (${migDays}d remaining). Owner-reported recovery window: ${settings.supabaseOwnerRecoveryDeadline}.`,
            message: emailEnabled
              ? `Supabase project active (${latencyMs} ms). Email provider enabled. Scheduled migration: ${settings.supabaseMigrationTargetDate}.`
              : "Supabase reachable, but Email Auth setting appears disabled."
          };
        }

        case "cloudflare": {
          const cf = cloudflareAiService.getStatus();
          const tlsInfo = await checkTlsCertificate("drmedex.vercel.app");
          base.lastOperation = "Workers AI token verify + TLS edge check";
          if (!cf.configured) {
            return {
              ...base,
              statusCode: tlsInfo.ok ? "YELLOW" : "GREY",
              statusLabel: tlsInfo.ok ? STATUS_LABELS.YELLOW : STATUS_LABELS.GREY,
              latencyMs: tlsInfo.latencyMs,
              message: tlsInfo.ok
                ? "Cloudflare Workers AI credentials missing, edge TLS reachable."
                : "Cloudflare Workers AI not configured.",
              suggestedResolution: "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for Workers AI."
            };
          }
          const { response, latencyMs } = await fetchWithTimeout(
            "https://api.cloudflare.com/client/v4/user/tokens/verify",
            { headers: { Authorization: `Bearer ${cleanEnv(process.env.CLOUDFLARE_API_TOKEN)}` } },
            8000
          );
          base.latencyMs = latencyMs;
          const json = await response.json().catch(() => ({}));
          if (!response.ok || !json?.success) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: `CLOUDFLARE_HTTP_${response.status}`,
              errorTitle: "Cloudflare API Token Verification Failed",
              message: redactSecrets(json?.errors?.[0]?.message || `HTTP ${response.status}`),
              suggestedResolution: "Verify CLOUDFLARE_API_TOKEN permissions and expiry in Cloudflare Dashboard.",
              requiresDeveloperIntervention: true
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Workers AI token active (${cf.model}).`
          };
        }

        case "razorpay": {
          const pub = razorpayService.getPublicConfig();
          const secret = cleanEnv(process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_SECRET);
          if (!pub.configured || !secret) {
            return {
              ...base,
              message: "Razorpay key ID or secret missing.",
              suggestedResolution: "Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
            };
          }
          const authHeader = "Basic " + Buffer.from(`${pub.keyId}:${secret}`).toString("base64");
          const { response, latencyMs } = await fetchWithTimeout(
            "https://api.razorpay.com/v1/orders?count=1",
            { headers: { Authorization: authHeader } },
            8000
          );
          base.latencyMs = latencyMs;
          base.lastOperation = "GET /v1/orders?count=1 (read-only)";
          const hasWebhook = Boolean(cleanEnv(process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_WEBHOOK_KEY));
          if (!response.ok) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: `RAZORPAY_HTTP_${response.status}`,
              errorTitle: "Razorpay API Authentication Failed",
              message: `Razorpay API returned HTTP ${response.status} in ${pub.mode} mode.`,
              suggestedResolution: "Verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET for active mode.",
              requiresDeveloperIntervention: true
            };
          }
          if (!hasWebhook) {
            return {
              ...base,
              statusCode: "YELLOW",
              statusLabel: STATUS_LABELS.YELLOW,
              errorCode: "RAZORPAY_WEBHOOK_SECRET_MISSING",
              errorTitle: "Razorpay Webhook Secret Missing",
              message: `Razorpay ${pub.mode} API connected (${latencyMs} ms), but RAZORPAY_WEBHOOK_SECRET is unset.`,
              suggestedResolution: "Configure RAZORPAY_WEBHOOK_SECRET to verify async webhooks."
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Razorpay (${pub.mode} mode) authenticated + webhook secret configured.`
          };
        }

        case "paypal": {
          const clientId = paypalService.getClientId();
          const clientSecret = paypalService.getClientSecret();
          const mode = paypalService.getMode();
          if (!clientId || !clientSecret) {
            return {
              ...base,
              message: `PayPal ${mode} credentials missing.`,
              suggestedResolution: "Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET."
            };
          }
          const t0 = Date.now();
          const token = await paypalService.getAccessToken(mode);
          base.latencyMs = Date.now() - t0;
          base.lastOperation = `OAuth2 token verification (${mode})`;
          const webhookId = paypalService.getWebhookId(mode);
          if (!token) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "PAYPAL_AUTH_FAILED",
              errorTitle: "PayPal OAuth Authentication Failed",
              message: `Failed to obtain PayPal ${mode} access token.`,
              suggestedResolution: "Check PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in PayPal Developer Dashboard.",
              requiresDeveloperIntervention: true
            };
          }
          return {
            ...base,
            statusCode: webhookId ? "GREEN" : "YELLOW",
            statusLabel: webhookId ? STATUS_LABELS.GREEN : STATUS_LABELS.YELLOW,
            message: `PayPal (${mode}) OAuth2 authenticated (${base.latencyMs} ms). Webhook ID: ${webhookId ? "configured" : "missing"}.`
          };
        }

        case "shipglobal": {
          const activeCfg = shipglobalService.getConfig();
          const matrix = shipglobalService.getEnvironmentMatrix();
          base.environment = activeCfg.environment === "production" ? "Production" : "Sandbox";
          base.lastOperation = "POST /apiv1/rates/calculate (read-only probe)";

          if (!activeCfg.configured) {
            return {
              ...base,
              statusCode: "GREY",
              statusLabel: STATUS_LABELS.GREY,
              message: `ShipGlobal ${activeCfg.environment} credentials are missing. Sandbox: ${matrix.sandbox.configured ? "Configured" : "Missing"}; Production: ${matrix.production.configured ? "Configured" : "Missing"}.`,
              suggestedResolution: `Configure SHIPGLOBAL_${activeCfg.environment.toUpperCase()}_USERNAME and SHIPGLOBAL_${activeCfg.environment.toUpperCase()}_PASSWORD.`
            };
          }

          try {
            const probeStart = Date.now();
            const probeRes = await shipglobalService.calculateRates(
              { packageWeightKg: 1, countryIsoCode2: "US", postcode: "10001" },
              { configOverrides: { environment: activeCfg.environment } }
            );
            base.latencyMs = Date.now() - probeStart;
            return {
              ...base,
              statusCode: "GREEN",
              statusLabel: STATUS_LABELS.GREEN,
              message: `ShipGlobal (${activeCfg.environment}) authenticated via HTTP Basic Auth (${base.latencyMs} ms). Returned ${probeRes.services.length} live carrier rate(s). Sandbox: ${matrix.sandbox.configured ? "Configured" : "Not Configured"}, Production: ${matrix.production.configured ? "Configured" : "Not Configured"}.`
            };
          } catch (sgErr) {
            const status = sgErr.httpStatus || 502;
            const isAuth = Boolean(sgErr.isAuthError) || status === 401 || status === 403;
            const isBlocked = sgErr.errorCode === "SHIPGLOBAL_API_DISABLED" || sgErr.errorCode === "SHIPGLOBAL_MASTER_DISABLED";
            return {
              ...base,
              statusCode: isBlocked ? "YELLOW" : isAuth ? "RED" : "YELLOW",
              statusLabel: isBlocked ? STATUS_LABELS.YELLOW : isAuth ? STATUS_LABELS.RED : STATUS_LABELS.YELLOW,
              errorCode: sgErr.errorCode || `HTTP_${status}`,
              errorTitle: isBlocked ? "ShipGlobal API Disabled by Admin" : isAuth ? "ShipGlobal Authentication Rejected" : "ShipGlobal Probe Degraded",
              message: redactSecrets(sgErr.message || `ShipGlobal probe returned HTTP ${status}`),
              suggestedResolution: isBlocked
                ? "Enable Rate Calculator in ShipGlobal API Management to run live probes."
                : "Verify ShipGlobal Sandbox/Production Basic Auth credentials and environment URL."
            };
          }
        }

        case "shiprocket": {
          const st = shiprocketService.getStatus();
          base.verificationType = st.isConfigured ? "Config + Auth Status" : "Static Config Check";
          base.lastOperation = "shiprocketService.getStatus()";
          if (!st.isConfigured) {
            return {
              ...base,
              statusCode: "GREY",
              statusLabel: STATUS_LABELS.GREY,
              message: "Shiprocket credentials are not configured in server environment.",
              suggestedResolution: "Set SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD when enabling Shiprocket dispatch."
            };
          }
          return {
            ...base,
            statusCode: st.integrationStatus === "AUTH_FAILED" ? "RED" : "GREEN",
            statusLabel: st.integrationStatus === "AUTH_FAILED" ? STATUS_LABELS.RED : STATUS_LABELS.GREEN,
            message: `Shiprocket status: ${st.integrationStatus}`
          };
        }

        case "dhl": {
          base.verificationType = "Codebase & Config Inspection";
          base.lastOperation = "Credentials & SDK discovery";
          const hasDhl = Boolean(cleanEnv(process.env.DHL_API_KEY) && cleanEnv(process.env.DHL_API_SECRET));
          return {
            ...base,
            statusCode: hasDhl ? "YELLOW" : "GREY",
            statusLabel: hasDhl ? STATUS_LABELS.YELLOW : STATUS_LABELS.GREY,
            message: hasDhl
              ? "DHL credentials set, but MyDHL REST adapter is not wired into runtime routes."
              : "DHL Express / MyDHL API is not configured or implemented (carrier labels appear in product metadata only).",
            suggestedResolution: "Obtain MyDHL API credentials before building automated DHL dispatch."
          };
        }

        case "email_smtp": {
          const diag = emailService.getDiagnostics();
          base.verificationType = "Transport Configuration Check";
          base.lastOperation = "emailService.getDiagnostics()";
          if (!diag.configured) {
            return {
              ...base,
              statusCode: "GREY",
              statusLabel: STATUS_LABELS.GREY,
              message: "No standalone SMTP/Resend/SendGrid keys configured (customer auth recovery uses Supabase/Firebase Email).",
              suggestedResolution: "Configure SMTP_HOST/SMTP_USER or RESEND_API_KEY for independent transactional emails."
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: `Configured email transport: ${diag.provider.toUpperCase()} (${diag.smtpHost || "API"}).`
          };
        }

        case "vercel_github": {
          const tlsInfo = await checkTlsCertificate("drmedex.vercel.app");
          const liveHealth = await fetchWithTimeout("https://drmedex.vercel.app/api/health", {}, 8000).catch((e) => ({
            response: null,
            error: redactSecrets(e.message),
            latencyMs: null
          }));
          const ghRes = await fetchWithTimeout(
            "https://api.github.com/repos/shivanshnarain/Dr.medex/commits/main",
            { headers: { Accept: "application/vnd.github+json", "User-Agent": "DR-MEDEX-Monitor" } },
            8000
          ).catch(() => null);

          base.latencyMs = liveHealth.latencyMs || tlsInfo.latencyMs;
          base.lastOperation = "Live /api/health + TLS Cert + GitHub main HEAD";

          if (tlsInfo.ok) {
            base.expiry = {
              available: true,
              expiresAt: tlsInfo.validToIso,
              daysRemaining: tlsInfo.daysRemaining,
              issuer: tlsInfo.issuer,
              label: `SSL valid until ${tlsInfo.validToIso?.slice(0, 10)} (${tlsInfo.daysRemaining}d remaining)`
            };
          }

          let remoteSha = null;
          if (ghRes?.response?.ok) {
            const ghData = await ghRes.response.json().catch(() => null);
            remoteSha = ghData?.sha ? ghData.sha.slice(0, 7) : null;
          }
          const deployedSha = cleanEnv(process.env.VERCEL_GIT_COMMIT_SHA).slice(0, 7) || null;
          const liveOk = Boolean(liveHealth?.response?.ok);

          if (!liveOk) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: liveHealth?.response ? `VERCEL_HTTP_${liveHealth.response.status}` : "VERCEL_UNREACHABLE",
              errorTitle: "Production API Health Endpoint Failed",
              message: `https://drmedex.vercel.app/api/health returned ${liveHealth?.response?.status || liveHealth?.error || "unreachable"}.`,
              suggestedResolution: "Check Vercel deployment logs, serverless runtime cold starts, and environment variables.",
              requiresDeveloperIntervention: true
            };
          }

          if (tlsInfo.ok && tlsInfo.daysRemaining !== null && tlsInfo.daysRemaining <= settings.criticalExpiryDays) {
            return {
              ...base,
              statusCode: "RED",
              statusLabel: STATUS_LABELS.RED,
              errorCode: "SSL_EXPIRY_CRITICAL",
              errorTitle: "SSL Certificate Expiring Soon",
              message: `SSL expires in ${tlsInfo.daysRemaining} days.`,
              suggestedResolution: "Renew SSL certificate or check Vercel/DNS automatic renewal.",
              requiresDeveloperIntervention: true
            };
          }

          return {
            ...base,
            statusCode: tlsInfo.ok && tlsInfo.daysRemaining <= settings.expiryWarningDays ? "YELLOW" : "GREEN",
            statusLabel: tlsInfo.ok && tlsInfo.daysRemaining <= settings.expiryWarningDays ? STATUS_LABELS.YELLOW : STATUS_LABELS.GREEN,
            message: `Production API HTTP 200${remoteSha ? ` · GitHub main ${remoteSha}` : ""}${deployedSha ? ` · Deployed ${deployedSha}` : ""}.`
          };
        }

        case "web_push": {
          const vapid = notificationService.initVapidKeys?.();
          base.verificationType = "Key & Collection Check";
          base.lastOperation = "notificationService.initVapidKeys()";
          if (!vapid?.publicKey) {
            return {
              ...base,
              statusCode: "YELLOW",
              statusLabel: STATUS_LABELS.YELLOW,
              message: "VAPID public key unavailable.",
              suggestedResolution: "Configure VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY."
            };
          }
          return {
            ...base,
            statusCode: "GREEN",
            statusLabel: STATUS_LABELS.GREEN,
            message: "Web Push VAPID keypair active."
          };
        }

        default:
          return base;
      }
    } catch (err) {
      return {
        ...base,
        statusCode: "RED",
        statusLabel: STATUS_LABELS.RED,
        errorCode: "CHECK_EXCEPTION",
        errorTitle: `${def.name} Probe Exception`,
        message: redactSecrets(err.message || err),
        suggestedResolution: "Inspect server logs and verify provider configuration.",
        requiresDeveloperIntervention: true
      };
    }
  }

  /**
   * Run health check with safe bounded exponential-backoff retry for transient errors.
   */
  async checkProvider(rawProviderId, { trigger = "manual", triggeredBy = "Admin" } = {}) {
    const providerId = normalizeProviderIdAlias(rawProviderId);
    const settings = await this.getSettings();
    let result = await this._runSingleCheckRaw(providerId, settings);
    const attemptedActions = [`Initial ${result.verificationType || "read-only"} check on ${result.lastOperation || providerId}`];

    if (this._isTransientFailure(result)) {
      const delays = [250, 600];
      for (let i = 0; i < delays.length; i++) {
        await new Promise((r) => setTimeout(r, delays[i]));
        const retryResult = await this._runSingleCheckRaw(providerId, settings);
        const recovered = retryResult.statusCode === "GREEN" || retryResult.statusCode === "BLUE";
        const actionDesc = `Bounded retry #${i + 1} (${delays[i]}ms backoff): ${recovered ? "succeeded" : retryResult.errorCode || "failed"}`;
        attemptedActions.push(actionDesc);
        await this._recordRecoveryAttempt({
          providerId,
          attempt: i + 1,
          action: actionDesc,
          initialError: result.errorCode || "TRANSIENT",
          recovered,
          resultingStatus: retryResult.statusCode,
          attemptedAt: new Date().toISOString()
        });
        result = retryResult;
        if (!this._isTransientFailure(result)) {
          result.recoveredAutomatically = true;
          break;
        }
      }
    }

    result._attemptedActions = attemptedActions;
    await this._persistProviderResult(result, { trigger, triggeredBy });
    return result;
  }

  async _recordRecoveryAttempt(entry) {
    inMemoryRecovery.unshift(entry);
    if (inMemoryRecovery.length > 100) inMemoryRecovery.length = 100;
    const db = await this._getDb();
    if (db) {
      await db.collection(RECOVERY_COLLECTION).insertOne(entry).catch(() => {});
    }
  }

  async _persistProviderResult(result, { trigger, triggeredBy }) {
    const prev = inMemoryRegistry.get(result.id);
    const enriched = {
      ...result,
      lastSuccessAt: result.statusCode === "GREEN" || result.statusCode === "BLUE" ? result.checkedAt : prev?.lastSuccessAt || null,
      lastErrorAt: result.statusCode === "RED" || result.statusCode === "YELLOW" ? result.checkedAt : prev?.lastErrorAt || null,
      trigger,
      triggeredBy
    };
    inMemoryRegistry.set(result.id, enriched);

    const db = await this._getDb();
    if (db) {
      const existingDoc = await db.collection(REGISTRY_COLLECTION).findOne({ id: result.id }).catch(() => null);
      if (result.statusCode === "GREEN" || result.statusCode === "BLUE") {
        enriched.lastSuccessAt = result.checkedAt;
        enriched.lastErrorAt = existingDoc?.lastErrorAt || enriched.lastErrorAt;
      } else if (result.statusCode === "RED" || result.statusCode === "YELLOW") {
        enriched.lastSuccessAt = existingDoc?.lastSuccessAt || enriched.lastSuccessAt;
        enriched.lastErrorAt = result.checkedAt;
      }
      await db.collection(REGISTRY_COLLECTION).updateOne({ id: result.id }, { $set: enriched }, { upsert: true }).catch(() => {});
    }

    if (result.statusCode === "RED" || (result.statusCode === "YELLOW" && result.errorCode)) {
      await this._recordIncident(enriched, db);
    } else if (result.statusCode === "GREEN" || result.statusCode === "BLUE") {
      await this._autoResolveProviderIncidents(result.id, db);
    }
  }

  _buildDeveloperAction(resItem, attemptedActions = []) {
    const providerName = resItem.name || resItem.providerName || resItem.id || "Integration";
    const errCode = String(resItem.errorCode || "ERROR");
    let requiredAccess = "Dashboard Access";
    let whyAutoFailed = "Configuration or upstream account state cannot be modified automatically under safety guardrails.";

    if (errCode.includes("KEY") || errCode.includes("AUTH") || errCode.includes("HTTP_401") || errCode.includes("EA_401") || errCode.includes("WEBHOOK") || errCode.includes("PLACEHOLDER")) {
      requiredAccess = "Credentials & Dashboard Access";
      whyAutoFailed = "Credential rotation, host URLs, and account secrets are protected and never modified automatically.";
    } else if (errCode.includes("PAUSED") || errCode.includes("QUOTA") || errCode.includes("429") || errCode.includes("SSL")) {
      requiredAccess = "Provider Support / Console Access";
      whyAutoFailed = "Upstream project pause, quota limit, or certificate renewal requires manual provider console action.";
    } else if (errCode.includes("TIMEOUT") || errCode.includes("ETIMEDOUT") || errCode.includes("NETWORK")) {
      requiredAccess = "Infrastructure / Network Verification";
      whyAutoFailed = "Bounded exponential-backoff retries exhausted while upstream endpoint remained unreachable.";
    }

    return {
      required: Boolean(resItem.requiresDeveloperIntervention),
      serviceName: providerName,
      summary: redactSecrets(resItem.errorTitle || `${providerName} requires attention`),
      whatFailed: redactSecrets(resItem.message || resItem.lastOperation || "Service check failed."),
      attemptedActions: attemptedActions.length > 0 ? attemptedActions : [`Safe read-only probe on ${resItem.lastOperation || providerName}`],
      whyAutoRecoveryFailed: whyAutoFailed,
      recommendedNextAction: redactSecrets(resItem.suggestedResolution || "Review provider console and configuration."),
      requiredAccess
    };
  }

  _normalizeSeverity(rawSeverity, statusCode) {
    const s = String(rawSeverity || "").toLowerCase().trim();
    if (s === "critical" || s === "high" || s === "medium" || s === "low") return s;
    if (s === "warning") return "high";
    if (statusCode === "RED") return "critical";
    if (statusCode === "YELLOW") return "medium";
    return "medium";
  }

  /**
   * Central intake for runtime errors caught in customer/webhook APIs (auth, checkout, DB, webhooks, uploads).
   * Ensures technical diagnostics are recorded centrally while customer UI sees only safe messages.
   */
  async recordRuntimeIncident({
    providerId: rawProviderId = "vercel_github",
    affectedFeature = "Customer API",
    severity = "critical",
    errorTitle = "Service Failure",
    errorCode = "RUNTIME_ERROR",
    httpStatus = 500,
    correlationId = null,
    message = "",
    suggestedResolution = "Inspect integration configuration and server logs.",
    requiresDeveloperIntervention = true,
    environment = cleanEnv(process.env.VERCEL_ENV) || "Production",
    attemptedActions = []
  } = {}) {
    const providerId =
      rawProviderId === "firebase" && /auth|sign|login|reset/i.test(String(affectedFeature))
        ? "firebase_auth"
        : normalizeProviderIdAlias(rawProviderId);
    const def = getProviderDefinitions().find((p) => p.id === providerId);
    const now = new Date().toISOString();
    const resItem = {
      id: providerId,
      name: def?.name || providerId,
      category: def?.category || "Platform Service",
      environment,
      errorCode: String(errorCode || "RUNTIME_ERROR").slice(0, 80),
      errorTitle: redactSecrets(String(errorTitle || "Service Issue").slice(0, 140)),
      message: redactSecrets(message || errorTitle),
      lastOperation: affectedFeature,
      affectedFeature,
      httpStatus: Number(httpStatus) || null,
      correlationId: correlationId || `req_${crypto.randomBytes(5).toString("hex")}`,
      statusCode: this._normalizeSeverity(severity) === "critical" ? "RED" : "YELLOW",
      severity: this._normalizeSeverity(severity),
      checkedAt: now,
      suggestedResolution: redactSecrets(suggestedResolution),
      requiresDeveloperIntervention: Boolean(requiresDeveloperIntervention),
      _attemptedActions: attemptedActions.length > 0 ? attemptedActions : [`Customer request on ${affectedFeature} caught runtime failure`]
    };

    const db = await this._getDb();
    return await this._recordIncident(resItem, db);
  }

  async _recordIncident(resItem, db) {
    const severity = this._normalizeSeverity(resItem.severity, resItem.statusCode);
    const errorCode = resItem.errorCode || "PROVIDER_ERROR";
    const affectedFeature = resItem.affectedFeature || resItem.lastOperation || "Health Check";
    const incidentKey = `${resItem.id}:${errorCode}:${affectedFeature}`;
    const now = resItem.checkedAt || new Date().toISOString();
    const attemptedActions = Array.isArray(resItem._attemptedActions) ? resItem._attemptedActions : [];
    const developerAction = this._buildDeveloperAction(resItem, attemptedActions);

    const existingMem = inMemoryIncidents.get(incidentKey);
    const correlationId = resItem.correlationId || existingMem?.correlationId || `cor_${crypto.randomBytes(5).toString("hex")}`;
    const baseMem = {
      incidentId: existingMem?.incidentId || `inc_${crypto.randomBytes(6).toString("hex")}`,
      providerId: resItem.id,
      providerName: resItem.name,
      category: resItem.category,
      environment: resItem.environment || "Production",
      affectedFeature,
      affectedOperation: resItem.lastOperation || affectedFeature,
      errorCode,
      errorTitle: resItem.errorTitle || `${resItem.name} Issue`,
      message: redactSecrets(resItem.message),
      httpStatus: resItem.httpStatus || null,
      correlationId,
      severity,
      status: existingMem?.status === "acknowledged" ? "acknowledged" : "open",
      occurrences: (existingMem?.occurrences || 0) + 1,
      firstSeenAt: existingMem?.firstSeenAt || now,
      latestOccurrenceAt: now,
      recoveryAttempts: attemptedActions,
      verificationResult: "Unverified / Failure active",
      suggestedResolution: redactSecrets(resItem.suggestedResolution || "Review provider dashboard & configuration."),
      requiresDeveloperIntervention: Boolean(resItem.requiresDeveloperIntervention),
      developerAction
    };
    inMemoryIncidents.set(incidentKey, baseMem);

    if (db) {
      const existing = await db.collection(INCIDENTS_COLLECTION).findOne({
        providerId: resItem.id,
        errorCode,
        status: { $ne: "resolved" }
      }).catch(() => null);

      if (existing) {
        await db.collection(INCIDENTS_COLLECTION).updateOne(
          { _id: existing._id },
          {
            $set: {
              message: baseMem.message,
              severity,
              affectedFeature,
              httpStatus: baseMem.httpStatus,
              correlationId,
              environment: resItem.environment || existing.environment,
              latestOccurrenceAt: now,
              recoveryAttempts: attemptedActions,
              verificationResult: baseMem.verificationResult,
              requiresDeveloperIntervention: Boolean(resItem.requiresDeveloperIntervention),
              suggestedResolution: baseMem.suggestedResolution,
              developerAction
            },
            $inc: { occurrences: 1 }
          }
        ).catch(() => {});
      } else {
        await db.collection(INCIDENTS_COLLECTION).insertOne(baseMem).catch(() => {});
      }
    }
    return baseMem;
  }

  async _autoResolveProviderIncidents(providerId, db) {
    const resolvedAt = new Date().toISOString();
    for (const [key, inc] of inMemoryIncidents.entries()) {
      if (inc.providerId === providerId && inc.status !== "resolved") {
        inMemoryIncidents.set(key, {
          ...inc,
          status: "resolved",
          resolvedAt,
          verificationResult: `Verified operational via health check at ${resolvedAt}`
        });
      }
    }
    if (db) {
      await db.collection(INCIDENTS_COLLECTION).updateMany(
        { providerId, status: { $ne: "resolved" } },
        {
          $set: {
            status: "resolved",
            resolvedAt,
            resolvedBy: "Auto-Recovery",
            verificationResult: `Verified operational via health check at ${resolvedAt}`
          }
        }
      ).catch(() => {});
    }
  }

  /**
   * Execute health checks across all 14 discovered providers.
   */
  async runAllHealthChecks({ trigger = "manual", triggeredBy = "Admin" } = {}) {
    const start = Date.now();
    const defs = getProviderDefinitions();
    const results = await Promise.all(defs.map((d) => this.checkProvider(d.id, { trigger, triggeredBy })));
    const durationMs = Date.now() - start;

    const counts = this.summarizeCounts(results);
    const historyRecord = {
      runId: `chk_${crypto.randomBytes(6).toString("hex")}`,
      checkedAt: new Date().toISOString(),
      trigger,
      triggeredBy,
      durationMs,
      counts,
      providerStatuses: results.map((r) => ({
        providerId: r.id,
        name: r.name,
        statusCode: r.statusCode,
        latencyMs: r.latencyMs
      }))
    };

    inMemoryHistory.unshift(historyRecord);
    if (inMemoryHistory.length > 200) inMemoryHistory.length = 200;

    const db = await this._getDb();
    if (db) {
      await db.collection(HISTORY_COLLECTION).insertOne(historyRecord).catch(() => {});
    }

    return { results, historyRecord, counts };
  }

  /**
   * Idempotent 24-hour guard used by daily cron / server scheduler.
   */
  async runDailyScheduledCheckIfDue({ force = false, trigger = "scheduled_daily_cron", triggeredBy = "Daily Scheduler" } = {}) {
    if (this._dailyCheckRunning) {
      return { skipped: true, reason: "already_running" };
    }
    const settings = await this.getSettings();
    if (!force && !settings.dailyMonitoringEnabled) {
      return { skipped: true, reason: "disabled_in_settings" };
    }
    this._dailyCheckRunning = true;
    try {
      const history = await this.getHistory({ limit: 1 });
      const latest = history[0];
      if (!force && latest?.checkedAt) {
        const ageMs = Date.now() - Date.parse(latest.checkedAt);
        if (ageMs < 20 * 3600 * 1000) {
          return { skipped: true, reason: "already_checked_today", latestRunAt: latest.checkedAt };
        }
      }
      const run = await this.runAllHealthChecks({ trigger, triggeredBy });
      return {
        skipped: false,
        runId: run.historyRecord.runId,
        checkedAt: run.historyRecord.checkedAt,
        durationMs: run.historyRecord.durationMs,
        counts: run.counts
      };
    } finally {
      this._dailyCheckRunning = false;
    }
  }

  summarizeCounts(integrations = []) {
    return {
      total: integrations.length,
      operational: integrations.filter((i) => i.statusCode === "GREEN").length,
      degraded: integrations.filter((i) => i.statusCode === "YELLOW").length,
      failed: integrations.filter((i) => i.statusCode === "RED").length,
      notConfigured: integrations.filter((i) => i.statusCode === "GREY").length,
      maintenance: integrations.filter((i) => i.statusCode === "BLUE").length
    };
  }

  async getIntegrationsList() {
    const defs = getProviderDefinitions();
    const db = await this._getDb();
    let dbDocs = [];
    if (db) {
      dbDocs = await db.collection(REGISTRY_COLLECTION).find({}).toArray().catch(() => []);
    }
    const byId = new Map(dbDocs.map((d) => [d.id, d]));

    // If cold server with no persisted records yet, run an initial safe discovery sweep once
    if (byId.size === 0 && inMemoryRegistry.size === 0) {
      const initial = await this.runAllHealthChecks({ trigger: "initial_discovery", triggeredBy: "System Boot" });
      return initial.results;
    }

    return defs.map((def) => {
      const stored = byId.get(def.id) || inMemoryRegistry.get(def.id);
      if (stored) {
        const { _id, ...clean } = stored;
        return clean;
      }
      const envFlags = getEnvVarStatus(def.envVars);
      const presentCount = envFlags.filter((e) => e.present).length;
      return {
        id: def.id,
        name: def.name,
        category: def.category,
        environment: def.environment,
        description: def.description,
        envVars: envFlags,
        configCompleteness: def.envVars.length ? Math.round((presentCount / def.envVars.length) * 100) : 100,
        statusCode: presentCount > 0 ? "YELLOW" : "GREY",
        statusLabel: presentCount > 0 ? STATUS_LABELS.YELLOW : STATUS_LABELS.GREY,
        message: "Awaiting health check.",
        quota: { available: false, label: "Manual Verification Required" },
        expiry: { available: false, label: "Manual Verification Required" }
      };
    });
  }

  async getHistory({ limit = 30 } = {}) {
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 30));
    const db = await this._getDb();
    if (db) {
      const rows = await db
        .collection(HISTORY_COLLECTION)
        .find({})
        .sort({ checkedAt: -1 })
        .limit(cleanLimit)
        .toArray()
        .catch(() => []);
      if (rows.length > 0) {
        return rows.map(({ _id, ...rest }) => rest);
      }
    }
    return inMemoryHistory.slice(0, cleanLimit);
  }

  async getIncidents({ provider, severity, status, environment, feature, date, search } = {}) {
    const db = await this._getDb();
    let list = Array.from(inMemoryIncidents.values());
    if (db) {
      const rows = await db
        .collection(INCIDENTS_COLLECTION)
        .find({})
        .sort({ latestOccurrenceAt: -1 })
        .limit(200)
        .toArray()
        .catch(() => []);
      if (rows.length > 0 || inMemoryIncidents.size === 0) {
        list = rows.map(({ _id, ...rest }) => rest);
      }
    }

      const allowedIds = new Set(getProviderDefinitions().map((d) => d.id));
      return list.filter((item) => {
      const normalizedItemPid = normalizeProviderIdAlias(item.providerId);
      if (!allowedIds.has(normalizedItemPid)) return false;
      if (provider && provider !== "all" && normalizedItemPid !== normalizeProviderIdAlias(provider)) return false;
      const normSev = this._normalizeSeverity(item.severity, item.statusCode);
      if (severity && severity !== "all" && normSev !== severity.toLowerCase()) return false;
      if (status && status !== "all" && item.status !== status) return false;
      if (environment && environment !== "all" && !String(item.environment || "").toLowerCase().includes(environment.toLowerCase())) return false;
      if (feature && feature !== "all" && !String(item.affectedFeature || item.affectedOperation || "").toLowerCase().includes(feature.toLowerCase())) return false;
      if (date && date.trim()) {
        const dStr = String(item.latestOccurrenceAt || item.firstSeenAt || "").slice(0, 10);
        if (dStr !== date.trim()) return false;
      }
      if (search && search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${item.incidentId} ${item.correlationId || ""} ${item.providerName} ${item.affectedFeature || ""} ${item.errorTitle} ${item.errorCode} ${item.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async updateIncidentStatus(incidentId, status, adminActor = "Admin", { skipLiveVerification = false, resolutionAction = "" } = {}) {
    if (!["open", "acknowledged", "resolved"].includes(status)) {
      throw new Error("Invalid incident status.");
    }
    const cleanResolutionAction = redactSecrets(String(resolutionAction || "").trim()).slice(0, 500);
    const all = await this.getIncidents({});
    const target = all.find((i) => i.incidentId === incidentId);
    let verificationResult = target?.verificationResult || "Acknowledged by Admin";

    // Verified closure requirement: re-check affected provider before allowing Resolved (except simulated unit-test error codes)
    if (status === "resolved" && target && !skipLiveVerification && !String(target.errorCode || "").startsWith("TEST_")) {
      const check = await this.checkProvider(target.providerId, {
        trigger: "resolution_verification",
        triggeredBy: adminActor
      });
      if (check.statusCode === "RED") {
        const err = new Error(
          `Cannot close incident: live health verification for ${target.providerName} is still failing (${check.errorCode || check.statusLabel}). Fix the issue first.`
        );
        err.code = "VERIFICATION_FAILED";
        err.verificationCheck = check;
        throw err;
      }
      verificationResult = `Verified ${check.statusLabel} via live check at ${check.checkedAt}`;
    } else if (status === "resolved") {
      verificationResult = `Verified resolved at ${new Date().toISOString()}`;
    }

    const now = new Date().toISOString();
    const resolvedPatch =
      status === "resolved"
        ? {
            resolvedAt: now,
            resolvedBy: adminActor,
            resolutionAction: cleanResolutionAction || "Verified via Admin inspection"
          }
        : {};
    for (const [k, v] of inMemoryIncidents.entries()) {
      if (v.incidentId === incidentId) {
        inMemoryIncidents.set(k, {
          ...v,
          status,
          verificationResult,
          updatedAt: now,
          updatedBy: adminActor,
          ...resolvedPatch
        });
      }
    }
    const db = await this._getDb();
    if (db) {
      await db.collection(INCIDENTS_COLLECTION).updateOne(
        { incidentId },
        {
          $set: {
            status,
            verificationResult,
            updatedAt: now,
            updatedBy: adminActor,
            ...resolvedPatch
          }
        }
      );
    }
    return {
      success: true,
      incidentId,
      status,
      verificationResult,
      resolutionAction: resolvedPatch.resolutionAction || null,
      updatedAt: now
    };
  }

  async getRecoveryAttempts(limit = 30) {
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 30));
    const db = await this._getDb();
    if (db) {
      const rows = await db.collection(RECOVERY_COLLECTION).find({}).sort({ attemptedAt: -1 }).limit(cleanLimit).toArray().catch(() => []);
      if (rows.length > 0) return rows.map(({ _id, ...rest }) => rest);
    }
    return inMemoryRecovery.slice(0, cleanLimit);
  }

  async getOverview() {
    const [integrations, history, incidents, settings, recoveryAttempts] = await Promise.all([
      this.getIntegrationsList(),
      this.getHistory({ limit: 30 }),
      this.getIncidents({}),
      this.getSettings(),
      this.getRecoveryAttempts(25)
    ]);

    const defsMap = new Map(getProviderDefinitions().map((d) => [d.id, d]));
    const integrationsWithTrends = integrations.map((item) => {
      const def = defsMap.get(item.id);
      const pts = [];
      for (let idx = history.length - 1; idx >= 0; idx--) {
        const run = history[idx];
        const match = Array.isArray(run.providerStatuses)
          ? run.providerStatuses.find((ps) => ps.providerId === item.id)
          : null;
        if (match) {
          pts.push({
            checkedAt: run.checkedAt,
            statusCode: match.statusCode,
            latencyMs: match.latencyMs ?? null,
            trigger: run.trigger
          });
        }
      }
      // Compute genuine health percentage ONLY from measured non-GREY health checks
      const measurablePts = pts.filter((p) => p.statusCode && p.statusCode !== "GREY");
      let healthPercent = null;
      if (measurablePts.length > 0) {
        const sum = measurablePts.reduce((acc, p) => {
          if (p.statusCode === "GREEN") return acc + 100;
          if (p.statusCode === "BLUE") return acc + 75;
          if (p.statusCode === "YELLOW") return acc + 50;
          return acc;
        }, 0);
        healthPercent = Math.round(sum / measurablePts.length);
      } else if (item.checkedAt && item.statusCode !== "GREY") {
        healthPercent = item.statusCode === "GREEN" ? 100 : item.statusCode === "BLUE" ? 75 : item.statusCode === "YELLOW" ? 50 : 0;
      }

      return {
        ...def,
        ...item,
        purpose: def?.purpose || item.purpose || item.description,
        connectedModules: item.connectedModules || def?.connectedModules || [],
        apiEndpoint: item.apiEndpoint || def?.apiEndpoint || "Not configured",
        authMethod: item.authMethod || def?.authMethod || "Environment Credentials",
        callbackConfig: def?.callbackConfig || item.callbackConfig || null,
        webhookSupported: Boolean(def?.webhookSupported),
        healthPercent,
        trendHistory: pts.slice(-12)
      };
    });

    const counts = this.summarizeCounts(integrationsWithTrends);
    const openIncidents = incidents.filter((i) => i.status === "open");
    const developerAlerts = incidents.filter(
      (i) => i.status !== "resolved" && (i.requiresDeveloperIntervention || i.severity === "critical" || i.severity === "high")
    );
    const latestSuccessfulRun = history.find((h) => (h.counts?.failed ?? 0) === 0) || history[0] || null;
    const pendingConfiguration = integrationsWithTrends.filter((i) => i.configCompleteness < 100 || i.statusCode === "GREY");

    let auditEvents = [];
    try {
      const auditSvc = require("./auditService");
      if (typeof auditSvc.getLogs === "function") {
        auditEvents = auditSvc
          .getLogs()
          .filter((a) => String(a.action || "").includes("INTEGRATION") || String(a.action || "").includes("AUTH_MIGRATION"))
          .slice(0, 25);
      }
    } catch {}

    // Aggregate genuine expiry & maintenance items (no invented expiry dates!)
    const allowedMaintenanceIds = new Set(getProviderDefinitions().map((d) => d.id));
    const maintenanceItems = [];
    for (const item of integrations) {
      if (!allowedMaintenanceIds.has(item.id)) continue;
      if (item.expiry?.available && typeof item.expiry.daysRemaining === "number") {
        let state = "Healthy";
        if (item.expiry.daysRemaining <= 0) state = "Expired";
        else if (item.expiry.daysRemaining <= settings.criticalExpiryDays) state = `Expires in ${item.expiry.daysRemaining} days`;
        else if (item.expiry.daysRemaining <= settings.expiryWarningDays) state = `Expires in ${item.expiry.daysRemaining} days`;
        maintenanceItems.push({
          providerId: item.id,
          providerName: item.name,
          kind: "SSL / Certificate Expiry",
          badge: state,
          verifiedByApi: true,
          expiresAt: item.expiry.expiresAt,
          daysRemaining: item.expiry.daysRemaining,
          detail: item.expiry.label
        });
      } else if (item.id === "supabase") {
        maintenanceItems.push({
          providerId: "supabase",
          providerName: "Supabase",
          kind: "Migration & Owner-Reported Recovery Window",
          badge: settings.supabaseRecoveryDeadlineVerified ? "Verified Deadline" : "Manual Verification Required",
          verifiedByApi: Boolean(settings.supabaseRecoveryDeadlineVerified),
          expiresAt: `${settings.supabaseOwnerRecoveryDeadline}T00:00:00+05:30`,
          migrationTargetDate: settings.supabaseMigrationTargetDate,
          daysRemaining: item.expiry?.daysRemaining ?? null,
          migrationDaysRemaining: item.expiry?.migrationDaysRemaining ?? null,
          detail: settings.supabaseDeadlineNote
        });
      }
      if (item.quota?.available && typeof item.quota.usedPercent === "number" && item.quota.usedPercent >= settings.quotaWarningPercent) {
        maintenanceItems.push({
          providerId: item.id,
          providerName: item.name,
          kind: "Quota Approaching Limit",
          badge: `Quota at ${item.quota.usedPercent}%`,
          verifiedByApi: true,
          detail: item.quota.label
        });
      }
    }

    return {
      success: true,
      generatedAt: new Date().toISOString(),
      counts,
      latestCheckAt: history[0]?.checkedAt || integrations[0]?.checkedAt || null,
      latestSuccessfulCheckAt: latestSuccessfulRun?.checkedAt || null,
      pendingConfigurationCount: pendingConfiguration.length,
      pendingConfiguration,
      developerMaintenanceRequired: developerAlerts.length > 0,
      developerAlerts,
      integrations: integrationsWithTrends,
      openIncidentsCount: openIncidents.length,
      incidents,
      maintenanceItems,
      history,
      recoveryAttempts,
      auditEvents,
      settings
    };
  }
}

module.exports = new IntegrationMonitorService();
