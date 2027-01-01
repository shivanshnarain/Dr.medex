/**
 * DR.MEDEX Global — ShipGlobal Normalized Lifecycle, Status Machine,
 * Cancellation/Refund Separation & Customer Privacy Helper
 *
 * Canonical single source of truth for:
 * 1. 15 Normalized Shipment Statuses + valid state transitions
 * 2. Mapping raw ShipGlobal status strings while preserving rawProviderStatus
 * 3. Lifecycle milestone timestamps & chronological statusHistory
 * 4. Cancellation vs Payment/Razorpay/PayPal refund separation views
 * 5. HMAC customer session tokens & strict customer-safe order/tracking projections
 */

const crypto = require("crypto");

const TERMINAL_SHIPMENT_STATUSES = new Set(["DELIVERED", "CANCELLED", "RETURN_TO_SENDER"]);

const SHIPMENT_STATUSES = {
  PENDING: {
    code: "PENDING",
    label: "Pending",
    customerDescription: "Order initialized and awaiting payment confirmation.",
    orderRank: 1
  },
  AWAITING_SHIPMENT_CREATION: {
    code: "AWAITING_SHIPMENT_CREATION",
    label: "Awaiting Shipment Creation",
    customerDescription: "Payment confirmed. Preparing international dispatch details.",
    orderRank: 2
  },
  SHIPMENT_CREATION_FAILED: {
    code: "SHIPMENT_CREATION_FAILED",
    label: "Shipment Creation Failed",
    customerDescription: "Dispatch booking is awaiting operations review before carrier handoff.",
    orderRank: 2
  },
  BOOKED: {
    code: "BOOKED",
    label: "Booked",
    customerDescription: "Shipment registered with international carrier; tracking number assigned.",
    orderRank: 3
  },
  LABEL_GENERATED: {
    code: "LABEL_GENERATED",
    label: "Label Generated",
    customerDescription: "Airway bill and export shipping label generated; awaiting warehouse pickup.",
    orderRank: 4
  },
  READY_FOR_DISPATCH: {
    code: "READY_FOR_DISPATCH",
    label: "Ready for Dispatch",
    customerDescription: "Medical equipment packed, inspected, and staged for carrier pickup.",
    orderRank: 5
  },
  PICKED_UP: {
    code: "PICKED_UP",
    label: "Picked Up",
    customerDescription: "Parcel collected by carrier courier from export hub.",
    orderRank: 6
  },
  IN_TRANSIT: {
    code: "IN_TRANSIT",
    label: "In Transit",
    customerDescription: "Shipment is in transit along the international air freight network.",
    orderRank: 7
  },
  CUSTOMS_PROCESSING: {
    code: "CUSTOMS_PROCESSING",
    label: "Customs Processing",
    customerDescription: "Undergoing export or destination customs inspection and clearance.",
    orderRank: 8
  },
  OUT_FOR_DELIVERY: {
    code: "OUT_FOR_DELIVERY",
    label: "Out for Delivery",
    customerDescription: "With final-mile courier for delivery today.",
    orderRank: 9
  },
  DELIVERED: {
    code: "DELIVERED",
    label: "Delivered",
    customerDescription: "Delivered to destination recipient.",
    orderRank: 10
  },
  DELIVERY_EXCEPTION: {
    code: "DELIVERY_EXCEPTION",
    label: "Delivery Exception",
    customerDescription: "Carrier reported a delivery hold or address exception under resolution.",
    orderRank: 9
  },
  RETURN_TO_SENDER: {
    code: "RETURN_TO_SENDER",
    label: "Return to Sender",
    customerDescription: "Shipment is being returned to the origin warehouse.",
    orderRank: 10
  },
  CANCELLATION_REQUESTED: {
    code: "CANCELLATION_REQUESTED",
    label: "Cancellation Requested",
    customerDescription: "Carrier shipment cancellation has been requested.",
    orderRank: 9
  },
  CANCELLED: {
    code: "CANCELLED",
    label: "Cancelled",
    customerDescription: "Carrier shipment has been cancelled.",
    orderRank: 10
  }
};

