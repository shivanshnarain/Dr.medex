/**
 * DR.MEDEX Global — Customer Password Recovery Service
 * 
 * End-to-end security architecture:
 * 1. Cryptographically secure random tokens (crypto.randomBytes(32)).
 * 2. Token hashing with SHA-256 (raw tokens are never stored at rest).
 * 3. 60-Minute strict expiration window.
 * 4. Single-use enforcement (immediate revocation upon use).
 * 5. Anti-abuse rate limiting (per-email & per-IP sliding windows).
 * 6. Allowed redirect origin validation (prevents open-redirect attacks).
 * 7. Live Supabase Auth integration when valid project ref is configured.
 * 8. Safe anti-enumeration responses while honestly reporting delivery status.
 */

const crypto = require("crypto");
const emailService = require("./emailService");
const supabaseService = require("./supabaseService");
const { getClient } = require("./mongoService");

function cleanEnvValue(val, fallback = "") {
  const raw = String(val ?? fallback).trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

const RECOVERY_TOKENS_COLLECTION = "password_recovery_tokens";
const CUSTOMER_CREDENTIALS_COLLECTION = "customer_credentials";

// Allowed origins for password reset callbacks
const ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://drmedex.vercel.app",
  "https://dr-medex.vercel.app",
  "https://drmedex.com",
  "https://www.drmedex.com"
]);

// Sliding rate limit store: Map<key, number[]>
const RATE_LIMIT_CACHE = new Map();

// In-memory token store: Map<tokenHash, RecoveryTokenRecord>
// Stored by hash, raw token is never kept on server.
const RECOVERY_TOKENS = new Map();

// Local mock password store for test/offline verification (hashed using PBKDF2; NEVER plaintext!)
const LOCAL_CREDENTIALS = new Map();

class PasswordRecoveryService {
  constructor() {
    // Clean up expired tokens periodically (every 10 minutes)
    this._cleanupInterval = setInterval(() => {
      this.cleanupExpiredTokens();
    }, 10 * 60 * 1000);
    if (this._cleanupInterval.unref) {
      this._cleanupInterval.unref();
    }
  }

  /**
   * Validate email format
   */
  isValidEmail(email) {
    if (!email || typeof email !== "string") return false;
    const clean = email.trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && clean.length <= 254;
  }

  getSupabaseConfig() {
    const rawUrl = cleanEnvValue(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, "");
    const url = rawUrl.replace(/\/+$/, "");
    const publicKey = cleanEnvValue(
      process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY,
      ""
    );
    const secretKey = cleanEnvValue(
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
      ""
    );

    let host = "";
    let urlValid = false;
    try {
      if (url) {
        const parsed = new URL(url);
        urlValid = parsed.protocol === "https:" || parsed.protocol === "http:";
        host = parsed.host;
      }
    } catch {
      urlValid = false;
    }

    const isPlaceholderHost = host === "drmedex.supabase.co" || host === "placeholder.supabase.co";
    return {
      url,
      host,
      urlValid,
      isPlaceholderHost,
      publicKey,
      secretKey
    };
  }

