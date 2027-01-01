const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const router = express.Router();
const authService = require("../services/authService");
const auditService = require("../services/auditService");
const mediaService = require("../services/mediaService");
const aiGeneratorService = require("../services/aiGeneratorService");
const store = require("../services/store");
const catalogueHierarchy = require("../data/catalogueHierarchy");
const exportService = require("../services/exportService");
const cloudinaryService = require("../services/cloudinaryService");
const mongoService = require("../services/mongoService");
const geminiVisionService = require("../services/geminiVisionService");
const firestoreService = require("../services/firestoreService");
const supabaseService = require("../services/supabaseService");
const imageResolver = require("../services/imageResolver");
const orderService = require("../services/orderService");
const deletionService = require("../services/deletionService");
const shiprocketService = require("../services/shiprocketService");
const paypalService = require("../services/paypalService");
const emailService = require("../services/emailService");
const paypalTestRunner = require("../services/paypalTestRunner");
const razorpayService = require("../services/razorpayService");
const siteSettingsService = require("../services/siteSettingsService");
const productConfigService = require("../services/productConfigService");
const authMigrationService = require("../services/authMigrationService");
const integrationMonitorService = require("../services/integrationMonitorService");
const shipglobalService = require("../services/shipglobalService");
const shipglobalControlService = require("../services/shipglobalControlService");
const shipglobalGlobalRateEngine = require("../services/shipglobalGlobalRateEngine");

/**
 * Authentication Middleware
 */
function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.substring(7) : req.headers["x-admin-token"];

  if (!token) {
    return res.status(401).json({ success: false, message: "Unauthorized. Admin session required." });
  }

  const session = authService.validateSession(token);
  if (!session) {
    return res.status(401).json({ success: false, message: "Session expired or invalid. Please log in again." });
  }

  req.admin = session;
  next();
}

// ==========================================
// 1. AUTHENTICATION ENDPOINTS
// ==========================================

router.post("/login", (req, res) => {
  const { email, password } = req.body;
  const ip = req.ip || req.connection.remoteAddress || "127.0.0.1";

  if (!email || !password) {
    return res.status(400).json({ success: false, message: "Email and password are required." });
  }

  const result = authService.login(email, password, ip);
  if (!result.success) {
    auditService.logAction(email, "LOGIN_FAILED", null, { ip, remainingAttempts: result.remainingAttempts });
    return res.status(result.status || 401).json(result);
  }

  auditService.logAction(result.user.email, "LOGIN_SUCCESS", null, { ip });
  res.json({
    success: true,
    token: result.token,
    user: result.user
  });
});

router.post("/logout", requireAdmin, (req, res) => {
  const token = req.headers.authorization?.substring(7) || req.headers["x-admin-token"];
  authService.logout(token);
  auditService.logAction(req.admin.email, "LOGOUT", null, {});
  res.json({ success: true, message: "Logged out successfully" });
});

router.get("/me", requireAdmin, (req, res) => {
  res.json({
    success: true,
    user: {
      email: req.admin.email,
      name: req.admin.name,
      role: req.admin.role
    }
  });
});

// ==========================================
// 2. DASHBOARD METRICS
// ==========================================

router.get("/dashboard", requireAdmin, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true" || Boolean(req.query._t);
    const categoriesRaw = await store.getCategoriesAsync(true);
    const orders = store.getOrders();
    const quotes = store.getQuotes();
    const auditLogs = auditService.getLogs({ limit: 12 });

    let deletedIds = new Set();
    let products = [];
    let dataSource = "store";
    let authoritative = false;

    if (mongoService.isConfigured()) {
      try {
        const [delRes, mongoList] = await Promise.all([
          mongoService.getDeletedProductIds(forceRefresh),
          mongoService.getProductsFromMongo({ forceRefresh })
        ]);
        if (delRes) deletedIds = delRes;
        if (Array.isArray(mongoList)) {
          products = mongoService.deduplicateProductsById(mongoList).filter((p) => !deletedIds.has(String(p.id)));
          dataSource = "mongodb";
          authoritative = true;
        }
      } catch (e) {
        console.warn("[Admin /dashboard] MongoDB query failed, falling back:", e.message);
      }
    }

    if (!authoritative) {
      products = mongoService
        .deduplicateProductsById(store.getProducts({ includeInactive: true }))
        .filter((p) => !deletedIds.has(String(p.id)));
    }

    const activeCatalogue = products.filter(
      (p) => p && p.status !== "ARCHIVED" && p.isRetired !== true && p.inCatalogue !== false
    );

    const totalProducts = activeCatalogue.length;
    const correctProducts = activeCatalogue.filter(
      (p) => String(p.reviewStatus || "PENDING").toUpperCase() === "CORRECT"
    );
    const needsEditingProducts = activeCatalogue.filter(
      (p) => String(p.reviewStatus || "").toUpperCase() === "NEEDS_EDITING"
    );
    const pendingReviewProducts = activeCatalogue.filter((p) => {
      const rv = String(p.reviewStatus || "PENDING").toUpperCase();
      return rv !== "CORRECT" && rv !== "NEEDS_EDITING";
    });

    const isProductActive = (p) => (p.status || "ACTIVE") === "ACTIVE" && p.active !== false;

    const storefrontActiveList = correctProducts.filter(isProductActive);
    const inactiveStoredList = correctProducts.filter((p) => !isProductActive(p));

    const publishedProducts = activeCatalogue.filter(isProductActive).length;
    const draftProducts = products.filter((p) => p.status === "DRAFT").length;
    const archivedProducts = products.filter((p) => p.status === "ARCHIVED" || p.isRetired === true).length;
    const outOfStock = activeCatalogue.filter((p) => (p.stockQuantity !== undefined ? p.stockQuantity : p.stock) <= 0).length;
    const lowStock = activeCatalogue.filter((p) => {
      const s = p.stockQuantity !== undefined ? p.stockQuantity : p.stock;
      const thresh = p.lowStockThreshold || 5;
      return s > 0 && s <= thresh;
    }).length;
    const featuredProducts = activeCatalogue.filter((p) => p.featured || p.isFeatured).length;

    // Catalogue Images strictly counts valid deduplicated catalogue assets across CORRECT products
    let correctCatalogueImages = 0;
    let verifiedCloudinaryImages = 0;
    let brokenOrUnverifiedImages = 0;
    let totalAllProductImages = 0;

    for (const p of activeCatalogue) {
      const imgAudit = mongoService.countValidProductImages(p);
      totalAllProductImages += imgAudit.count;
      if (imgAudit.isApproved) {
        correctCatalogueImages += imgAudit.count;
        verifiedCloudinaryImages += imgAudit.cloudinaryVerifiedCount;
        brokenOrUnverifiedImages += imgAudit.brokenCount;
      }
    }

    const buildInspectedRow = (p) => {
      const imgAudit = mongoService.countValidProductImages(p);
      return {
        id: p.id,
        slug: p.slug,
        title: p.title || p.productName || "Untitled Product",
        sku: p.sku || p.SKU || "—",
        modelNumber: p.modelNumber || "",
        category: p.category,
        categoryName: p.categoryName || p.category,
        status: p.status || "ACTIVE",
        reviewStatus: p.reviewStatus || "PENDING",
        basePrice: Number(p.basePrice || 0),
        primaryImage: imgAudit.urls[0] || p.primaryImage || "",
        imageCount: imgAudit.count,
        updatedAt: p.updatedAt || p.createdAt || null
      };
    };

    const categoriesWithCounts = categoriesRaw.map((cat) => {
      const matched = activeCatalogue.filter(
        (p) => p.category === cat.slug || (cat.id && cat.id !== cat.slug && p.category === cat.id)
      );
      return {
        ...cat,
        totalProducts: matched.length,
        correctCount: matched.filter((p) => String(p.reviewStatus || "").toUpperCase() === "CORRECT").length
      };
    });

    const activeCategoriesCount = categoriesWithCounts.filter((c) => c.status === "ACTIVE" || c.active === true).length;

    res.json({
      success: true,
      metadata: {
        dataSource,
        authoritative,
        syncedAt: new Date().toISOString(),
        totalCategories: categoriesWithCounts.length
      },
      stats: {
        totalProducts,
        storefrontActiveCount: storefrontActiveList.length,
        inactiveStoredCount: inactiveStoredList.length,
        activeProducts: storefrontActiveList.length,
        inactiveProducts: inactiveStoredList.length,
        totalPublishedProducts: publishedProducts,
        draftProducts,
        archivedProducts,
        outOfStockProducts: outOfStock,
        lowStockProducts: lowStock,
        featuredProducts,
        totalCategories: categoriesWithCounts.length,
        activeCategories: activeCategoriesCount,
        inactiveCategories: categoriesWithCounts.length - activeCategoriesCount,
        reviewCounts: {
          all: totalProducts,
          correct: correctProducts.length,
          needsEditing: needsEditingProducts.length,
          pending: pendingReviewProducts.length
        },
        mediaStatus: {
          totalImages: correctCatalogueImages,
          correctCatalogueImages,
          allProductImages: totalAllProductImages,
          verifiedCloudinaryImages,
          brokenOrUnverifiedImages,
          verificationComplete: brokenOrUnverifiedImages === 0 && authoritative,
          verificationStatus:
            brokenOrUnverifiedImages > 0
              ? `${brokenOrUnverifiedImages} unverified/broken image reference(s) excluded`
              : authoritative
              ? `Verified across ${correctProducts.length} Correct products`
              : "Using fallback snapshot — re-verify when database reconnects"
        }
      },
      metrics: {
        totalProducts,
        storefrontActiveCount: storefrontActiveList.length,
        inactiveStoredCount: inactiveStoredList.length,
        publishedProducts,
        draftProducts,
        archivedProducts,
        outOfStock,
        lowStock,
        featuredProducts,
        categoriesCount: categoriesWithCounts.length,
        ordersCount: orders.length,
        pendingQuotesCount: quotes.filter((q) => q.status === "PENDING" || q.status === "NEW").length,
        media: {
          totalImages: correctCatalogueImages,
          correctCatalogueImages,
          verifiedCloudinaryImages,
          brokenOrUnverifiedImages
        }
      },
      categories: categoriesWithCounts,
      storefrontActiveProducts: storefrontActiveList.map(buildInspectedRow),
      inactiveStoredProducts: inactiveStoredList.map(buildInspectedRow),
      recentProducts: activeCatalogue.slice(0, 8).map((p) => {
        const imgAudit = mongoService.countValidProductImages(p);
        return {
          id: p.id,
          title: p.title || p.productName,
          sku: p.sku || p.SKU,
          basePrice: p.basePrice,
          status: p.status || "ACTIVE",
          reviewStatus: p.reviewStatus || "PENDING",
          stock: p.stockQuantity !== undefined ? p.stockQuantity : p.stock,
          images: imgAudit.urls.length > 0 ? imgAudit.urls : p.images || (p.primaryImage ? [p.primaryImage] : []),
          primaryImage: imgAudit.urls[0] || p.primaryImage || "",
          imageCount: imgAudit.count,
          category: p.category,
          updatedAt: p.updatedAt || p.createdAt
        };
      }),
      auditLogs
    });
  } catch (err) {
    console.error("[Admin /dashboard] error:", err);
    res.status(500).json({ success: false, message: "Failed to load dashboard overview: " + err.message });
  }
});

// ==========================================
// 2B. ADMIN ORDERS MANAGEMENT
// ==========================================

