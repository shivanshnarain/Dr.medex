const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const apiRoutes = require("./routes/api");
const adminRoutes = require("./routes/admin");

const app = express();
const PORT = process.env.PORT || 4000;
const integrationMonitorService = require("./services/integrationMonitorService");

// Middleware with support for product image uploads
app.use(cors({ origin: "*" }));
app.use(express.json({
  limit: "25mb",
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// API Routes (mounted under both /api and root to handle any rewrite format)
// Note: Skip GET HTML page navigations on /admin/* so direct URL loads & browser reloads serve SPA index.html
app.use("/api/admin", adminRoutes);
app.use("/admin", (req, res, next) => {
  const accept = String(req.headers.accept || "");
  if (req.method === "GET" && accept.includes("text/html")) {
    return next();
  }
  return adminRoutes(req, res, next);
});
app.use("/api", apiRoutes);
app.use("/", apiRoutes);

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "DR.MEDEX Global API Server", time: new Date().toISOString() });
});

// Serve static frontend assets from client/dist or dist
const fs = require("fs");
const clientDistPath = fs.existsSync(path.join(__dirname, "../dist"))
  ? path.join(__dirname, "../dist")
  : path.join(__dirname, "../client/dist");
app.use(express.static(clientDistPath));

// 404 handler for API routes
app.use("/api", (req, res) => {
  res.status(404).json({ success: false, message: "Requested resource was not found." });
});

// Central Express error boundary: record sanitized technical errors in Admin Integration Center, never leak to customers
app.use((err, req, res, _next) => {
  const correlationId = `err_${Date.now().toString(36)}`;
  const isApi = String(req.originalUrl || "").startsWith("/api");
  integrationMonitorService
    .recordRuntimeIncident({
      providerId: "vercel_github",
      affectedFeature: `${req.method} ${req.path}`,
      severity: "critical",
      errorTitle: "Unhandled API Runtime Error",
      errorCode: err.code || "UNHANDLED_HTTP_500",
      httpStatus: err.status || 500,
      correlationId,
      message: err.message || String(err),
      suggestedResolution: "Inspect unhandled exception trace in server logs and Admin Integration Center."
    })
    .catch(() => {});

  if (isApi) {
    return res.status(err.status || 500).json({
      success: false,
      message: "This service is temporarily unavailable. Please try again shortly."
    });
  }
  return res.status(500).send("Service temporarily unavailable.");
});

// Fallback for HTML5 client-side routing
app.use((req, res) => {
  res.sendFile(path.join(clientDistPath, "index.html"));
});

module.exports = app;

// Start Server if executed directly
if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`[DR.MEDEX Global] REST API Server running on port ${PORT}`);
    console.log(`[DR.MEDEX Global] Base currency: INR | Live FX Multi-currency engine active`);
  });

  // Daily server-side automated health monitoring sweep (idempotent 24h guard)
  const DAILY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  setInterval(() => {
    integrationMonitorService
      .runDailyScheduledCheckIfDue({ trigger: "scheduled_daily_server", triggeredBy: "Express Daily Scheduler" })
      .catch(() => {});
  }, DAILY_CHECK_INTERVAL_MS).unref();

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`[DR.MEDEX Global] Port ${PORT} is already in use by an existing instance.`);
    } else {
      console.error("[DR.MEDEX Global] Server error:", err);
    }
  });
}