const VALID_TRANSITIONS = {
  PENDING: new Set(["PENDING", "AWAITING_SHIPMENT_CREATION", "SHIPMENT_CREATION_FAILED", "BOOKED", "CANCELLATION_REQUESTED", "CANCELLED"]),
  AWAITING_SHIPMENT_CREATION: new Set(["AWAITING_SHIPMENT_CREATION", "SHIPMENT_CREATION_FAILED", "BOOKED", "CANCELLATION_REQUESTED", "CANCELLED"]),
  SHIPMENT_CREATION_FAILED: new Set(["SHIPMENT_CREATION_FAILED", "AWAITING_SHIPMENT_CREATION", "BOOKED", "CANCELLATION_REQUESTED", "CANCELLED"]),
  BOOKED: new Set([
    "BOOKED",
    "LABEL_GENERATED",
    "READY_FOR_DISPATCH",
    "PICKED_UP",
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  LABEL_GENERATED: new Set([
    "LABEL_GENERATED",
    "READY_FOR_DISPATCH",
    "PICKED_UP",
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  READY_FOR_DISPATCH: new Set([
    "READY_FOR_DISPATCH",
    "PICKED_UP",
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  PICKED_UP: new Set([
    "PICKED_UP",
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  IN_TRANSIT: new Set([
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  CUSTOMS_PROCESSING: new Set([
    "CUSTOMS_PROCESSING",
    "IN_TRANSIT",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  OUT_FOR_DELIVERY: new Set([
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERY_EXCEPTION",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  DELIVERY_EXCEPTION: new Set([
    "DELIVERY_EXCEPTION",
    "IN_TRANSIT",
    "CUSTOMS_PROCESSING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "RETURN_TO_SENDER",
    "CANCELLATION_REQUESTED",
    "CANCELLED"
  ]),
  CANCELLATION_REQUESTED: new Set(["CANCELLATION_REQUESTED", "CANCELLED", "BOOKED", "LABEL_GENERATED", "IN_TRANSIT"]),
  DELIVERED: new Set(["DELIVERED"]),
  RETURN_TO_SENDER: new Set(["RETURN_TO_SENDER", "DELIVERED"]),
  CANCELLED: new Set(["CANCELLED"])
};

function normalizeLegacyStatus(rawStatus, order = null) {
  const s = String(rawStatus || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!s || s === "NOT_DISPATCHED" || s === "NEEDS_ADMIN_REVIEW") {
    if (order && (order.payment?.status === "PAID" || order.payment?.status === "COD_TEST_PENDING")) {
      return "AWAITING_SHIPMENT_CREATION";
    }
    return order ? "PENDING" : "AWAITING_SHIPMENT_CREATION";
  }
  if (s === "CREATED") return "BOOKED";
  if (SHIPMENT_STATUSES[s]) return s;
  return mapProviderStatusToNormalized(s) || "AWAITING_SHIPMENT_CREATION";
}

function mapProviderStatusToNormalized(rawStatus) {
  const clean = String(rawStatus || "").trim();
  if (!clean) return null;
  const upper = clean.toUpperCase().replace(/[\s-]+/g, "_");

  if (SHIPMENT_STATUSES[upper]) return upper;

  if (/CANCEL+ED|VOIDED/.test(upper)) return "CANCELLED";
  if (/CANCEL.*REQ|CANCEL.*PEND/.test(upper)) return "CANCELLATION_REQUESTED";
  if (/RTO|RETURN_TO_SENDER|RETURNED_TO_ORIGIN|RETURN_INITIATED/.test(upper)) return "RETURN_TO_SENDER";
  if (/DELIVERED|POD_CAPTURED|SIGNED_FOR/.test(upper) && !/UNDELIVERED|OUT_FOR/.test(upper)) return "DELIVERED";
  if (/OUT_FOR_DELIVERY|OFD|WITH_DELIVERY_COURIER/.test(upper)) return "OUT_FOR_DELIVERY";
  if (/EXCEPTION|UNDELIVERED|NDR|FAILED_DELIVERY|ADDRESS_ISSUE|ON_HOLD|HELD_AT|_HOLD\b|HOLD_/.test(upper)) return "DELIVERY_EXCEPTION";
  if (/CUSTOMS|CLEARANCE|IMPORT_SCAN|EXPORT_CUSTOMS|DUTY/.test(upper)) return "CUSTOMS_PROCESSING";
  if (/IN_TRANSIT|TRANSIT|DEPARTED|ARRIVED|HUB|FACILITY|DISPATCHED|LINEHAUL|SHIPPED/.test(upper)) return "IN_TRANSIT";
  if (/PICKED_UP|PICKUP_COMPLETED|COLLECTED|HANDOVER/.test(upper)) return "PICKED_UP";
  if (/READY_FOR_DISPATCH|READY_TO_SHIP|PACKED|MANIFESTED|PICKUP_SCHEDULED|PENDING_PICKUP/.test(upper)) return "READY_FOR_DISPATCH";
  if (/LABEL_GENERATED|LABEL_CREATED|AWB_ASSIGNED/.test(upper)) return "LABEL_GENERATED";
  if (/BOOKED|CREATED|ORDER_ADDED|CONFIRMED/.test(upper)) return "BOOKED";
  if (/FAILED|ERROR|REJECTED/.test(upper)) return "SHIPMENT_CREATION_FAILED";
  if (/AWAITING|UNFULFILLED/.test(upper)) return "AWAITING_SHIPMENT_CREATION";
  if (/PENDING/.test(upper)) return "PENDING";

  return "IN_TRANSIT";
}

function getStatusMeta(statusCode) {
  const code = SHIPMENT_STATUSES[statusCode] ? statusCode : "PENDING";
  return SHIPMENT_STATUSES[code];
}

function isValidStatusTransition(fromStatus, toStatus) {
  if (!toStatus || !SHIPMENT_STATUSES[toStatus]) return false;
  const normalizedFrom = normalizeLegacyStatus(fromStatus);
  const allowed = VALID_TRANSITIONS[normalizedFrom];
  if (!allowed) return true;
  return allowed.has(toStatus);
}

const MILESTONE_TIMESTAMP_FIELD = {
  PENDING: "orderPlacedAt",
  AWAITING_SHIPMENT_CREATION: "awaitingShipmentAt",
  SHIPMENT_CREATION_FAILED: "lastCreationFailedAt",
  BOOKED: "bookedAt",
  LABEL_GENERATED: "labelGeneratedAt",
  READY_FOR_DISPATCH: "readyForDispatchAt",
  PICKED_UP: "pickedUpAt",
  IN_TRANSIT: "inTransitAt",
  CUSTOMS_PROCESSING: "customsAt",
  OUT_FOR_DELIVERY: "outForDeliveryAt",
  DELIVERED: "deliveredAt",
  DELIVERY_EXCEPTION: "lastExceptionAt",
  RETURN_TO_SENDER: "returnedAt",
  CANCELLATION_REQUESTED: "cancellationRequestedAt",
  CANCELLED: "cancelledAt"
};

function applyShipmentStatusTransition(order, nextStatusRaw, options = {}) {
  if (!order) return { changed: false, transitioned: false };
  if (!order.shipglobal || typeof order.shipglobal !== "object") order.shipglobal = {};

  const targetStatus = SHIPMENT_STATUSES[nextStatusRaw]
    ? nextStatusRaw
    : mapProviderStatusToNormalized(nextStatusRaw);
  if (!targetStatus) return { changed: false, transitioned: false };

  const currentStatus = normalizeLegacyStatus(order.shipglobal.shipmentStatus, order);
  const now = options.timestamp || new Date().toISOString();

  if (options.rawProviderStatus !== undefined && options.rawProviderStatus !== null) {
    order.shipglobal.rawProviderStatus = String(options.rawProviderStatus).trim();
  }

  if (!isValidStatusTransition(currentStatus, targetStatus) && !options.forceTransition) {
    const blockedNote = `Ignored invalid transition ${currentStatus} -> ${targetStatus}`;
    if (!Array.isArray(order.shipglobal.statusHistory)) order.shipglobal.statusHistory = [];
    return {
      changed: false,
      transitioned: false,
      currentStatus,
      attemptedStatus: targetStatus,
      blockedReason: blockedNote
    };
  }

  const meta = getStatusMeta(targetStatus);
  const prevStatus = order.shipglobal.shipmentStatus;
  order.shipglobal.shipmentStatus = targetStatus;
  order.shipglobal.shipmentStatusLabel = meta.label;
  order.shipglobal.customerStatusDescription = meta.customerDescription;

  if (!order.shipglobal.lifecycle || typeof order.shipglobal.lifecycle !== "object") {
    order.shipglobal.lifecycle = {};
  }
  const tsField = MILESTONE_TIMESTAMP_FIELD[targetStatus];
  if (tsField && (!order.shipglobal.lifecycle[tsField] || targetStatus === "SHIPMENT_CREATION_FAILED" || targetStatus === "DELIVERY_EXCEPTION")) {
    order.shipglobal.lifecycle[tsField] = now;
  }

  if (!Array.isArray(order.shipglobal.statusHistory)) order.shipglobal.statusHistory = [];
  if (prevStatus !== targetStatus || options.alwaysAppendHistory) {
    order.shipglobal.statusHistory.unshift({
      status: targetStatus,
      label: meta.label,
      rawProviderStatus: options.rawProviderStatus ? String(options.rawProviderStatus).trim() : null,
      note: options.note ? String(options.note).slice(0, 240) : meta.customerDescription,
      actor: options.actor || "SYSTEM",
      timestamp: now
    });
    if (order.shipglobal.statusHistory.length > 50) {
      order.shipglobal.statusHistory = order.shipglobal.statusHistory.slice(0, 50);
    }
  }

  return {
    changed: prevStatus !== targetStatus,
    transitioned: true,
    previousStatus: prevStatus || null,
    currentStatus: targetStatus,
    label: meta.label
  };
}

function getRefundSeparationSummary(order = {}) {
  const sg = order.shipglobal || {};
  const pay = order.payment || {};
  const provider = String(pay.provider || "").toUpperCase();
  const refunds = Array.isArray(pay.refunds) ? pay.refunds : [];
  const latestRefund = refunds[0] || null;
  const payStatus = String(pay.status || "PENDING").toUpperCase();

  let razorpayRefundStatus = "NOT_APPLICABLE";
  if (provider === "RAZORPAY") {
    if (payStatus === "REFUNDED" || payStatus === "PARTIALLY_REFUNDED") {
      razorpayRefundStatus = payStatus;
    } else if (pay.refundStatus && pay.refundStatus !== "NONE") {
      razorpayRefundStatus = String(pay.refundStatus).toUpperCase();
    } else {
      razorpayRefundStatus = "NOT_REFUNDED";
    }
  }

  let paypalRefundStatus = "NOT_APPLICABLE";
  if (provider === "PAYPAL") {
    if (payStatus === "REFUNDED" || payStatus === "PARTIALLY_REFUNDED") {
      paypalRefundStatus = payStatus;
    } else if (pay.refundStatus && pay.refundStatus !== "NONE") {
      paypalRefundStatus = String(pay.refundStatus).toUpperCase();
    } else {
      paypalRefundStatus = "NOT_REFUNDED";
    }
  }

  return {
    shipmentCancellationStatus: sg.cancellationStatus || (sg.shipmentStatus === "CANCELLED" ? "CANCELLED" : "NOT_CANCELLED"),
    cancellationResponse: sg.cancellationResponse || null,
    cancelledAt: sg.cancelledAt || sg.lifecycle?.cancelledAt || null,
    paymentStatus: payStatus,
    paymentProvider: provider || null,
    razorpayRefundStatus,
    paypalRefundStatus,
    latestRefund: latestRefund
      ? {
          refundId: latestRefund.refundId || latestRefund.id || null,
          amount: latestRefund.amount ?? null,
          currency: latestRefund.currency || pay.currency || null,
          status: latestRefund.status || payStatus,
          timestamp: latestRefund.createdAt || latestRefund.timestamp || null
        }
      : null,
    refundTotalINR: Number(pay.refundTotalINR || 0)
  };
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getSessionSecret() {
  return String(process.env.SESSION_SECRET || "").trim().replace(/^["']|["']$/g, "") || EPHEMERAL_FALLBACK_SECRET;
}

function signCustomerSessionToken({ customerId, email, provider = "customer" } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanId = String(customerId || "").trim();
  if (!cleanEmail && !cleanId) return null;
  const now = Date.now();
  const payload = {
    typ: "CUSTOMER_SESSION",
    customerId: cleanId || null,
    email: cleanEmail || null,
    provider,
    iat: now,
    exp: now + 7 * 24 * 60 * 60 * 1000
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(payloadStr).digest("hex");
  return `${payloadStr}.${sig}`;
}

function verifyCustomerSessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [payloadStr, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(payloadStr).digest("hex");
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expectedSig, "utf8"))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadStr, "base64url").toString("utf8"));
    if (parsed?.typ !== "CUSTOMER_SESSION") return null;
    if (!parsed.exp || Date.now() > Number(parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeOrderForCustomer(order = {}) {
  const sg = order.shipglobal || {};
  const normalizedStatus = normalizeLegacyStatus(sg.shipmentStatus, order);
  const meta = getStatusMeta(normalizedStatus);
  const countryCode = String(order.shippingAddress?.countryCode || order.customer?.countryCode || "IN").toUpperCase();
  const shippingType = sg.shippingType || (countryCode === "IN" ? "DOMESTIC" : "INTERNATIONAL");
  const history = Array.isArray(sg.trackingHistory) ? sg.trackingHistory : [];
  const latestEvent = history[0] || null;
  const trackingNumber = sg.trackingNumber || order.shippingMethod?.trackingNumber || "";

  // Estimated delivery strictly when actual provider estimate exists — never fabricated
  const estimatedDelivery = sg.estimatedDelivery || null;

  const isCodTest = Boolean(
    order.isTestOrder === true ||
      order.testMode === "COD_TEST" ||
      order.payment?.provider === "COD_TEST" ||
      order.payment?.status === "COD_TEST_PENDING"
  );

  const safePricing = order.pricing
    ? {
        subtotal: order.pricing.subtotal,
        includedSubtotal: order.pricing.includedSubtotal,
        includedSubtotalDisplay: order.pricing.includedSubtotalDisplay,
        discount: order.pricing.discount,
        shippingINR: order.pricing.shippingINR,
        tax: order.pricing.tax,
        grandTotal: order.pricing.grandTotal,
        grandTotalDisplay: order.pricing.grandTotalDisplay,
        currency: order.pricing.currency,
        displayCurrency: order.pricing.displayCurrency,
        shippingIncludedInSubtotal: Boolean(order.pricing.shippingIncludedInSubtotal),
        deliveryDisplayLabel: order.pricing.deliveryDisplayLabel || "FREE",
        deliveryDisplaySubLabel: order.pricing.deliveryDisplaySubLabel || null
      }
    : null;

  const safeShippingPartner = sg.selectedService
    ? `ShipGlobal (${sg.selectedService})`
    : sg.carrier || order.shippingMethod?.carrier || order.shippingMethod?.name || (shippingType === "DOMESTIC" ? "Domestic Partner" : "ShipGlobal Export");

  return {
    id: order.id || order.orderNumber,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    isTestOrder: isCodTest,
    orderStatus: order.orderStatus || order.status || "PENDING",
    status: order.orderStatus || order.status || "PENDING",
    fulfillmentStatus: order.fulfillmentStatus || "UNFULFILLED",
    shippingType,
    destinationCountry: order.shippingAddress?.country || countryCode,
    destinationCountryCode: countryCode,
    shippingAddress: order.shippingAddress
      ? {
          fullName: order.shippingAddress.fullName,
          addressLine1: order.shippingAddress.addressLine1,
          addressLine2: order.shippingAddress.addressLine2,
          city: order.shippingAddress.city,
          state: order.shippingAddress.state,
          postalCode: order.shippingAddress.postalCode,
          country: order.shippingAddress.country,
          countryCode
        }
      : null,
    items: (order.items || []).map((it) => ({
      productId: it.productId,
      title: it.title,
      sku: it.sku,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitPriceDisplay: it.unitPriceDisplay,
      image: it.image
    })),
    pricing: safePricing,
    payment: order.payment
      ? {
          provider: order.payment.provider,
          method: order.payment.method,
          status: order.payment.status,
          currency: order.payment.currency,
          amount: order.payment.amount,
          paidAt: order.payment.paidAt || null
        }
      : null,
    shippingMethod: order.shippingMethod
      ? {
          name: order.shippingMethod.name,
          carrier: safeShippingPartner,
          trackingNumber,
          trackingUrl: order.shippingMethod.trackingUrl || ""
        }
      : null,
    shipglobal: {
      shippingType,
      shippingPartner: safeShippingPartner,
      carrier: sg.carrier || safeShippingPartner,
      selectedService: sg.selectedService || null,
      shippingAmountINR: sg.shippingAmountINR ?? order.pricing?.shippingINR ?? 0,
      trackingNumber,
      shipmentStatus: normalizedStatus,
      shipmentStatusLabel: sg.shipmentStatusLabel || meta.label,
      customerStatusDescription: sg.customerStatusDescription || meta.customerDescription,
      estimatedDelivery,
      cancellationStatus: sg.cancellationStatus || null,
      latestTrackingEvent: latestEvent,
      trackingHistory: history,
      lastTrackingUpdate: sg.lastTrackingUpdate || sg.lastSuccessfulTrackingAt || null,
      statusHistory: Array.isArray(sg.statusHistory)
        ? sg.statusHistory.map((h) => ({
            status: h.status,
            label: h.label,
            note: h.note,
            timestamp: h.timestamp
          }))
        : []
    },
    trackingTimeline: Array.isArray(order.trackingTimeline) ? order.trackingTimeline : []
  };
}

module.exports = {
  SHIPMENT_STATUSES,
  TERMINAL_SHIPMENT_STATUSES,
  normalizeLegacyStatus,
  mapProviderStatusToNormalized,
  getStatusMeta,
  isValidStatusTransition,
  applyShipmentStatusTransition,
  getRefundSeparationSummary,
  signCustomerSessionToken,
  verifyCustomerSessionToken,
  sanitizeOrderForCustomer
};