  async _getDbCollection(name) {
    if (process.env.NODE_ENV === "test") return null;
    try {
      const client = await Promise.race([
        getClient(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("MongoDB connect timeout")), 2500))
      ]);
      if (!client) return null;
      const dbName = cleanEnvValue(process.env.MONGODB_DB, "drmedex");
      return client.db(dbName).collection(name);
    } catch {
      return null;
    }
  }

  /**
   * Validate redirect origin
   */
  isAllowedOrigin(urlStr) {
    try {
      const parsed = new URL(urlStr);
      if (ALLOWED_ORIGINS.has(parsed.origin)) return true;
      // Allow preview deployments for drmedex and dr-medex on Vercel
      if (
        parsed.hostname.endsWith(".vercel.app") &&
        (parsed.hostname.startsWith("drmedex") || parsed.hostname.startsWith("dr-medex"))
      ) {
        return true;
      }
      const appUrl = cleanEnvValue(process.env.APP_URL, "");
      if (appUrl && new URL(appUrl).origin === parsed.origin) return true;
      const vercelUrl = cleanEnvValue(process.env.VERCEL_URL, "");
      if (vercelUrl && `https://${vercelUrl}` === parsed.origin) return true;
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Check sliding-window rate limit (default: 3 requests per 15 minutes)
   */
  checkRateLimit(key, maxRequests = 3, windowMs = 15 * 60 * 1000) {
    const now = Date.now();
    const timestamps = RATE_LIMIT_CACHE.get(key) || [];
    const valid = timestamps.filter((t) => now - t < windowMs);

    if (valid.length >= maxRequests) {
      return false;
    }

    valid.push(now);
    RATE_LIMIT_CACHE.set(key, valid);
    return true;
  }

  /**
   * Check if Supabase endpoint is configured
   */
  isLiveSupabaseConfigured() {
    const cfg = this.getSupabaseConfig();
    return Boolean(cfg.url && cfg.urlValid && (cfg.secretKey || cfg.publicKey));
  }

  classifySupabaseFailure({ err, status, data, cfg }) {
    const rawApiMsg = String(data?.error_description || data?.msg || data?.message || "");
    const rawErrMsg = String(err?.message || "");
    const rawCauseMsg = String(err?.cause?.message || "");
    const errCode = String(err?.cause?.code || err?.code || "");
    const combinedLower = `${rawApiMsg} ${rawErrMsg} ${rawCauseMsg} ${errCode}`.toLowerCase();

    if (!cfg.url || !cfg.urlValid) {
      return {
        code: "SUPABASE_URL_MISSING",
        safeMessage: "Password recovery is not configured: Supabase project URL is missing or malformed."
      };
    }

    if (cfg.isPlaceholderHost) {
      return {
        code: "SUPABASE_URL_PLACEHOLDER",
        safeMessage: `Password recovery is not configured: SUPABASE_URL points to placeholder host "${cfg.host}" (not a live Supabase project). Update SUPABASE_URL and VITE_SUPABASE_URL to your real https://<project-ref>.supabase.co URL.`
      };
    }

    if (err) {
      if (err.name === "AbortError" || errCode === "ETIMEDOUT" || combinedLower.includes("timeout")) {
        return {
          code: "SUPABASE_TIMEOUT",
          safeMessage: `Connection to Supabase Auth (${cfg.host}) timed out. Check Supabase project availability or configure fallback SMTP.`
        };
      }
      if (errCode === "ENOTFOUND" || errCode === "EAI_AGAIN" || errCode === "EBUSY" || combinedLower.includes("getaddrinfo")) {
        return {
          code: "SUPABASE_DNS_UNREACHABLE",
          safeMessage: `Could not resolve Supabase Auth host "${cfg.host}" (${errCode || "DNS lookup error"}). Verify SUPABASE_URL in your environment variables.`
        };
      }
      return {
        code: "SUPABASE_NETWORK_ERROR",
        safeMessage: `Network error connecting to Supabase Auth (${cfg.host}${errCode ? `, ${errCode}` : ""}). Please verify connectivity and project status.`
      };
    }

    if (status === 540 || combinedLower.includes("paused") || (status === 503 && combinedLower.includes("unavailable"))) {
      return {
        code: "SUPABASE_PROJECT_PAUSED",
        safeMessage: `Supabase project "${cfg.host}" appears paused or temporarily unavailable (HTTP ${status || 503}). Resume the project in Supabase Dashboard.`
      };
    }

    if (status === 401 || status === 403 || combinedLower.includes("invalid api key") || combinedLower.includes("apikey")) {
      return {
        code: "SUPABASE_KEY_INVALID",
        safeMessage: "Supabase rejected the configured API key (HTTP 401/403). Verify SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_PUBLISHABLE_KEY matches your Supabase project."
      };
    }
    if (status === 429) {
      return {
        code: "RATE_LIMITED",
        safeMessage: "Too many password recovery requests. Please wait 15 minutes before trying again."
      };
    }
    if (combinedLower.includes("redirect") || combinedLower.includes("allowlist")) {
      return {
        code: "SUPABASE_REDIRECT_INVALID",
        safeMessage: "Password recovery redirect URL is not allowlisted in Supabase Authentication → URL Configuration."
      };
    }
    if (status >= 500 || combinedLower.includes("smtp") || combinedLower.includes("email") || combinedLower.includes("mail")) {
      return {
        code: "SUPABASE_SMTP_ERROR",
        safeMessage: `Supabase Auth email provider rejected or failed to send recovery mail (HTTP ${status || 500}${rawApiMsg ? `: ${rawApiMsg}` : ""}). Check custom SMTP settings or email quotas in Supabase Dashboard.`
      };
    }
    return {
      code: "SUPABASE_RECOVER_ERROR",
      safeMessage: rawApiMsg || `Supabase returned HTTP ${status || "error"}.`
    };
  }

  /**
   * Step 1: Request Password Recovery
   * Initiates password recovery, creates secure cryptographic token, and dispatches email.
   */
  async requestRecovery({ email, origin, redirectTo, clientIp = "127.0.0.1" }) {
    if (!this.isValidEmail(email)) {
      return {
        success: false,
        code: "INVALID_EMAIL",
        message: "Please enter a valid email address."
      };
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check sliding rate limits: 5 per email per 15m, 15 per IP per 15m
    if (!this.checkRateLimit(`rec_email:${cleanEmail}`, 5, 15 * 60 * 1000)) {
      return {
        success: false,
        code: "RATE_LIMITED",
        message: "Too many password recovery requests for this email. Please wait 15 minutes before trying again."
      };
    }

    if (!this.checkRateLimit(`rec_ip:${clientIp}`, 15, 15 * 60 * 1000)) {
      return {
        success: false,
        code: "RATE_LIMITED",
        message: "Too many requests from your network. Please wait before retrying."
      };
    }

    // Determine target redirect base safely (prevents open redirects)
    let baseOrigin = process.env.NODE_ENV === "production" ? "https://drmedex.vercel.app" : "http://localhost:5173";
    if (origin && this.isAllowedOrigin(origin)) {
      baseOrigin = new URL(origin).origin;
    }

    let safeRedirectPath = "/account/reset-password";
    if (redirectTo && this.isAllowedOrigin(redirectTo)) {
      try {
        const parsedRedirect = new URL(redirectTo);
        baseOrigin = parsedRedirect.origin;
        if (parsedRedirect.pathname === "/update-password" || parsedRedirect.pathname === "/account/reset-password") {
          safeRedirectPath = parsedRedirect.pathname;
        }
      } catch {}
    }

    // 1. Attempt live Supabase Auth recovery ONLY when configured with a real, non-placeholder host
    const supaCfg = this.getSupabaseConfig();
    let supabaseFailure = null;
    if (supaCfg.url && supaCfg.urlValid && !supaCfg.isPlaceholderHost && (supaCfg.publicKey || supaCfg.secretKey)) {
      try {
        const targetRedirect = `${baseOrigin}${safeRedirectPath}`;
        const recoverUrl = `${supaCfg.url}/auth/v1/recover?redirect_to=${encodeURIComponent(targetRedirect)}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(recoverUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supaCfg.publicKey || supaCfg.secretKey
          },
          body: JSON.stringify({
            email: cleanEmail,
            redirect_to: targetRedirect
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          console.warn("[PasswordRecovery] Supabase recover error:", res.status, data.msg || data.message || "");
          supabaseFailure = this.classifySupabaseFailure({ status: res.status, data, cfg: supaCfg });
          if (res.status === 429) {
            return {
              success: false,
              code: "RATE_LIMITED",
              diagnosticCode: "RATE_LIMITED",
              message: supabaseFailure.safeMessage
            };
          }
        } else {
          return {
            success: true,
            delivered: false,
            providerAccepted: true,
            provider: "supabase",
            message: "If an account is registered with this email, Supabase Auth has accepted the password recovery request. Please check your inbox and spam folder."
          };
        }
      } catch (e) {
        const causeCode = e?.cause?.code || e?.code || "";
        console.warn("[PasswordRecovery] Supabase recover connection failure:", e.message, causeCode ? `(${causeCode})` : "");
        supabaseFailure = this.classifySupabaseFailure({ err: e, cfg: supaCfg });
      }
    } else {
      supabaseFailure = this.classifySupabaseFailure({ cfg: supaCfg });
    }

    // 2. Secondary Cryptographic Recovery Engine
    // Generate high-entropy 256-bit token
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = Date.now() + 60 * 60 * 1000; // 60 minutes
    const resetUrl = `${baseOrigin}/account/reset-password?token=${rawToken}`;

    // Revoke any pending tokens for this email
    for (const [, record] of RECOVERY_TOKENS.entries()) {
      if (record.email === cleanEmail && !record.usedAt) {
        record.usedAt = new Date().toISOString();
        record.revokedReason = "SUPERSEDED_BY_NEW_REQUEST";
      }
    }

    const tokenRecord = {
      tokenHash,
      email: cleanEmail,
      expiresAt,
      usedAt: null,
      createdAt: new Date().toISOString(),
      clientIp
    };

    // Store record by hash in memory & MongoDB for serverless durability
    RECOVERY_TOKENS.set(tokenHash, tokenRecord);
    try {
      const col = await this._getDbCollection(RECOVERY_TOKENS_COLLECTION);
      if (col) {
        await col.updateMany(
          { email: cleanEmail, usedAt: null },
          { $set: { usedAt: new Date().toISOString(), revokedReason: "SUPERSEDED_BY_NEW_REQUEST" } }
        );
        await col.insertOne({ ...tokenRecord });
      }
    } catch {}

    // 3. Email Dispatch via EmailService
    let emailResult;
    try {
      emailResult = await emailService.sendPasswordRecoveryEmail({
        to: cleanEmail,
        recipientName: cleanEmail.split("@")[0],
        resetUrl,
        expiresInMinutes: 60
      });
    } catch (err) {
      console.warn("[PasswordRecovery] Email delivery failed:", err.message);
      return {
        success: false,
        code: "DELIVERY_FAILED",
        message: `Failed to dispatch password recovery email: ${err.message}`
      };
    }

    // Verify delivery status honestly — never pretend delivery if provider was unconfigured or rejected
    if (!emailResult.delivered) {
      if (emailResult.simulated && process.env.NODE_ENV !== "production") {
        return {
          success: true,
          delivered: false,
          simulated: true,
          provider: "test-mailbox",
          resetUrl,
          diagnosticCode: supabaseFailure?.code || null,
          message: "If an account is associated with this email, password recovery instructions have been sent."
        };
      }
      const isUnconfiguredFallback =
        !supabaseFailure ||
        supabaseFailure.code === "SUPABASE_URL_MISSING" ||
        supabaseFailure.code === "SUPABASE_URL_PLACEHOLDER";

      if (isUnconfiguredFallback) {
        return {
          success: false,
          code: "EMAIL_NOT_CONFIGURED",
          diagnosticCode: supabaseFailure?.code || "NO_EMAIL_TRANSPORT",
          message: supabaseFailure?.safeMessage
            ? `${supabaseFailure.safeMessage} No fallback SMTP/Resend transport is configured.`
            : "Password recovery email service is not configured. Configure a live Supabase project URL or fallback SMTP/Resend transport."
        };
      }

      return {
        success: false,
        code: supabaseFailure.code,
        diagnosticCode: supabaseFailure.code,
        message: supabaseFailure.safeMessage
      };
    }

    return {
      success: true,
      delivered: true,
      simulated: false,
      provider: emailResult.provider || "smtp",
      message: "If an account is associated with this email, password recovery instructions have been sent. Please check your inbox and spam folder."
    };
  }

  _validateTokenRecord(record) {
    if (!record) {
      return { valid: false, code: "TOKEN_NOT_FOUND", error: "Password recovery link is invalid or has expired." };
    }
    if (record.usedAt) {
      return { valid: false, code: "TOKEN_ALREADY_USED", error: "This password recovery link has already been used." };
    }
    if (Date.now() > record.expiresAt) {
      return { valid: false, code: "TOKEN_EXPIRED", error: "This password recovery link has expired. Please request a new one." };
    }
    return {
      valid: true,
      email: record.email,
      expiresAt: record.expiresAt
    };
  }

  /**
   * Step 2: Verify Recovery Token (synchronous for in-memory/unit tests)
   */
  verifyRecoveryToken(rawToken) {
    if (!rawToken || typeof rawToken !== "string" || rawToken.length !== 64) {
      return { valid: false, code: "INVALID_TOKEN", error: "Invalid password recovery token." };
    }
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    return this._validateTokenRecord(RECOVERY_TOKENS.get(tokenHash));
  }

  /**
   * Step 2 (Async): Verify Recovery Token across memory and MongoDB (serverless safe)
   */
  async verifyRecoveryTokenAsync(rawToken) {
    if (!rawToken || typeof rawToken !== "string" || rawToken.length !== 64) {
      return { valid: false, code: "INVALID_TOKEN", error: "Invalid password recovery token." };
    }
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    let record = RECOVERY_TOKENS.get(tokenHash);
    if (!record) {
      try {
        const col = await this._getDbCollection(RECOVERY_TOKENS_COLLECTION);
        if (col) {
          record = await col.findOne({ tokenHash });
          if (record) RECOVERY_TOKENS.set(tokenHash, record);
        }
      } catch {}
    }
    return this._validateTokenRecord(record);
  }

  /**
   * Step 3: Complete Password Reset
   * Validates token & new password, marks token as used, and updates credentials securely.
   */
  async resetPassword({ rawToken, newPassword }) {
    const verification = await this.verifyRecoveryTokenAsync(rawToken);
    if (!verification.valid) {
      return { success: false, code: verification.code, message: verification.error };
    }

    if (!newPassword || typeof newPassword !== "string" || newPassword.length < 6) {
      return {
        success: false,
        code: "PASSWORD_TOO_SHORT",
        message: "Password must be at least 6 characters long."
      };
    }

    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    let record = RECOVERY_TOKENS.get(tokenHash);
    const usedAtIso = new Date().toISOString();

    // Mark token as immediately consumed in memory and MongoDB
    if (record) {
      record.usedAt = usedAtIso;
    }
    const emailTarget = (record?.email || verification.email || "").toLowerCase().trim();
    try {
      const col = await this._getDbCollection(RECOVERY_TOKENS_COLLECTION);
      if (col) {
        await col.updateOne({ tokenHash }, { $set: { usedAt: usedAtIso } });
      }
    } catch {}

    // 1. If live Supabase Admin API is available, update user password in Supabase Auth
    const supaCfg = this.getSupabaseConfig();
    if (supaCfg.url && supaCfg.urlValid && supaCfg.secretKey && !supaCfg.isPlaceholderHost) {
      try {
        const usersRes = await fetch(`${supaCfg.url}/auth/v1/admin/users?page=1&per_page=1000`, {
          headers: {
            apikey: supaCfg.secretKey,
            Authorization: `Bearer ${supaCfg.secretKey}`
          }
        });
        if (usersRes.ok) {
          const usersData = await usersRes.json();
          const user = usersData?.users?.find((u) => String(u.email || "").toLowerCase() === emailTarget);
          if (user) {
            await fetch(`${supaCfg.url}/auth/v1/admin/users/${user.id}`, {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                apikey: supaCfg.secretKey,
                Authorization: `Bearer ${supaCfg.secretKey}`
              },
              body: JSON.stringify({ password: newPassword })
            });
          }
        }
      } catch (err) {
        console.warn("[PasswordRecovery] Supabase admin password update error:", err.message);
      }
    }

    // 2. Update secure password hash in memory & MongoDB store (PBKDF2 salted hash; NEVER plaintext!)
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.pbkdf2Sync(newPassword, salt, 10000, 64, "sha512").toString("hex");
    const credRecord = {
      email: emailTarget,
      salt,
      hash,
      updatedAt: usedAtIso
    };
    LOCAL_CREDENTIALS.set(emailTarget, credRecord);

    try {
      const credCol = await this._getDbCollection(CUSTOMER_CREDENTIALS_COLLECTION);
      if (credCol) {
        await credCol.updateOne({ email: emailTarget }, { $set: credRecord }, { upsert: true });
      }
    } catch {}

    // Invalidate any other tokens for this email
    for (const [, r] of RECOVERY_TOKENS.entries()) {
      if (r.email === emailTarget && !r.usedAt) {
        r.usedAt = usedAtIso;
        r.revokedReason = "PASSWORD_RESET_COMPLETED";
      }
    }
    try {
      const col = await this._getDbCollection(RECOVERY_TOKENS_COLLECTION);
      if (col) {
        await col.updateMany(
          { email: emailTarget, usedAt: null },
          { $set: { usedAt: usedAtIso, revokedReason: "PASSWORD_RESET_COMPLETED" } }
        );
      }
    } catch {}

    return {
      success: true,
      message: "Your password has been successfully updated! You can now sign in with your new password."
    };
  }

  /**
   * Verify customer sign-in credentials against updated password (synchronous helper)
   */
  verifyCredentials(email, password) {
    if (!email || !password) return false;
    const cred = LOCAL_CREDENTIALS.get(email.toLowerCase().trim());
    if (!cred) return false;
    const computedHash = crypto.pbkdf2Sync(password, cred.salt, 10000, 64, "sha512").toString("hex");
    return computedHash === cred.hash;
  }

  async _getStoredCredential(cleanEmail) {
    let cred = LOCAL_CREDENTIALS.get(cleanEmail);
    if (!cred) {
      try {
        const credCol = await this._getDbCollection(CUSTOMER_CREDENTIALS_COLLECTION);
        if (credCol) {
          cred = await credCol.findOne({ email: cleanEmail });
          if (cred) LOCAL_CREDENTIALS.set(cleanEmail, cred);
        }
      } catch {}
    }
    return cred || null;
  }

  /**
   * Verify customer sign-in credentials across memory and MongoDB
   */
  async verifyCredentialsAsync(email, password) {
    if (!email || !password) return { valid: false, hasStored: false };
    const cleanEmail = email.toLowerCase().trim();
    const cred = await this._getStoredCredential(cleanEmail);
    if (!cred) return { valid: false, hasStored: false };
    const computedHash = crypto.pbkdf2Sync(password, cred.salt, 10000, 64, "sha512").toString("hex");
    return { valid: computedHash === cred.hash, hasStored: true };
  }

  /**
   * Migrate password credentials from old email to new email upon email update
   */
  migrateCredentialsEmail(oldEmail, newEmail) {
    if (!oldEmail || !newEmail) return false;
    const cleanOld = oldEmail.toLowerCase().trim();
    const cleanNew = newEmail.toLowerCase().trim();
    const cred = LOCAL_CREDENTIALS.get(cleanOld);
    if (cred) {
      LOCAL_CREDENTIALS.set(cleanNew, cred);
      LOCAL_CREDENTIALS.delete(cleanOld);
      return true;
    }
    return false;
  }

  /**
   * Clean expired tokens from memory
   */
  cleanupExpiredTokens() {
    const now = Date.now();
    for (const [hash, record] of RECOVERY_TOKENS.entries()) {
      if (now > record.expiresAt + 24 * 3600 * 1000) {
        RECOVERY_TOKENS.delete(hash);
      }
    }
  }

  /**
   * Diagnostic summary (zero secret leakage)
   */
  getDiagnostics() {
    const supaCfg = this.getSupabaseConfig();
    const liveSupabase = this.isLiveSupabaseConfigured() && !supaCfg.isPlaceholderHost;
    const emailDiag = emailService.getDiagnostics();
    return {
      supabaseConfigured: Boolean(supaCfg.secretKey || supaCfg.publicKey),
      supabaseUrlValid: supaCfg.urlValid,
      supabaseUrlPlaceholder: supaCfg.isPlaceholderHost,
      supabaseLive: liveSupabase,
      supabaseUrlHost: supaCfg.urlValid ? supaCfg.host : "invalid",
      emailConfigured: emailDiag.configured,
      emailProvider: emailDiag.provider,
      emailSender: emailDiag.sender,
      allowedOrigins: Array.from(ALLOWED_ORIGINS),
      activeTokensCount: Array.from(RECOVERY_TOKENS.values()).filter((r) => !r.usedAt && Date.now() < r.expiresAt).length
    };
  }

  /**
   * Test helper to inspect or expire tokens during automated testing
   */
  _getLatestTokenForEmail(email) {
    const clean = email.toLowerCase().trim();
    for (const record of RECOVERY_TOKENS.values()) {
      if (record.email === clean) return record;
    }
    return null;
  }

  _clearAllTokens() {
    RECOVERY_TOKENS.clear();
    RATE_LIMIT_CACHE.clear();
    LOCAL_CREDENTIALS.clear();
  }
}

module.exports = new PasswordRecoveryService();