router.get("/orders", requireAdmin, async (req, res) => {
  try {
    const { search, status, paymentStatus, dateFrom, dateTo, sortBy, page, limit, includeArchived } = req.query;
    const result = await orderService.getAllOrdersAdmin({
      search,
      status,
      paymentStatus,
      dateFrom,
      dateTo,
      sortBy: sortBy || "newest",
      page: parseInt(page, 10) || 1,
      limit: parseInt(limit, 10) || 20,
      includeArchived: includeArchived === "true"
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/orders/shiprocket/status", requireAdmin, async (req, res) => {
  try {
    const status = shiprocketService.getStatus();
    res.json({ success: true, status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/orders/:id", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const order = await orderService.getOrder(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    const shiprocketStatus = shiprocketService.getStatus();
    res.json({ success: true, order, shiprocketStatus });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/orders/:id/status", requireAdmin, async (req, res) => {
  try {
    const { status, note } = req.body;
    const orderId = req.params.id;
    const adminUser = req.admin?.email || "Admin";
    const updated = await orderService.updateOrderStatusAdmin(orderId, status, adminUser, note);

    auditService.log({
      action: "UPDATE_ORDER_STATUS",
      entity: "orders",
      entityId: orderId,
      details: { newStatus: status, adminUser, note }
    });

    res.json({ success: true, order: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/orders/:id/payment-status", requireAdmin, async (req, res) => {
  try {
    const { paymentStatus, note, verificationProof } = req.body || {};
    const orderId = req.params.id;
    const adminUser = req.admin?.email || "Admin";
    const updated = await orderService.updatePaymentStatusAdmin(orderId, paymentStatus, adminUser, note, verificationProof);

    auditService.log({
      action: "UPDATE_PAYMENT_STATUS",
      entity: "orders",
      entityId: orderId,
      details: { newPaymentStatus: paymentStatus, adminUser, note }
    });

    res.json({ success: true, order: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/orders/:id/resend-invoice", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const result = await orderService.resendInvoiceEmail(orderId);

    auditService.log({
      action: "RESEND_INVOICE_EMAIL",
      entity: "orders",
      entityId: orderId,
      details: { result }
    });

    res.json({ success: true, message: `Invoice for order #${orderId} has been resent.`, result });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/orders/:id/invoice", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const order = await orderService.getOrder(orderId);
    if (!order) {
      return res.status(404).send("<h1 style='font-family:sans-serif;text-align:center;margin-top:50px;'>Order Not Found</h1>");
    }
    const html = emailService.generateInvoiceHtml(order);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    res.status(500).send(`<h1>Error generating invoice: ${err.message}</h1>`);
  }
});

router.post("/orders/:id/refund", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const { amount, reason } = req.body || {};
    const adminUser = req.admin?.email || "Admin";

    const order = await orderService.getOrder(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: `Order #${orderId} not found.` });
    }

    if (order.isTestOrder || order.payment?.provider === "COD_TEST" || order.payment?.status === "COD_TEST_PENDING") {
      return res.status(400).json({
        success: false,
        message: `Order #${orderId} is a COD test order with no real payment and cannot be refunded.`
      });
    }

    if (!order.payment || (order.payment.status !== "PAID" && order.payment.status !== "PARTIALLY_REFUNDED")) {
      return res.status(400).json({
        success: false,
        message: `Order #${orderId} cannot be refunded: current payment status is "${order.payment?.status || "PENDING"}".`
      });
    }

    const grandTotal = Number(order.pricing?.grandTotal || 0);
    const existingRefundAmount = Number(order.payment?.refundAmount || 0);
    const remainingRefundable = Math.max(0, grandTotal - existingRefundAmount);

    if (remainingRefundable <= 0) {
      return res.status(400).json({
        success: false,
        message: `Order #${orderId} is already fully refunded.`
      });
    }

    let refundAmount = amount ? Number(amount) : null;
    if (refundAmount !== null) {
      if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
        return res.status(400).json({ success: false, message: "Refund amount must be greater than zero." });
      }
      if (refundAmount > remainingRefundable + 0.01) {
        return res.status(400).json({
          success: false,
          message: `Requested refund amount (${refundAmount}) exceeds remaining refundable capacity (${remainingRefundable.toFixed(2)}).`
        });
      }
    }

    const isRazorpay = order.payment?.provider === "RAZORPAY" || Boolean(order.payment?.razorpayPaymentId);
    let refundId;
    let actualRefundAmount;
    let actualCurrency;

    if (isRazorpay) {
      const paymentId = order.payment.razorpayPaymentId || order.payment.transactionId;
      if (!paymentId) {
        return res.status(400).json({
          success: false,
          message: `Order #${orderId} does not have a valid Razorpay payment ID.`
        });
      }
      const amountInSubunits = refundAmount ? Math.round(refundAmount * 100) : (remainingRefundable ? Math.round(remainingRefundable * 100) : null);
      const refundResult = await razorpayService.refundPayment({
        paymentId,
        amountInSubunits,
        notes: {
          orderNumber: order.orderNumber,
          reason: reason || `Admin refund for DR.MEDEX Order #${order.orderNumber}`,
          adminUser
        }
      });
      refundId = refundResult?.id || `rfnd_${Date.now()}`;
      actualRefundAmount = refundResult?.amount ? (refundResult.amount / 100) : (refundAmount || remainingRefundable);
      actualCurrency = refundResult?.currency || order.pricing?.currency || "INR";
    } else {
      const captureId = order.payment.paypalCaptureId;
      if (!captureId) {
        return res.status(400).json({
          success: false,
          message: `Order #${orderId} does not have a valid PayPal capture ID.`
        });
      }

      // Call PayPal capture refund API with idempotency key
      const requestId = `refund-${order.orderNumber}-${Date.now()}`;
      const refundResult = await paypalService.refundCapture({
        captureId,
        amount: refundAmount,
        currency: order.pricing?.currency || "USD",
        note: reason || `Admin refund for DR.MEDEX Order #${order.orderNumber}`,
        requestId
      });

      refundId = refundResult?.id || `REFUND-${Date.now()}`;
      actualRefundAmount = refundResult?.amount?.value ? Number(refundResult.amount.value) : (refundAmount || grandTotal);
      actualCurrency = refundResult?.amount?.currency_code || order.pricing?.currency || "USD";
    }

    // Record refund in order management and audit trail
    const updatedOrder = await orderService.recordRefundAdmin(order.orderNumber, {
      refundId,
      amount: actualRefundAmount,
      currency: actualCurrency,
      reason: reason || "Administrative Refund",
      adminUser,
      details: refundResult
    });

    auditService.log({
      action: "ORDER_PAYMENT_REFUND",
      entity: "orders",
      entityId: order.orderNumber,
      details: {
        refundId,
        amount: actualRefundAmount,
        currency: actualCurrency,
        reason,
        adminUser,
        captureId
      }
    });

    res.json({
      success: true,
      message: `Refund of ${actualCurrency} ${actualRefundAmount.toFixed(2)} processed successfully for Order #${order.orderNumber}.`,
      refund: refundResult,
      order: updatedOrder
    });
  } catch (err) {
    console.error("[Admin API] Refund error:", err.message);
    res.status(400).json({ success: false, message: err.message });
  }
});

// ==========================================
// PAYPAL HEALTH CHECK & PRODUCTION DIAGNOSTICS
// ==========================================

router.get("/paypal-health/summary", requireAdmin, async (req, res) => {
  try {
    let report = paypalTestRunner.getLatestReport();
    if (!report) {
      report = await paypalTestRunner.getFastSummary();
    }
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/paypal-health/run-all", requireAdmin, async (req, res) => {
  try {
    const report = await paypalTestRunner.generateFullReport();
    res.json({ success: true, message: "Full PayPal test and diagnostic suite completed.", report });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/paypal-health/run-sandbox", requireAdmin, async (req, res) => {
  try {
    const multiCountry = await paypalTestRunner.runMultiCountrySandboxSuite();
    const lifecycle = await paypalTestRunner.runPaymentLifecycleSuite();
    res.json({
      success: true,
      message: "Sandbox Multi-Country and Payment Lifecycle tests completed.",
      multiCountry,
      lifecycle
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/paypal-health/run-live-diagnostic", requireAdmin, async (req, res) => {
  try {
    const liveDiagnostic = await paypalTestRunner.runLiveDiagnosticSuite();
    res.json({
      success: true,
      message: "Safe non-capturing LIVE health diagnostics completed.",
      liveDiagnostic
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/orders/:id/cancel", requireAdmin, async (req, res) => {
  try {
    const { reason } = req.body;
    const orderId = req.params.id;
    const adminUser = req.admin?.email || "Admin";
    const updated = await orderService.cancelOrderAdmin(orderId, reason, adminUser);

    auditService.log({
      action: "CANCEL_ORDER",
      entity: "orders",
      entityId: orderId,
      details: { reason, adminUser }
    });

    res.json({ success: true, order: updated, message: `Order #${orderId} cancelled.` });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.delete("/orders/:id", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const adminUser = req.admin?.email || "Admin";
    const result = await orderService.softDeleteOrderAdmin(orderId, adminUser);

    auditService.log({
      action: "ARCHIVE_ORDER",
      entity: "orders",
      entityId: orderId,
      details: { adminUser }
    });

    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Shiprocket Fulfillment Endpoints
router.post("/orders/:id/shiprocket/create-shipment", requireAdmin, async (req, res) => {
  try {
    const orderId = req.params.id;
    const order = await orderService.getOrder(orderId);
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });

    const shipmentResult = await shiprocketService.createShipment(order);
    res.json({ success: true, shipmentResult });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message, status: "AUTH_FAILED", canRetry: true });
  }
});

router.post("/orders/:id/shiprocket/generate-awb", requireAdmin, async (req, res) => {
  try {
    const { shipmentId, courierId } = req.body;
    const awbResult = await shiprocketService.generateAWB(shipmentId, courierId);
    res.json({ success: true, awbResult });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message, canRetry: true });
  }
});

router.post("/orders/:id/shiprocket/generate-label", requireAdmin, async (req, res) => {
  try {
    const { shipmentId } = req.body;
    const labelResult = await shiprocketService.generateLabel(shipmentId);
    res.json({ success: true, labelResult });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message, canRetry: true });
  }
});

router.get("/orders/:id/shiprocket/track", requireAdmin, async (req, res) => {
  try {
    const { awb } = req.query;
    if (!awb) return res.status(400).json({ success: false, message: "AWB code required" });
    const tracking = await shiprocketService.trackAWB(awb);
    res.json({ success: true, tracking });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/orders/:id/shiprocket/retry-sync", requireAdmin, async (req, res) => {
  try {
    // Force refresh token
    const token = await shiprocketService.getAuthToken(true);
    res.json({ success: true, message: "Shiprocket session synchronized successfully.", tokenPreview: `${token.substring(0, 6)}***` });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message, status: "AUTH_FAILED", canRetry: true });
  }
});

// ShipGlobal Fulfillment Endpoints (Sandbox / Production isolated via env.js)
router.get("/orders/shipglobal/status", requireAdmin, (req, res) => {
  res.json({ success: true, status: shipglobalService.getStatus() });
});

router.get("/orders/shipments/overview", requireAdmin, async (req, res) => {
  try {
    const data = await orderService.getShipmentsDashboardAdmin(req.query || {});
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/orders/:id/shipglobal/create-shipment", requireAdmin, async (req, res) => {
  try {
    const adminUser = req.admin?.email || "Admin";
    const { order, result } = await orderService.createShipGlobalShipmentAdmin(req.params.id, adminUser, req.body || {});
    res.json({ success: true, order, result });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "SHIPGLOBAL_ERROR", message: err.message });
  }
});

router.post("/orders/:id/shipglobal/retry-shipment", requireAdmin, async (req, res) => {
  try {
    const adminUser = req.admin?.email || "Admin";
    const { order, result } = await orderService.retryShipGlobalShipmentAdmin(req.params.id, adminUser, req.body || {});
    res.json({ success: true, order, result });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "SHIPGLOBAL_RETRY_ERROR", message: err.message });
  }
});

router.post("/orders/:id/shipglobal/get-label", requireAdmin, async (req, res) => {
  try {
    const adminUser = req.admin?.email || "Admin";
    const { order, label } = await orderService.getShipGlobalLabelAdmin(req.params.id, adminUser);
    res.json({ success: true, order, label });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "SHIPGLOBAL_ERROR", message: err.message });
  }
});

router.get("/orders/:id/shipglobal/label/download", requireAdmin, async (req, res) => {
  try {
    const adminUser = req.admin?.email || "Admin";
    const dl = await orderService.downloadShipGlobalLabelAdmin(req.params.id, adminUser, {
      refresh: req.query.refresh === "1" || req.query.refresh === "true"
    });
    if (dl.mode === "buffer" && dl.buffer) {
      res.setHeader("Content-Type", dl.contentType || "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${dl.filename || "shipping-label.pdf"}"`);
      return res.send(dl.buffer);
    }
    if (req.query.format === "json") {
      return res.json({ success: true, labelUrl: dl.labelUrl, filename: dl.filename });
    }
    if (dl.labelUrl) {
      return res.redirect(dl.labelUrl);
    }
    return res.status(404).json({ success: false, message: "No downloadable label URL is available for this shipment." });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "LABEL_DOWNLOAD_ERROR", message: err.message });
  }
});

router.get("/orders/:id/shipglobal/track", requireAdmin, async (req, res) => {
  try {
    const { order, tracking } = await orderService.refreshShipGlobalTracking(req.params.id, { forceRefresh: req.query.refresh === "1" });
    res.json({ success: true, order, tracking });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "SHIPGLOBAL_ERROR", message: err.message });
  }
});

router.post("/orders/:id/shipglobal/cancel", requireAdmin, async (req, res) => {
  try {
    if (!req.body?.confirmed) {
      return res.status(400).json({ success: false, message: "Explicit confirmation is required before cancelling a ShipGlobal shipment." });
    }
    const adminUser = req.admin?.email || "Admin";
    const { order, cancellation } = await orderService.cancelShipGlobalShipmentAdmin(req.params.id, adminUser);
    res.json({ success: true, order, cancellation });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "SHIPGLOBAL_ERROR", message: err.message });
  }
});

// ==========================================
// 3. PRODUCT MANAGEMENT ENDPOINTS
// ==========================================

router.get("/products", requireAdmin, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const { search, category, subcategory, status, includeArchived, stock, reviewStatus, sort = "updated_desc", page = 1, limit = 20, refresh, _t } = req.query;
    const forceRefresh = refresh === "1" || refresh === "true" || Boolean(_t);

    // 1. Pre-calculate orders reference map so frontend knows whether each product has order history
    const orders = store.getOrders();
    const orderProductIds = new Set();
    orders.forEach(o => {
      if (Array.isArray(o.items)) {
        o.items.forEach(it => {
          if (it && it.productId) orderProductIds.add(String(it.productId));
        });
      }
    });

    // 2. Load tombstone deleted IDs & authoritative MongoDB products concurrently
    const nowIso = new Date().toISOString();
    let deletedIds = new Set();
    let list = [];
    let usedMongo = false;
    if (mongoService.isConfigured()) {
      try {
        const [delRes, mongoList] = await Promise.all([
          mongoService.getDeletedProductIds(forceRefresh),
          mongoService.getProductsFromMongo({ forceRefresh })
        ]);
        if (delRes) deletedIds = delRes;
        if (Array.isArray(mongoList)) {
          const activeMongoList = mongoService.deduplicateProductsById(mongoList).filter(m => !deletedIds.has(String(m.id)));
          list = activeMongoList.map(m => {
            const mid = String(m.id);
            return {
              ...m,
              hasOrders: orderProductIds.has(mid),
              mongoSyncStatus: "SYNCED",
              mongoSyncedAt: m.mongoSyncedAt || nowIso,
              reviewStatus: m.reviewStatus || "PENDING",
              imageCount: mongoService.countValidProductImages(m).count
            };
          });
          usedMongo = true;
        } else {
          list = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true })).filter(p => !deletedIds.has(String(p.id))).map(p => ({
            ...p,
            hasOrders: orderProductIds.has(String(p.id)),
            imageCount: mongoService.countValidProductImages(p).count
          }));
        }
      } catch (e) {
        list = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true })).filter(p => !deletedIds.has(String(p.id))).map(p => ({
          ...p,
          hasOrders: orderProductIds.has(String(p.id)),
          imageCount: mongoService.countValidProductImages(p).count
        }));
      }
    } else {
      list = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true })).map(p => ({
        ...p,
        hasOrders: orderProductIds.has(String(p.id)),
        imageCount: mongoService.countValidProductImages(p).count
      }));
    }

    // 5. Exclude archived/retired products from active catalogue list unless explicitly requested
    // CRITICAL: Filter AFTER merging MongoDB authoritative status so database status is respected!
    if (status === "ARCHIVED") {
      list = list.filter(p => p.status === "ARCHIVED" || p.isRetired === true);
    } else if (!includeArchived && status !== "ALL_WITH_ARCHIVED") {
      list = list.filter(p => p.status !== "ARCHIVED" && !p.isRetired && p.inCatalogue !== false);
    }

    // Calculate live review counts across active catalogue products before filtering
    const allProducts = list;
    const reviewCounts = {
      all: allProducts.length,
      correct: allProducts.filter(p => p.reviewStatus === "CORRECT").length,
      needsEditing: allProducts.filter(p => p.reviewStatus === "NEEDS_EDITING").length,
      pending: allProducts.filter(p => !p.reviewStatus || p.reviewStatus === "PENDING" || p.reviewStatus === "NOT_YET_REVIEWED" || p.reviewStatus === "NOT_REVIEWED").length
    };

    // Search filter
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(p => {
        const t = (p.title || p.productName || "").toLowerCase();
        const sku = (p.sku || p.SKU || "").toLowerCase();
        const m = (p.modelNumber || "").toLowerCase();
        const d = (p.shortDescription || p.overview || "").toLowerCase();
        return t.includes(q) || sku.includes(q) || m.includes(q) || d.includes(q);
      });
    }

    // Category filter
    if (category && category !== "ALL") {
      list = list.filter(p => p.category === category);
    }

    // Subcategory filter
    if (subcategory && subcategory !== "ALL") {
      list = list.filter(p => p.subcategory === subcategory || (Array.isArray(p.subcategories) && p.subcategories.includes(subcategory)));
    }

    // Status filter (Publication status: ACTIVE, DRAFT, ARCHIVED)
    if (status && status !== "ALL" && status !== "ARCHIVED") {
      list = list.filter(p => (p.status || "ACTIVE") === status);
    }

    // Review Status filter (Decoupled from publication status)
    if (reviewStatus && reviewStatus !== "ALL" && reviewStatus !== "all") {
      const normReview = String(reviewStatus).toUpperCase();
      if (normReview === "CORRECT") {
        list = list.filter(p => p.reviewStatus === "CORRECT");
      } else if (normReview === "NEEDS_EDITING") {
        list = list.filter(p => p.reviewStatus === "NEEDS_EDITING");
      } else if (normReview === "PENDING" || normReview === "NOT_REVIEWED" || normReview === "NOT_YET_REVIEWED") {
        list = list.filter(p => !p.reviewStatus || p.reviewStatus === "PENDING" || p.reviewStatus === "NOT_YET_REVIEWED" || p.reviewStatus === "NOT_REVIEWED");
      }
    }

    // Stock filter
    if (stock && stock !== "ALL") {
      if (stock === "IN_STOCK") {
        list = list.filter(p => (p.stockQuantity !== undefined ? p.stockQuantity : p.stock) > 0);
      } else if (stock === "OUT_OF_STOCK") {
        list = list.filter(p => (p.stockQuantity !== undefined ? p.stockQuantity : p.stock) <= 0);
      } else if (stock === "LOW_STOCK") {
        list = list.filter(p => {
          const s = p.stockQuantity !== undefined ? p.stockQuantity : p.stock;
          return s > 0 && s <= (p.lowStockThreshold || 5);
        });
      }
    }

    // Sorting (Schwartzian transform avoids allocating Date objects inside comparator)
    if (sort === "price_asc") {
      list.sort((a, b) => (a.basePrice || 0) - (b.basePrice || 0));
    } else if (sort === "price_desc") {
      list.sort((a, b) => (b.basePrice || 0) - (a.basePrice || 0));
    } else {
      const keyed = list.map(item => ({
        item,
        ts: new Date(item.updatedAt || item.createdAt || 0).getTime() || 0
      }));
      keyed.sort((a, b) => b.ts - a.ts);
      list = keyed.map(k => k.item);
    }

    const total = list.length;
    const p = Math.max(1, parseInt(page));
    const l = Math.max(1, parseInt(limit));
    const paginated = list.slice((p - 1) * l, p * l);

    res.json({
      success: true,
      authoritative: usedMongo,
      dataSource: usedMongo ? "mongodb" : "fallback",
      syncedAt: nowIso,
      total,
      page: p,
      limit: l,
      totalPages: Math.ceil(total / l),
      reviewCounts,
      products: paginated
    });
  } catch (err) {
    console.error("[Admin /products error]:", err);
    try {
      const fallbackList = store.getProducts({ includeInactive: true });
      return res.json({
        success: true,
        total: fallbackList.length,
        page: 1,
        limit: fallbackList.length,
        totalPages: 1,
        reviewCounts: {
          all: fallbackList.length,
          correct: fallbackList.filter(p => p.reviewStatus === "CORRECT").length,
          needsEditing: fallbackList.filter(p => p.reviewStatus === "NEEDS_EDITING").length,
          pending: fallbackList.filter(p => !p.reviewStatus || p.reviewStatus === "PENDING" || p.reviewStatus === "NOT_YET_REVIEWED" || p.reviewStatus === "NOT_REVIEWED").length
        },
        products: fallbackList
      });
    } catch (fallbackErr) {
      return res.status(500).json({ success: false, message: "Failed to fetch products: " + err.message });
    }
  }
});

router.get("/catalogue/hierarchy", requireAdmin, async (req, res) => {
  const hierarchy = await store.getCatalogueHierarchyAsync();
  res.json({ success: true, hierarchy });
});

router.post("/catalogue/primary-category", requireAdmin, (req, res) => {
  try {
    const { name, code, shortDescription } = req.body;
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Category name is required." });
    }
    const result = store.addPrimaryCategory({ name: name.trim(), code, shortDescription });
    auditService.logAction(req.admin?.email || "ADMIN", "PRIMARY_CATEGORY_CREATED", result.category.id, { name, code });
    res.json({
      success: true,
      message: `Primary category "${result.category.name}" created successfully.`,
      category: result.category,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/catalogue/subcategory", requireAdmin, (req, res) => {
  try {
    const { parentCategory, name, description, shortDescription, displayOrder, order } = req.body;
    if (!parentCategory || typeof parentCategory !== "string" || !parentCategory.trim()) {
      return res.status(400).json({ success: false, message: "Parent primary category is required." });
    }
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Subcategory name is required." });
    }
    const result = store.addSubcategory({
      parentCategory: parentCategory.trim(),
      name: name.trim(),
      description: description || shortDescription,
      order: displayOrder !== undefined ? Number(displayOrder) : (order !== undefined ? Number(order) : undefined)
    });
    auditService.logAction(req.admin?.email || "ADMIN", "SUBCATEGORY_CREATED", result.subcategory.id, { parentCategory, name });
    res.json({
      success: true,
      message: `Subcategory "${result.subcategory.name}" created successfully.`,
      subcategory: result.subcategory,
      parentCategory: result.parentCategory,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/catalogue/equipment-type", requireAdmin, (req, res) => {
  try {
    const { parentCategory, subcategory, name } = req.body;
    if (!parentCategory || typeof parentCategory !== "string" || !parentCategory.trim()) {
      return res.status(400).json({ success: false, message: "Primary category is required." });
    }
    if (!subcategory || typeof subcategory !== "string" || !subcategory.trim()) {
      return res.status(400).json({ success: false, message: "Subcategory is required." });
    }
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Equipment type name is required." });
    }
    const result = store.addEquipmentType({
      parentCategory: parentCategory.trim(),
      subcategory: subcategory.trim(),
      name: name.trim()
    });
    auditService.logAction(req.admin?.email || "ADMIN", "EQUIPMENT_TYPE_CREATED", result.equipmentType.id, { parentCategory, subcategory, name });
    res.json({
      success: true,
      message: `Verified equipment type "${result.equipmentType.name}" created successfully.`,
      equipmentType: result.equipmentType,
      hierarchy: store.getCatalogueHierarchy()
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Also alias POST /categories to primary-category creation for standard REST consistency
router.post("/categories", requireAdmin, (req, res) => {
  try {
    const { name, code, shortDescription } = req.body;
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Category name is required." });
    }
    const result = store.addPrimaryCategory({ name: name.trim(), code, shortDescription });
    auditService.logAction(req.admin?.email || "ADMIN", "PRIMARY_CATEGORY_CREATED", result.category.id, { name, code });
    res.json({
      success: true,
      message: `Primary category "${result.category.name}" created successfully.`,
      category: result.category,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Update Primary Category
router.put("/catalogue/primary-category/:id", requireAdmin, (req, res) => {
  try {
    const { name, shortDescription, code, status, active } = req.body || {};
    const cat = store.getAllCategories().find(c => c.id === req.params.id || c.slug === req.params.id);
    if (!cat) {
      return res.status(404).json({ success: false, message: "Category not found." });
    }
    const updates = {};
    if (name && typeof name === "string" && name.trim()) updates.name = name.trim();
    if (shortDescription !== undefined) updates.shortDescription = String(shortDescription).trim();
    if (code && typeof code === "string" && code.trim()) {
      updates.code = code.trim().replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase();
    }
    if (status !== undefined) {
      updates.status = status === "INACTIVE" ? "INACTIVE" : "ACTIVE";
      updates.active = updates.status === "ACTIVE";
    } else if (active !== undefined) {
      updates.active = Boolean(active);
      updates.status = updates.active ? "ACTIVE" : "INACTIVE";
    }
    const updated = store.updateCategory(cat.id, updates);
    auditService.logAction(req.admin?.email || "ADMIN", "PRIMARY_CATEGORY_UPDATED", cat.id, updates);
    res.json({
      success: true,
      message: `Primary category "${updated.name}" updated successfully.`,
      category: updated,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Delete Primary Category
router.delete("/catalogue/primary-category/:id", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.deleteCategoryWithDependencies("primary", req.params.id, {
      adminEmail: req.admin?.email || "ADMIN"
    });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Alias DELETE /categories/:id
router.delete("/categories/:id", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.deleteCategoryWithDependencies("primary", req.params.id, {
      adminEmail: req.admin?.email || "ADMIN"
    });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Update Subcategory
router.put("/catalogue/subcategory/:parentCategory/:subId", requireAdmin, (req, res) => {
  try {
    const { name, description, shortDescription, displayOrder, order } = req.body;
    const result = store.updateSubcategory(req.params.parentCategory, req.params.subId, {
      name,
      description,
      shortDescription,
      displayOrder,
      order
    });
    auditService.logAction(req.admin?.email || "ADMIN", "SUBCATEGORY_UPDATED", req.params.subId, { parentCategory: req.params.parentCategory, name });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Delete Subcategory
router.delete("/catalogue/subcategory/:parentCategory/:subId", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.deleteCategoryWithDependencies("subcategory", req.params.subId, {
      parentCategory: req.params.parentCategory,
      adminEmail: req.admin?.email || "ADMIN"
    });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy(),
      categories: store.getCategories(true)
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Update Equipment Type
router.put("/catalogue/equipment-type/:parentCategory/:subcategory/:eqId", requireAdmin, (req, res) => {
  try {
    const { name, code } = req.body;
    const result = store.updateEquipmentType(req.params.parentCategory, req.params.subcategory, req.params.eqId, { name, code });
    auditService.logAction(req.admin?.email || "ADMIN", "EQUIPMENT_TYPE_UPDATED", req.params.eqId, { name, code });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy()
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Delete Equipment Type
router.delete("/catalogue/equipment-type/:parentCategory/:subcategory/:eqId", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.deleteCategoryWithDependencies("equipment", req.params.eqId, {
      parentCategory: req.params.parentCategory,
      parentSubcategory: req.params.subcategory,
      adminEmail: req.admin?.email || "ADMIN"
    });
    res.json({
      success: true,
      message: result.message,
      hierarchy: store.getCatalogueHierarchy()
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ==========================================
// CASCADING DELETION & DEPENDENCY INSPECTOR
// ==========================================

// Inspect Category, Subcategory or Equipment Type Dependencies
router.get("/catalogue/dependencies/:type/:id", requireAdmin, (req, res) => {
  try {
    const { type, id } = req.params;
    const { parentCategory, parentSubcategory } = req.query;
    const inspection = deletionService.inspectCategoryDependencies(type, id, parentCategory, parentSubcategory);
    res.json({ success: true, inspection });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Cascading Deletion Endpoint
router.post("/catalogue/delete-cascade", requireAdmin, async (req, res) => {
  try {
    const { type, id, name, parentCategory, parentSubcategory, cascadeProducts, purgeProducts, forceDeleteProducts } = req.body;
    if (!type || !id) {
      return res.status(400).json({ success: false, message: "Entity type and id are required." });
    }

    const shouldPurge = Boolean((cascadeProducts === true || purgeProducts === true) && (purgeProducts === true || forceDeleteProducts === true));
    const result = await deletionService.deleteCategoryWithDependencies(type, id, {
      parentCategory,
      parentSubcategory,
      entityName: name,
      cascadeProducts: shouldPurge,
      purgeProducts: shouldPurge,
      adminEmail: req.admin?.email || "ADMIN"
    });

    res.json(result);
  } catch (err) {
    const status = err.statusCode || 400;
    res.status(status).json({ success: false, message: err.message });
  }
});

// Retry Failed Media Cleanups
router.post("/catalogue/failed-cleanups/retry", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.retryFailedCleanups();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Global Admin Search
router.get("/search", requireAdmin, async (req, res) => {
  try {
    const q = (req.query.q || "").trim().toLowerCase();
    if (!q) {
      return res.json({ success: true, results: [] });
    }

    const results = [];

    // 1. Products (title, sku, brand, model)
    const allProducts = store.getProducts({ includeInactive: true }) || [];
    for (const p of allProducts) {
      const title = p.title || p.productName || "";
      const sku = p.sku || p.SKU || "";
      const brand = p.brand || "";
      const model = p.model || "";
      if (
        title.toLowerCase().includes(q) ||
        sku.toLowerCase().includes(q) ||
        brand.toLowerCase().includes(q) ||
        model.toLowerCase().includes(q)
      ) {
        results.push({
          type: "product",
          id: p.id,
          title: title,
          subtitle: `SKU: ${sku || "N/A"} • ${brand || "DR.MEDEX"} • ${p.category || ""}`,
          url: `/admin/products/${p.id}/edit`
        });
        if (results.filter(r => r.type === "product").length >= 6) break;
      }
    }

    // 2. Categories & Taxonomy (primary, subcategory, equipment type)
    const hierarchy = store.getCatalogueHierarchy() || {};
    for (const [catKey, cat] of Object.entries(hierarchy)) {
      if ((cat.name || "").toLowerCase().includes(q) || catKey.toLowerCase().includes(q)) {
        results.push({
          type: "category",
          id: cat.id || catKey,
          title: cat.name,
          subtitle: `Primary Category • ${cat.code || "MED"} • ${cat.subcategories?.length || 0} subcategories`,
          url: `/admin/categories?tab=primary&search=${encodeURIComponent(cat.name)}`
        });
      }

      if (Array.isArray(cat.subcategories)) {
        for (const sub of cat.subcategories) {
          if ((sub.name || "").toLowerCase().includes(q) || (sub.id || "").toLowerCase().includes(q)) {
            results.push({
              type: "subcategory",
              id: `${catKey}-${sub.id}`,
              title: sub.name,
              subtitle: `Subcategory under ${cat.name}`,
              url: `/admin/categories?tab=subcategories&search=${encodeURIComponent(sub.name)}`
            });
          }

          if (Array.isArray(sub.equipmentTypes)) {
            for (const eq of sub.equipmentTypes) {
              if ((eq.name || "").toLowerCase().includes(q) || (eq.id || "").toLowerCase().includes(q)) {
                results.push({
                  type: "equipment-type",
                  id: `${catKey}-${sub.id}-${eq.id || eq.name}`,
                  title: eq.name,
                  subtitle: `Verified Equipment Type (${eq.defaultCode || eq.code || "EQP"}) • ${sub.name}`,
                  url: `/admin/categories?tab=equipment-types&search=${encodeURIComponent(eq.name)}`
                });
              }
            }
          }
        }
      }
    }

    // 3. Orders (order id, orderNumber, customer name)
    const allOrders = store.getOrders() || [];
    for (const o of allOrders) {
      const orderId = o.id || "";
      const orderNum = o.orderNumber || "";
      const custName = o.customerName || o.shippingAddress?.fullName || "";
      if (
        orderId.toLowerCase().includes(q) ||
        orderNum.toLowerCase().includes(q) ||
        custName.toLowerCase().includes(q)
      ) {
        results.push({
          type: "order",
          id: orderId,
          title: `Order #${(orderNum || orderId).slice(0, 10).toUpperCase()}`,
          subtitle: `${custName || "Customer"} • $${Number(o.totalAmount || o.total || 0).toLocaleString()} • ${o.status || "Pending"}`,
          url: `/admin`
        });
        if (results.filter(r => r.type === "order").length >= 4) break;
      }
    }

    // 4. Customers
    try {
      const custRes = await supabaseService.getCustomers({ search: q, limit: 4 });
      if (custRes && Array.isArray(custRes.customers)) {
        for (const c of custRes.customers) {
          results.push({
            type: "customer",
            id: c.id,
            title: c.fullName || c.name || c.email,
            subtitle: `Customer • ${c.email} • ${c.institution || "Healthcare Organization"}`,
            url: `/admin/customers?search=${encodeURIComponent(c.email || c.fullName || "")}`
          });
        }
      }
    } catch (e) {
      // Supabase customer search is optional fallback
    }

    res.json({ success: true, results: results.slice(0, 15) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, results: [] });
  }
});

router.get("/products/check-sku", requireAdmin, (req, res) => {
  const { sku, excludeId } = req.query;
  if (!sku) {
    return res.json({ success: true, isUnique: true });
  }
  const clean = sku.trim().toLowerCase();
  const all = store.getProducts({ includeInactive: true });
  const conflict = all.find(p => {
    if (excludeId && (p.id === excludeId || p.slug === excludeId)) return false;
    const s = (p.sku || p.SKU || "").toLowerCase();
    return s === clean;
  });
  res.json({
    success: true,
    isUnique: !conflict,
    conflictingProduct: conflict ? { id: conflict.id, title: conflict.title || conflict.productName, sku: conflict.sku } : null
  });
});

// ==========================================
// SKU GENERATION TAXONOMY CODES & GENERATOR
// Format: DRM-[PRIMARY]-[SUBCATEGORY]-[NAME]-[UNIQUE-ID]
// Example: DRM-OTL-TRC-ADJUSTABLE-7K4P2M
// ==========================================
const SKU_CAT_CODES = {
  "ot-lights": "OTL",
  "electrosurgical-units": "ESU",
  "cryo-surgical": "CRY",
  "examination-ot-tables": "TAB",
  "obstetrics-and-gynaecology": "OBG",
  "medical-equipment": "MED",
  "physiotherapy": "PHY"
};

const SKU_SUBCAT_CODES = {
  "single-dome-ot-lights": "SDL",
  "ot-surgical-lights-double-dome": "DDL",
  "mobile-led-ot-lights": "MOB",
  "ceiling-mounted-systems": "CMS",
  "examination-lights": "EXL",
  "electro-surgical-skin-cautery": "ESC",
  "electrosurgical-generator": "ESG",
  "surgical-accessories": "ACC",
  "smoke-evacuation-systems": "SMK",
  "cryo-gun": "CGN",
  "cryotherapy-systems": "CTS",
  "cryo-replacement-nozzles": "NOZ",
  "operating-tables": "OPT",
  "examination-tables": "EXT",
  "treatment-tables": "TRT",
  "obstetric-tables": "OBT",
  "gynaecology-examination-tables": "GYN",
  "fetal-monitoring-equipment": "FME",
  "diagnostic-equipment": "DIA",
  "sterilization-autoclaves": "STE",
  "suction-units": "SUC",
  "hospital-furniture": "HFN",
  "physiotherapy-equipment": "PHY",
  "electrotherapy": "ELT",
  "traction-units": "TRC",
  "exercise-therapy": "EXT"
};

function resolvePrimarySkuCode(cat) {
  if (!cat) return "MED";
  const norm = String(cat).trim().toLowerCase();
  if (SKU_CAT_CODES[norm]) return SKU_CAT_CODES[norm];

  const match = Object.values(catalogueHierarchy).find(c =>
    c.id.toLowerCase() === norm ||
    c.name.toLowerCase() === norm ||
    norm.includes(c.id.toLowerCase()) ||
    c.name.toLowerCase().includes(norm)
  );
  if (match && match.code) return match.code;
  const clean = norm.replace(/[^a-z]/g, "").toUpperCase();
  return clean.substring(0, 3) || "MED";
}

function resolveSubcatSkuCode(sub) {
  if (!sub) return "GEN";
  const norm = String(sub).trim().toLowerCase();
  if (SKU_SUBCAT_CODES[norm]) return SKU_SUBCAT_CODES[norm];

  for (const cat of Object.values(catalogueHierarchy)) {
    const found = (cat.subcategories || []).find(s =>
      s.id.toLowerCase() === norm ||
      s.name.toLowerCase() === norm ||
      norm.includes(s.id.toLowerCase())
    );
    if (found) {
      if (SKU_SUBCAT_CODES[found.id]) return SKU_SUBCAT_CODES[found.id];
      const words = found.name.split(/[\s-]+/).filter(Boolean);
      if (words.length >= 2) return words.map(w => w[0]).join("").toUpperCase().substring(0, 3);
      return found.id.replace(/[^a-z0-9]/gi, "").toUpperCase().substring(0, 3);
    }
  }

  const words = norm.split(/[\s-]+/).filter(w => w.length > 0 && !["and", "or", "for", "the"].includes(w));
  if (words.length >= 2) {
    const acronym = words.map(w => w[0]).join("").toUpperCase();
    if (acronym.length >= 2) return acronym.padEnd(3, "X").substring(0, 3);
  }
  return norm.replace(/[^a-z0-9]/gi, "").toUpperCase().substring(0, 3) || "GEN";
}

function resolveNameSkuSegment(name) {
  if (!name) return "EQUIP";
  const clean = String(name)
    .replace(/^DR\.?\s*MEDEX/i, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim();
  const stopWords = new Set(["THE", "AND", "WITH", "FOR", "IN", "ON", "AT", "TO", "A", "AN", "OF", "SERIES", "UNIT", "SYSTEM", "GRADE", "DRMEDEX"]);
  const tokens = clean.split(/\s+/).filter(t => t.length > 2 && !stopWords.has(t.toUpperCase()));
  if (tokens.length > 0) return tokens[0].toUpperCase().substring(0, 10);
  return "EQUIP";
}

function generateCollisionResistantId(length = 6) {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // exclude ambiguous 0, 1, I, O
  let result = "";
  const randomBytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    result += chars[randomBytes[i] % chars.length];
  }
  return result;
}

function generateProductSku({ category, subcategory, productName }) {
  const primaryCode = resolvePrimarySkuCode(category);
  const subcatCode = resolveSubcatSkuCode(subcategory);
  const nameSegment = resolveNameSkuSegment(productName);

  const allProducts = store.getProducts({ includeInactive: true });
  const existingSkus = new Set(allProducts.map(p => (p.sku || p.SKU || "").toLowerCase()));

  for (let attempt = 0; attempt < 50; attempt++) {
    const uniqueId = generateCollisionResistantId(6);
    const candidateSku = `DRM-${primaryCode}-${subcatCode}-${nameSegment}-${uniqueId}`;
    if (!existingSkus.has(candidateSku.toLowerCase())) {
      return candidateSku;
    }
  }

  return `DRM-${primaryCode}-${subcatCode}-${nameSegment}-${Date.now().toString(36).toUpperCase()}`;
}

router.get("/products/generate-sku", requireAdmin, async (req, res) => {
  const { category = "ot-lights", subcategory = "", productName = "" } = req.query;

  let sku = generateProductSku({ category, subcategory, productName });

  if (mongoService.isConfigured()) {
    try {
      const col = await mongoService.getCollection();
      let exists = await col.findOne({ $or: [{ sku: sku }, { SKU: sku }] });
      let attempts = 0;
      while (exists && attempts < 20) {
        sku = generateProductSku({ category, subcategory, productName });
        exists = await col.findOne({ $or: [{ sku: sku }, { SKU: sku }] });
        attempts++;
      }
    } catch {}
  }

  res.json({
    success: true,
    category,
    subcategory,
    productName,
    sku
  });
});

router.get("/products/validate-sku", requireAdmin, async (req, res) => {
  try {
    const { sku, excludeId } = req.query;
    if (!sku) {
      return res.json({ success: true, isUnique: true });
    }
    const cleanSku = String(sku).trim().toLowerCase();
    const cleanExclude = excludeId ? String(excludeId).trim().toLowerCase() : "";

    let allProducts = [];
    if (mongoService.isConfigured()) {
      try {
        const mongoList = await mongoService.getProductsFromMongo();
        if (Array.isArray(mongoList)) {
          allProducts = mongoList;
        } else {
          allProducts = store.getProducts({ includeInactive: true });
        }
      } catch (e) {
        allProducts = store.getProducts({ includeInactive: true });
      }
    } else {
      allProducts = store.getProducts({ includeInactive: true });
    }

    const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
    allProducts = allProducts.filter(p => !deletedIds.has(String(p.id)));

    const conflict = allProducts.find(p => {
      if (cleanExclude && (String(p.id).toLowerCase() === cleanExclude || String(p.slug).toLowerCase() === cleanExclude)) {
        return false;
      }
      return (p.sku || p.SKU || "").trim().toLowerCase() === cleanSku;
    });

    if (conflict) {
      return res.json({
        success: true,
        isUnique: false,
        existingProduct: {
          id: conflict.id,
          title: conflict.title || conflict.productName,
          sku: conflict.sku || conflict.SKU
        }
      });
    }

    res.json({ success: true, isUnique: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products/check-duplicate", requireAdmin, async (req, res) => {
  const {
    category,
    subcategory,
    equipmentType,
    modelNumber,
    title,
    productName,
    sku,
    excludeId,
    excludeIds
  } = req.body;

  let allProducts = [];
  if (mongoService.isConfigured()) {
    try {
      const mongoList = await mongoService.getProductsFromMongo();
      if (Array.isArray(mongoList)) {
        allProducts = mongoList;
      } else {
        allProducts = store.getProducts({ includeInactive: true });
      }
    } catch (e) {
      allProducts = store.getProducts({ includeInactive: true });
    }
  } else {
    allProducts = store.getProducts({ includeInactive: true });
  }

  const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
  allProducts = allProducts.filter(p => !deletedIds.has(String(p.id)));
  const norm = (str) => (str || "").toLowerCase().replace(/[^a-z0-9]/g, "").trim();
  const normModel = norm(modelNumber);
  const normTitle = norm(title || productName);
  const reqSku = norm(sku);

  // Collect all normalized representations of IDs / slugs / SKUs identifying the current product being edited
  const excludedSet = new Set();
  const addExclude = (val) => {
    if (val === undefined || val === null) return;
    const s = String(val).trim().toLowerCase();
    if (s && s !== "new" && s !== "undefined" && s !== "null") {
      excludedSet.add(s);
    }
  };

  if (Array.isArray(excludeIds)) {
    excludeIds.forEach(addExclude);
  }
  addExclude(excludeId);
  addExclude(req.body.id);
  addExclude(req.body._id);
  addExclude(req.body.productId);
  addExclude(req.body.currentId);

  // If candidate identifiers provided, resolve additional aliases from store and MongoDB
  for (const raw of Array.from(excludedSet)) {
    const fromStore = store.getProductById(raw, true) ||
      allProducts.find(p => {
        const pid = String(p.id || "").toLowerCase();
        const p_id = String(p._id || "").toLowerCase();
        const pslug = String(p.slug || "").toLowerCase();
        const psku = String(p.sku || p.SKU || "").toLowerCase();
        return pid === raw || p_id === raw || pslug === raw || (raw.length > 5 && psku === raw);
      });

    if (fromStore) {
      addExclude(fromStore.id);
      addExclude(fromStore._id);
      addExclude(fromStore.slug);
      addExclude(fromStore.sku);
      addExclude(fromStore.SKU);
    }

    if (mongoService.isConfigured()) {
      try {
        const fromMongo = await mongoService.getApprovedProduct(raw);
        if (fromMongo) {
          addExclude(fromMongo.id);
          addExclude(fromMongo._id);
          addExclude(fromMongo.slug);
          addExclude(fromMongo.sku);
          addExclude(fromMongo.SKU);
        }
      } catch {}
    }
  }

  const isCurrentProduct = (p) => {
    if (excludedSet.size === 0) return false;
    const candidates = [p.id, p._id, p.slug, p.sku, p.SKU];
    for (const c of candidates) {
      if (c !== undefined && c !== null) {
        const s = String(c).trim().toLowerCase();
        if (s && excludedSet.has(s)) return true;
      }
    }
    return false;
  };

  const genericModels = ["stdunit", "standard", "unit", "na", "none", "tbd", ""];

  const formatDuplicateRecord = (p) => {
    const resolvedTitle = String(
      p.title || p.productName || p.storefrontProductTitle || p.name || ""
    ).trim();
    const resolvedProductName = String(
      p.productName || p.title || p.storefrontProductTitle || p.name || ""
    ).trim();
    return {
      id: p.id ? String(p.id) : (p._id ? String(p._id) : ""),
      _id: p._id ? String(p._id) : undefined,
      title: resolvedTitle,
      productName: resolvedProductName,
      sku: String(p.sku || p.SKU || "").trim(),
      modelNumber: p.modelNumber || "",
      category: p.category || "",
      slug: p.slug || ""
    };
  };

  const matchedMap = new Map();
  for (const p of allProducts) {
    // Current product being edited is never a duplicate of itself
    if (isCurrentProduct(p)) continue;

    // 1. Global SKU collision (SKUs must be unique across catalogue)
    const pSku = norm(p.sku || p.SKU);
    const isSkuMatch = Boolean(reqSku && pSku && reqSku === pSku);

    // 2. Check same category for title / model collisions
    const catMatch = p.category === category || norm(p.category) === norm(category);
    let isCategoryMatch = false;
    if (catMatch) {
      const pTitle = norm(p.title || p.productName || p.storefrontProductTitle || p.name);
      if (normTitle && pTitle && normTitle === pTitle && normTitle.length >= 3) {
        isCategoryMatch = true;
      } else if (normModel && !genericModels.includes(normModel)) {
        const pModel = norm(p.modelNumber);
        if (pModel && !genericModels.includes(pModel) && pModel === normModel) {
          isCategoryMatch = true;
        }
      }
    }

    if (isSkuMatch || isCategoryMatch) {
      const formatted = formatDuplicateRecord(p);
      const dedupeKey = formatted.id || formatted._id;
      if (dedupeKey && !matchedMap.has(dedupeKey)) {
        matchedMap.set(dedupeKey, formatted);
      }
    }
  }

  const duplicateProducts = Array.from(matchedMap.values());

  if (duplicateProducts.length > 0) {
    return res.json({
      success: true,
      isDuplicate: true,
      message: "A matching product already exists in this category. Please open the existing product instead of creating a duplicate.",
      duplicateProduct: duplicateProducts[0],
      duplicateProducts
    });
  }

  res.json({
    success: true,
    isDuplicate: false,
    message: null,
    duplicateProduct: null,
    duplicateProducts: []
  });
});

router.get("/products/:id", requireAdmin, async (req, res) => {
  try {
    let product = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          product = product ? { ...product, ...mongoProd } : mongoProd;
        }
      } catch (mErr) {
        console.warn("[admin.js] Mongo fetch on getProductById:", mErr.message);
      }
    }

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Export complete product package (JSON + CSV + README + all original images in ZIP)
 */
router.get("/products/:id/download-package", requireAdmin, async (req, res) => {
  try {
    let product = store.getProductById(req.params.id, true);
    if (!product && mongoService.isConfigured()) {
      try {
        product = await mongoService.getApprovedProduct(req.params.id);
      } catch (mErr) {}
    } else if (product && mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          product = { ...product, ...mongoProd };
        }
      } catch (mErr) {}
    }

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const pkg = await exportService.generateProductPackage(product, req.admin);

    auditService.logAction(req.admin.email, "PRODUCT_PACKAGE_DOWNLOADED", product.id, {
      title: product.title || product.productName,
      sku: product.sku || product.SKU,
      filename: pkg.filename,
      stats: pkg.stats
    });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${pkg.filename}"`);
    res.setHeader("Content-Length", pkg.buffer.length);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.send(pkg.buffer);
  } catch (err) {
    console.error("Export product package error:", err);
    res.status(500).json({ success: false, message: "Failed to generate product package: " + err.message });
  }
});

/**
 * Reliable Server-Side Verified All-Images ZIP Download
 * Fetches all N images concurrently with retries and refuses silent partial skips.
 */
router.get("/products/:id/download-images-zip", requireAdmin, async (req, res) => {
  try {
    let product = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          product = product ? { ...product, ...mongoProd } : mongoProd;
        }
      } catch (mErr) {}
    }

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const host = req.headers["x-forwarded-host"] || req.get("host");
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const origin = host ? `${proto}://${host}` : undefined;

    const result = await exportService.generateImagesZipPackage(product, req.admin, { origin });
    if (!result.success) {
      return res.status(result.totalImages === 0 ? 404 : 502).json({
        success: false,
        message: result.totalImages === 0
          ? "No product images found to download."
          : `Failed to fetch ${result.failedImages.length} of ${result.totalImages} image(s): ${result.failedImages.map(f => `#${f.index} ${f.filename || ""}`).join(", ")}`,
        totalImages: result.totalImages,
        includedImages: result.includedImages,
        failedImages: result.failedImages
      });
    }

    auditService.logAction(req.admin.email, "PRODUCT_IMAGES_ZIP_DOWNLOADED", product.id, {
      title: product.title || product.productName,
      sku: product.sku || product.SKU,
      filename: result.filename,
      count: result.totalImages
    });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    res.setHeader("Content-Length", result.buffer.length);
    res.setHeader("X-Images-Count", String(result.totalImages));
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, X-Images-Count");
    res.send(result.buffer);
  } catch (err) {
    console.error("Download images ZIP error:", err);
    res.status(500).json({ success: false, message: "Failed to package product images: " + err.message });
  }
});

