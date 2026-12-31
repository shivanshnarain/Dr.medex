/**
 * DR.MEDEX GLOBAL — Centralized Environment Configuration & Validation Module
 *
 * Single authoritative source for reading, normalizing, and validating all
 * server-side environment variables across every integration.
 *
 * Security rules:
 * - NEVER logs or returns raw secret values, passwords, API keys, or tokens.
 * - Keeps Sandbox/Test and Production/Live credentials strictly separated.
 * - Never exposes private secrets to frontend Vite VITE_* bundles.
 * - Preserves backward compatibility with existing environment variable names.
 */

const path = require("path");
const dotenv = require("dotenv");

// Load root .env once without overwriting already-injected hosting env vars
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function clean(val) {
  return String(val ?? "").trim().replace(/^["']|["']$/g, "");
}

function cleanRaw(val) {
  if (val === undefined || val === null) return "";
  return String(val).replace(/^["']|["']$/g, "");
}

function firstDefined(...values) {
  for (const v of values) {
    const s = clean(v);
    if (s) return s;
  }
  return "";
}

function maskIdentifier(val) {
  const s = clean(val);
  if (!s) return null;
  if (s.includes("@")) {
    const [local, domain] = s.split("@");
    return `${local.slice(0, Math.min(3, local.length))}***@${domain}`;
  }
  if (s.length <= 6) return "***";
  return `${s.slice(0, 3)}***${s.slice(-2)}`;
}

function getRuntime() {
  const nodeEnv = clean(process.env.NODE_ENV || "development").toLowerCase();
  const vercelEnv = clean(process.env.VERCEL_ENV || "").toLowerCase();
  const appEnv = clean(process.env.APP_ENV || vercelEnv || nodeEnv || "development").toLowerCase();
  return {
    port: Number(process.env.PORT || 4000) || 4000,
    nodeEnv,
    appEnv,
    isProduction: appEnv === "production" || vercelEnv === "production",
    isVercel: Boolean(clean(process.env.VERCEL)),
    vercelEnv: vercelEnv || null,
    vercelUrl: clean(process.env.VERCEL_URL) || null,
    vercelGitCommitSha: clean(process.env.VERCEL_GIT_COMMIT_SHA) || null,
    appUrl: clean(process.env.APP_URL) || (clean(process.env.VERCEL_URL) ? `https://${clean(process.env.VERCEL_URL)}` : "http://localhost:5173"),
    merchantCountry: clean(process.env.MERCHANT_COUNTRY || "IN").toUpperCase()
  };
}

function getAdminAuthConfig() {
  const email = clean(process.env.ADMIN_EMAIL).toLowerCase();
  const passwordSalt = clean(process.env.ADMIN_PASSWORD_SALT);
  const passwordHash = clean(process.env.ADMIN_PASSWORD_HASH);
  const sessionSecret = clean(process.env.SESSION_SECRET);
  const cronSecret = clean(process.env.CRON_SECRET);
  const missing = [];
  if (!email) missing.push("ADMIN_EMAIL");
  if (!passwordSalt) missing.push("ADMIN_PASSWORD_SALT");
  if (!passwordHash) missing.push("ADMIN_PASSWORD_HASH");
  if (!sessionSecret) missing.push("SESSION_SECRET");
  return {
    email,
    passwordSalt,
    passwordHash,
    sessionSecret,
    cronSecret,
    configured: missing.length === 0,
    missing
  };
}

function getShipGlobalConfig(envOverride) {
  const rawEnv = clean(
    envOverride ??
      process.env.SHIPGLOBAL_ENVIRONMENT ??
      process.env.SHIPGLOBAL_ENV ??
      "sandbox"
  ).toLowerCase();
  const environment = rawEnv === "sandbox" || rawEnv === "production" ? rawEnv : null;

  const SANDBOX_DEFAULT = "https://v1.sandbox.shipglobal.in";
  const PROD_DEFAULT = "https://app.shipglobal.in";
  const globalEnv = clean(process.env.SHIPGLOBAL_ENVIRONMENT || process.env.SHIPGLOBAL_ENV || "sandbox").toLowerCase();
  const globalBase = clean(process.env.SHIPGLOBAL_BASE_URL).replace(/\/+$/, "");

  if (!environment) {
    return {
      environment: rawEnv,
      baseUrl: "",
      username: "",
      password: "",
      configured: false,
      errorCode: "INVALID_SHIPGLOBAL_ENV",
      error: `Invalid SHIPGLOBAL_ENVIRONMENT "${rawEnv}". Expected "sandbox" or "production".`,
      missing: ["SHIPGLOBAL_ENVIRONMENT"]
    };
  }

  let baseUrl = "";
  let username = "";
  let password = "";

  if (environment === "sandbox") {
    const safeGlobalBase = globalEnv === "sandbox" && globalBase && !/\/\/app\.shipglobal\.in/i.test(globalBase) ? globalBase : "";
    baseUrl = (clean(process.env.SHIPGLOBAL_SANDBOX_BASE_URL) || safeGlobalBase || SANDBOX_DEFAULT).replace(/\/+$/, "");
    username = clean(process.env.SHIPGLOBAL_SANDBOX_USERNAME) || (globalEnv === "sandbox" ? clean(process.env.SHIPGLOBAL_USERNAME) : "");
    password = cleanRaw(process.env.SHIPGLOBAL_SANDBOX_PASSWORD) || (globalEnv === "sandbox" ? cleanRaw(process.env.SHIPGLOBAL_PASSWORD) : "");
  } else {
    const safeGlobalBase = globalEnv === "production" && globalBase && !/sandbox\.shipglobal\.in/i.test(globalBase) ? globalBase : "";
    baseUrl = (clean(process.env.SHIPGLOBAL_PRODUCTION_BASE_URL) || safeGlobalBase || PROD_DEFAULT).replace(/\/+$/, "");
    username = clean(process.env.SHIPGLOBAL_PRODUCTION_USERNAME) || (globalEnv === "production" ? clean(process.env.SHIPGLOBAL_USERNAME) : "");
    password = cleanRaw(process.env.SHIPGLOBAL_PRODUCTION_PASSWORD) || (globalEnv === "production" ? cleanRaw(process.env.SHIPGLOBAL_PASSWORD) : "");
  }

  const missing = [];
  if (!username) missing.push(environment === "sandbox" ? "SHIPGLOBAL_SANDBOX_USERNAME" : "SHIPGLOBAL_PRODUCTION_USERNAME");
  if (!password) missing.push(environment === "sandbox" ? "SHIPGLOBAL_SANDBOX_PASSWORD" : "SHIPGLOBAL_PRODUCTION_PASSWORD");

  if (!/^https:\/\//i.test(baseUrl)) {
    return { environment, baseUrl, username, password, configured: false, errorCode: "INSECURE_BASE_URL", error: "ShipGlobal base URL must use HTTPS.", missing };
  }
  if (environment === "sandbox" && /\/\/app\.shipglobal\.in/i.test(baseUrl)) {
    return { environment, baseUrl, username, password, configured: false, errorCode: "ENVIRONMENT_MISMATCH", error: "Sandbox cannot target Production host (app.shipglobal.in).", missing };
  }
  if (environment === "production" && /sandbox\.shipglobal\.in/i.test(baseUrl)) {
    return { environment, baseUrl, username, password, configured: false, errorCode: "ENVIRONMENT_MISMATCH", error: "Production cannot target Sandbox host (v1.sandbox.shipglobal.in).", missing };
  }

  return {
    environment,
    baseUrl,
    username,
    password,
    configured: Boolean(baseUrl && username && password),
    errorCode: null,
    error: null,
    missing
  };
}

function getPayPalConfig(modeOverride) {
  const mode = clean(modeOverride || process.env.PAYPAL_MODE || "sandbox").toLowerCase() === "live" ? "live" : "sandbox";
  const isLive = mode === "live";
  const clientId = isLive
    ? firstDefined(process.env.PAYPAL_LIVE_CLIENT_ID, process.env.PAYPAL_CLIENT_ID, process.env.PAYPAL_CLIENT, process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID, process.env.REACT_APP_PAYPAL_CLIENT_ID)
    : firstDefined(process.env.PAYPAL_SANDBOX_CLIENT_ID, process.env.PAYPAL_CLIENT_ID, process.env.PAYPAL_CLIENT);
  const clientSecret = isLive
    ? firstDefined(process.env.PAYPAL_LIVE_CLIENT_SECRET, process.env.PAYPAL_CLIENT_SECRET, process.env.PAYPAL_SECRET, process.env.PAYPAL_SECRET_KEY)
    : firstDefined(process.env.PAYPAL_SANDBOX_CLIENT_SECRET, process.env.PAYPAL_CLIENT_SECRET, process.env.PAYPAL_SECRET, process.env.PAYPAL_SECRET_KEY);
  const webhookId = isLive
    ? firstDefined(process.env.PAYPAL_LIVE_WEBHOOK_ID, process.env.PAYPAL_WEBHOOK_ID)
    : firstDefined(process.env.PAYPAL_SANDBOX_WEBHOOK_ID, process.env.PAYPAL_WEBHOOK_ID_SANDBOX, process.env.PAYPAL_WEBHOOK_ID);

  const missing = [];
  if (!clientId) missing.push(isLive ? "PAYPAL_LIVE_CLIENT_ID" : "PAYPAL_SANDBOX_CLIENT_ID");
  if (!clientSecret) missing.push(isLive ? "PAYPAL_LIVE_CLIENT_SECRET" : "PAYPAL_SANDBOX_CLIENT_SECRET");

  return {
    mode,
    baseUrl: isLive ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
    clientId,
    clientSecret,
    webhookId,
    allowLiveInNonProd: clean(process.env.PAYPAL_ALLOW_LIVE_IN_NON_PROD).toLowerCase() === "true",
    configured: Boolean(clientId && clientSecret),
    missing
  };
}

function getRazorpayConfig() {
  const mode = clean(process.env.RAZORPAY_MODE || "live").toLowerCase() === "test" ? "test" : "live";
  const keyId = firstDefined(process.env.RAZORPAY_KEY_ID, process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID, process.env.VITE_RAZORPAY_KEY_ID);
  const keySecret = firstDefined(process.env.RAZORPAY_KEY_SECRET, process.env.RAZORPAY_SECRET);
  const webhookSecret = firstDefined(process.env.RAZORPAY_WEBHOOK_SECRET, process.env.RAZORPAY_WEBHOOK_KEY);
  const missing = [];
  if (!keyId) missing.push("RAZORPAY_KEY_ID");
  if (!keySecret) missing.push("RAZORPAY_KEY_SECRET");
  return {
    mode,
    keyId,
    keySecret,
    webhookSecret,
    currency: clean(process.env.RAZORPAY_CURRENCY || "INR").toUpperCase(),
    internationalEnabled: clean(process.env.RAZORPAY_INTERNATIONAL_ENABLED).toLowerCase() === "true",
    configured: Boolean(keyId && keySecret),
    missing
  };
}

function getMongoConfig() {
  const uri = clean(process.env.MONGODB_URI);
  const dbName = firstDefined(process.env.MONGODB_DB, process.env.MONGODB_DB_NAME) || "drmedex";
  const missing = [];
  if (!uri) missing.push("MONGODB_URI");
  return { uri, dbName, configured: Boolean(uri), missing };
}

function getCloudinaryConfig() {
  const cloudName = clean(process.env.CLOUDINARY_CLOUD_NAME);
  const apiKey = clean(process.env.CLOUDINARY_API_KEY);
  const apiSecret = clean(process.env.CLOUDINARY_API_SECRET);
  const url = clean(process.env.CLOUDINARY_URL);
  const missing = [];
  if (!url) {
    if (!cloudName) missing.push("CLOUDINARY_CLOUD_NAME");
    if (!apiKey) missing.push("CLOUDINARY_API_KEY");
    if (!apiSecret) missing.push("CLOUDINARY_API_SECRET");
  }
  return {
    cloudName,
    apiKey,
    apiSecret,
    url,
    configured: Boolean(url || (cloudName && apiKey && apiSecret)),
    missing
  };
}

function getSupabaseConfig() {
  const url = firstDefined(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_URL);
  const publishableKey = firstDefined(
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_ANON_KEY
  );
  const secretKey = firstDefined(process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const isPlaceholder = /drmedex\.supabase\.co/i.test(url);
  const missing = [];
  if (!url) missing.push("SUPABASE_URL");
  if (!publishableKey) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (!secretKey) missing.push("SUPABASE_SECRET_KEY");
  return {
    url,
    publishableKey,
    secretKey,
    isPlaceholder,
    configured: Boolean(url && !isPlaceholder && (publishableKey || secretKey)),
    missing
  };
}

function getFirebaseConfig() {
  const projectId = firstDefined(process.env.FIREBASE_PROJECT_ID, process.env.VITE_FIREBASE_PROJECT_ID);
  const serviceAccountKey = cleanRaw(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
  const serviceAccountPath = clean(process.env.FIREBASE_SERVICE_ACCOUNT_PATH);
  const missing = [];
  if (!projectId) missing.push("FIREBASE_PROJECT_ID");
  if (!serviceAccountKey && !serviceAccountPath) missing.push("FIREBASE_SERVICE_ACCOUNT_KEY");
  return {
    projectId,
    serviceAccountKey,
    serviceAccountPath,
    configured: Boolean(projectId && (serviceAccountKey || serviceAccountPath)),
    missing
  };
}

function getGeminiConfig() {
  const apiKey = clean(process.env.GEMINI_API_KEY);
  const missing = [];
  if (!apiKey) missing.push("GEMINI_API_KEY");
  return {
    apiKey,
    projectName: clean(process.env.GEMINI_PROJECT_NAME),
    projectNumber: clean(process.env.GEMINI_PROJECT_NUMBER),
    configured: Boolean(apiKey),
    missing
  };
}

function getCloudflareAiConfig() {
  const accountId = clean(process.env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = clean(process.env.CLOUDFLARE_API_TOKEN);
  const model = clean(process.env.CLOUDFLARE_AI_MODEL || "@cf/meta/llama-3.1-8b-instruct");
  const missing = [];
  if (!accountId) missing.push("CLOUDFLARE_ACCOUNT_ID");
  if (!apiToken) missing.push("CLOUDFLARE_API_TOKEN");
  return {
    accountId,
    apiToken,
    model,
    reviewAiProvider: clean(process.env.REVIEW_AI_PROVIDER || "cloudflare").toLowerCase(),
    configured: Boolean(accountId && apiToken),
    missing
  };
}

function getDhlConfig() {
  const apiKey = clean(process.env.DHL_API_KEY);
  const apiSecret = clean(process.env.DHL_API_SECRET);
  const baseUrl = clean(process.env.DHL_API_BASE_URL || "https://express.api.dhl.com/mydhlapi");
  const accountNumber = clean(process.env.DHL_ACCOUNT_NUMBER);
  const missing = [];
  if (!apiKey) missing.push("DHL_API_KEY");
  if (!apiSecret) missing.push("DHL_API_SECRET");
  return { apiKey, apiSecret, baseUrl, accountNumber, configured: Boolean(apiKey && apiSecret), missing };
}

function getShipRocketConfig() {
  const token = clean(process.env.SHIPROCKET_API_TOKEN);
  const email = clean(process.env.SHIPROCKET_EMAIL);
  const password = cleanRaw(process.env.SHIPROCKET_PASSWORD);
  const missing = [];
  if (!token && (!email || !password)) missing.push("SHIPROCKET_API_TOKEN (or SHIPROCKET_EMAIL + SHIPROCKET_PASSWORD)");
  return { token, email, password, configured: Boolean(token || (email && password)), missing };
}

function getEmailConfig() {
  const resendApiKey = clean(process.env.RESEND_API_KEY);
  const sendgridApiKey = clean(process.env.SENDGRID_API_KEY);
  const smtpHost = clean(process.env.SMTP_HOST);
  const smtpPort = Number(process.env.SMTP_PORT || 587) || 587;
  const smtpUser = clean(process.env.SMTP_USER);
  const smtpPass = cleanRaw(process.env.SMTP_PASS);
  const smtpFrom = clean(process.env.SMTP_FROM || smtpUser);
  const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass);
  return {
    resendApiKey,
    sendgridApiKey,
    smtpHost,
    smtpPort,
    smtpSecure: clean(process.env.SMTP_SECURE).toLowerCase() === "true",
    smtpUser,
    smtpPass,
    smtpFrom,
    adminNotificationEmail: clean(process.env.ADMIN_NOTIFICATION_EMAIL || process.env.ADMIN_EMAIL),
    configured: Boolean(resendApiKey || sendgridApiKey || smtpConfigured)
  };
}

function getGoogleGeoConfig() {
  const mapsKey = clean(process.env.GOOGLE_MAPS_API_KEY);
  const geocodingKey = firstDefined(process.env.GOOGLE_GEOCODING_API_KEY, mapsKey);
  const placesKey = firstDefined(process.env.GOOGLE_PLACES_API_KEY, mapsKey);
  return {
    mapsKey,
    geocodingKey,
    placesKey,
    configured: Boolean(mapsKey || geocodingKey || placesKey)
  };
}

function getVapidConfig() {
  const publicKey = clean(process.env.VAPID_PUBLIC_KEY);
  const privateKey = clean(process.env.VAPID_PRIVATE_KEY);
  const subject = clean(process.env.VAPID_SUBJECT);
  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey)
  };
}

/**
 * Returns a strictly secret-free diagnostic report of all integrations.
 */
function getIntegrationConfigReport() {
  const sgSandbox = getShipGlobalConfig("sandbox");
  const sgProd = getShipGlobalConfig("production");
  const sgActive = getShipGlobalConfig();
  const ppSandbox = getPayPalConfig("sandbox");
  const ppLive = getPayPalConfig("live");
  const rzp = getRazorpayConfig();
  const mongo = getMongoConfig();
  const cloud = getCloudinaryConfig();
  const supa = getSupabaseConfig();
  const fb = getFirebaseConfig();
  const gemini = getGeminiConfig();
  const cf = getCloudflareAiConfig();
  const dhl = getDhlConfig();
  const sr = getShipRocketConfig();
  const email = getEmailConfig();
  const admin = getAdminAuthConfig();
  const geo = getGoogleGeoConfig();
  const vapid = getVapidConfig();

  return {
    runtime: getRuntime(),
    adminAuth: { configured: admin.configured, missing: admin.missing },
    shipglobal: {
      activeEnvironment: sgActive.environment,
      sandbox: { configured: sgSandbox.configured, baseUrl: sgSandbox.baseUrl, userMasked: maskIdentifier(sgSandbox.username), missing: sgSandbox.missing, errorCode: sgSandbox.errorCode },
      production: { configured: sgProd.configured, baseUrl: sgProd.baseUrl, userMasked: maskIdentifier(sgProd.username), missing: sgProd.missing, errorCode: sgProd.errorCode }
    },
    paypal: {
      activeMode: getPayPalConfig().mode,
      sandbox: { configured: ppSandbox.configured, missing: ppSandbox.missing },
      live: { configured: ppLive.configured, missing: ppLive.missing }
    },
    razorpay: { mode: rzp.mode, configured: rzp.configured, currency: rzp.currency, missing: rzp.missing },
    mongodb: { configured: mongo.configured, dbName: mongo.dbName, missing: mongo.missing },
    cloudinary: { configured: cloud.configured, missing: cloud.missing },
    supabase: { configured: supa.configured, isPlaceholder: supa.isPlaceholder, missing: supa.missing },
    firebase: { configured: fb.configured, projectId: fb.projectId || null, missing: fb.missing },
    gemini: { configured: gemini.configured, missing: gemini.missing },
    cloudflareWorkersAi: { configured: cf.configured, model: cf.model, missing: cf.missing },
    dhl: { configured: dhl.configured, missing: dhl.missing },
    shiprocket: { configured: sr.configured, missing: sr.missing },
    email: { configured: email.configured },
    googleGeo: { configured: geo.configured },
    webPushVapid: { configured: vapid.configured },
    nhs: { integrated: false, note: "No NHS API integration exists in this repository (only test fixture email dr.smith@nhs.uk)." }
  };
}

module.exports = {
  clean,
  maskIdentifier,
  getRuntime,
  getAdminAuthConfig,
  getShipGlobalConfig,
  getPayPalConfig,
  getRazorpayConfig,
  getMongoConfig,
  getCloudinaryConfig,
  getSupabaseConfig,
  getFirebaseConfig,
  getGeminiConfig,
  getCloudflareAiConfig,
  getDhlConfig,
  getShipRocketConfig,
  getEmailConfig,
  getGoogleGeoConfig,
  getVapidConfig,
  getIntegrationConfigReport
};
