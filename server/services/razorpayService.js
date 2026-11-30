/**
 * DR.MEDEX Global — Razorpay Payment Gateway Service
 * Server-Side Only: Never exposes Razorpay Key Secret to the frontend
 * 
 * Implements:
 * - Order creation via official Razorpay Orders REST API
 * - Cryptographic HMAC-SHA256 signature verification (constant-time)
 * - Raw-body Webhook signature verification
 * - Payment and order status inquiry
 * - Full and partial refund management
 * - Safe environment mode resolution (live vs test)
 */

const crypto = require("crypto");

function stripQuotes(val) {
  return String(val || "").trim().replace(/^["']|["']$/g, "").trim();
}

/**
 * Get active Razorpay mode: "live" or "test"
 */
function getMode() {
  const explicit = stripQuotes(process.env.RAZORPAY_MODE || "").toLowerCase();
  if (explicit === "live" || explicit === "test") {
    return explicit;
  }
  const keyId = getApiKeyId();
  if (keyId.startsWith("rzp_live_")) {
    return "live";
  }
  return "test";
}

/**
 * Get Razorpay Key ID
 */
function getApiKeyId() {
  return stripQuotes(
    process.env.RAZORPAY_KEY_ID ||
    process.env.VITE_RAZORPAY_KEY_ID ||
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
    ""
  );
}

/**
 * Get Razorpay Key Secret (Strictly Server-Side Only)
 */
function getApiKeySecret() {
  return stripQuotes(
    process.env.RAZORPAY_KEY_SECRET ||
    process.env.RAZORPAY_SECRET ||
    ""
  );
}

/**
 * Get Razorpay Webhook Secret (Strictly Server-Side Only)
 */
function getWebhookSecret() {
  return stripQuotes(
    process.env.RAZORPAY_WEBHOOK_SECRET ||
    process.env.RAZORPAY_WEBHOOK_KEY ||
    ""
  );
}

/**
 * Get base currency for Razorpay transactions (default INR)
 */
function getCurrency() {
  return stripQuotes(process.env.RAZORPAY_CURRENCY || "INR").toUpperCase();
}

/**
 * Returns strictly non-sensitive configuration safe for frontend consumption
 */
function getPublicConfig() {
  const keyId = getApiKeyId();
  const hasSecret = Boolean(getApiKeySecret());
  const mode = getMode();
  const configured = Boolean(keyId && hasSecret);

  return {
    keyId: configured ? keyId : "",
    mode,
    currency: getCurrency(),
    configured,
    hasKeyId: Boolean(keyId),
    hasSecret,
    hasWebhookSecret: Boolean(getWebhookSecret()),
    environment: stripQuotes(process.env.VERCEL_ENV || process.env.NODE_ENV || "development").toLowerCase()
  };
}

/**
 * Basic Authorization Header for Razorpay REST API
 */
function getAuthHeader() {
  const keyId = getApiKeyId();
  const keySecret = getApiKeySecret();
  if (!keyId || !keySecret) {
    throw new Error("Razorpay credentials (RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET) are missing from the server environment.");
  }
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

/**
 * Create a payment order via Razorpay Orders API
 * @param {Object} options
 * @param {number} options.amountInSubunits - Amount in paise (e.g. 50000 = ₹500.00)
 * @param {string} [options.currency="INR"]
 * @param {string} options.receipt - Internal order number (e.g. MED-12345)
 * @param {Object} [options.notes={}] - Metadata key-value pairs
 * @returns {Promise<Object>} Razorpay Order
 */
async function createRazorpayOrder({ amountInSubunits, currency = "INR", receipt, notes = {} }) {
  if (!amountInSubunits || amountInSubunits <= 0) {
    throw new Error("Invalid order amount: amount must be a positive integer in paise.");
  }

  const payload = {
    amount: Math.round(Number(amountInSubunits)),
    currency: (currency || "INR").toUpperCase(),
    receipt: String(receipt || `REC-${Date.now()}`).substring(0, 40),
    notes: {
      orderNumber: receipt,
      ...notes
    },
    payment_capture: 1 // Auto-capture payment upon authorization
  };

  const res = await fetch(`${RAZORPAY_API_BASE}/orders`, {
    method: "POST",
    headers: {
      "Authorization": getAuthHeader(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data.error ? (data.error.description || data.error.message || JSON.stringify(data.error)) : `HTTP ${res.status}`;
    throw new Error(`Razorpay Order Creation Failed: ${errorMsg}`);
  }

  return data;
}

/**
 * Cryptographically verify the payment signature returned by Razorpay Checkout
 * Uses timingSafeEqual to guard against timing attacks
 * 
 * Signature format: HMAC_SHA256(order_id + "|" + payment_id, secret)
 */
function verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }

  const secret = getApiKeySecret();
  if (!secret) {
    console.error("[Razorpay] Missing RAZORPAY_KEY_SECRET for signature verification.");
    return false;
  }

  try {
    const payload = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const actualBuf = Buffer.from(String(razorpaySignature).trim(), "utf8");

    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch (err) {
    console.error("[Razorpay] Signature verification error:", err.message);
    return false;
  }
}

/**
 * Verify incoming webhook signature
 * Uses raw request body buffer or string
 * 
 * Signature format: HMAC_SHA256(rawBody, webhookSecret)
 */
function verifyWebhookSignature(rawBody, signature, customSecret) {
  if (!rawBody || !signature) {
    return false;
  }

  const secret = customSecret || getWebhookSecret();
  if (!secret) {
    console.error("[Razorpay Webhook] Missing RAZORPAY_WEBHOOK_SECRET for webhook verification.");
    return false;
  }

  try {
    const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(bodyBuffer)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const actualBuf = Buffer.from(String(signature).trim(), "utf8");

    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch (err) {
    console.error("[Razorpay Webhook] Webhook signature verification error:", err.message);
    return false;
  }
}

/**
 * Fetch payment details from Razorpay
 */
async function fetchPayment(paymentId) {
  if (!paymentId) throw new Error("Payment ID is required.");
  const res = await fetch(`${RAZORPAY_API_BASE}/payments/${paymentId}`, {
    method: "GET",
    headers: { "Authorization": getAuthHeader() }
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data.error?.description || data.error?.message || `HTTP ${res.status}`;
    throw new Error(`Razorpay Fetch Payment Failed: ${errorMsg}`);
  }
  return data;
}

/**
 * Fetch order details from Razorpay
 */
async function fetchOrder(orderId) {
  if (!orderId) throw new Error("Order ID is required.");
  const res = await fetch(`${RAZORPAY_API_BASE}/orders/${orderId}`, {
    method: "GET",
    headers: { "Authorization": getAuthHeader() }
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data.error?.description || data.error?.message || `HTTP ${res.status}`;
    throw new Error(`Razorpay Fetch Order Failed: ${errorMsg}`);
  }
  return data;
}

/**
 * Refund a payment (Full or Partial)
 * @param {Object} options
 * @param {string} options.paymentId - Razorpay Payment ID (pay_...)
 * @param {number} [options.amountInSubunits] - Optional amount in paise for partial refund
 * @param {Object} [options.notes={}] - Metadata notes
 * @returns {Promise<Object>} Refund response
 */
async function refundPayment({ paymentId, amountInSubunits, notes = {} }) {
  if (!paymentId) throw new Error("Payment ID is required for refund.");

  const payload = {
    notes: { ...notes }
  };
  if (amountInSubunits !== undefined && amountInSubunits !== null && Number(amountInSubunits) > 0) {
    payload.amount = Math.round(Number(amountInSubunits));
  }

  const res = await fetch(`${RAZORPAY_API_BASE}/payments/${paymentId}/refund`, {
    method: "POST",
    headers: {
      "Authorization": getAuthHeader(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data.error?.description || data.error?.message || `HTTP ${res.status}`;
    throw new Error(`Razorpay Refund Failed: ${errorMsg}`);
  }

  return data;
}

/**
 * Fetch refund status from Razorpay
 */
async function fetchRefund(refundId) {
  if (!refundId) throw new Error("Refund ID is required.");
  const res = await fetch(`${RAZORPAY_API_BASE}/refunds/${refundId}`, {
    method: "GET",
    headers: { "Authorization": getAuthHeader() }
  });
  const data = await res.json();
  if (!res.ok) {
    const errorMsg = data.error?.description || data.error?.message || `HTTP ${res.status}`;
    throw new Error(`Razorpay Fetch Refund Failed: ${errorMsg}`);
  }
  return data;
}

module.exports = {
  getMode,
  getApiKeyId,
  getApiKeySecret,
  getWebhookSecret,
  getCurrency,
  getPublicConfig,
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
  fetchPayment,
  fetchOrder,
  refundPayment,
  fetchRefund
};