/**
 * Canonical Product Images Retrieval Endpoint
 * Resolves all valid photos across historical and modern formats
 */
router.get("/products/:id/images", requireAdmin, async (req, res) => {
  try {
    let product = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          product = product ? { ...product, ...mongoProd } : mongoProd;
        }
      } catch (mErr) {}
    }

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const images = imageResolver.resolveProductImages(product);
    res.json({
      success: true,
      productId: product.id,
      title: product.title || product.productName,
      sku: product.sku || product.SKU,
      count: images.length,
      images
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Direct Product Photo Proxy Download (preserves original content without ZIP packaging)
 * Supports both local catalogue storage and remote Cloudinary assets with SSRF protection
 */
router.get("/download-image", requireAdmin, async (req, res) => {
  try {
    const { url, filename, productId } = req.query;
    if (!url || typeof url !== "string") {
      return res.status(400).json({ success: false, message: "Image URL parameter is required" });
    }

    const rawUrl = url.trim();
    const cleanFilename = String(filename || "product-image.jpg").replace(/[^a-zA-Z0-9._-]/g, "_");

    // Case 1: Local catalog image file
    if (rawUrl.startsWith("/products-catalog/") || rawUrl.startsWith("products-catalog/")) {
      const localPath = imageResolver.resolveLocalImagePath(rawUrl);
      if (localPath && fs.existsSync(localPath)) {
        const ext = path.extname(localPath).toLowerCase();
        let contentType = "image/jpeg";
        if (ext === ".png") contentType = "image/png";
        else if (ext === ".webp") contentType = "image/webp";
        else if (ext === ".svg") contentType = "image/svg+xml";

        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Disposition", `attachment; filename="${cleanFilename}"`);
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");

        const fileStream = fs.createReadStream(localPath);
        fileStream.on("error", (sErr) => {
          if (!res.headersSent) res.status(500).json({ success: false, message: "Failed to stream image" });
        });
        return fileStream.pipe(res);
      }

      // Fallback for Vercel Serverless environment where static assets are served from Edge CDN
      try {
        const host = req.headers["x-forwarded-host"] || req.get("host") || "dr-medex.vercel.app";
        const proto = req.headers["x-forwarded-proto"] || "https";
        const normalizedRel = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;
        const cdnUrl = `${proto}://${host}${normalizedRel}`;

        const fetchRes = await fetch(cdnUrl);
        if (fetchRes.ok) {
          const contentType = fetchRes.headers.get("content-type") || "image/jpeg";
          if (contentType.includes("image/") || contentType.includes("octet-stream")) {
            res.setHeader("Content-Type", contentType);
            res.setHeader("Content-Disposition", `attachment; filename="${cleanFilename}"`);
            res.setHeader("Cache-Control", "private, max-age=3600");
            res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");

            const buffer = await fetchRes.arrayBuffer();
            return res.send(Buffer.from(buffer));
          }
        }
      } catch (cdnErr) {
        console.warn("[download-image] CDN fallback fetch failed:", cdnErr.message);
      }

      return res.status(404).json({ success: false, message: "Local photo asset not found on server or CDN" });
    }

    // Case 2: Remote image (Cloudinary or allowed external URL)
    if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
      if (!imageResolver.isAllowedRemoteUrl(rawUrl)) {
        return res.status(400).json({ success: false, message: "Remote image URL host is not permitted (SSRF protection)" });
      }

      const fetchRes = await fetch(rawUrl);
      if (!fetchRes.ok) {
        return res.status(fetchRes.status).json({ success: false, message: `Failed to fetch image: HTTP ${fetchRes.status}` });
      }

      const contentType = fetchRes.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${cleanFilename}"`);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");

      const buffer = await fetchRes.arrayBuffer();
      return res.send(Buffer.from(buffer));
    }

    return res.status(400).json({ success: false, message: "Unsupported image URL format" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Update Admin Review Status (CORRECT, NEEDS_EDITING, PENDING) with optional review note
 * Review status and product image visibility are completely independent: changing review status NEVER deletes or hides images.
 */
router.put("/products/:id/review", requireAdmin, async (req, res) => {
  try {
    let { reviewStatus, reviewNote } = req.body;
    if (reviewStatus === "NOT_YET_REVIEWED" || reviewStatus === "NOT_REVIEWED") {
      reviewStatus = "PENDING";
    }
    const permittedStatuses = ["CORRECT", "NEEDS_EDITING", "PENDING"];

    if (!reviewStatus || !permittedStatuses.includes(reviewStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid review status. Must be one of: ${permittedStatuses.join(", ")}`
      });
    }

    let existing = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          existing = existing ? { ...existing, ...mongoProd } : mongoProd;
        }
      } catch {}
    }

    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const previousReviewStatus = existing.reviewStatus || "PENDING";
    const nowIso = new Date().toISOString();

    // Automatically synchronize required Cloudinary images when approving to CORRECT;
    // preserve existing source images untouched on NEEDS_EDITING / PENDING
    let cloudinarySyncResult = null;
    const updates = {
      reviewStatus,
      reviewNote:
        reviewNote !== undefined
          ? reviewNote
            ? String(reviewNote).trim()
            : null
          : reviewStatus === "CORRECT"
          ? null
          : existing.reviewNote || null,
      reviewedBy: req.admin.email,
      reviewedAt: nowIso,
      updatedBy: req.admin.email,
      updatedAt: nowIso
    };

    if (reviewStatus === "CORRECT") {
      const missing = [];
      if (!existing.title && !existing.productName) missing.push("title/name");
      if (!existing.sku && !existing.SKU) missing.push("sku");
      if (!existing.category) missing.push("category");

      if (missing.length > 0) {
        return res.status(400).json({
          success: false,
          code: "VALIDATION_FAILED",
          message: `Cannot approve product: missing required fields (${missing.join(", ")})`
        });
      }
      updates.approvedAt = nowIso;
      updates.approvedBy = req.admin.email;

      if (cloudinaryService.isConfigured() && req.body?.skipCloudinarySync !== true) {
        try {
          cloudinarySyncResult = await cloudinaryService.syncProductReviewToCorrect(existing);
          if (cloudinarySyncResult.allSucceeded) {
            updates.images = cloudinarySyncResult.images;
            updates.primaryImage = cloudinarySyncResult.primaryImage;
            updates.galleryImages = cloudinarySyncResult.images.map((u, idx) => ({
              url: u,
              secure_url: u,
              order: idx,
              isPrimary: idx === 0,
              status: "SYNCED"
            }));
            updates.originalImages = cloudinarySyncResult.originalImages;
            updates.originalPrimaryImage = cloudinarySyncResult.originalPrimaryImage;
            updates.managedCloudinaryImages = cloudinarySyncResult.managedImages;
            updates.cloudinarySyncStatus = "SYNCED";
            updates.cloudinaryLastSyncedAt = nowIso;
          } else {
            // Preserve original images and surface honest failure + API Integration Center alert
            updates.cloudinarySyncStatus = cloudinarySyncResult.status || "UPLOAD_FAILED";
            if (cloudinarySyncResult.managedImages?.length > 0) {
              updates.managedCloudinaryImages = cloudinarySyncResult.managedImages;
            }
            integrationMonitorService
              .recordRuntimeIncident({
                providerId: "cloudinary",
                affectedFeature: "Product Review — Automatic Image Sync",
                severity: "high",
                errorCode: cloudinarySyncResult.status || "CLOUDINARY_UPLOAD_FAILED",
                errorTitle: "Product Image Cloudinary Sync Incomplete",
                httpStatus: 502,
                message: `Failed uploading ${cloudinarySyncResult.failedCount} image(s) for ${existing.id}: ${cloudinarySyncResult.errors?.[0]?.error || "Unknown error"}`,
                suggestedResolution: "Retry image synchronization from Admin Products or Inspect Cloudinary API usage."
              })
              .catch(() => {});
          }
        } catch (cloudErr) {
          updates.cloudinarySyncStatus = "UPLOAD_FAILED";
          cloudinarySyncResult = { status: "UPLOAD_FAILED", error: cloudErr.message };
          integrationMonitorService
            .recordRuntimeIncident({
              providerId: "cloudinary",
              affectedFeature: "Product Review — Automatic Image Sync",
              severity: "high",
              errorCode: "CLOUDINARY_SYNC_EXCEPTION",
              errorTitle: "Cloudinary Sync Error on Product Approval",
              httpStatus: 502,
              message: cloudErr.message,
              suggestedResolution: "Verify Cloudinary credentials and network availability in API & Integration Center."
            })
            .catch(() => {});
        }
      }
    }

    // Preserve existing status & metadata; persist review + any verified Cloudinary updates via surgical updateProductReviewStatus
    let mongoResult = null;
    if (mongoService.isConfigured()) {
      try {
        const candidateProduct = { ...existing, ...updates };
        const mRes = await mongoService.updateProductReviewStatus(
          existing.id,
          reviewStatus,
          updates.reviewNote,
          req.admin.email,
          candidateProduct,
          updates
        );
        mongoResult = mRes;
        updates.mongoSyncStatus = mRes.status || "SYNCED";
        updates.mongoSyncedAt = nowIso;
      } catch (mErr) {
        console.error("MongoDB Atlas sync error:", mErr.message);
        mongoResult = { status: "SYNC_FAILED", error: mongoService.sanitizeMongoError(mErr) };
        updates.mongoSyncStatus = "SYNC_FAILED";
      }
    }

    mongoService.invalidateMongoCache();
    const storeUpdated = store.updateProduct(existing.id, updates);
    const mergedProduct = {
      ...existing,
      ...(storeUpdated || {}),
      ...updates,
      status: existing.status || storeUpdated?.status || "ACTIVE"
    };

    auditService.logAction(req.admin.email, "PRODUCT_REVIEW_UPDATED", mergedProduct.id, {
      title: mergedProduct.title || mergedProduct.productName,
      sku: mergedProduct.sku || mergedProduct.SKU,
      fromStatus: previousReviewStatus,
      toStatus: reviewStatus,
      note: updates.reviewNote,
      cloudinaryStatus: cloudinarySyncResult ? cloudinarySyncResult.status : "SKIPPED",
      mongoStatus: mongoResult ? mongoResult.status : "NOT_CONFIGURED"
    });

    res.json({
      success: true,
      message: `Product review status set to ${reviewStatus}`,
      product: mergedProduct,
      cloudinary: cloudinarySyncResult,
      mongo: mongoResult
    });
  } catch (err) {
    console.error("Update review status error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Cloudinary Account Usage & Quota
 */
router.get("/cloudinary/usage", requireAdmin, async (req, res) => {
  try {
    const usage = await cloudinaryService.getAccountUsage();
    res.json({ success: true, usage });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Catalogue Images Visual Gallery Endpoint
 * Supports continuous infinite scroll (offset/limit) as well as page/limit,
 * search (title/SKU), category filter, review status filter, image status filter,
 * Cloudinary sync status filter, and clearly separated Catalogue vs Account metrics.
 */
router.get("/catalogue-images", requireAdmin, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store, max-age=0");
    const {
      search = "",
      category = "ALL",
      reviewStatus = "CORRECT",
      imageStatus = "all",
      filter = "all",
      page = "1",
      offset,
      limit = "20",
      includeUsage = "1"
    } = req.query;

    let deletedIds = new Set();
    let products = [];

    if (mongoService.isConfigured()) {
      try {
        const [delRes, mongoList] = await Promise.all([
          mongoService.getDeletedProductIds(),
          mongoService.getProductsFromMongo({ forceRefresh: req.query.refresh === "1" })
        ]);
        if (delRes) deletedIds = delRes;
        if (Array.isArray(mongoList)) {
          products = mongoService.deduplicateProductsById(mongoList).filter((p) => !deletedIds.has(String(p.id)));
        }
      } catch {}
    }
    if (products.length === 0) {
      products = mongoService
        .deduplicateProductsById(store.getProducts({ includeInactive: true }))
        .filter((p) => !deletedIds.has(String(p.id)));
    }

    const activeCatalogue = products.filter(
      (p) => p && p.status !== "ARCHIVED" && p.isRetired !== true && p.inCatalogue !== false
    );

    const normalizeEntry = (p) => {
      const imgAudit = mongoService.countValidProductImages(p);
      const isCorrect = String(p.reviewStatus || "").toUpperCase() === "CORRECT";
      const hasCloudinaryIssue =
        p.cloudinarySyncStatus === "UPLOAD_FAILED" ||
        p.cloudinarySyncStatus === "UPLOAD_INCOMPLETE" ||
        imgAudit.brokenCount > 0 ||
        imgAudit.urls.some((u) => !String(u).includes("res.cloudinary.com/"));

      const imageAssets = imgAudit.urls.map((fullUrl, idx) => ({
        order: idx,
        isPrimary: idx === 0 || fullUrl === p.primaryImage,
        fullUrl,
        thumbnailUrl: cloudinaryService.toCloudinaryThumbnailUrl(fullUrl, 320),
        publicId: cloudinaryService.extractCloudinaryPublicId(fullUrl),
        isCloudinaryHosted: String(fullUrl).includes("res.cloudinary.com/")
      }));

      return {
        id: p.id,
        slug: p.slug,
        title: p.title || p.productName || "Untitled Product",
        sku: p.sku || p.SKU || "—",
        category: p.category,
        categoryName: p.categoryName || p.category,
        status: p.status || "ACTIVE",
        reviewStatus: p.reviewStatus || "PENDING",
        isVerifiedCorrect: isCorrect,
        cloudinarySyncStatus: hasCloudinaryIssue
          ? (p.cloudinarySyncStatus || (imgAudit.urls.some((u) => String(u).includes("res.cloudinary.com/")) ? "LOCAL_OR_UNVERIFIED" : "LOCAL_ONLY"))
          : "SYNCED",
        hasMissingOrFailed: hasCloudinaryIssue || imgAudit.count === 0,
        imageCount: imgAudit.count,
        cloudinaryHostedCount: imageAssets.filter((a) => a.isCloudinaryHosted).length,
        primaryThumbnail: imageAssets[0]?.thumbnailUrl || "",
        images: imageAssets,
        cloudinaryLastSyncedAt: p.cloudinaryLastSyncedAt || null,
        updatedAt: p.updatedAt || p.createdAt || null
      };
    };

    const allEntries = activeCatalogue.map(normalizeEntry);
    const verifiedEntries = allEntries.filter((e) => e.isVerifiedCorrect);
    const pendingEntries = allEntries.filter((e) => !e.isVerifiedCorrect);

    const totalCorrectProducts = verifiedEntries.length;
    const totalVerifiedImages = verifiedEntries.reduce((acc, g) => acc + g.imageCount, 0);
    const verifiedCloudinaryAssets = verifiedEntries.reduce((acc, g) => acc + g.cloudinaryHostedCount, 0);
    const totalIssueProducts = verifiedEntries.filter((g) => g.hasMissingOrFailed).length;
    const pendingVerificationImages = pendingEntries.reduce((acc, g) => acc + g.imageCount, 0);
    const totalProductImageReferences = allEntries.reduce((acc, g) => acc + g.imageCount, 0);
    const latestSyncTs =
      allEntries
        .map((e) => e.cloudinaryLastSyncedAt || e.updatedAt)
        .filter(Boolean)
        .sort()
        .pop() || null;

    let filtered = allEntries;
    const revUpper = String(reviewStatus || "CORRECT").toUpperCase();
    if (revUpper !== "ALL") {
      filtered = filtered.filter((g) => String(g.reviewStatus || "").toUpperCase() === revUpper);
    }
    if (category && category !== "ALL") {
      filtered = filtered.filter((g) => g.category === category);
    }
    if (filter === "missing_failed") {
      filtered = filtered.filter((g) => g.hasMissingOrFailed);
    } else if (filter === "verified") {
      filtered = filtered.filter((g) => !g.hasMissingOrFailed);
    }
    if (imageStatus === "has_images") {
      filtered = filtered.filter((g) => g.imageCount > 0);
    } else if (imageStatus === "no_images") {
      filtered = filtered.filter((g) => g.imageCount === 0);
    } else if (imageStatus === "cloudinary_only") {
      filtered = filtered.filter((g) => g.imageCount > 0 && g.cloudinaryHostedCount === g.imageCount);
    } else if (imageStatus === "local_only") {
      filtered = filtered.filter((g) => g.cloudinaryHostedCount < g.imageCount);
    }
    if (String(search || "").trim()) {
      const q = String(search).toLowerCase().trim();
      filtered = filtered.filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          g.sku.toLowerCase().includes(q) ||
          String(g.id).toLowerCase().includes(q) ||
          String(g.categoryName || g.category).toLowerCase().includes(q)
      );
    }

    const pLimit = Math.min(60, Math.max(1, parseInt(String(limit), 10) || 20));
    const parsedOffset = offset !== undefined ? Math.max(0, parseInt(String(offset), 10) || 0) : null;
    const pNum = parsedOffset !== null ? Math.floor(parsedOffset / pLimit) + 1 : Math.max(1, parseInt(String(page), 10) || 1);
    const startIdx = parsedOffset !== null ? parsedOffset : (pNum - 1) * pLimit;
    const totalFiltered = filtered.length;
    const items = filtered.slice(startIdx, startIdx + pLimit);
    const nextOffset = startIdx + items.length;
    const hasMore = nextOffset < totalFiltered;

    let cloudinaryUsage = null;
    if (includeUsage !== "0" && cloudinaryService.isConfigured()) {
      cloudinaryUsage = await cloudinaryService.getAccountUsage().catch(() => null);
    }

    res.json({
      success: true,
      catalogueMetrics: {
        verifiedProducts: totalCorrectProducts,
        verifiedOriginalImages: totalVerifiedImages,
        verifiedCloudinaryAssets,
        pendingVerificationProducts: pendingEntries.length,
        pendingVerificationImages,
        failedSyncCount: totalIssueProducts,
        totalProductImageReferences,
        lastSyncedAt: latestSyncTs
      },
      totals: {
        totalCorrectProducts,
        totalVerifiedImages,
        totalIssueProducts,
        totalFiltered,
        offset: startIdx,
        nextOffset,
        hasMore,
        page: pNum,
        limit: pLimit,
        totalPages: Math.max(1, Math.ceil(totalFiltered / pLimit))
      },
      cloudinaryAccount: cloudinaryUsage && !cloudinaryUsage.error
        ? {
            measuredAt: new Date().toISOString(),
            plan: cloudinaryUsage.plan,
            totalAccountObjects: cloudinaryUsage.objects?.usage ?? null,
            totalOriginalAssets: cloudinaryUsage.resources ?? null,
            derivedTransformAssets: cloudinaryUsage.derivedResources ?? null,
            transformationsUsage: cloudinaryUsage.transformations?.usage ?? null,
            verifiedProductImages: totalVerifiedImages,
            storageBytes: cloudinaryUsage.storage?.bytes ?? null,
            bandwidthBytes: cloudinaryUsage.bandwidth?.bytes ?? null,
            creditsUsed: cloudinaryUsage.credits?.usage ?? null,
            creditsLimit: cloudinaryUsage.credits?.limit ?? null
          }
        : null,
      items
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Direct Per-Product Gallery Upload (Idempotent, Validated, Preserves Product ID & SKU)
 */
router.post("/catalogue-images/products/:productId/upload", requireAdmin, async (req, res) => {
  try {
    const productId = String(req.params.productId || "").trim();
    const { items = [], images = [], idempotencyKey = "" } = req.body || {};
    const uploadItems = Array.isArray(items) && items.length > 0 ? items : Array.isArray(images) ? images : [];

    let existing = null;
    if (mongoService.isConfigured()) {
      try {
        const list = await mongoService.getProductsFromMongo({ forceRefresh: false });
        existing = (list || []).find((p) => String(p.id) === productId) || null;
      } catch {}
    }
    if (!existing) {
      existing = store.getProductById(productId, true);
    }
    if (!existing) {
      return res.status(404).json({ success: false, message: `Product ${productId} not found.` });
    }

    const uploadResult = await cloudinaryService.uploadCatalogueProductImages(existing, uploadItems, {
      idempotencyKey
    });
    if (!uploadResult.success && uploadResult.errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: uploadResult.errors[0]?.error || "Image upload validation failed.",
        errors: uploadResult.errors
      });
    }

    const nowIso = new Date().toISOString();
    const updates = {
      images: uploadResult.nextUrls,
      primaryImage: uploadResult.nextPrimaryImage,
      galleryImages: uploadResult.nextUrls.map((u, idx) => ({
        url: u,
        secure_url: u,
        order: idx,
        isPrimary: u === uploadResult.nextPrimaryImage || idx === 0,
        status: "SYNCED"
      })),
      managedCloudinaryImages: uploadResult.nextManagedImages,
      cloudinarySyncStatus: "SYNCED",
      cloudinaryLastSyncedAt: nowIso,
      updatedBy: req.admin.email,
      updatedAt: nowIso
    };

    if (mongoService.isConfigured()) {
      const client = await mongoService.getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection("approved_products").updateOne({ id: existing.id }, { $set: updates });
      mongoService.invalidateMongoCache();
    }
    store.updateProduct(existing.id, updates);

    auditService.logAction(req.admin.email, "GALLERY_IMAGES_UPLOADED", existing.id, {
      sku: existing.sku || existing.SKU,
      uploadedCount: uploadResult.uploadedCount,
      reusedCount: uploadResult.reusedCount,
      totalImagesAfter: uploadResult.nextUrls.length
    });

    const imageAssets = uploadResult.nextUrls.map((fullUrl, idx) => ({
      order: idx,
      isPrimary: idx === 0 || fullUrl === updates.primaryImage,
      fullUrl,
      thumbnailUrl: cloudinaryService.toCloudinaryThumbnailUrl(fullUrl, 320),
      publicId: cloudinaryService.extractCloudinaryPublicId(fullUrl),
      isCloudinaryHosted: String(fullUrl).includes("res.cloudinary.com/")
    }));

    res.json({
      success: true,
      uploadedCount: uploadResult.uploadedCount,
      reusedCount: uploadResult.reusedCount,
      failedCount: uploadResult.failedCount,
      errors: uploadResult.errors,
      idempotentReplay: Boolean(uploadResult.idempotentReplay),
      product: {
        id: existing.id,
        sku: existing.sku || existing.SKU || "—",
        title: existing.title || existing.productName,
        imageCount: imageAssets.length,
        primaryThumbnail: imageAssets[0]?.thumbnailUrl || "",
        images: imageAssets,
        cloudinarySyncStatus: "SYNCED",
        updatedAt: nowIso
      }
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * Selective Per-Product Image Delete (Requires Confirmation, Ownership Check & Shared Asset Guard)
 */
const handleGalleryImageDelete = async (req, res) => {
  try {
    const productId = String(req.params.productId || "").trim();
    const { urls = [], publicIds = [], confirmed = false } = req.body || {};

    let allProducts = [];
    let allOrders = [];
    if (mongoService.isConfigured()) {
      try {
        const client = await mongoService.getClient();
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        const [mongoList, ordersList] = await Promise.all([
          mongoService.getProductsFromMongo({ forceRefresh: false }),
          db.collection("orders").find({}, { projection: { orderId: 1, items: 1 } }).toArray()
        ]);
        allProducts = mongoService.deduplicateProductsById(mongoList || []);
        allOrders = ordersList || [];
      } catch {}
    }
    if (allProducts.length === 0) {
      allProducts = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true }));
    }

    const existing = allProducts.find((p) => String(p.id) === productId);
    if (!existing) {
      return res.status(404).json({ success: false, message: `Product ${productId} not found.` });
    }

    const delResult = await cloudinaryService.deleteCatalogueProductImages(
      existing,
      { urls, publicIds, confirmed },
      allProducts,
      allOrders
    );

    if (!delResult.success && delResult.cloudinaryErrors.length > 0 && delResult.removedCount === 0) {
      return res.status(502).json({
        success: false,
        message: "Cloudinary deletion failed before database update.",
        errors: delResult.cloudinaryErrors
      });
    }

    const nowIso = new Date().toISOString();
    const updates = {
      images: delResult.remainingUrls,
      primaryImage: delResult.remainingPrimaryImage,
      galleryImages: delResult.remainingGalleryImages,
      managedCloudinaryImages: delResult.remainingManagedImages,
      updatedBy: req.admin.email,
      updatedAt: nowIso
    };

    if (mongoService.isConfigured()) {
      const client = await mongoService.getClient();
      const db = client.db(process.env.MONGODB_DB || "drmedex");
      await db.collection("approved_products").updateOne({ id: existing.id }, { $set: updates });
      mongoService.invalidateMongoCache();
    }
    store.updateProduct(existing.id, updates);

    auditService.logAction(req.admin.email, "GALLERY_IMAGES_DELETED", existing.id, {
      sku: existing.sku || existing.SKU,
      removedCount: delResult.removedCount,
      deletedCloudinary: delResult.deletedFromCloudinary.map((d) => d.publicId),
      preservedShared: delResult.preservedSharedAssets.map((s) => s.publicId),
      remainingCount: delResult.remainingUrls.length
    });

    const imageAssets = delResult.remainingUrls.map((fullUrl, idx) => ({
      order: idx,
      isPrimary: idx === 0 || fullUrl === updates.primaryImage,
      fullUrl,
      thumbnailUrl: cloudinaryService.toCloudinaryThumbnailUrl(fullUrl, 320),
      publicId: cloudinaryService.extractCloudinaryPublicId(fullUrl),
      isCloudinaryHosted: String(fullUrl).includes("res.cloudinary.com/")
    }));

    res.json({
      success: true,
      removedCount: delResult.removedCount,
      deletedFromCloudinary: delResult.deletedFromCloudinary,
      preservedSharedAssets: delResult.preservedSharedAssets,
      cloudinaryErrors: delResult.cloudinaryErrors,
      product: {
        id: existing.id,
        sku: existing.sku || existing.SKU || "—",
        title: existing.title || existing.productName,
        imageCount: imageAssets.length,
        primaryThumbnail: imageAssets[0]?.thumbnailUrl || "",
        images: imageAssets,
        updatedAt: nowIso
      }
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

router.delete("/catalogue-images/products/:productId/images", requireAdmin, handleGalleryImageDelete);
router.post("/catalogue-images/products/:productId/delete-images", requireAdmin, handleGalleryImageDelete);

/**
 * Product-by-Product Reconciliation & Live Cloudinary Classification Report
 */
router.get("/catalogue-images/reconcile", requireAdmin, async (req, res) => {
  try {
    let products = [];
    if (mongoService.isConfigured()) {
      const [delRes, mongoList] = await Promise.all([
        mongoService.getDeletedProductIds(),
        mongoService.getProductsFromMongo({ forceRefresh: req.query.refresh === "1" })
      ]);
      products = mongoService.deduplicateProductsById(mongoList || []).filter((p) => !delRes.has(String(p.id)));
    } else {
      products = mongoService.deduplicateProductsById(store.getProducts({ includeInactive: true }));
    }
    const reconciliation = cloudinaryService.reconcileCatalogueProductImages(products);
    res.json({ success: true, ...reconciliation });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Catalogue-Wide Cloudinary Dry Run Report
 */
router.get("/cloudinary/dry-run", requireAdmin, async (req, res) => {
  try {
    const allProducts = store.getProducts({ includeInactive: true });
    const dryRun = await cloudinaryService.getCatalogueDryRun(allProducts);
    res.json({ success: true, dryRun });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Manual/Retry Product Cloudinary Sync
 */
router.post("/products/:id/sync-cloudinary", requireAdmin, async (req, res) => {
  try {
    const product = store.getProductById(req.params.id, true);
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    if (product.reviewStatus === "CORRECT") {
      const syncRes = await cloudinaryService.syncProductReviewToCorrect(product, { forceReupload: true });
      const updated = store.updateProduct(product.id, {
        managedCloudinaryImages: syncRes.managedImages,
        images: syncRes.images,
        primaryImage: syncRes.primaryImage,
        originalImages: syncRes.originalImages,
        originalPrimaryImage: syncRes.originalPrimaryImage,
        cloudinarySyncStatus: syncRes.status,
        cloudinaryLastSyncedAt: new Date().toISOString()
      });
      return res.json({ success: true, product: updated, cloudinary: syncRes });
    } else {
      const allProducts = store.getProducts({ includeInactive: true });
      const remRes = await cloudinaryService.syncProductReviewRemoval(product, allProducts);
      const updated = store.updateProduct(product.id, {
        images: remRes.restoredImages,
        primaryImage: remRes.restoredPrimaryImage,
        managedCloudinaryImages: [],
        cloudinarySyncStatus: remRes.status,
        cloudinaryLastSyncedAt: new Date().toISOString()
      });
      return res.json({ success: true, product: updated, cloudinary: remRes });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * MongoDB Atlas Connection Status & Document Counts
 */
router.get("/mongodb/status", requireAdmin, async (req, res) => {
  try {
    const status = await mongoService.getMongoStatus();
    res.json({ success: true, mongodb: status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Safe Server-Side Gemini AI Configuration & Health Diagnostic
 * Returns status without exposing secret keys
 */
router.get("/ai/status", requireAdmin, (req, res) => {
  const gemini = geminiVisionService.getGeminiStatus();
  res.json({
    success: true,
    gemini,
    timestamp: new Date().toISOString()
  });
});

router.get("/gemini/status", requireAdmin, (req, res) => {
  const gemini = geminiVisionService.getGeminiStatus();
  res.json({
    success: true,
    gemini,
    timestamp: new Date().toISOString()
  });
});

/**
 * Manual/Retry Product MongoDB Atlas Synchronization
 */
router.post("/products/:id/sync-mongodb", requireAdmin, async (req, res) => {
  try {
    const product = store.getProductById(req.params.id, true);
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const mRes = await mongoService.upsertProduct(product, req.admin.email);
    const updated = store.updateProduct(product.id, {
      mongoSyncStatus: mRes.status,
      mongoSyncedAt: new Date().toISOString()
    });
    return res.json({ success: true, product: updated, mongodb: mRes });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Toggle Active/Inactive Status for Product (strictly decoupled from reviewStatus)
 */
router.put("/products/:id/status", requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const permitted = ["ACTIVE", "INACTIVE", "DRAFT", "ARCHIVED"];
    if (!status || !permitted.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${permitted.join(", ")}`
      });
    }

    // Resolve authoritative product from MongoDB first, falling back to local store
    let existing = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          existing = existing ? { ...existing, ...mongoProd } : mongoProd;
        }
      } catch {}
    }

    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const nowIso = new Date().toISOString();
    const statusUpdates = {
      status,
      isRetired: status === "ARCHIVED",
      inCatalogue: status !== "ARCHIVED",
      archivedAt: status === "ARCHIVED" ? nowIso : null,
      archivedBy: status === "ARCHIVED" ? (req.admin?.email || "SYSTEM_ADMIN") : null,
      updatedBy: req.admin?.email || "SYSTEM_ADMIN",
      updatedAt: nowIso
    };

    // Persist status-only partial update to MongoDB Atlas (NEVER modifies reviewStatus or reviewNote)
    let mongoResult = null;
    if (mongoService.isConfigured()) {
      try {
        mongoResult = await mongoService.updateProductStatusOnly(existing.id, statusUpdates, existing);
      } catch (mErr) {
        console.warn("[admin.js] MongoDB Atlas sync on status toggle error:", mErr.message);
        return res.status(500).json({ success: false, message: "Failed to persist status update in database." });
      }
    }

    // Mirror status-only change in local store preserving review fields
    const storeUpdated = store.updateProduct(existing.id, statusUpdates);
    const mergedProduct = {
      ...existing,
      ...(storeUpdated || {}),
      ...statusUpdates,
      reviewStatus: existing.reviewStatus || "PENDING",
      reviewNote: existing.reviewNote !== undefined ? existing.reviewNote : null,
      reviewedBy: existing.reviewedBy || null,
      reviewedAt: existing.reviewedAt || null,
      approvedAt: existing.approvedAt || null,
      approvedBy: existing.approvedBy || null
    };

    auditService.logAction(req.admin?.email || "SYSTEM_ADMIN", "PRODUCT_STATUS_TOGGLED", existing.id, {
      title: mergedProduct.title || mergedProduct.productName,
      fromStatus: existing.status || "ACTIVE",
      toStatus: status,
      preservedReviewStatus: mergedProduct.reviewStatus
    });

    res.json({
      success: true,
      message: `Product status updated to ${status}`,
      product: mergedProduct,
      mongo: mongoResult
    });
  } catch (err) {
    console.error("Update product status error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products", requireAdmin, async (req, res) => {
  try {
    const data = { ...req.body };
    if (!data.productName && !data.title) {
      return res.status(400).json({ success: false, message: "Product name is required" });
    }

    let allProducts = [];
    let deletedIds = new Set();
    if (mongoService.isConfigured()) {
      const [mongoRes, delRes] = await Promise.allSettled([
        mongoService.getProductsFromMongo(),
        mongoService.getDeletedProductIds()
      ]);
      if (mongoRes.status === "fulfilled" && Array.isArray(mongoRes.value)) {
        allProducts = mongoRes.value;
      } else {
        allProducts = store.getProducts({ includeInactive: true });
      }
      if (delRes.status === "fulfilled" && delRes.value) {
        deletedIds = delRes.value;
      }
    } else {
      allProducts = store.getProducts({ includeInactive: true });
    }
    allProducts = allProducts.filter(p => !deletedIds.has(String(p.id)));

    const toDuplicateSummary = (p) => ({
      id: p.id ? String(p.id) : (p._id ? String(p._id) : ""),
      _id: p._id ? String(p._id) : undefined,
      slug: p.slug || "",
      title: String(p.title || p.productName || p.storefrontProductTitle || p.name || "").trim(),
      productName: String(p.productName || p.title || p.storefrontProductTitle || p.name || "").trim(),
      sku: String(p.sku || p.SKU || "").trim(),
      modelNumber: p.modelNumber || "",
      category: p.category || ""
    });

    // Enforce SKU Uniqueness
    if (data.sku) {
      const cleanSku = data.sku.trim().toLowerCase();
      const skuConflict = allProducts.find(p => (p.sku || p.SKU || "").toLowerCase() === cleanSku);
      if (skuConflict) {
        const conflictSummary = toDuplicateSummary(skuConflict);
        return res.status(400).json({
          success: false,
          isDuplicate: true,
          message: `SKU '${data.sku}' is already assigned to '${conflictSummary.title || conflictSummary.sku}'. Please provide a unique SKU.`,
          duplicateProduct: conflictSummary,
          duplicateProducts: [conflictSummary]
        });
      }
    }

    // Duplicate Check
    const norm = (str) => (str || "").toLowerCase().replace(/[^a-z0-9]/g, "").trim();
    const normModel = norm(data.modelNumber);
    const normTitle = norm(data.title || data.productName);

    const duplicates = allProducts.filter(p => {
      const catMatch = p.category === data.category || norm(p.category) === norm(data.category);
      if (!catMatch) return false;

      if (normModel && p.modelNumber && norm(p.modelNumber) === normModel) return true;
      const pTitle = norm(p.title || p.productName || p.storefrontProductTitle || p.name);
      if (normTitle && pTitle && pTitle === normTitle) return true;
      if (data.equipmentType && p.equipmentType && norm(p.equipmentType) === norm(data.equipmentType)) {
        if (normModel && p.modelNumber && norm(p.modelNumber) === normModel) return true;
      }
      return false;
    });

    if (duplicates.length > 0 && !data.forceCreate) {
      const duplicateProducts = duplicates.map(toDuplicateSummary);
      return res.status(409).json({
        success: false,
        isDuplicate: true,
        message: "A matching product already exists in this category. Please open the existing product instead of creating a duplicate.",
        duplicateProduct: duplicateProducts[0],
        duplicateProducts
      });
    }

    // 1. Process and normalize canonical images array
    let inputImages = [];
    if (Array.isArray(data.images)) {
      inputImages = data.images
        .map(img => (typeof img === "string" ? img.trim() : (img?.url || img?.secureUrl || "").trim()))
        .filter(u => u && !u.startsWith("blob:"));
    } else if (data.primaryImage) {
      const p = typeof data.primaryImage === "string" ? data.primaryImage.trim() : "";
      if (p) inputImages = [p];
    }

    const processedImages = [];
    for (let i = 0; i < inputImages.length; i++) {
      const img = inputImages[i];
      if (typeof img === "string" && img.startsWith("data:image/")) {
        try {
          const uploadRes = await mediaService.uploadProductImage(
            img,
            `img_${i}_${Date.now()}.jpg`,
            "image/jpeg",
            "new_product",
            data.title || data.productName || "Product"
          );
          if (uploadRes && uploadRes.url) {
            processedImages.push(uploadRes.url);
          } else {
            return res.status(400).json({ success: false, message: "Image upload failed during product creation." });
          }
        } catch (upErr) {
          return res.status(400).json({
            success: false,
            code: upErr.code || "IMAGE_VALIDATION_FAILED",
            dimensions: upErr.dimensions || null,
            required: upErr.required || { width: 1024, height: 1536 },
            message: upErr.message
          });
        }
      } else if (img) {
        processedImages.push(img);
      }
    }
    data.images = processedImages;

    if (data.primaryImage && typeof data.primaryImage === "string") {
      const pRaw = data.primaryImage.trim();
      if (pRaw && !pRaw.startsWith("blob:") && !pRaw.startsWith("data:")) {
        data.primaryImage = pRaw;
        if (data.images.length > 0 && !data.images.includes(data.primaryImage)) {
          data.images.unshift(data.primaryImage);
        }
      } else {
        data.primaryImage = data.images[0] || "";
      }
    } else {
      data.primaryImage = data.images[0] || "";
    }

    data.galleryImages = data.images.map((u, idx) => ({
      id: `new-img-${idx + 1}`,
      url: u,
      altText: `${data.title || data.productName || "Product"} - Photo ${idx + 1}`,
      isPrimary: u === data.primaryImage,
      status: "active"
    }));

    const clientManagedOnCreate = Array.isArray(data.managedCloudinaryImages) ? data.managedCloudinaryImages : [];
    const currentManagedOnCreate = [];
    data.images.forEach((url, idx) => {
      if (typeof url === "string" && (url.includes("cloudinary.com") || url.includes("res.cloudinary.com"))) {
        const matchingClient = clientManagedOnCreate.find(m => (m?.secureUrl === url || m?.url === url) && m?.publicId);
        const pubId = (matchingClient && matchingClient.publicId) || imageResolver.extractCloudinaryPublicId(url);
        currentManagedOnCreate.push({
          publicId: pubId || `cld_new_${idx + 1}`,
          secureUrl: url,
          order: idx,
          isPrimary: url === data.primaryImage,
          uploadState: "UPLOADED"
        });
      }
    });
    data.managedCloudinaryImages = currentManagedOnCreate;

    const created = store.addProduct({
      ...data,
      reviewStatus: data.reviewStatus || "CORRECT",
      approvedAt: new Date().toISOString(),
      approvedBy: req.admin.email,
      createdBy: req.admin.email,
      updatedBy: req.admin.email
    });

    // Persist to MongoDB Atlas if configured
    if (mongoService.isConfigured()) {
      try {
        const mRes = await mongoService.upsertProduct(created, req.admin.email);
        if (mRes && mRes.success) {
          created.mongoSyncStatus = "SYNCED";
          store.updateProduct(created.id, { mongoSyncStatus: "SYNCED", mongoSyncedAt: new Date().toISOString() });
        }
      } catch (mErr) {
        console.warn("[admin.js] MongoDB Atlas sync on create:", mErr.message);
      }
    }

    auditService.logAction(req.admin.email, "PRODUCT_CREATED", created.id, {
      title: created.title || created.productName,
      basePrice: created.basePrice,
      sku: created.sku
    });

    res.status(201).json({ success: true, product: created });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/products/:id", requireAdmin, async (req, res) => {
  try {
    let existing = store.getProductById(req.params.id, true);
    if (mongoService.isConfigured()) {
      try {
        const mongoProd = await mongoService.getApprovedProduct(req.params.id);
        if (mongoProd) {
          existing = existing ? { ...existing, ...mongoProd } : mongoProd;
        }
      } catch (mErr) {
        console.warn("[admin.js] Mongo fetch on PUT /products/:id:", mErr.message);
      }
    }

    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    // Preserve existing Active/Inactive status unless explicitly changed to a permitted valid status
    const validStatuses = ["ACTIVE", "INACTIVE", "DRAFT", "ARCHIVED"];
    let finalStatus = existing.status || "ACTIVE";
    if (req.body.status && validStatuses.includes(String(req.body.status).toUpperCase().trim())) {
      finalStatus = String(req.body.status).toUpperCase().trim();
    }

    let finalReviewStatus = existing.reviewStatus || "PENDING";
    if (req.body.reviewStatus !== undefined && req.body.reviewStatus !== null) {
      const rawRS = String(req.body.reviewStatus).toUpperCase().trim();
      if (rawRS === "CORRECT" || rawRS === "APPROVED") {
        finalReviewStatus = "CORRECT";
      } else if (rawRS === "NEEDS_EDITING" || rawRS === "NEEDS-EDITING") {
        finalReviewStatus = "NEEDS_EDITING";
      } else if (rawRS === "PENDING" || rawRS === "NOT_YET_REVIEWED" || rawRS === "NOT_REVIEWED") {
        finalReviewStatus = "PENDING";
      }
    }

    const isNowCorrect = finalReviewStatus === "CORRECT";
    const updates = {
      ...req.body,
      status: finalStatus,
      reviewStatus: finalReviewStatus,
      reviewNote: req.body.reviewNote !== undefined ? (req.body.reviewNote ? String(req.body.reviewNote).trim() : null) : (isNowCorrect ? null : existing.reviewNote || null),
      approvedAt: isNowCorrect ? (existing.approvedAt || new Date().toISOString()) : (existing.approvedAt || null),
      approvedBy: isNowCorrect ? (req.admin?.email || "SYSTEM_ADMIN") : (existing.approvedBy || null),
      reviewedAt: new Date().toISOString(),
      reviewedBy: req.admin?.email || "SYSTEM_ADMIN",
      updatedBy: req.admin?.email || "SYSTEM_ADMIN",
      updatedAt: new Date().toISOString()
    };

    // Enforce SKU Uniqueness on update
    if (updates.sku) {
      const cleanSku = updates.sku.trim().toLowerCase();
      const existingClean = (existing.sku || existing.SKU || "").trim().toLowerCase();
      if (cleanSku !== existingClean) {
        let allProducts = [];
        if (mongoService.isConfigured()) {
          try {
            const mongoList = await mongoService.getProductsFromMongo();
            if (Array.isArray(mongoList)) {
              allProducts = mongoList;
            } else {
              allProducts = store.getProducts({ includeInactive: true });
            }
          } catch (e) {
            allProducts = store.getProducts({ includeInactive: true });
          }
        } else {
          allProducts = store.getProducts({ includeInactive: true });
        }
        const deletedIds = mongoService.isConfigured() ? await mongoService.getDeletedProductIds() : new Set();
        allProducts = allProducts.filter(p => !deletedIds.has(String(p.id)));

        const skuConflict = allProducts.find(
          p => p.id !== existing.id && p.slug !== existing.slug && (p.sku || p.SKU || "").toLowerCase() === cleanSku
        );
        if (skuConflict) {
          return res.status(400).json({
            success: false,
            message: `SKU '${updates.sku}' is already assigned to '${skuConflict.title || skuConflict.productName}'. Please provide a unique SKU.`
          });
        }
      }
    }

    // Only process and update gallery images if explicitly included in request body
    const hasImageUpdates = req.body.images !== undefined || req.body.primaryImage !== undefined || req.body.galleryImages !== undefined;
    if (hasImageUpdates) {
      // 1. Process and normalize canonical images array
      let inputImages = [];
      if (Array.isArray(updates.images)) {
        inputImages = updates.images
          .map(img => (typeof img === "string" ? img.trim() : (img?.url || img?.secureUrl || "").trim()))
          .filter(u => u && !u.startsWith("blob:"));
      } else if (updates.primaryImage) {
        const p = typeof updates.primaryImage === "string" ? updates.primaryImage.trim() : "";
        if (p) inputImages = [p];
      } else if (Array.isArray(updates.galleryImages)) {
        inputImages = updates.galleryImages
          .map(img => (typeof img === "string" ? img.trim() : (img?.url || img?.secureUrl || "").trim()))
          .filter(u => u && !u.startsWith("blob:"));
      }

      const processedImages = [];
      for (let i = 0; i < inputImages.length; i++) {
        const img = inputImages[i];
        if (typeof img === "string" && img.startsWith("data:image/")) {
          try {
            const uploadRes = await mediaService.uploadProductImage(
              img,
              `img_${i}_${Date.now()}.jpg`,
              "image/jpeg",
              existing.id,
              existing.title || existing.productName || "Product"
            );
            if (uploadRes && uploadRes.url) {
              processedImages.push(uploadRes.url);
            } else {
              return res.status(400).json({
                success: false,
                message: "Uploaded image failed server storage validation."
              });
            }
          } catch (upErr) {
            return res.status(400).json({
              success: false,
              code: upErr.code || "IMAGE_VALIDATION_FAILED",
              dimensions: upErr.dimensions || null,
              required: upErr.required || { width: 1024, height: 1536 },
              message: upErr.message || "Uploaded image failed validation."
            });
          }
        } else if (img) {
          // Preserve existing stored URLs untouched (including legacy non-2:3 Cloudinary/product images)
          processedImages.push(img);
        }
      }
      updates.images = processedImages;

      // 2. Canonical primary image resolution
      // If primaryImage is provided and is part of updates.images, retain it.
      // Otherwise default primaryImage to the first remaining image (or empty string if none remain).
      // NEVER unshift an obsolete or removed primary image back into updates.images!
      if (updates.images && updates.images.length > 0) {
        const pRaw = (typeof updates.primaryImage === "string" ? updates.primaryImage.trim() : "");
        if (pRaw && updates.images.includes(pRaw)) {
          updates.primaryImage = pRaw;
        } else {
          updates.primaryImage = updates.images[0];
        }
      } else {
        updates.primaryImage = "";
      }

      // 3. Keep galleryImages in exact sync with canonical images
      updates.galleryImages = updates.images.map((u, idx) => ({
        id: `${existing.id}-img-${idx + 1}`,
        url: u,
        altText: `${updates.title || updates.productName || existing.title || "Product"} - Photo ${idx + 1}`,
        isPrimary: u === updates.primaryImage,
        status: "active"
      }));

      // 4. Synchronize managedCloudinaryImages
      const prevManaged = Array.isArray(existing.managedCloudinaryImages) ? existing.managedCloudinaryImages : [];
      const clientManaged = Array.isArray(req.body.managedCloudinaryImages) ? req.body.managedCloudinaryImages : [];
      const currentManaged = [];

      updates.images.forEach((url, idx) => {
        if (typeof url === "string" && (url.includes("cloudinary.com") || url.includes("res.cloudinary.com"))) {
          const matchingClient = clientManaged.find(m => (m?.secureUrl === url || m?.url === url) && m?.publicId);
          const matchingPrev = prevManaged.find(m => (m?.secureUrl === url || m?.url === url) && m?.publicId);
          const pubId = (matchingClient && matchingClient.publicId) ||
                        (matchingPrev && matchingPrev.publicId) ||
                        imageResolver.extractCloudinaryPublicId(url);

          currentManaged.push({
            publicId: pubId || `cld_${existing.id}_${idx + 1}`,
            secureUrl: url,
            order: idx,
            isPrimary: url === updates.primaryImage,
            uploadState: "UPLOADED"
          });
        }
      });
      updates.managedCloudinaryImages = currentManaged;

      // 5. Exclusively owned removed Cloudinary asset cleanup
      const prevCandidates = new Set();
      const collectFromPrev = (item) => {
        if (!item) return;
        const u = typeof item === "string" ? item : (item.url || item.secureUrl || "");
        const pid = (typeof item === "object" && item.publicId) ? item.publicId : imageResolver.extractCloudinaryPublicId(u);
        if (pid) prevCandidates.add(pid);
      };
      if (existing.primaryImage) collectFromPrev(existing.primaryImage);
      if (Array.isArray(existing.images)) existing.images.forEach(collectFromPrev);
      if (Array.isArray(existing.galleryImages)) existing.galleryImages.forEach(collectFromPrev);
      if (Array.isArray(existing.managedCloudinaryImages)) existing.managedCloudinaryImages.forEach(collectFromPrev);

      const remainingPublicIds = new Set();
      const collectFromRemaining = (item) => {
        if (!item) return;
        const u = typeof item === "string" ? item : (item.url || item.secureUrl || "");
        const pid = (typeof item === "object" && item.publicId) ? item.publicId : imageResolver.extractCloudinaryPublicId(u);
        if (pid) remainingPublicIds.add(pid);
      };
      if (updates.primaryImage) collectFromRemaining(updates.primaryImage);
      if (Array.isArray(updates.images)) updates.images.forEach(collectFromRemaining);
      if (Array.isArray(updates.galleryImages)) updates.galleryImages.forEach(collectFromRemaining);
      if (Array.isArray(updates.managedCloudinaryImages)) updates.managedCloudinaryImages.forEach(collectFromRemaining);

      const removedPublicIds = Array.from(prevCandidates).filter(pid => !remainingPublicIds.has(pid));

      if (removedPublicIds.length > 0) {
        // Check shared references and destroy exclusively owned assets in parallel
        try {
          const allProds = store.getProducts({ includeInactive: true });
          const allOrders = store.getOrders();
          await Promise.allSettled(
            removedPublicIds.map(async (pubId) => {
              const isShared = allProds.some(other => {
                if (other.id === existing.id) return false;
                const otherManaged = Array.isArray(other.managedCloudinaryImages) ? other.managedCloudinaryImages : [];
                if (otherManaged.some(m => m.publicId === pubId)) return true;
                const oUrls = [other.primaryImage, ...(other.images || [])];
                return oUrls.some(u => typeof u === "string" && (u.includes(pubId) || imageResolver.extractCloudinaryPublicId(u) === pubId));
              });
              if (isShared) {
                return;
              }

              const inOrders = allOrders.some(o =>
                Array.isArray(o.items) && o.items.some(it => (it.image && it.image.includes(pubId)) || it.publicId === pubId)
              );
              if (inOrders) {
                return;
              }

              if (cloudinaryService && cloudinaryService.isConfigured()) {
                try {
                  const cloudinary = require("cloudinary").v2;
                  await cloudinary.uploader.destroy(pubId, { invalidate: true });
                } catch (cDelErr) {
                  console.warn(`[admin.js] Cloudinary destruction error for ${pubId}:`, cDelErr.message);
                }
              }
            })
          );
        } catch (cleanupErr) {
          console.warn("[admin.js] Removed asset cleanup error:", cleanupErr.message);
        }
      }
    } else {
      // Preserve existing canonical image state regardless of reviewStatus
      const existingImages = Array.isArray(existing.images) && existing.images.length > 0
        ? existing.images.map(img => (typeof img === "string" ? img : (img?.url || img?.secureUrl || "")).trim()).filter(Boolean)
        : (existing.primaryImage ? [existing.primaryImage] : []);
      updates.images = existingImages;
      updates.primaryImage = existing.primaryImage || (existingImages[0] || "");
      updates.galleryImages = existing.galleryImages || [];
      updates.managedCloudinaryImages = existing.managedCloudinaryImages || [];
    }

    const updated = store.updateProduct(existing.id, updates);
    if (!updated) {
      return res.status(500).json({ success: false, message: "Failed to persist product update in store." });
    }

    // Persist to MongoDB Atlas if configured
    let mongoResult = null;
    if (mongoService.isConfigured()) {
      try {
        const mRes = await mongoService.upsertProduct(updated, req.admin?.email || "admin@drmedex.com");
        if (mRes && mRes.success) {
          updated.mongoSyncStatus = "SYNCED";
          store.updateProduct(existing.id, { mongoSyncStatus: "SYNCED", mongoSyncedAt: new Date().toISOString() });
        }
        mongoResult = mRes;
      } catch (mErr) {
        console.warn("[admin.js] MongoDB Atlas sync on update:", mErr.message);
        mongoResult = { status: "SYNC_FAILED", error: mongoService.sanitizeMongoError(mErr) };
      }
    }

    // Synchronize fallback files asynchronously without blocking HTTP response
    if (!process.env.VERCEL) {
      setImmediate(async () => {
        try {
          const syncFiles = [
            path.resolve(__dirname, "../../client/src/data/fallbackProducts.json"),
            path.resolve(__dirname, "../../client/server/data/db.json")
          ];
          await Promise.all(
            syncFiles.map(async (fp) => {
              try {
                if (!fs.existsSync(fp)) return;
                const raw = await fs.promises.readFile(fp, "utf8");
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                  const idx = parsed.findIndex(p => p.id === updated.id);
                  if (idx !== -1) {
                    parsed[idx] = { ...parsed[idx], ...updated };
                    await fs.promises.writeFile(fp, JSON.stringify(parsed));
                  }
                } else if (parsed && Array.isArray(parsed.products)) {
                  const idx = parsed.products.findIndex(p => p.id === updated.id);
                  if (idx !== -1) {
                    parsed.products[idx] = { ...parsed.products[idx], ...updated };
                    await fs.promises.writeFile(fp, JSON.stringify(parsed));
                  }
                }
              } catch {}
            })
          );
        } catch {}
      });
    }

    // Detect specific changes for granular audit logging
    const changes = {};
    if (existing.basePrice !== updated.basePrice) {
      changes.price = { from: existing.basePrice, to: updated.basePrice };
      auditService.logAction(req.admin?.email || "SYSTEM_ADMIN", "PRICE_CHANGED", updated.id, changes.price);
    }
    if (existing.status !== updated.status) {
      changes.status = { from: existing.status, to: updated.status };
      auditService.logAction(req.admin?.email || "SYSTEM_ADMIN", "STATUS_CHANGED", updated.id, changes.status);
    }

    auditService.logAction(req.admin?.email || "SYSTEM_ADMIN", "PRODUCT_UPDATED", updated.id, {
      title: updated.title || updated.productName,
      changes
    });

    res.json({ success: true, product: updated, mongo: mongoResult });
  } catch (err) {
    console.error("Update product error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products/:id/sync-price", requireAdmin, (req, res) => {
  const existing = store.getProductById(req.params.id, true);
  if (!existing) {
    return res.status(404).json({ success: false, message: "Product not found" });
  }

  const auditPath = path.join(__dirname, "../data/reference_catalogue_audit.json");
  let auditItems = [];
  if (fs.existsSync(auditPath)) {
    auditItems = JSON.parse(fs.readFileSync(auditPath, "utf-8"));
  }

  const pslug = existing.slug;
  const ptitle = (existing.title || "").toLowerCase();
  const matched = auditItems.find(a => a.slug === pslug || (a.modelRibbon && ptitle.includes(a.modelRibbon.toLowerCase())));

  if (!matched || matched.status === "NO_PRICE" || !matched.regularPriceINR) {
    return res.json({
      success: false,
      message: "No public reference price available for this product on source catalogue.",
      product: existing
    });
  }

  const refPricing = {
    referenceSource: "SKRILIX Global Public Catalogue",
    referenceProductName: matched.referenceProductName,
    referenceModel: matched.modelRibbon,
    category: matched.category,
    referenceURL: matched.referenceURL,
    referenceRegularINR: matched.regularPriceINR,
    referenceSaleINR: matched.salePriceINR,
    referenceRegularUSD: matched.regularPriceUSD,
    referenceSaleUSD: matched.salePriceUSD,
    hasDiscount: matched.hasDiscount,
    discountPercentage: matched.regularPriceINR > matched.salePriceINR ? Math.round(((matched.regularPriceINR - matched.salePriceINR) / matched.regularPriceINR) * 100) : 0,
    lastSyncedAt: new Date().toISOString(),
    syncStatus: "SYNCED"
  };

  const applyToSelling = req.body.applyToSelling === true;
  const updates = {
    referencePricing: refPricing,
    lastPriceSync: refPricing.lastSyncedAt,
    priceSyncStatus: "SYNCED"
  };

  if (applyToSelling) {
    updates.basePrice = matched.salePriceINR || matched.regularPriceINR;
    updates.regularPrice = matched.regularPriceINR;
    updates.salePrice = matched.salePriceINR || matched.regularPriceINR;
    updates.discountPercentage = refPricing.discountPercentage;
  }

  const updated = store.updateProduct(existing.id, updates);
  auditService.logAction(req.admin.email, "PRICE_SYNCED", updated.id, {
    referenceRegularINR: matched.regularPriceINR,
    referenceSaleINR: matched.salePriceINR,
    appliedToSelling: applyToSelling
  });

  res.json({ success: true, product: updated, referencePricing: refPricing });
});

router.delete("/products/:id", requireAdmin, async (req, res) => {
  try {
    const productId = req.params.id;
    if (!productId || typeof productId !== "string") {
      return res.status(400).json({ success: false, message: "Valid product ID is required." });
    }

    // 1. Fetch exact product from MongoDB Atlas (authoritative) or store
    let existing = null;
    if (mongoService.isConfigured()) {
      try {
        existing = await mongoService.getApprovedProduct(productId);
      } catch (mErr) {
        console.warn("[admin.js] Mongo lookup error on delete:", mErr.message);
      }
    }
    if (!existing) {
      existing = store.getProductById(productId, true) || store.getProductBySlug(productId, true);
    }

    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const canonicalId = existing.id || productId;
    const productTitle = existing.title || existing.productName || "Product";
    const productSku = existing.sku || existing.SKU || "N/A";

    // 2. Order safety check: if customer orders reference this product, BLOCK permanent deletion
    const orders = store.getOrders();
    const referencingOrders = orders.filter(o =>
      Array.isArray(o.items) && o.items.some(it => it && (
        String(it.productId) === String(canonicalId) ||
        String(it.productId) === String(existing.id) ||
        String(it.productId) === String(existing.slug)
      ))
    );

    if (referencingOrders.length > 0) {
      const orderCount = referencingOrders.length;
      const sampleOrders = referencingOrders.slice(0, 3).map(o => o.orderNumber || o.id);
      return res.status(409).json({
        success: false,
        conflict: "PROTECTED_ORDER_REFERENCE",
        error: "PRODUCT_HAS_ORDER_REFERENCES",
        blocked: true,
        canArchive: true,
        orderCount,
        message: `Permanent deletion blocked: Product "${productTitle}" (SKU: ${productSku}) is referenced in ${orderCount} customer order(s) (e.g. Order #${sampleOrders.join(", ")}). Preserving order integrity, invoice history, and payment compliance. You can safely archive/deactivate this product instead to remove it from the active catalogue.`,
        productId: canonicalId,
        product: existing
      });
    }

    // 3. No order references: Authoritative permanent deletion via unified deletion service
    const delResult = await deletionService.deleteProductPermanently(canonicalId, req.admin.email);

    res.json({
      success: true,
      deleted: true,
      retired: false,
      productId: canonicalId,
      message: delResult.message,
      product: existing,
      cloudinary: delResult.media,
      mongo: delResult.mongo
    });
  } catch (err) {
    console.error("Delete product error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Dedicated Delete Individual Image Route
 * Deletes exclusively owned image from Cloudinary & removes reference from MongoDB/store
 */
router.delete("/products/:id/images", requireAdmin, async (req, res) => {
  try {
    const { imageUrl, publicId } = req.body || {};
    const targetUrl = imageUrl || req.query.imageUrl || "";
    const targetPid = publicId || req.query.publicId || "";
    if (!targetUrl && !targetPid) {
      return res.status(400).json({ success: false, message: "Image publicId or imageUrl is required." });
    }

    const result = await deletionService.deleteSingleProductImage(
      req.params.id,
      { imageUrl: targetUrl, publicId: targetPid },
      req.admin.email
    );
    res.json(result);
  } catch (err) {
    console.error("[admin.js] DELETE /products/:id/images error:", err.message);
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * Dedicated Safe Archive Route for Order-Referenced Products
 */
router.post("/products/:id/archive", requireAdmin, async (req, res) => {
  try {
    let existing = null;
    if (mongoService.isConfigured()) {
      try {
        existing = await mongoService.getApprovedProduct(req.params.id);
      } catch (e) {}
    }
    if (!existing) {
      existing = store.getProductById(req.params.id, true);
    }
    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const retiredUpdates = {
      status: "ARCHIVED",
      isRetired: true,
      inCatalogue: false,
      archivedAt: new Date().toISOString(),
      archivedBy: req.admin.email,
      updatedAt: new Date().toISOString()
    };

    let mongoResult = null;
    if (mongoService.isConfigured()) {
      try {
        const candidate = { ...existing, ...retiredUpdates };
        mongoResult = await mongoService.upsertApprovedProduct(candidate, req.admin.email);
      } catch (mErr) {
        console.warn("[admin.js] MongoDB archive error:", mErr.message);
        mongoResult = { status: "SYNC_FAILED", error: mongoService.sanitizeMongoError(mErr) };
      }
    }

    const retiredProduct = store.updateProduct(existing.id, retiredUpdates);

    auditService.logAction(req.admin.email, "PRODUCT_CATALOGUE_RETIRED", existing.id, {
      title: existing.title || existing.productName,
      sku: existing.sku || existing.SKU,
      reason: "Administrator explicitly retired product from active catalogue to preserve customer order history",
      mongo: mongoResult
    });

    res.json({
      success: true,
      retired: true,
      archived: true,
      deleted: false,
      message: `Product "${existing.title || existing.productName}" safely retired from active catalogue. Customer order history preserved.`,
      product: retiredProduct,
      mongo: mongoResult
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products/:id/duplicate", requireAdmin, async (req, res) => {
  let existing = store.getProductById(req.params.id, true);
  if (mongoService.isConfigured()) {
    try {
      const mProd = await mongoService.getApprovedProduct(req.params.id);
      if (mProd) existing = existing ? { ...existing, ...mProd } : mProd;
    } catch (e) {}
  }
  if (!existing) {
    return res.status(404).json({ success: false, message: "Product not found" });
  }

  const copySlug = `${existing.slug}-copy-${Math.random().toString(36).substring(2, 6)}`;
  const copyTitle = `${existing.title || existing.productName} (Copy)`;
  const copySku = `${existing.sku || existing.SKU || "DRM"}-CPY`;
  const existingStock = existing.stock !== undefined ? Number(existing.stock) : (existing.stockQuantity !== undefined ? Number(existing.stockQuantity) : 0);

  const duplicatedData = {
    ...existing,
    id: undefined, // auto-generated
    title: copyTitle,
    productName: copyTitle,
    slug: copySlug,
    sku: copySku,
    stock: existingStock,
    stockQuantity: existingStock,
    status: "DRAFT",
    featured: false,
    isFeatured: false,
    bestseller: false,
    isBestSeller: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: req.admin.email,
    updatedBy: req.admin.email
  };

  const created = store.addProduct(duplicatedData);
  if (mongoService.isConfigured()) {
    try {
      await mongoService.upsertProduct(created, req.admin.email);
    } catch (mErr) {}
  }
  auditService.logAction(req.admin.email, "PRODUCT_DUPLICATED", created.id, { originalId: existing.id, copyTitle });
  res.status(201).json({ success: true, product: created });
});

router.post("/products/bulk", requireAdmin, async (req, res) => {
  const { ids, action, value } = req.body;
  if (!Array.isArray(ids) || ids.length === 0 || !action) {
    return res.status(400).json({ success: false, message: "ids array and action are required" });
  }

  let affected = 0;
  const nowIso = new Date().toISOString();
  const actor = req.admin.email;

  for (const id of ids) {
    const p = store.getProductById(id, true) || (mongoService.isConfigured() ? await mongoService.getApprovedProduct(id) : null);
    if (!p) continue;
    const pid = p.id || id;

    if (action === "publish" || action === "activate") {
      const updates = { status: "ACTIVE", isRetired: false, inCatalogue: true, archivedAt: null, archivedBy: null, updatedBy: actor, updatedAt: nowIso };
      store.updateProduct(pid, updates);
      if (mongoService.isConfigured()) await mongoService.updateProductStatusOnly(pid, updates, p).catch(() => {});
      affected++;
    } else if (action === "unpublish" || action === "deactivate") {
      const nextStatus = action === "deactivate" ? "INACTIVE" : "DRAFT";
      const updates = { status: nextStatus, isRetired: false, inCatalogue: true, archivedAt: null, archivedBy: null, updatedBy: actor, updatedAt: nowIso };
      store.updateProduct(pid, updates);
      if (mongoService.isConfigured()) await mongoService.updateProductStatusOnly(pid, updates, p).catch(() => {});
      affected++;
    } else if (action === "archive") {
      const updates = { status: "ARCHIVED", isRetired: true, inCatalogue: false, archivedAt: nowIso, archivedBy: actor, updatedBy: actor, updatedAt: nowIso };
      store.updateProduct(pid, updates);
      if (mongoService.isConfigured()) await mongoService.updateProductStatusOnly(pid, updates, p).catch(() => {});
      affected++;
    } else if (action === "delete") {
      store.deleteProduct(pid);
      if (mongoService.isConfigured()) await mongoService.removeApprovedProduct(pid, actor).catch(() => {});
      affected++;
    } else if (action === "set_category" && value) {
      store.updateProduct(pid, { category: value, updatedBy: actor, updatedAt: nowIso });
      affected++;
    }
  }

  auditService.logAction(actor, "BULK_ACTION", null, { action, affectedCount: affected, ids });
  res.json({ success: true, action, affectedCount: affected });
});

// ==========================================
// 4. AI & IDENTITY GENERATOR ENDPOINTS
// ==========================================

router.post("/products/suggest-identity", requireAdmin, (req, res) => {
  try {
    const { category, subcategory, equipmentType, currentProduct = {} } = req.body;
    const suggestions = aiGeneratorService.generateIdentitySuggestions({
      category,
      subcategory,
      equipmentType,
      currentProduct
    });

    res.json({ success: true, suggestions });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products/ai-generate", requireAdmin, (req, res) => {
  try {
    const productContext = req.body;
    const generated = aiGeneratorService.generateProductContent(productContext);

    auditService.logAction(req.admin.email, "AI_DESCRIPTION_GENERATED", productContext.id || null, {
      productName: productContext.productName || productContext.title,
      modelNumber: productContext.modelNumber
    });

    res.json({
      success: true,
      generated: {
        shortDescription: generated.data.shortDescription,
        fullDescription: generated.data.fullDescription,
        features: generated.data.keyFeatures,
        keyFeatures: generated.data.keyFeatures,
        benefits: generated.data.benefits,
        applications: generated.data.applications,
        metaTitle: generated.data.seo.metaTitle,
        metaDescription: generated.data.seo.metaDescription
      },
      data: generated.data,
      metadata: generated.metadata
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/products/ai-identify", requireAdmin, async (req, res) => {
  try {
    const rawPhotos = (req.body && req.body.photos) || 
                      (req.body && req.body.images) || 
                      (req.body && req.body.photo ? [req.body.photo] : null) || 
                      (req.body && req.body.image ? [req.body.image] : null);

    if (!rawPhotos || !Array.isArray(rawPhotos) || rawPhotos.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one photograph is required for AI product identification."
      });
    }

    if (rawPhotos.length > geminiVisionService.MAX_PHOTOS) {
      return res.status(400).json({
        success: false,
        message: `Maximum ${geminiVisionService.MAX_PHOTOS} photographs allowed per identification request.`
      });
    }

    // Format incoming photos (supports array of base64 strings or objects with { data, mimeType, filename })
    const photos = rawPhotos.map((item, idx) => {
      if (typeof item === "string") {
        let mimeType = "image/jpeg";
        const match = item.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
        if (match) {
          mimeType = match[1];
        }
        return {
          data: item,
          mimeType,
          filename: `photo_${idx + 1}.jpg`
        };
      }
      return {
        data: item.data || item.base64 || item.url || item.file,
        mimeType: item.mimeType || item.contentType || "image/jpeg",
        filename: item.filename || item.name || `photo_${idx + 1}.jpg`
      };
    });

    const namingStyle = req.body.namingStyle || "clinical";
    const preliminaryBrand = req.body.preliminaryBrand || req.body.brand || "DR.MEDEX";
    const targetField = req.body.targetField || null;
    const context = req.body.context || {};
    const result = await geminiVisionService.identifyProductFromPhotos(photos, {
      namingStyle,
      preliminaryBrand,
      targetField,
      context
    });

    auditService.logAction(req.admin.email, "AI_PRODUCT_IDENTIFIED", null, {
      photosCount: photos.length,
      modelUsed: result.modelUsed,
      equipmentType: result.data.equipmentType,
      confidence: result.data.confidence
    });

    res.json({
      success: true,
      data: result.data,
      metadata: {
        engine: "AI Product Identification",
        photosAnalyzed: result.photosAnalyzed,
        identifiedAt: new Date().toISOString()
      }
    });
  } catch (err) {
    console.error("[Admin API] AI Product Identification Error:", err.message);
    const msg = err.message || "Failed to identify medical equipment.";
    let statusCode = 500;
    if (msg.includes("GEMINI_API_KEY") || msg.includes("API key") || msg.includes("not configured")) {
      statusCode = 503;
    } else if (msg.includes("rate limit") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota")) {
      statusCode = 429;
    } else if (msg.includes("high demand") || msg.includes("503") || msg.includes("temporarily unavailable")) {
      statusCode = 503;
    } else if (msg.includes("timed out") || msg.includes("timeout")) {
      statusCode = 504;
    } else if (msg.includes("Maximum") || msg.includes("Unsupported") || msg.includes("No photographs") || msg.includes("Invalid")) {
      statusCode = 400;
    }

    res.status(statusCode).json({
      success: false,
      message: msg
    });
  }
});

// ==========================================
// 5. MEDIA MANAGEMENT ENDPOINTS
// ==========================================

router.post("/media/upload", requireAdmin, async (req, res) => {
  try {
    const rawImage = req.body.imageBase64 || req.body.data || req.body.dataUrl || req.body.file || req.body.image;
    const { filename = "image.jpg", mimeType, contentType, productId = "general", altText = "" } = req.body;
    const finalMime = mimeType || contentType || "image/jpeg";

    if (!rawImage) {
      return res.status(400).json({ success: false, message: "Image base64 payload is required" });
    }

    const uploaded = await mediaService.uploadProductImage(rawImage, filename, finalMime, productId, altText);

    auditService.logAction(req.admin.email, "IMAGE_UPLOADED", productId, {
      url: uploaded.url,
      filename
    });

    res.status(201).json({
      success: true,
      image: uploaded,
      asset: uploaded,
      url: uploaded.url
    });
  } catch (err) {
    res.status(400).json({
      success: false,
      code: err.code || "UPLOAD_FAILED",
      dimensions: err.dimensions || null,
      required: err.required || { width: 1024, height: 1536 },
      message: err.message
    });
  }
});

router.post("/media/upload-batch", requireAdmin, async (req, res) => {
  try {
    const { items = [], images = [], productId = "general" } = req.body;
    const filesToUpload = items.length > 0 ? items : images;

    if (!Array.isArray(filesToUpload) || filesToUpload.length === 0) {
      return res.status(400).json({ success: false, message: "No images provided for batch upload" });
    }

    const uploadedResults = [];
    const errors = [];

    for (let i = 0; i < filesToUpload.length; i++) {
      const item = filesToUpload[i];
      const rawImage = item.imageBase64 || item.data || item.dataUrl || item.file || item.image;
      const filename = item.filename || `image_${i + 1}.jpg`;
      const mimeType = item.mimeType || item.contentType || "image/jpeg";
      const altText = item.altText || filename;

      if (!rawImage) {
        errors.push({ filename, error: "Missing image data", code: "MISSING_IMAGE_DATA" });
        continue;
      }

      try {
        const uploaded = await mediaService.uploadProductImage(rawImage, filename, mimeType, productId, altText);
        uploadedResults.push(uploaded);
      } catch (uploadErr) {
        errors.push({
          filename,
          error: uploadErr.message,
          code: uploadErr.code || "UPLOAD_FAILED",
          dimensions: uploadErr.dimensions || null,
          required: uploadErr.required || { width: 1024, height: 1536 }
        });
      }
    }

    if (uploadedResults.length === 0 && errors.length > 0) {
      return res.status(400).json({
        success: false,
        uploadedCount: 0,
        images: [],
        urls: [],
        code: errors[0].code || "UPLOAD_FAILED",
        message: errors[0].error || "All uploaded images failed validation.",
        errors
      });
    }

    auditService.logAction(req.admin.email, "BATCH_IMAGES_UPLOADED", productId, {
      uploadedCount: uploadedResults.length,
      failedCount: errors.length
    });

    res.status(201).json({
      success: true,
      uploadedCount: uploadedResults.length,
      images: uploadedResults,
      urls: uploadedResults.map(u => u.url),
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete("/media", requireAdmin, async (req, res) => {
  try {
    const { url, productId } = req.body;
    if (!url) {
      return res.status(400).json({ success: false, message: "Image url is required" });
    }

    await mediaService.deleteProductImage(url);

    // If productId provided, clean up product record gallery
    if (productId) {
      const p = store.getProductById(productId, true);
      if (p) {
        let updatedGallery = (p.galleryImages || []).filter(img => (typeof img === "string" ? img : img.url) !== url);
        let updatedImages = (p.images || []).filter(u => u !== url);
        let newPrimary = p.primaryImage === url ? (updatedImages[0] || null) : p.primaryImage;

        store.updateProduct(productId, {
          galleryImages: updatedGallery,
          images: updatedImages,
          primaryImage: newPrimary,
          updatedBy: req.admin.email
        });
      }
    }

    auditService.logAction(req.admin.email, "IMAGE_DELETED", productId || null, { url });
    res.json({ success: true, message: "Image removed successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ==========================================
// 6. AUDIT LOGS ENDPOINT
// ==========================================

router.get("/audit-logs", requireAdmin, (req, res) => {
  const logs = auditService.getLogs(req.query);
  res.json({ success: true, count: logs.length, logs });
});

// ==========================================
// 7. CATEGORY MANAGEMENT ENDPOINTS
// ==========================================

router.get("/categories", requireAdmin, async (req, res) => {
  await store.syncTaxonomyFromMongo();
  const allCats = store.getAllCategories();
  const allProds = store.getProducts({ includeInactive: true });
  const categoryStats = allCats.map(cat => {
    const prods = allProds.filter(p => p.category === cat.id || p.category === cat.slug);
    const published = prods.filter(p => (p.status || "ACTIVE") === "ACTIVE");
    return {
      ...cat,
      totalProducts: prods.length,
      publishedProducts: published.length
    };
  });
  res.json({ success: true, categories: categoryStats });
});

router.put("/categories/:id", requireAdmin, (req, res) => {
  const cat = store.getAllCategories().find(c => c.id === req.params.id || c.slug === req.params.id);
  if (!cat) {
    return res.status(404).json({ success: false, message: "Category not found" });
  }
  const updates = req.body;
  const updated = store.updateCategory(cat.id, updates);
  auditService.logAction(req.admin.email, "CATEGORY_UPDATED", cat.id, updates);
  res.json({ success: true, category: updated });
});

router.put("/categories/:id/status", requireAdmin, (req, res) => {
  const cat = store.getAllCategories().find(c => c.id === req.params.id || c.slug === req.params.id);
  if (!cat) {
    return res.status(404).json({ success: false, message: "Category not found" });
  }
  const { status, active } = req.body;
  const newStatus = status || (active ? "ACTIVE" : "INACTIVE");
  const newActive = active !== undefined ? active : newStatus === "ACTIVE";

  const updated = store.updateCategory(cat.id, { status: newStatus, active: newActive });
  auditService.logAction(req.admin.email, "CATEGORY_STATUS_CHANGED", cat.id, {
    categoryName: cat.name,
    status: newStatus,
    active: newActive
  });
  res.json({ success: true, category: updated });
});

// ==========================================
// 8. CUSTOMER REVIEWS & CLINICAL FEEDBACK MODERATION
// ==========================================

router.get("/reviews", requireAdmin, async (req, res) => {
  try {
    const { status, productId, page, limit } = req.query;
    const result = await firestoreService.getAdminReviews({
      status: status || "ALL",
      productId: productId || null,
      page: parseInt(page, 10) || 1,
      limit: parseInt(limit, 10) || 50
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/reviews/:id/status", requireAdmin, async (req, res) => {
  try {
    const { status, verifiedPurchase, adminNote } = req.body;
    const updated = await firestoreService.updateReviewStatus(req.params.id, {
      status,
      verifiedPurchase,
      adminNote
    });

    if (!updated) {
      return res.status(404).json({ success: false, message: "Review not found" });
    }

    auditService.logAction(req.admin.email, "REVIEW_STATUS_UPDATED", req.params.id, {
      status,
      verifiedPurchase,
      adminNote
    });

    res.json({ success: true, review: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.delete("/reviews/:id", requireAdmin, async (req, res) => {
  try {
    const deleted = await firestoreService.deleteReview(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Review not found" });
    }

    auditService.logAction(req.admin.email, "REVIEW_DELETED", req.params.id, {});
    res.json({ success: true, message: "Review permanently deleted." });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ==========================================
// 9. CUSTOMER ACCOUNTS & DIRECTORY (SUPABASE AUTH)
// ==========================================

function sanitizeAdminCustomerRecord(c) {
  if (!c) return null;
  const { passwordHash, passwordSalt, password, token, resetToken, sessionToken, ...safe } = c;
  return safe;
}

router.get("/customers", requireAdmin, async (req, res) => {
  try {
    const { search = "", status = "all", sortBy = "recent", page = 1, limit = 20 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const supaRes = await supabaseService.getCustomers({ search, page: 1, limit: 100 });

    const ordersRes = await orderService.getAllOrdersAdmin({ page: 1, limit: 1000, includeArchived: false });
    const allOrders = Array.isArray(ordersRes?.orders) ? ordersRes.orders : [];

    // Deduplicate customers by lowercase email across Supabase Auth, MongoDB customer_profiles, and order buyers
    const customerMap = new Map();
    const upsertCustomer = (raw) => {
      const clean = sanitizeAdminCustomerRecord(raw);
      if (!clean) return;
      const emailKey = String(clean.email || "").trim().toLowerCase();
      if (!emailKey) return;
      const prev = customerMap.get(emailKey) || {};
      customerMap.set(emailKey, {
        ...prev,
        ...clean,
        id: clean.id || prev.id || emailKey,
        email: emailKey,
        fullName: clean.fullName && clean.fullName !== emailKey.split("@")[0] ? clean.fullName : (prev.fullName || clean.fullName || emailKey.split("@")[0]),
        phone: clean.phone || prev.phone || "",
        institution: clean.institution || prev.institution || "Independent Healthcare Provider",
        createdAt: prev.createdAt || clean.createdAt || new Date().toISOString(),
        lastSignInAt: clean.lastSignInAt || prev.lastSignInAt || null,
        emailConfirmed: Boolean(clean.emailConfirmed || prev.emailConfirmed),
        ordersCount: 0,
        totalSpentINR: 0,
        lastOrderAt: null
      });
    };

    (supaRes?.customers || []).forEach(upsertCustomer);

    try {
      const client = await mongoService.getClient();
      if (client) {
        const db = client.db(process.env.MONGODB_DB || "drmedex");
        const mongoProfiles = await db
          .collection("customer_profiles")
          .find({}, { projection: { passwordHash: 0, passwordSalt: 0, sessionToken: 0 } })
          .limit(500)
          .toArray();
        mongoProfiles.forEach((p) =>
          upsertCustomer({
            id: p.customerId || String(p._id),
            email: p.email,
            fullName: p.fullName || [p.firstName, p.lastName].filter(Boolean).join(" ").trim(),
            phone: p.phone || "",
            institution: p.institution || p.company || "",
            createdAt: p.createdAt,
            lastSignInAt: p.lastSignInAt || null,
            emailConfirmed: p.emailConfirmed !== false
          })
        );
      }
    } catch {}

    // Enrich with real database order counts and totals
    for (const o of allOrders) {
      const emailKey = String(o.customer?.email || "").trim().toLowerCase();
      if (!emailKey) continue;
      if (!customerMap.has(emailKey)) {
        upsertCustomer({
          id: o.customerId || emailKey,
          email: emailKey,
          fullName: o.customer?.fullName || emailKey.split("@")[0],
          phone: o.customer?.phone || "",
          institution: o.customer?.institution || "",
          createdAt: o.createdAt,
          emailConfirmed: true
        });
      }
      const rec = customerMap.get(emailKey);
      rec.ordersCount += 1;
      rec.totalSpentINR = Number((rec.totalSpentINR + Number(o.pricing?.baseSubtotalINR || o.pricing?.grandTotal || 0)).toFixed(2));
      if (!rec.lastOrderAt || String(o.createdAt) > String(rec.lastOrderAt)) {
        rec.lastOrderAt = o.createdAt;
      }
    }

    let list = Array.from(customerMap.values());
    const q = String(search || "").trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q) ||
          (c.institution || "").toLowerCase().includes(q)
      );
    }
    if (status === "verified") list = list.filter((c) => c.emailConfirmed);
    else if (status === "pending") list = list.filter((c) => !c.emailConfirmed);
    else if (status === "with_orders") list = list.filter((c) => c.ordersCount > 0);

    if (sortBy === "name") list.sort((a, b) => a.fullName.localeCompare(b.fullName));
    else if (sortBy === "orders") list.sort((a, b) => b.ordersCount - a.ordersCount);
    else list.sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""));

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limitNum));
    const startIdx = (pageNum - 1) * limitNum;
    const paginated = list.slice(startIdx, startIdx + limitNum);

    res.json({
      success: true,
      customers: paginated,
      total,
      totalCount: total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      isLive: Boolean(supaRes?.isLive)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/customers/:id", requireAdmin, async (req, res) => {
  try {
    const rawParam = decodeURIComponent(String(req.params.id || "")).trim();
    let customer = await supabaseService.getCustomerById(rawParam);
    if (!customer && rawParam.includes("@")) {
      const all = await supabaseService.getCustomers({ search: rawParam, page: 1, limit: 50 });
      customer = (all?.customers || []).find((c) => c.email.toLowerCase() === rawParam.toLowerCase()) || null;
    }

    const ordersRes = await orderService.getAllOrdersAdmin({ search: customer?.email || rawParam, page: 1, limit: 100 });
    const matchedOrders = (ordersRes?.orders || []).filter(
      (o) =>
        o.customerId === rawParam ||
        (customer?.email && String(o.customer?.email || "").toLowerCase() === customer.email.toLowerCase()) ||
        (rawParam.includes("@") && String(o.customer?.email || "").toLowerCase() === rawParam.toLowerCase())
    );

    if (!customer && matchedOrders.length === 0) {
      return res.status(404).json({ success: false, message: "Customer not found" });
    }

    const baseCustomer = sanitizeAdminCustomerRecord(
      customer || {
        id: rawParam,
        email: matchedOrders[0]?.customer?.email || rawParam,
        fullName: matchedOrders[0]?.customer?.fullName || "Customer",
        phone: matchedOrders[0]?.customer?.phone || "",
        institution: matchedOrders[0]?.customer?.institution || "Independent Healthcare Provider",
        createdAt: matchedOrders[0]?.createdAt || null,
        emailConfirmed: true
      }
    );

    res.json({
      success: true,
      customer: {
        ...baseCustomer,
        ordersCount: matchedOrders.length,
        totalSpentINR: Number(
          matchedOrders.reduce((acc, o) => acc + Number(o.pricing?.baseSubtotalINR || o.pricing?.grandTotal || 0), 0).toFixed(2)
        )
      },
      orders: matchedOrders
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ==========================================
// 10. CUSTOMER LOGIN ACTIVITY AUDIT (30-DAY RETENTION)
// ==========================================

router.get("/customer-activity", requireAdmin, async (req, res) => {
  try {
    const { search, page, limit, sortBy, sortOrder } = req.query;
    const result = await supabaseService.getCustomerLoginActivity({
      search,
      page: parseInt(page, 10) || 1,
      limit: parseInt(limit, 10) || 20,
      sortBy: sortBy || "date",
      sortOrder: sortOrder || "desc"
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/customer-activity/cleanup", requireAdmin, async (req, res) => {
  try {
    const { days = 30 } = req.body;
    const result = supabaseService.cleanupExpiredActivity(parseInt(days, 10) || 30);
    auditService.logAction(req.admin.email, "CUSTOMER_ACTIVITY_CLEANED", null, result);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ==========================================
// 11. STORAGE MANAGEMENT & LIVE INVENTORY
// ==========================================

router.get("/storage/summary", requireAdmin, async (req, res) => {
  try {
    const summary = await deletionService.getStorageSummary();
    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/storage/inventory", requireAdmin, async (req, res) => {
  try {
    const inventory = await deletionService.getStorageInventory();
    res.json(inventory);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/storage/orphaned-assets", requireAdmin, async (req, res) => {
  try {
    const report = await deletionService.scanOrphanedCloudinaryAssets();
    res.json(report);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/storage/delete-orphans", requireAdmin, async (req, res) => {
  try {
    const { publicIds, confirmed } = req.body;
    if (!confirmed) {
      return res.status(400).json({ success: false, message: "Explicit confirmation required to destroy orphaned assets." });
    }
    const result = await deletionService.deleteOrphanedAssets(publicIds, req.admin.email);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/storage/pending-operations", requireAdmin, (req, res) => {
  try {
    const pending = deletionService.getPendingOperations();
    res.json({ success: true, count: pending.length, operations: pending });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/storage/retry-operation/:opId", requireAdmin, async (req, res) => {
  try {
    const result = await deletionService.retryPendingOperation(req.params.opId, req.admin.email);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELIVERY CHARGE SETTINGS
router.get("/shipping-config", requireAdmin, async (req, res) => {
  try {
    const config = await orderService.getDeliveryChargeConfig(true);
    res.json({ success: true, config });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipping-config", requireAdmin, async (req, res) => {
  try {
    const updated = await orderService.updateDeliveryChargeConfig(req.body || {}, req.admin?.email || "Admin");
    if (typeof auditService.logAction === "function") {
      auditService.logAction({
        action: "UPDATE_DELIVERY_CONFIG",
        adminEmail: req.admin?.email || "Admin",
        details: updated
      });
    }
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PRODUCT CONFIGURATION SETTINGS (Persistent MongoDB Atlas - Authenticated Admin Only)
router.get("/product-configuration", requireAdmin, async (req, res) => {
  try {
    const config = await siteSettingsService.getProductConfig(req.query.refresh === "1");
    res.json({ success: true, config });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/product-configuration", requireAdmin, async (req, res) => {
  try {
    const updated = await siteSettingsService.updateProductConfig(req.body || {}, req.admin?.email || "Admin");
    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "UPDATE_PRODUCT_CONFIGURATION", null, updated);
    }
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// MEDICAL EQUIPMENT PRODUCT CONFIGURATION SYSTEM (Categories, Types/Apps, Models, Inventory, Docs, Warranty, Shipping, Media, SEO)
router.put("/catalogue/categories/reorder", requireAdmin, async (req, res) => {
  try {
    const categories = await productConfigService.reorderCategories(req.body?.orderedIds || [], req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "CATEGORIES_REORDERED", null, { count: categories.length });
    res.json({ success: true, categories, hierarchy: store.getCatalogueHierarchy() });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/catalogue/subcategory", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.updateSubcategory(req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "SUBCATEGORY_UPDATED", result.subcategory.id, result.subcategory);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/catalogue/assign-products", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.assignProductsToCategory(req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCTS_REASSIGNED_CATEGORY", result.category.id, { updatedCount: result.updatedCount });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/catalogue/primary-category/:id/reassign-delete", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.reassignAndDeleteCategory({
      categoryId: req.params.id,
      reassignToCategoryId: req.body?.reassignToCategoryId || "",
      confirmed: Boolean(req.body?.confirmed),
      adminEmail: req.admin?.email || "Admin"
    });
    auditService.logAction(req.admin?.email || "Admin", "CATEGORY_REASSIGN_DELETED", req.params.id, result);
    res.json({ ...result, categories: store.getCategories(true), hierarchy: store.getCatalogueHierarchy() });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/product-config/attributes", requireAdmin, async (req, res) => {
  try {
    const data = await productConfigService.getMedicalAttributes(req.query.refresh === "1");
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/product-config/attributes", requireAdmin, async (req, res) => {
  try {
    const updated = await productConfigService.saveMedicalAttributes(req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "UPDATE_MEDICAL_ATTRIBUTES", null, { typesCount: updated.productTypes.length, appsCount: updated.applications.length });
    res.json({ success: true, ...updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/products/:id/attributes", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.assignProductTypesAndApplications(req.params.id, req.body || {}, req.admin?.email || "Admin");
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/product-config/models", requireAdmin, async (req, res) => {
  try {
    const models = await productConfigService.listProductModels({ productId: req.query.productId || "", search: req.query.search || "" });
    res.json({ success: true, models });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/product-config/models", requireAdmin, async (req, res) => {
  try {
    const model = await productConfigService.upsertProductModel(req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_MODEL_UPSERTED", model.id, { productId: model.productId, internalSku: model.internalSku });
    res.json({ success: true, model });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/models/:id", requireAdmin, async (req, res) => {
  try {
    const model = await productConfigService.upsertProductModel({ ...(req.body || {}), id: req.params.id }, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_MODEL_UPDATED", model.id, { productId: model.productId, internalSku: model.internalSku });
    res.json({ success: true, model });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.delete("/product-config/models/:id", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.deleteProductModel(req.params.id, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_MODEL_DELETED", req.params.id, {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/product-config/inventory", requireAdmin, async (req, res) => {
  try {
    const { search = "", category = "ALL", stockStatus = "ALL", page = "1", limit = "30" } = req.query;
    const result = await productConfigService.getInventoryOverview({ search, category, stockStatus, page, limit });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/product-config/inventory/movements", requireAdmin, async (req, res) => {
  try {
    const movements = await productConfigService.getInventoryMovements(req.query.productId || "", Number(req.query.limit || 50));
    res.json({ success: true, movements });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/product-config/inventory/bulk", requireAdmin, async (req, res) => {
  try {
    if (!req.body?.confirmed) {
      return res.status(400).json({ success: false, message: "Explicit confirmation is required for bulk stock updates." });
    }
    const result = await productConfigService.bulkAdjustStock(req.body.updates || [], req.body.reason || "Bulk inventory adjustment", req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "BULK_INVENTORY_UPDATED", null, { updatedCount: result.updatedCount });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/inventory/:productId", requireAdmin, async (req, res) => {
  try {
    const updated = await productConfigService.adjustProductStock(req.params.productId, req.body || {}, req.admin?.email || "Admin");
    res.json({ success: true, inventory: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/product-config/documents", requireAdmin, async (req, res) => {
  try {
    const documents = await productConfigService.listProductDocuments({
      productId: req.query.productId || "",
      documentType: req.query.documentType || "ALL",
      visibility: req.query.visibility || "ALL"
    });
    res.json({ success: true, documentTypes: productConfigService.ALLOWED_DOCUMENT_TYPES, documents });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/product-config/documents", requireAdmin, async (req, res) => {
  try {
    const document = await productConfigService.saveProductDocument(req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_DOCUMENT_SAVED", document.id, { productId: document.productId, documentType: document.documentType });
    res.status(201).json({ success: true, document });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/documents/:id", requireAdmin, async (req, res) => {
  try {
    const document = await productConfigService.saveProductDocument({ ...(req.body || {}), id: req.params.id }, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_DOCUMENT_UPDATED", document.id, { productId: document.productId });
    res.json({ success: true, document });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.delete("/product-config/documents/:id", requireAdmin, async (req, res) => {
  try {
    const confirmed = req.body?.confirmed === true || req.query.confirmed === "true";
    const result = await productConfigService.deleteProductDocument(req.params.id, { confirmed, adminEmail: req.admin?.email || "Admin" });
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_DOCUMENT_DELETED", req.params.id, {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/products/:id/warranty", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.updateProductWarranty(req.params.id, req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_WARRANTY_UPDATED", req.params.id, result.warrantyConfig);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/products/:id/shipping", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.updateProductShippingConfig(req.params.id, req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_SHIPPING_UPDATED", req.params.id, result.shippingConfig);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/products/:id/weight-category", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const result = await shipglobalControlService.assignProductsToWeightGroup({
      productIds: [req.params.id],
      weightGroup: req.body?.weightGroup ?? null,
      allowInlineCategoryOverride: true,
      adminEmail: adminActor
    });
    if (!result.assigned || result.assigned.length === 0) {
      const reason = result.rejected?.[0]?.reason || `Product #${req.params.id} not found.`;
      return res.status(404).json({ success: false, message: reason });
    }
    const entry = result.assigned[0];
    const updatedProduct = store.getProductById(req.params.id, true) || {
      id: req.params.id,
      weightGroup: entry.weightGroup,
      weightVerificationStatus: entry.weightVerificationStatus
    };
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "PRODUCT_WEIGHT_CATEGORY_UPDATED", req.params.id, {
        weightGroup: entry.weightGroup,
        weightVerificationStatus: entry.weightVerificationStatus
      });
    }
    res.json({
      success: true,
      weightGroup: entry.weightGroup,
      weightCategoryBadge: entry.weightCategoryBadge,
      weightVerificationStatus: entry.weightVerificationStatus,
      warnings: result.warnings || [],
      product: updatedProduct
    });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/products/:id/media", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.updateProductMediaOrder(req.params.id, req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_MEDIA_UPDATED", req.params.id, { count: result.images.length });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/product-config/products/:id/seo", requireAdmin, async (req, res) => {
  try {
    const result = await productConfigService.updateProductSeoSettings(req.params.id, req.body || {}, req.admin?.email || "Admin");
    auditService.logAction(req.admin?.email || "Admin", "PRODUCT_SEO_UPDATED", req.params.id, { slug: result.slug });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// WEBSITE POLICY PAGES MANAGEMENT (Persistent MongoDB Atlas - Authenticated Admin Only)
router.get("/policy-pages", requireAdmin, async (req, res) => {
  try {
    const pages = await siteSettingsService.getPolicyPages(true, req.query.refresh === "1");
    res.json({ success: true, pages });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/policy-pages/:slug", requireAdmin, async (req, res) => {
  try {
    const page = await siteSettingsService.updatePolicyPage(req.params.slug, req.body || {}, req.admin?.email || "Admin");
    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "UPDATE_POLICY_PAGE", req.params.slug, { status: page.status });
    }
    res.json({ success: true, page });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// POLICIES GLOBAL BANNER & SUPPORT CONTACTS (Authenticated Admin Save)
router.put("/policies", requireAdmin, (req, res) => {
  try {
    const updated = store.updatePolicies(req.body || {});
    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "UPDATE_WEBSITE_POLICIES_BAR", null, updated);
    }
    res.json({ success: true, policies: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// PUSH NOTIFICATIONS ADMIN MANAGEMENT (Authenticated Admin Only)
const notificationService = require("../services/notificationService");

router.get("/notifications/stats", requireAdmin, async (req, res) => {
  try {
    const stats = await notificationService.getSubscribersStats();
    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/notifications/history", requireAdmin, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const history = await notificationService.getNotificationHistory(limit);
    res.json({ success: true, history });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/notifications/subscribers", requireAdmin, async (req, res) => {
  try {
    const subscribers = await notificationService.getSubscribersList({
      page: req.query.page,
      limit: req.query.limit,
      category: req.query.category
    });
    res.json({ success: true, subscribers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete("/notifications/subscribers", requireAdmin, async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint) return res.status(400).json({ success: false, message: "Subscriber endpoint is required." });
    const result = await notificationService.deleteSubscription(endpoint);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/notifications/send", requireAdmin, async (req, res) => {
  try {
    const { title, message, url, image, category, targetAudience, userId, sentBy } = req.body || {};
    if (!title || !message) {
      return res.status(400).json({ success: false, message: "Notification title and message are required." });
    }
    const result = await notificationService.sendPushNotification({
      title,
      message,
      url,
      image,
      category: category || "website",
      targetAudience: targetAudience || "all",
      userId,
      sentBy: sentBy || req.admin?.email || "DR.MEDEX Medical Operations Admin"
    });
    res.json(result);
  } catch (err) {
    const status = String(err.message || "").includes("Duplicate broadcast") ? 429 : 400;
    res.status(status).json({ success: false, message: err.message });
  }
});

router.post("/notifications/retry/:notificationId", requireAdmin, async (req, res) => {
  try {
    const result = await notificationService.retryFailedNotification(req.params.notificationId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// COMPANY INFORMATION SETTINGS (Persistent MongoDB Atlas - Authenticated Admin Only)
router.get("/company-settings", requireAdmin, async (req, res) => {
  try {
    const settings = await siteSettingsService.getCompanySettings(true);
    res.json({ success: true, settings });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/company-settings", requireAdmin, async (req, res) => {
  try {
    const updated = await siteSettingsService.updateCompanySettings(
      req.body || {},
      req.admin?.email || "Admin"
    );
    const fullHq = [
      updated.addressLine,
      updated.city,
      [updated.stateRegion, updated.postalCode].filter(Boolean).join(" "),
      updated.country
    ]
      .filter(Boolean)
      .join(", ");
    const hotlineCombined = [updated.primaryHotline, updated.secondaryHotline]
      .filter(Boolean)
      .join(" / ");
    store.updatePolicies({
      supportEmail: updated.supportEmail,
      salesEmail: updated.salesEmail,
      hotline: hotlineCombined,
      headquarters: fullHq
    });

    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "UPDATE_COMPANY_SETTINGS", null, updated);
    }
    res.json({ success: true, settings: updated });
  } catch (err) {
    const isValidation = String(err.message || "").includes("Invalid");
    res.status(isValidation ? 400 : 500).json({ success: false, message: err.message });
  }
});

// MARKET / COUNTRY CONFIGURATION SETTINGS (Authenticated Admin Only)
router.get("/markets", requireAdmin, async (req, res) => {
  try {
    const markets = await siteSettingsService.getMarkets(true, true);
    res.json({ success: true, markets });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/markets", requireAdmin, async (req, res) => {
  try {
    const { market, markets } = req.body || {};
    let savedList;
    if (Array.isArray(markets)) {
      savedList = await siteSettingsService.saveMarkets(markets, req.admin?.email || "Admin");
    } else if (market && typeof market === "object") {
      const result = await siteSettingsService.upsertMarket(market, req.admin?.email || "Admin");
      savedList = result.markets;
    } else {
      return res.status(400).json({ success: false, message: "Provide a market object or markets array." });
    }

    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "UPDATE_MARKET_CONFIG", null, {
        count: savedList.length
      });
    }
    res.json({ success: true, markets: savedList });
  } catch (err) {
    const isValidation = String(err.message || "").includes("Invalid") || String(err.message || "").includes("required");
    res.status(isValidation ? 400 : 500).json({ success: false, message: err.message });
  }
});

// ============================================================================
// AUTHENTICATION & SERVICE MIGRATION CENTER (Authenticated Admin Only)
// ============================================================================
router.get("/auth-migration/status", requireAdmin, async (req, res) => {
  try {
    const forceProbe = req.query.refresh === "1" || req.query.refresh === "true";
    const status = await authMigrationService.runReadinessChecks({ forceProbe });
    res.json(status);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/auth-migration/migrate", requireAdmin, async (req, res) => {
  try {
    const { dryRun = true, testOnlyEmail = "", provisionInFirebase = true } = req.body || {};
    const adminActor = req.admin?.email || "Admin";
    const result = await authMigrationService.migrateCustomers({
      dryRun: Boolean(dryRun),
      testOnlyEmail: String(testOnlyEmail || ""),
      provisionInFirebase: Boolean(provisionInFirebase),
      adminActor
    });

    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "RUN_AUTH_MIGRATION", null, {
        dryRun: Boolean(dryRun),
        processedCount: result.processedCount,
        migratedCount: result.migratedCount,
        failedCount: result.failedCount
      });
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/auth-migration/test-emails", requireAdmin, async (req, res) => {
  try {
    const { testEmail } = req.body || {};
    const result = await authMigrationService.runEmailActionTests(testEmail);
    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "TEST_FIREBASE_AUTH_EMAILS", null, {
        success: result.success
      });
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/auth-migration/mode", requireAdmin, async (req, res) => {
  try {
    const { mode, rollbackReason = "" } = req.body || {};
    const validModes = new Set(["auto", "force_firebase", "rollback_supabase"]);
    if (!validModes.has(mode)) {
      return res.status(400).json({ success: false, message: "Invalid migration mode." });
    }

    const adminActor = req.admin?.email || "Admin";
    const readiness = await authMigrationService.runReadinessChecks({ forceProbe: true });

    if (mode === "force_firebase" && readiness.hasCriticalBlocker) {
      return res.status(400).json({
        success: false,
        code: "MIGRATION_BLOCKER_PRESENT",
        blockers: readiness.blockers,
        message: "Cannot activate Firebase cutover while critical readiness checks are failing. Resolve blockers first."
      });
    }

    const nowIso = new Date().toISOString();
    const updates = { mode };
    if (mode === "rollback_supabase") {
      updates.rollbackReason = String(rollbackReason || "Manual administrator emergency rollback").slice(0, 300);
      updates.rollbackActivatedAt = nowIso;
      updates.rollbackActivatedBy = adminActor;
    } else if (mode === "force_firebase") {
      updates.cutoverActivatedAt = nowIso;
      updates.cutoverActivatedBy = adminActor;
    }

    await authMigrationService.saveConfig(updates, adminActor);
    const updatedStatus = await authMigrationService.runReadinessChecks({ forceProbe: false });

    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "UPDATE_AUTH_MIGRATION_MODE", null, { mode });
    }
    res.json(updatedStatus);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/auth-migration/maintenance-banner", requireAdmin, async (req, res) => {
  try {
    const banner = req.body || {};
    const adminActor = req.admin?.email || "Admin";
    await authMigrationService.saveConfig(
      {
        maintenanceBanner: {
          enabled: banner.enabled !== undefined ? Boolean(banner.enabled) : undefined,
          autoShowOnCutover: banner.autoShowOnCutover !== undefined ? Boolean(banner.autoShowOnCutover) : undefined,
          healthyTitle: typeof banner.healthyTitle === "string" ? banner.healthyTitle.trim().slice(0, 120) : undefined,
          healthyMessage: typeof banner.healthyMessage === "string" ? banner.healthyMessage.trim().slice(0, 500) : undefined,
          supportEmail: typeof banner.supportEmail === "string" ? banner.supportEmail.trim().slice(0, 120) : undefined,
          supportUrl: typeof banner.supportUrl === "string" ? banner.supportUrl.trim().slice(0, 200) : undefined
        }
      },
      adminActor
    );
    const updatedStatus = await authMigrationService.runReadinessChecks({ forceProbe: false });
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "UPDATE_AUTH_MAINTENANCE_BANNER", null, { enabled: banner.enabled });
    }
    res.json(updatedStatus);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =========================================================================
// CENTRALIZED API & INTEGRATION MANAGEMENT CENTER (Protected by requireAdmin)
// =========================================================================

router.get("/integrations/overview", requireAdmin, async (req, res) => {
  try {
    const overview = await integrationMonitorService.getOverview();
    res.json(overview);
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load integration overview." });
  }
});

router.post("/integrations/test-all", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const limit = integrationMonitorService.checkRateLimit(`test-all:${adminActor}`, 6, 60000);
    if (!limit.allowed) {
      return res.status(429).json({
        success: false,
        message: `Rate limit reached. Please wait ${limit.retryAfterSec}s before re-running full health checks.`
      });
    }
    const run = await integrationMonitorService.runAllHealthChecks({
      trigger: "manual_test_all",
      triggeredBy: adminActor
    });
    const overview = await integrationMonitorService.getOverview();
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "TEST_ALL_INTEGRATIONS", null, {
        runId: run.historyRecord.runId,
        counts: run.counts
      });
    }
    res.json({ success: true, run: run.historyRecord, overview });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || "Failed to execute health checks." });
  }
});

router.post("/integrations/:providerId/test", requireAdmin, async (req, res) => {
  try {
    const providerId = String(req.params.providerId || "").trim().toLowerCase();
    if (!/^[a-z0-9_]+$/.test(providerId)) {
      return res.status(400).json({ success: false, message: "Invalid provider identifier." });
    }
    const adminActor = req.admin?.email || "Admin";
    const limit = integrationMonitorService.checkRateLimit(`test:${adminActor}:${providerId}`, 15, 60000);
    if (!limit.allowed) {
      return res.status(429).json({
        success: false,
        message: `Rate limit reached for ${providerId}. Try again in ${limit.retryAfterSec}s.`
      });
    }
    const result = await integrationMonitorService.checkProvider(providerId, {
      trigger: "manual_single",
      triggeredBy: adminActor
    });
    const overview = await integrationMonitorService.getOverview();
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "TEST_SINGLE_INTEGRATION", providerId, {
        statusCode: result.statusCode,
        latencyMs: result.latencyMs
      });
    }
    res.json({ success: true, result, overview });
  } catch (err) {
    const status = String(err.message || "").includes("Unknown integration") ? 404 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
});

router.get("/integrations/history", requireAdmin, async (req, res) => {
  try {
    const history = await integrationMonitorService.getHistory({ limit: req.query.limit });
    res.json({ success: true, history });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load health-check history." });
  }
});

router.get("/integrations/incidents", requireAdmin, async (req, res) => {
  try {
    const incidents = await integrationMonitorService.getIncidents({
      provider: req.query.provider,
      severity: req.query.severity,
      status: req.query.status,
      environment: req.query.environment,
      feature: req.query.feature,
      date: req.query.date,
      search: req.query.search
    });
    res.json({ success: true, incidents });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load integration incidents." });
  }
});

router.get("/integrations/incidents/export", requireAdmin, async (req, res) => {
  try {
    const format = String(req.query.format || "csv").toLowerCase();
    const incidents = await integrationMonitorService.getIncidents({
      provider: req.query.provider,
      severity: req.query.severity,
      status: req.query.status
    });
    if (typeof auditService.logAction === "function") {
      auditService.logAction(req.admin?.email || "Admin", "EXPORT_INTEGRATION_INCIDENTS", null, {
        format,
        count: incidents.length
      });
    }
    if (format === "json") {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="drmedex-incidents-${new Date().toISOString().slice(0, 10)}.json"`);
      return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), incidents }, null, 2));
    }
    const headers = ["Incident ID", "Correlation ID", "Provider", "Severity", "Status", "Environment", "Error Code", "Title", "Affected Module", "Occurrences", "Latest Occurrence", "Message", "Recommended Action", "Resolution Action"];
    const escapeCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = incidents.map((i) =>
      [i.incidentId, i.correlationId || "", i.providerName, i.severity, i.status, i.environment, i.errorCode, i.errorTitle, i.affectedFeature || i.affectedOperation || "", i.occurrences, i.latestOccurrenceAt, i.message, i.suggestedResolution, i.resolutionAction || ""]
        .map(escapeCsv)
        .join(",")
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="drmedex-incidents-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send([headers.join(","), ...rows].join("\n"));
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to export error report." });
  }
});

router.put("/integrations/incidents/:incidentId", requireAdmin, async (req, res) => {
  try {
    const incidentId = String(req.params.incidentId || "").trim();
    const { status, resolutionAction } = req.body || {};
    const adminActor = req.admin?.email || "Admin";
    if (status === "resolved" && !String(resolutionAction || "").trim()) {
      return res.status(400).json({
        success: false,
        code: "RESOLUTION_ACTION_REQUIRED",
        message: "Please record the resolution action performed before marking an incident Resolved."
      });
    }
    const result = await integrationMonitorService.updateIncidentStatus(incidentId, status, adminActor, {
      resolutionAction
    });
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "UPDATE_INTEGRATION_INCIDENT", incidentId, {
        status,
        resolutionAction: result.resolutionAction || null,
        verificationResult: result.verificationResult
      });
    }
    res.json(result);
  } catch (err) {
    const code = err.code === "VERIFICATION_FAILED" ? 409 : 400;
    res.status(code).json({ success: false, code: err.code || "UPDATE_FAILED", message: err.message });
  }
});

router.put("/integrations/settings", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const settings = await integrationMonitorService.updateSettings(req.body || {}, adminActor);
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "UPDATE_INTEGRATION_SETTINGS", null, {
        expiryWarningDays: settings.expiryWarningDays,
        quotaWarningPercent: settings.quotaWarningPercent,
        supabaseMigrationTargetDate: settings.supabaseMigrationTargetDate
      });
    }
    const overview = await integrationMonitorService.getOverview();
    res.json({ success: true, settings, overview });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// =========================================================================
// SHIPGLOBAL CONTROL CENTER, PRICING ENGINE & WEIGHT CLASSIFICATION ENDPOINTS
// =========================================================================

router.get("/shipglobal/overview", requireAdmin, async (req, res) => {
  try {
    const [config, countries, allCountries, productAudit, shipments, logs, rateHistory, auditLogs, internationalPricingOverview] = await Promise.all([
      shipglobalControlService.getControlConfig(),
      shipglobalControlService.listCountryPricing(),
      shipglobalControlService.listAllShippableCountries(),
      shipglobalControlService.listProductsWithShippingAudit(),
      orderService.getShipmentsDashboardAdmin(req.query || {}),
      shipglobalControlService.getApiLogs({ limit: 100 }),
      shipglobalControlService.getRateHistory({ limit: 100 }),
      shipglobalControlService.getAuditEvents({ limit: 100 }),
      shipglobalControlService.getInternationalPricingOverviewAdmin()
    ]);
    res.json({
      success: true,
      config,
      envMatrix: shipglobalService.getEnvironmentMatrix(),
      apiHealthMatrix: shipglobalControlService.getApiHealthMatrix(),
      research: shipglobalControlService.OFFICIAL_RESEARCH_METADATA,
      referenceNotes: shipglobalControlService.REFERENCE_HANDWRITTEN_NOTES,
      weightGroups: config.weightCategories || shipglobalControlService.WEIGHT_GROUPS,
      weightCategories: config.weightCategories || shipglobalControlService.WEIGHT_GROUPS,
      rateGroups: config.rateGroups || shipglobalControlService.RATE_GROUPS,
      pricingGroups: shipglobalControlService.PRICING_GROUPS,
      countryPricing: countries,
      allCountries,
      productSummary: productAudit.summary,
      shipmentsDashboard: shipments,
      recentLogs: logs,
      rateHistory,
      auditLogs,
      internationalPricingOverview
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/environment", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.setActiveEnvironment(req.body?.environment, adminActor);
    res.json({
      success: true,
      config,
      envMatrix: shipglobalService.getEnvironmentMatrix(),
      apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
    });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "ENV_UPDATE_ERROR", message: err.message, missing: err.missing || [] });
  }
});

router.put("/shipglobal/master-switch", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.setMasterEnabled(Boolean(req.body?.enabled), adminActor);
    res.json({ success: true, config, apiHealthMatrix: shipglobalControlService.getApiHealthMatrix() });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/api-switches/:apiKey", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.setApiSwitch(req.params.apiKey, Boolean(req.body?.enabled), adminActor);
    res.json({ success: true, config, apiHealthMatrix: shipglobalControlService.getApiHealthMatrix() });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/test-api", requireAdmin, async (req, res) => {
  const { apiKey = "rateCalculator", environment = "sandbox", countryIsoCode2 = "US", postcode = "10001", packageWeightKg = 1, tracking = "" } = req.body || {};
  const targetEnv = environment === "production" ? "production" : "sandbox";
  try {
    const cfg = shipglobalService.getConfig({ environment: targetEnv });
    if (!cfg.configured) {
      return res.status(503).json({
        success: false,
        environment: targetEnv,
        apiKey,
        errorCode: "SHIPGLOBAL_NOT_CONFIGURED",
        message: `ShipGlobal ${targetEnv} credentials are missing.`,
        envMatrix: shipglobalService.getEnvironmentMatrix()
      });
    }

    const start = Date.now();
    if (apiKey === "rateCalculator") {
      const r = await shipglobalService.calculateRates(
        { packageWeightKg, countryIsoCode2, postcode },
        { configOverrides: { environment: targetEnv } }
      );
      return res.json({
        success: true,
        apiKey,
        environment: targetEnv,
        latencyMs: Date.now() - start,
        verificationMode: targetEnv === "production" ? "Production read-only verified" : "Sandbox live-tested",
        result: r,
        apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
      });
    }

    if (apiKey === "tracking") {
      const cleanTracking = String(tracking || "").trim();
      if (!cleanTracking) {
        return res.status(400).json({
          success: false,
          apiKey,
          environment: targetEnv,
          message: "Provide an authorized valid tracking number to run a live Tracking API test."
        });
      }
      const r = await shipglobalService.trackShipment(cleanTracking, { forceRefresh: true, configOverrides: { environment: targetEnv } });
      return res.json({
        success: true,
        apiKey,
        environment: targetEnv,
        latencyMs: Date.now() - start,
        verificationMode: targetEnv === "production" ? "Production read-only verified" : "Sandbox live-tested",
        result: r,
        apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
      });
    }

    // For destructive operations (addOrder, getLabel, cancelOrder), never fabricate orders in Production
    await shipglobalControlService.assertApiAllowed(apiKey, targetEnv);
    const cleanTracking = String(tracking || "").trim();
    if (apiKey === "getLabel" && cleanTracking && targetEnv === "sandbox") {
      const lbl = await shipglobalService.getLabel(cleanTracking, { configOverrides: { environment: "sandbox" } });
      return res.json({
        success: true,
        apiKey,
        environment: targetEnv,
        latencyMs: Date.now() - start,
        verificationMode: "Sandbox live-tested",
        result: lbl,
        apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
      });
    }

    return res.json({
      success: true,
      apiKey,
      environment: targetEnv,
      latencyMs: Date.now() - start,
      verificationMode: "Configuration & Switch Verified (Non-destructive)",
      message: `${shipglobalControlService.API_LABELS[apiKey] || apiKey} is enabled and ${targetEnv} credentials are valid. Trigger this operation from an order in Shipment Operations to execute against a real order reference.`,
      apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
    });
  } catch (err) {
    res.status(err.httpStatus || 502).json({
      success: false,
      apiKey,
      environment: targetEnv,
      errorCode: err.errorCode || "SHIPGLOBAL_TEST_FAILED",
      message: err.message,
      apiHealthMatrix: shipglobalControlService.getApiHealthMatrix()
    });
  }
});

router.get("/shipglobal/countries", requireAdmin, async (req, res) => {
  try {
    const countries = await shipglobalControlService.listCountryPricing(req.query || {});
    res.json({
      success: true,
      countries,
      pricingGroups: shipglobalControlService.PRICING_GROUPS,
      referenceNotes: shipglobalControlService.REFERENCE_HANDWRITTEN_NOTES
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/countries", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const row = await shipglobalControlService.upsertCountryPricing(req.body || {}, adminActor);
    res.json({ success: true, country: row });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.delete("/shipglobal/countries/:code", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const result = await shipglobalControlService.deleteCountryPricing(req.params.code, adminActor);
    res.json(result);
  } catch (err) {
    res.status(404).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/countries/bulk", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const updated = await shipglobalControlService.bulkUpdateCountryPricing({ ...(req.body || {}), adminEmail: adminActor });
    res.json({ success: true, updatedCount: updated.length, updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/countries/export", requireAdmin, async (req, res) => {
  try {
    const csv = await shipglobalControlService.exportCountryPricingCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="shipglobal-country-pricing-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/countries/import", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const imported = await shipglobalControlService.importCountryPricingCsv(req.body?.csvText || "", adminActor);
    res.json({ success: true, importedCount: imported.length, imported });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/countries/:code/probe", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const code = String(req.params.code || "").trim().toUpperCase();
    const postcode = String(req.body?.postcode || "").trim();
    const weightKg = Number(req.body?.packageWeightKg || 1);
    const environment = req.body?.environment === "sandbox" ? "sandbox" : "production";
    if (!postcode) {
      return res.status(400).json({ success: false, message: "Valid destination postcode is required to probe ShipGlobal rates." });
    }
    const r = await shipglobalService.calculateRates(
      { packageWeightKg: weightKg, countryIsoCode2: code, postcode },
      { configOverrides: { environment } }
    );
    const sorted = (r.services || []).slice().sort((a, b) => Number(a.amount || 0) - Number(b.amount || 0));
    const lowest = sorted[0] || null;
    let updatedRow = await shipglobalControlService.getCountryPricing(code);
    if (lowest && updatedRow) {
      updatedRow = await shipglobalControlService.upsertCountryPricing(
        {
          ...updatedRow,
          lastVerifiedDate: new Date().toISOString().slice(0, 10),
          lastVerifiedApiQuoteINR: lowest.amount,
          lastVerifiedApiService: `${lowest.service} (${weightKg} kg, ${postcode})`
        },
        adminActor
      );
    }
    res.json({
      success: true,
      environment,
      countryCode: code,
      postcode,
      packageWeightKg: weightKg,
      services: sorted,
      country: updatedRow
    });
  } catch (err) {
    res.status(err.httpStatus || 502).json({ success: false, errorCode: err.errorCode || "PROBE_FAILED", message: err.message });
  }
});

router.post("/shipglobal/preview-pricing", requireAdmin, async (req, res) => {
  try {
    await currencyService.syncLiveRates().catch(() => {});
    const result = await shipglobalControlService.previewShippingCalculation(req.body || {});
    res.json({ success: true, preview: result });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/products/classification", requireAdmin, async (req, res) => {
  try {
    const data = await shipglobalControlService.listProductsWithShippingAudit(req.query || {});
    res.json({ success: true, weightGroups: shipglobalControlService.WEIGHT_GROUPS, ...data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/products/assign-group", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const result = await shipglobalControlService.assignProductsToWeightGroup({ ...(req.body || {}), adminEmail: adminActor });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/products/:id/shipping", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const body = req.body || {};
    const weightUnit = body.weightUnit === "g" ? "g" : "kg";
    const dimensionUnit = body.dimensionUnit === "in" ? "in" : "cm";
    const payload = {
      weightUnit,
      dimensionUnit,
      ...(body.actualWeight !== undefined ? { actualWeight: Number(body.actualWeight) } : {}),
      ...(body.packedWeight !== undefined ? { packedWeight: Number(body.packedWeight) } : {}),
      ...(body.length !== undefined ? { length: Number(body.length) } : {}),
      ...(body.width !== undefined ? { width: Number(body.width) } : {}),
      ...(body.height !== undefined ? { height: Number(body.height) } : {})
    };
    const updated = await productConfigService.updateProductShippingConfig(req.params.id, payload, adminActor);
    if (body.weightGroup !== undefined) {
      await shipglobalControlService.assignProductsToWeightGroup({
        productIds: [req.params.id],
        weightGroup: body.weightGroup,
        allowInlineCategoryOverride: true,
        adminEmail: adminActor
      });
    }
    const prod = store.getProductById(req.params.id, true);
    const audit = prod ? shipglobalControlService.extractUnitShippingAudit(prod) : null;
    if (typeof auditService.logAction === "function") {
      auditService.logAction(adminActor, "SHIPGLOBAL_PRODUCT_SHIPPING_UPDATED", req.params.id, {
        ...(updated.shippingConfig || {}),
        weightGroup: audit?.weightGroup || body.weightGroup || null
      });
    }
    res.json({ success: true, shippingConfig: updated.shippingConfig, product: audit });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/countries/all", requireAdmin, async (req, res) => {
  try {
    const countries = await shipglobalControlService.listAllShippableCountries(req.query || {});
    res.json({ success: true, countries });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/rate-groups", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.updateRateGroupDefaults({ ...(req.body || {}), adminEmail: adminActor });
    res.json({ success: true, config, rateGroups: config.rateGroups });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/weight-categories", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.updateWeightCategoryConfig(req.body || {}, adminActor);
    res.json({ success: true, config, weightCategories: config.weightCategories });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/rate-history", requireAdmin, async (req, res) => {
  try {
    const limit = Number(req.query?.limit) || 100;
    const [rateHistory, auditLogs] = await Promise.all([
      shipglobalControlService.getRateHistory({ limit, targetCode: req.query?.countryCode || "" }),
      shipglobalControlService.getAuditEvents({ limit })
    ]);
    res.json({ success: true, rateHistory, auditLogs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/international-pricing-overview", requireAdmin, async (req, res) => {
  try {
    const data = await shipglobalControlService.getInternationalPricingOverviewAdmin();
    res.json(data);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/products/classification/export", requireAdmin, async (req, res) => {
  try {
    const csv = await shipglobalControlService.exportProductClassificationCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="shipglobal-weight-classification-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/packaging-rules", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const config = await shipglobalControlService.updatePackagingRules(req.body || {}, adminActor);
    res.json({ success: true, config });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/logs", requireAdmin, async (req, res) => {
  try {
    const logs = await shipglobalControlService.getApiLogs(req.query || {});
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/tracking/sync", requireAdmin, async (req, res) => {
  try {
    const summary = await orderService.runScheduledTrackingSync({
      maxOrders: Math.min(50, Math.max(1, parseInt(req.body?.limit, 10) || 25)),
      minIntervalMs: 15 * 60 * 1000,
      force: Boolean(req.body?.force)
    });
    res.json(summary);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/global-rates", requireAdmin, async (req, res) => {
  try {
    const activeCfg = await shipglobalControlService.getControlConfig();
    const env = String(req.query?.environment || activeCfg?.activeEnvironment || "production").toLowerCase() === "sandbox" ? "sandbox" : "production";
    const table = await shipglobalGlobalRateEngine.getGlobalRatesTable({
      environment: env,
      search: req.query?.search || "",
      rateGroup: req.query?.rateGroup || "ALL",
      verification: req.query?.verification || "ALL",
      ddpFilter: req.query?.ddpFilter || "ALL",
      staleOnly: String(req.query?.staleOnly || "").toLowerCase() === "true"
    });
    const fullTable = req.query?.search || (req.query?.rateGroup && req.query?.rateGroup !== "ALL") || (req.query?.verification && req.query?.verification !== "ALL")
      ? await shipglobalGlobalRateEngine.getGlobalRatesTable({ environment: env })
      : table;
    const handwrittenComparison = shipglobalGlobalRateEngine.buildHandwrittenComparison(fullTable.rows);
    res.json({ ...table, handwrittenComparison });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/shipglobal/global-rates/formula", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const formulaConfig = await shipglobalGlobalRateEngine.updateFormulaConfig(req.body || {}, adminActor);
    res.json({ success: true, formulaConfig });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/global-rates/research", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const activeCfg = await shipglobalControlService.getControlConfig();
    const env = String(req.body?.environment || activeCfg?.activeEnvironment || "production").toLowerCase() === "sandbox" ? "sandbox" : "production";
    await shipglobalControlService.assertApiAllowed("rateCalculator", env);

    const countryCode = req.body?.countryCode ? String(req.body.countryCode).trim().toUpperCase() : null;
    if (countryCode) {
      const record = await shipglobalGlobalRateEngine.researchSingleDestination({
        countryCode,
        environment: env,
        postcodeOverride: req.body?.postcode || "",
        weightKg: Number(req.body?.weightKg || 1),
        includeSensitivity: req.body?.includeSensitivity !== false,
        forceRefresh: true
      });
      shipglobalGlobalRateEngine.saveSnapshotToDisk();
      return res.json({ success: true, environment: env, record });
    }

    const countryCodes = Array.isArray(req.body?.countryCodes) ? req.body.countryCodes : null;
    const batch = await shipglobalGlobalRateEngine.researchGlobalRatesBatch({
      countryCodes,
      environment: env,
      includeSensitivity: req.body?.includeSensitivity !== false,
      concurrency: Math.min(5, Math.max(1, Number(req.body?.concurrency) || 4)),
      delayMs: 60,
      forceRefresh: Boolean(req.body?.forceRefresh ?? true),
      adminEmail: adminActor
    });
    res.json({ success: true, environment: env, counts: batch.counts });
  } catch (err) {
    res.status(err.httpStatus || 502).json({ success: false, errorCode: err.errorCode || "RESEARCH_FAILED", message: err.message });
  }
});

router.post("/shipglobal/global-rates/apply-recommended", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const activeCfg = await shipglobalControlService.getControlConfig();
    const env = String(req.body?.environment || activeCfg?.activeEnvironment || "production").toLowerCase() === "sandbox" ? "sandbox" : "production";
    const result = await shipglobalGlobalRateEngine.applyRecommendedRates({
      countryCodes: Array.isArray(req.body?.countryCodes) ? req.body.countryCodes : [],
      environment: env,
      overwriteManualLocked: Boolean(req.body?.overwriteManualLocked),
      adminEmail: adminActor
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/global-rates/export", requireAdmin, async (req, res) => {
  try {
    const activeCfg = await shipglobalControlService.getControlConfig();
    const env = String(req.query?.environment || activeCfg?.activeEnvironment || "production").toLowerCase() === "sandbox" ? "sandbox" : "production";
    const csv = await shipglobalGlobalRateEngine.exportGlobalRatesCsv(env);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="shipglobal-global-rates-${env}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post("/shipglobal/global-rates/import", requireAdmin, async (req, res) => {
  try {
    const adminActor = req.admin?.email || "Admin";
    const result = await shipglobalGlobalRateEngine.importGlobalRatesCsv(
      req.body?.csvText || "",
      adminActor,
      { overwriteManualLocked: Boolean(req.body?.overwriteManualLocked) }
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/profitability", requireAdmin, async (req, res) => {
  try {
    const activeCfg = await shipglobalControlService.getControlConfig();
    const env = String(req.query?.environment || activeCfg?.activeEnvironment || "production").toLowerCase() === "sandbox" ? "sandbox" : "production";
    const report = await shipglobalGlobalRateEngine.buildOrderProfitabilityReport({
      environment: env,
      countryCode: req.query?.countryCode || "ALL",
      limit: Number(req.query?.limit || 60)
    });
    res.json(report);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get("/shipglobal/orders/:id/rates", requireAdmin, async (req, res) => {
  try {
    const order = await orderService.getOrder(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: `Order #${req.params.id} not found.` });
    const addr = order.shippingAddress || {};
    const countryIsoCode2 = String(addr.countryCode || order.customer?.countryCode || "").trim().toUpperCase();
    const postcode = String(addr.postalCode || "").trim();
    const packageWeightKg = Number(order.shipglobal?.packageWeightKg ?? order.packageMetrics?.totalWeightKg ?? 0.5);
    const targetEnv = orderService.isCodTestOrder(order) ? "sandbox" : undefined;
    const r = await shipglobalService.calculateRates(
      { packageWeightKg, countryIsoCode2, postcode },
      targetEnv ? { configOverrides: { environment: targetEnv } } : {}
    );
    res.json({ success: true, orderNumber: order.orderNumber, ...r });
  } catch (err) {
    res.status(err.httpStatus || 400).json({ success: false, errorCode: err.errorCode || "RATES_FAILED", message: err.message });
  }
});

module.exports = router;
