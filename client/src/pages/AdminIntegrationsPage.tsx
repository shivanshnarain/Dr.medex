import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Search,
  Download,
  Wrench,
  LifeBuoy,
  ExternalLink,
  Copy,
  Check,
  Database,
  Cloud,
  KeyRound,
  Mail,
  CreditCard,
  Truck,
  Sparkles,
  Globe,
  Bell,
  X,
  Loader2,
  CalendarClock,
  FileText,
  Gauge,
  History,
  ArrowUpDown,
  Lock
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";

type StatusCode = "GREEN" | "YELLOW" | "RED" | "GREY" | "BLUE";
type MainTabKey = "overview" | "incidents" | "maintenance" | "support";
type DetailSubTabKey = "details" | "errors" | "config" | "usage" | "maintenance" | "test";

interface EnvFlag {
  name: string;
  present: boolean;
}

interface TrendPoint {
  checkedAt: string;
  statusCode: StatusCode;
  latencyMs?: number | null;
  trigger?: string;
}

interface DeveloperActionDetail {
  required: boolean;
  serviceName: string;
  summary: string;
  whatFailed: string;
  attemptedActions: string[];
  whyAutoRecoveryFailed: string;
  recommendedNextAction: string;
  requiredAccess: string;
}

interface IntegrationItem {
  id: string;
  name: string;
  category: string;
  environment: string;
  description: string;
  purpose?: string;
  connectedModules?: string[];
  apiEndpoint?: string;
  authMethod?: string;
  webhookSupported?: boolean;
  webhookConfigured?: boolean | null;
  envVars: EnvFlag[];
  configCompleteness: number;
  checkedAt?: string | null;
  lastSuccessAt?: string | null;
  lastErrorAt?: string | null;
  verificationType?: string;
  statusCode: StatusCode;
  statusLabel: string;
  latencyMs?: number | null;
  lastOperation?: string;
  message: string;
  errorCode?: string | null;
  errorTitle?: string | null;
  suggestedResolution?: string | null;
  quota?: Record<string, any>;
  expiry?: Record<string, any>;
  maintenanceWarning?: string | null;
  requiresDeveloperIntervention?: boolean;
  recoveryAttempts?: string[];
  developerAction?: DeveloperActionDetail | null;
  trendHistory?: TrendPoint[];
}

interface IncidentItem {
  incidentId: string;
  providerId: string;
  providerName: string;
  category: string;
  environment: string;
  affectedFeature?: string;
  affectedOperation: string;
  errorCode: string;
  errorTitle: string;
  message: string;
  httpStatus?: number | null;
  correlationId?: string;
  severity: "critical" | "high" | "medium" | "low" | "warning" | "info";
  status: "open" | "acknowledged" | "resolved";
  occurrences: number;
  firstSeenAt: string;
  latestOccurrenceAt: string;
  resolvedAt?: string | null;
  recoveryAttempts?: string[];
  verificationResult?: string | null;
  suggestedResolution: string;
  requiresDeveloperIntervention?: boolean;
  developerAction?: DeveloperActionDetail | null;
}

interface OverviewPayload {
  success: boolean;
  generatedAt: string;
  counts: {
    total: number;
    operational: number;
    degraded: number;
    failed: number;
    notConfigured: number;
    maintenance: number;
  };
  latestCheckAt: string | null;
  latestSuccessfulCheckAt?: string | null;
  developerMaintenanceRequired: boolean;
  developerAlerts: IncidentItem[];
  integrations: IntegrationItem[];
  openIncidentsCount: number;
  incidents: IncidentItem[];
  maintenanceItems: any[];
  history: any[];
  recoveryAttempts: any[];
  auditEvents?: any[];
  settings: {
    expiryWarningDays: number;
    criticalExpiryDays: number;
    quotaWarningPercent: number;
    supabaseMigrationTargetDate: string;
    supabaseOwnerRecoveryDeadline: string;
    supabaseRecoveryDeadlineVerified: boolean;
    supabaseDeadlineNote: string;
    dailyMonitoringEnabled: boolean;
    dailyScheduleUtc: string;
    developerContactEmail: string;
    developerPortfolioUrl: string;
  };
}

const MAIN_TABS: { key: MainTabKey; label: string }[] = [
  { key: "overview", label: "Overview Dashboard" },
  { key: "incidents", label: "Error & Incident Logs" },
  { key: "maintenance", label: "Expiry & Maintenance" },
  { key: "support", label: "Developer Support" }
];

const PROVIDER_COLOR_MAP: Record<string, { hex: string; softBg: string; border: string }> = {
  mongodb: { hex: "#059669", softBg: "#ECFDF5", border: "#A7F3D0" },
  cloudinary: { hex: "#2563EB", softBg: "#EFF6FF", border: "#BFDBFE" },
  gemini: { hex: "#7C3AED", softBg: "#F5F3FF", border: "#DDD6FE" },
  firebase: { hex: "#D97706", softBg: "#FFFBEB", border: "#FDE68A" },
  supabase: { hex: "#0D9488", softBg: "#F0FDFA", border: "#99F6E4" },
  cloudflare: { hex: "#EA580C", softBg: "#FFF7ED", border: "#FED7AA" },
  razorpay: { hex: "#0284C7", softBg: "#F0F9FF", border: "#BAE6FD" },
  paypal: { hex: "#1D4ED8", softBg: "#EEF2FF", border: "#C7D2FE" },
  shipglobal: { hex: "#0F766E", softBg: "#F0FDFA", border: "#99F6E4" },
  shiprocket: { hex: "#9333EA", softBg: "#FAF5FF", border: "#E9D5FF" },
  dhl: { hex: "#B45309", softBg: "#FEF3C7", border: "#FDE68A" },
  email_smtp: { hex: "#DB2777", softBg: "#FDF2F8", border: "#FBCFE8" },
  vercel_github: { hex: "#171717", softBg: "#F5F5F5", border: "#D4D4D4" },
  web_push: { hex: "#65A30D", softBg: "#F7FEE7", border: "#D9F99D" }
};

const FALLBACK_CHART_PALETTE = [
  { hex: "#0891B2", softBg: "#ECFEFF", border: "#A5F3FC" },
  { hex: "#4F46E5", softBg: "#EEF2FF", border: "#C7D2FE" },
  { hex: "#BE123C", softBg: "#FFF1F2", border: "#FECDD3" },
  { hex: "#15803D", softBg: "#F0FDF4", border: "#BBF7D0" }
];

function getProviderColor(id: string) {
  if (PROVIDER_COLOR_MAP[id]) return PROVIDER_COLOR_MAP[id];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return FALLBACK_CHART_PALETTE[hash % FALLBACK_CHART_PALETTE.length];
}

const STATUS_BADGE: Record<StatusCode, string> = {
  GREEN: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]",
  YELLOW: "bg-amber-50 text-amber-900 border-amber-300",
  RED: "bg-red-50 text-red-800 border-red-300",
  GREY: "bg-neutral-100 text-neutral-700 border-neutral-300",
  BLUE: "bg-sky-50 text-sky-900 border-sky-300"
};

function normalizeSeverityLabel(sev: string): "Critical" | "High" | "Medium" | "Low" {
  const s = String(sev || "").toLowerCase();
  if (s === "critical") return "Critical";
  if (s === "high" || s === "warning") return "High";
  if (s === "medium") return "Medium";
  return "Low";
}

function severityBadgeClass(sev: string): string {
  const label = normalizeSeverityLabel(sev);
  if (label === "Critical") return "bg-red-50 text-red-800 border-red-300";
  if (label === "High") return "bg-amber-50 text-amber-900 border-amber-300";
  if (label === "Medium") return "bg-yellow-50 text-yellow-900 border-yellow-300";
  return "bg-neutral-100 text-neutral-700 border-neutral-300";
}

function ProviderIcon({ id, colorHex }: { id: string; colorHex?: string }) {
  const style = colorHex ? { color: colorHex } : undefined;
  const cls = colorHex ? "shrink-0" : "text-[#2D5A4A] shrink-0";
  switch (id) {
    case "cloudinary":
      return <Cloud size={18} className={cls} style={style} />;
    case "mongodb":
      return <Database size={18} className={cls} style={style} />;
    case "gemini":
    case "cloudflare":
      return <Sparkles size={18} className={cls} style={style} />;
    case "firebase":
    case "supabase":
      return <KeyRound size={18} className={cls} style={style} />;
    case "razorpay":
    case "paypal":
      return <CreditCard size={18} className={cls} style={style} />;
    case "shipglobal":
    case "shiprocket":
    case "dhl":
      return <Truck size={18} className={cls} style={style} />;
    case "email_smtp":
      return <Mail size={18} className={cls} style={style} />;
    case "web_push":
      return <Bell size={18} className={cls} style={style} />;
    default:
      return <Globe size={18} className={cls} style={style} />;
  }
}

function fmtDate(iso?: string | null): string {
  if (!iso) return "Not yet recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function formatTrendChart(points: TrendPoint[] | undefined, accentHex: string) {
  if (!points || points.length < 2) {
    return (
      <div className="h-14 rounded-lg bg-neutral-50 border border-dashed border-neutral-200 flex items-center justify-center px-2 text-[11px] text-neutral-500 text-center">
        Historical monitoring data not yet available
      </div>
    );
  }
  const maxLatency = Math.max(250, ...points.map((p) => Number(p.latencyMs || 0)));
  return (
    <div className="h-14 rounded-lg bg-neutral-50 border border-neutral-200 px-2.5 py-2 flex items-end gap-1.5" aria-label="Recorded latency trend">
      {points.map((pt, idx) => {
        const lat = Number(pt.latencyMs || 0);
        const hPct = lat > 0 ? Math.max(18, Math.min(100, Math.round((lat / maxLatency) * 100))) : 22;
        const barColor =
          pt.statusCode === "RED"
            ? "#DC2626"
            : pt.statusCode === "YELLOW"
            ? "#D97706"
            : pt.statusCode === "GREY"
            ? "#A3A3A3"
            : accentHex;
        return (
          <div
            key={`${pt.checkedAt}-${idx}`}
            className="flex-1 flex flex-col items-center justify-end h-full group relative"
            title={`${fmtDate(pt.checkedAt)} · ${pt.statusCode} · ${lat ? `${lat} ms` : "No latency"}`}
          >
            <div
              className="w-full rounded-t-xs transition-all"
              style={{ height: `${hPct}%`, backgroundColor: barColor, minHeight: "6px" }}
            />
          </div>
        );
      })}
    </div>
  );
}

export const AdminIntegrationsPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") || "overview";
  const initialTab: MainTabKey =
    rawTab === "incidents" || rawTab === "maintenance" || rawTab === "support" ? rawTab : "overview";

  const [activeTab, setActiveTab] = useState<MainTabKey>(initialTab);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningAll, setRunningAll] = useState(false);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [resolvingIncidentId, setResolvingIncidentId] = useState<string | null>(null);
  const [verifyingIncidentId, setVerifyingIncidentId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Overview Dashboard search, filters, sort
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<"health" | "latest" | "name">("health");
  const [historyTriggerFilter, setHistoryTriggerFilter] = useState<string>("all");

  // Clickable Integration Detail View Drawer/Modal
  const [selectedIntegrationId, setSelectedIntegrationId] = useState<string | null>(null);
  const [detailSubTab, setDetailSubTab] = useState<DetailSubTabKey>("details");
  const [liveTestResult, setLiveTestResult] = useState<{
    providerId: string;
    startedAt: string;
    completedAt: string;
    success: boolean;
    statusLabel: string;
    latencyMs?: number | null;
    message: string;
    errorDetails?: string | null;
  } | null>(null);

  // Centralized Error & Incident Filters
  const [incProviderFilter, setIncProviderFilter] = useState<string>("all");
  const [incSeverityFilter, setIncSeverityFilter] = useState<string>("all");
  const [incStatusFilter, setIncStatusFilter] = useState<string>("all");
  const [incFeatureFilter, setIncFeatureFilter] = useState<string>("all");
  const [incDateFrom, setIncDateFrom] = useState<string>("");
  const [incDateTo, setIncDateTo] = useState<string>("");
  const [incSearch, setIncSearch] = useState<string>("");
  const [selectedIncident, setSelectedIncident] = useState<IncidentItem | null>(null);

  // Support reference selector & copy state
  const [supportIncidentId, setSupportIncidentId] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const switchTab = (next: MainTabKey) => {
    setActiveTab(next);
    setSearchParams({ tab: next });
  };

  const fetchOverview = useCallback(async () => {
    try {
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/integrations/overview");
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Failed to load integration monitoring overview.");
      }
      setData(json);
    } catch (err: any) {
      setErrorBanner(err.message || "Unable to fetch API & Integration Center data.");
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const handleTestAll = async () => {
    try {
      setRunningAll(true);
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/integrations/test-all", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Full health check failed.");
      }
      setData(json.overview);
      showToast(
        `Verified ${json.overview?.counts?.total ?? 14} integrations in ${json.run?.durationMs ?? 0} ms.`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Health check suite failed.");
    } finally {
      setRunningAll(false);
    }
  };

  const handleTestSingle = async (providerId: string) => {
    const startedAt = new Date().toISOString();
    try {
      setTestingProviderId(providerId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/${providerId}/test`, { method: "POST" });
      const json = await res.json();
      const completedAt = new Date().toISOString();
      if (!res.ok || !json.success) {
        setLiveTestResult({
          providerId,
          startedAt,
          completedAt,
          success: false,
          statusLabel: "Failed",
          latencyMs: null,
          message: json.message || `Connection test failed for ${providerId}`,
          errorDetails: json.message || `HTTP ${res.status}`
        });
        throw new Error(json.message || `Test failed for ${providerId}`);
      }
      setData(json.overview);
      setLiveTestResult({
        providerId,
        startedAt,
        completedAt,
        success: json.result.statusCode !== "RED",
        statusLabel: json.result.statusLabel,
        latencyMs: json.result.latencyMs ?? null,
        message: json.result.message,
        errorDetails: json.result.statusCode === "RED" ? json.result.message : null
      });
      showToast(`${json.result.name}: ${json.result.statusLabel} (${json.result.latencyMs ?? 0} ms)`);
    } catch (err: any) {
      setErrorBanner(err.message || "Provider connection test failed.");
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleVerifyIncident = async (inc: IncidentItem) => {
    try {
      setVerifyingIncidentId(inc.incidentId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/${inc.providerId}/test`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Live verification probe failed.");
      }
      setData(json.overview);
      showToast(
        `Live Verify (${inc.providerName}): ${json.result.statusLabel} (${json.result.latencyMs ?? 0} ms) — ${json.result.message}`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Live diagnostic verification failed.");
    } finally {
      setVerifyingIncidentId(null);
    }
  };

  const handleIncidentAction = async (incidentId: string, status: "acknowledged" | "resolved") => {
    try {
      setResolvingIncidentId(incidentId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/incidents/${encodeURIComponent(incidentId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(
          json.message ||
            (res.status === 409
              ? "Verification failed: provider is still returning errors and cannot be marked Resolved."
              : "Failed to update incident.")
        );
      }
      await fetchOverview();
      if (selectedIncident?.incidentId === incidentId) {
        setSelectedIncident((prev) =>
          prev
            ? {
                ...prev,
                status,
                verificationResult: json.verificationResult || prev.verificationResult
              }
            : null
        );
      }
      showToast(
        status === "resolved"
          ? `Incident ${incidentId} verified operational and marked Resolved.`
          : `Incident ${incidentId} acknowledged.`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Could not update incident status.");
    } finally {
      setResolvingIncidentId(null);
    }
  };

  const handleExportIncidents = async (format: "csv" | "json") => {
    try {
      const qs = new URLSearchParams({
        format,
        provider: incProviderFilter,
        severity: incSeverityFilter,
        status: incStatusFilter,
        feature: incFeatureFilter,
        search: incSearch
      });
      const res = await adminFetch(`/api/admin/integrations/incidents/export?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to export incidents.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `drmedex-integration-incidents.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported sanitized incident report (${format.toUpperCase()}).`);
    } catch (err: any) {
      setErrorBanner(err.message || "Incident export failed.");
    }
  };

  const handleCopyDiagnosticBundle = async (alert: IncidentItem) => {
    const dev = alert.developerAction;
    const bundle = {
      platform: "DR.MEDEX Admin API & Integration Center",
      generatedAt: new Date().toISOString(),
      incidentId: alert.incidentId,
      correlationId: alert.correlationId || null,
      serviceName: dev?.serviceName || alert.providerName,
      affectedModule: alert.affectedFeature || alert.affectedOperation,
      environment: alert.environment,
      severity: normalizeSeverityLabel(alert.severity),
      httpStatus: alert.httpStatus || null,
      errorCode: alert.errorCode,
      whatFailed: dev?.whatFailed || alert.message,
      automaticRecoveryAttempted: dev?.attemptedActions || alert.recoveryAttempts || [],
      whyAutoRecoveryFailed: dev?.whyAutoRecoveryFailed || alert.verificationResult || "",
      recommendedDeveloperAction: dev?.recommendedNextAction || alert.suggestedResolution,
      requiredAccess: dev?.requiredAccess || "Credentials / Dashboard Access",
      occurrences: alert.occurrences,
      firstSeenAt: alert.firstSeenAt,
      latestOccurrenceAt: alert.latestOccurrenceAt
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
      setCopiedId(alert.incidentId);
      setTimeout(() => setCopiedId(null), 2500);
      showToast("Redacted developer diagnostic report copied to clipboard.");
    } catch {
      setErrorBanner("Clipboard write unavailable.");
    }
  };

  const integrations = data?.integrations || [];
  const categories = useMemo(() => Array.from(new Set(integrations.map((i) => i.category))).sort(), [integrations]);

  const filteredIntegrations = useMemo(() => {
    const statusPriority: Record<StatusCode, number> = { RED: 0, YELLOW: 1, BLUE: 2, GREY: 3, GREEN: 4 };
    const list = integrations.filter((item) => {
      if (statusFilter !== "ALL" && item.statusCode !== statusFilter) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${item.name} ${item.id} ${item.category} ${item.message} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortBy === "health") {
      return [...list].sort((a, b) => (statusPriority[a.statusCode] ?? 9) - (statusPriority[b.statusCode] ?? 9));
    }
    if (sortBy === "latest") {
      return [...list].sort(
        (a, b) => Date.parse(b.checkedAt || "") - Date.parse(a.checkedAt || "")
      );
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [integrations, statusFilter, categoryFilter, searchTerm, sortBy]);

  const selectedIntegration = useMemo(
    () => integrations.find((i) => i.id === selectedIntegrationId) || null,
    [integrations, selectedIntegrationId]
  );

  const incidents = data?.incidents || [];
  const featureOptions = useMemo(
    () => Array.from(new Set(incidents.map((inc) => inc.affectedFeature || inc.affectedOperation).filter(Boolean))).sort(),
    [incidents]
  );

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (incProviderFilter !== "all" && inc.providerId !== incProviderFilter) return false;
      if (incSeverityFilter !== "all") {
        const norm = normalizeSeverityLabel(inc.severity).toLowerCase();
        if (norm !== incSeverityFilter.toLowerCase()) return false;
      }
      if (incStatusFilter !== "all" && inc.status !== incStatusFilter) return false;
      if (incFeatureFilter !== "all" && (inc.affectedFeature || inc.affectedOperation) !== incFeatureFilter) {
        return false;
      }
      const d = String(inc.latestOccurrenceAt || inc.firstSeenAt || "").slice(0, 10);
      if (incDateFrom && d && d < incDateFrom) return false;
      if (incDateTo && d && d > incDateTo) return false;
      if (incSearch.trim()) {
        const q = incSearch.toLowerCase();
        const hay = `${inc.incidentId} ${inc.correlationId || ""} ${inc.providerName} ${inc.affectedFeature || ""} ${inc.errorCode} ${inc.errorTitle} ${inc.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [incidents, incProviderFilter, incSeverityFilter, incStatusFilter, incFeatureFilter, incDateFrom, incDateTo, incSearch]);

  const filteredHistory = useMemo(() => {
    const h = data?.history || [];
    if (historyTriggerFilter === "all") return h;
    return h.filter((r: any) =>
      historyTriggerFilter === "auto"
        ? String(r.trigger || "").includes("cron") || String(r.trigger || "").includes("sched") || r.trigger === "initial_discovery"
        : !String(r.trigger || "").includes("cron") && !String(r.trigger || "").includes("sched")
    );
  }, [data, historyTriggerFilter]);

  const selectedIntegrationIncidents = useMemo(() => {
    if (!selectedIntegration) return [];
    return incidents.filter((inc) => inc.providerId === selectedIntegration.id);
  }, [incidents, selectedIntegration]);

  const openIntegrationModal = (id: string, tab: DetailSubTabKey = "details") => {
    setSelectedIntegrationId(id);
    setDetailSubTab(tab);
  };

  const activeSupportIncident = useMemo(() => {
    if (supportIncidentId) {
      return incidents.find((i) => i.incidentId === supportIncidentId) || incidents[0] || null;
    }
    return data?.developerAlerts?.[0] || incidents[0] || null;
  }, [incidents, data, supportIncidentId]);

  return (
    <AdminLayout
      title="API & Integration Center"
      titleClassName="text-[#2D5A4A]"
      subtitle="Centralized real-time monitoring, automatic recovery, and incident diagnostics."
      mainClassName="bg-white"
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={fetchOverview}
            disabled={loading || runningAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-300 bg-white text-black text-xs font-bold hover:border-[#2D5A4A] transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleTestAll}
            disabled={runningAll || loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            {runningAll ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            <span>{runningAll ? "Running Live Checks..." : "Test All Integrations"}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {/* Feedback Banners */}
        {errorBanner && (
          <div className="bg-red-50 border border-red-300 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs text-red-900">
            <div className="flex items-start gap-2.5">
              <XCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
              <span className="font-semibold">{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-700 hover:text-red-950 font-bold cursor-pointer"
              aria-label="Dismiss error banner"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {toast && (
          <div className="bg-[#F3F8EE] border border-[#7AA05A] rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#2D5A4A]">
            <div className="flex items-center gap-2.5 font-semibold">
              <CheckCircle2 size={16} className="text-[#7AA05A] shrink-0" />
              <span>{toast}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[#2D5A4A] font-bold cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* 4 Streamlined Main Navigation Categories */}
        <div className="bg-white border border-neutral-200 rounded-xl p-1.5 overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {MAIN_TABS.map((t) => {
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => switchTab(t.key)}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-[#2D5A4A] text-white shadow-xs"
                      : "text-black/80 hover:bg-neutral-100 hover:text-[#2D5A4A]"
                  }`}
                >
                  {t.label}
                  {t.key === "incidents" && (data?.openIncidentsCount ?? 0) > 0 && (
                    <span
                      className={`ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        active ? "bg-white text-[#2D5A4A]" : "bg-red-100 text-red-800"
                      }`}
                    >
                      {data?.openIncidentsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ================================================================ */}
        {/* 1. OVERVIEW DASHBOARD (Centralized Integrations + Health + Hist) */}
        {/* ================================================================ */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            {/* Search, Filter & Sort Toolbar for All Configured Integrations */}
            <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search integrations by name, service, category, or status..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black focus:outline-none focus:border-[#2D5A4A]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter integrations by status"
                  className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold text-black bg-white"
                >
                  <option value="ALL">All Health States ({integrations.length})</option>
                  <option value="GREEN">Operational</option>
                  <option value="YELLOW">Degraded / Warning</option>
                  <option value="RED">Failed</option>
                  <option value="GREY">Not Configured</option>
                  <option value="BLUE">Scheduled Maintenance</option>
                </select>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Filter integrations by category"
                  className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold text-black bg-white"
                >
                  <option value="ALL">All Categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-2 border border-neutral-300 rounded-lg bg-white text-xs">
                  <ArrowUpDown size={13} className="text-neutral-500" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as any)}
                    aria-label="Sort integrations"
                    className="font-semibold text-black bg-transparent focus:outline-none"
                  >
                    <option value="health">Sort: Attention First</option>
                    <option value="latest">Sort: Latest Check</option>
                    <option value="name">Sort: Name A–Z</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Distinct Identifiable Visual Chart Cards Grid (Every card clickable) */}
            {loading && integrations.length === 0 ? (
              <div className="border border-neutral-200 rounded-xl p-10 text-center text-xs text-neutral-600 flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin text-[#2D5A4A]" />
                <span>Loading discovered DR.MEDEX integrations...</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredIntegrations.map((item) => {
                  const palette = getProviderColor(item.id);
                  const isTesting = testingProviderId === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => openIntegrationModal(item.id, "details")}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openIntegrationModal(item.id, "details");
                        }
                      }}
                      className="bg-white border border-neutral-200 hover:border-[#2D5A4A] rounded-xl overflow-hidden shadow-2xs transition flex flex-col justify-between cursor-pointer group"
                    >
                      {/* Distinct Integration Accent Strip */}
                      <div className="h-1.5 w-full" style={{ backgroundColor: palette.hex }} />

                      <div className="p-4 sm:p-5 space-y-3.5 flex-1">
                        {/* Header: Icon + Name + Environment + Status */}
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className="p-2 rounded-lg border shrink-0"
                              style={{ backgroundColor: palette.softBg, borderColor: palette.border }}
                            >
                              <ProviderIcon id={item.id} colorHex={palette.hex} />
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-extrabold text-black truncate group-hover:text-[#2D5A4A] transition-colors">
                                {item.name}
                              </h3>
                              <div className="text-[11px] text-neutral-600 flex flex-wrap items-center gap-1.5">
                                <span>{item.category}</span>
                                <span>·</span>
                                <span className="font-semibold text-black">{item.environment}</span>
                              </div>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                              STATUS_BADGE[item.statusCode] || STATUS_BADGE.GREY
                            }`}
                          >
                            {item.statusLabel}
                          </span>
                        </div>

                        {/* Authentic Historical Latency / Health Visualization */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-neutral-600">Recorded Health Trend</span>
                            <span className="font-mono font-bold text-black">
                              {item.latencyMs != null ? `${item.latencyMs} ms` : "No probe"}
                            </span>
                          </div>
                          {formatTrendChart(item.trendHistory, palette.hex)}
                        </div>

                        {/* Service-Specific Metrics & Config Readiness Bar */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-neutral-600">Configuration Readiness</span>
                            <strong className="text-black font-mono">{item.configCompleteness}%</strong>
                          </div>
                          <div className="w-full h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                            <div
                              className="h-full transition-all"
                              style={{ width: `${item.configCompleteness}%`, backgroundColor: palette.hex }}
                            />
                          </div>
                        </div>

                        <p className="text-xs text-neutral-800 line-clamp-2 min-h-[2rem]">
                          {item.message}
                        </p>

                        <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-neutral-100">
                          <div>
                            <span className="text-neutral-500 block">Last Successful Check</span>
                            <strong className="text-[#2D5A4A]">{fmtDate(item.lastSuccessAt)}</strong>
                          </div>
                          <div>
                            <span className="text-neutral-500 block">Usage / Quota</span>
                            <strong className="text-black truncate block" title={item.quota?.label || "Not available from provider"}>
                              {item.quota?.available ? item.quota.label : "Not available from provider"}
                            </strong>
                          </div>
                        </div>
                      </div>

                      {/* Quick Action Footer (Stop propagation on buttons) */}
                      <div
                        className="px-4 py-2.5 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openIntegrationModal(item.id, "details")}
                          className="text-xs font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                        >
                          Manage &amp; Inspect →
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTestSingle(item.id)}
                          disabled={isTesting}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-neutral-300 bg-white hover:border-[#2D5A4A] text-[11px] font-bold text-black cursor-pointer disabled:opacity-50"
                        >
                          {isTesting ? <Loader2 size={11} className="animate-spin" /> : <Activity size={11} />}
                          <span>{isTesting ? "Testing..." : "Test Connection"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Integrated Section 6: Integration Health Monitoring Breakdown */}
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
                <div>
                  <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
                    <Activity size={16} className="text-[#2D5A4A]" />
                    Integration Health Monitoring
                  </h2>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    Live backend monitoring status across Operational, Degraded, Failed, and Unconfigured services. Last check: {fmtDate(data?.latestCheckAt)}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-full bg-[#F3F8EE] text-[#2D5A4A] border border-[#7AA05A]/40">
                    Operational: {data?.counts?.operational ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-300">
                    Degraded: {data?.counts?.degraded ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-800 border border-red-300">
                    Failed: {data?.counts?.failed ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-neutral-100 text-neutral-700 border border-neutral-300">
                    Not Configured: {data?.counts?.notConfigured ?? 0}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="px-3 py-2.5">Integration</th>
                      <th className="px-3 py-2.5">Health</th>
                      <th className="px-3 py-2.5">Response Time</th>
                      <th className="px-3 py-2.5">Last Success</th>
                      <th className="px-3 py-2.5">Latest Check Summary</th>
                      <th className="px-3 py-2.5 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {integrations.map((item) => (
                      <tr key={item.id} className="hover:bg-neutral-50/70">
                        <td className="px-3 py-2.5 font-bold text-black">{item.name}</td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${STATUS_BADGE[item.statusCode]}`}>
                            {item.statusLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-black">
                          {item.latencyMs != null ? `${item.latencyMs} ms` : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-neutral-700">{fmtDate(item.lastSuccessAt)}</td>
                        <td className="px-3 py-2.5 text-neutral-700 max-w-xs truncate">{item.message}</td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openIntegrationModal(item.id, "details")}
                            className="text-xs font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                          >
                            Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Integrated Section 10: Automated & Manual Test History */}
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
                <div>
                  <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
                    <History size={16} className="text-[#7AA05A]" />
                    Automated &amp; Manual Test History
                  </h2>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    Scheduler: Vercel Cron (`/api/cron/cleanup-activity`) &amp; GitHub Actions (`daily-integration-health.yml`) —{" "}
                    <strong>{data?.settings?.dailyMonitoringEnabled !== false ? data?.settings?.dailyScheduleUtc : "Paused"}</strong>.
                  </p>
                </div>
                <select
                  value={historyTriggerFilter}
                  onChange={(e) => setHistoryTriggerFilter(e.target.value)}
                  aria-label="Filter test history by trigger"
                  className="px-2.5 py-1.5 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Runs</option>
                  <option value="auto">Automated Scheduled Runs</option>
                  <option value="manual">Manual Triggered Runs</option>
                </select>
              </div>

              {filteredHistory.length === 0 ? (
                <p className="text-xs text-neutral-600 py-2">
                  Historical monitoring runs have not been recorded yet. Click “Test All Integrations” above to execute and store a baseline run.
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredHistory.slice(0, 10).map((run: any) => (
                    <div
                      key={run.runId}
                      className="border border-neutral-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-bold text-[10px] uppercase">
                          {run.trigger}
                        </span>
                        <strong className="text-black">{fmtDate(run.checkedAt)}</strong>
                        <span className="text-neutral-500">by {run.triggeredBy || "System"}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                        <span className="text-[#2D5A4A] font-bold">OK: {run.counts?.operational ?? 0}</span>
                        <span className="text-amber-800">Degraded: {run.counts?.degraded ?? 0}</span>
                        <span className="text-red-700 font-bold">Failed: {run.counts?.failed ?? 0}</span>
                        <span className="text-neutral-600">{run.durationMs ?? 0} ms</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* 2. ERROR & INCIDENT LOGS (Centralized Admin Error Center)        */}
        {/* ================================================================ */}
        {activeTab === "incidents" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-black">
                    Centralized Error &amp; Incident Logs
                  </h2>
                  <p className="text-xs text-neutral-600">
                    All API, database, authentication, payment, and webhook diagnostics are isolated here (never shown to customers). Secrets, tokens, and credentials are redacted prior to storage and export.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportIncidents("csv")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold hover:border-[#2D5A4A] cursor-pointer"
                  >
                    <Download size={13} /> Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportIncidents("json")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold hover:border-[#2D5A4A] cursor-pointer"
                  >
                    <Download size={13} /> Export JSON
                  </button>
                </div>
              </div>

              {/* Search, Date Range, Integration, Severity, Status & Module Filters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5 pt-1">
                <input
                  type="text"
                  value={incSearch}
                  onChange={(e) => setIncSearch(e.target.value)}
                  placeholder="Search ID, Correlation, Message..."
                  className="xl:col-span-2 px-3 py-2 border border-neutral-300 rounded-lg text-xs text-black"
                />
                <select
                  value={incProviderFilter}
                  onChange={(e) => setIncProviderFilter(e.target.value)}
                  aria-label="Filter incidents by integration"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Integrations</option>
                  {integrations.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
                <select
                  value={incSeverityFilter}
                  onChange={(e) => setIncSeverityFilter(e.target.value)}
                  aria-label="Filter incidents by severity"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select
                  value={incStatusFilter}
                  onChange={(e) => setIncStatusFilter(e.target.value)}
                  aria-label="Filter incidents by status"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                </select>
                <input
                  type="date"
                  value={incDateFrom}
                  onChange={(e) => setIncDateFrom(e.target.value)}
                  aria-label="Filter incidents from date"
                  title="From Date"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs bg-white"
                />
                <input
                  type="date"
                  value={incDateTo}
                  onChange={(e) => setIncDateTo(e.target.value)}
                  aria-label="Filter incidents to date"
                  title="To Date"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs bg-white"
                />
              </div>

              {featureOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-neutral-600">Application Module:</span>
                  <select
                    value={incFeatureFilter}
                    onChange={(e) => setIncFeatureFilter(e.target.value)}
                    aria-label="Filter incidents by application module"
                    className="px-2.5 py-1.5 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                  >
                    <option value="all">All Modules</option>
                    {featureOptions.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {filteredIncidents.length === 0 ? (
              <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center text-xs text-neutral-600">
                No incidents match the selected filters.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredIncidents.map((inc) => (
                  <div
                    key={inc.incidentId}
                    className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(inc.severity)}`}>
                          {normalizeSeverityLabel(inc.severity)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-300 text-[10px] font-bold uppercase">
                          {inc.status}
                        </span>
                        <strong className="text-sm text-black">
                          {inc.providerName} — {inc.errorTitle}
                        </strong>
                        <span className="text-[11px] font-mono text-neutral-500">
                          {inc.incidentId}
                        </span>
                      </div>

                      {/* All 6 Incident Actions */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedIncident(inc)}
                          className="px-2.5 py-1 rounded-md border border-neutral-300 text-[11px] font-bold hover:border-[#2D5A4A] cursor-pointer"
                        >
                          Inspect Details
                        </button>
                        <button
                          type="button"
                          onClick={() => handleVerifyIncident(inc)}
                          disabled={verifyingIncidentId === inc.incidentId}
                          className="px-2.5 py-1 rounded-md border border-neutral-300 text-[11px] font-bold hover:border-[#2D5A4A] cursor-pointer disabled:opacity-50"
                        >
                          {verifyingIncidentId === inc.incidentId ? "Verifying..." : "Verify"}
                        </button>
                        {inc.status !== "resolved" && (
                          <button
                            type="button"
                            onClick={() => handleIncidentAction(inc.incidentId, "resolved")}
                            disabled={resolvingIncidentId === inc.incidentId}
                            className="px-2.5 py-1 rounded-md bg-[#2D5A4A] hover:bg-[#23473A] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {resolvingIncidentId === inc.incidentId ? "Verifying..." : "Resolve"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setIncProviderFilter(inc.providerId);
                            setIncStatusFilter("all");
                          }}
                          className="px-2.5 py-1 rounded-md border border-neutral-300 text-[11px] font-semibold hover:bg-neutral-50 cursor-pointer"
                        >
                          View Related Logs
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTestSingle(inc.providerId)}
                          disabled={testingProviderId === inc.providerId}
                          title="Safe read-only probe only"
                          className="px-2.5 py-1 rounded-md border border-neutral-300 text-[11px] font-semibold hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
                        >
                          {testingProviderId === inc.providerId ? "Retrying..." : "Retry"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openIntegrationModal(inc.providerId, "details")}
                          className="px-2.5 py-1 rounded-md border border-neutral-300 text-[11px] font-semibold hover:bg-neutral-50 cursor-pointer"
                        >
                          View Affected Module
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-neutral-900 bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2">
                      {inc.message}
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px] text-neutral-600">
                      <div>
                        <span className="block text-[10px] uppercase">Timestamp</span>
                        <strong className="text-black">{fmtDate(inc.latestOccurrenceAt)}</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">Endpoint / Operation</span>
                        <strong className="text-black truncate block">{inc.affectedOperation}</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">HTTP / Error Code</span>
                        <strong className="font-mono text-black">
                          {inc.httpStatus ? `${inc.httpStatus} · ` : ""}{inc.errorCode}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">Module</span>
                        <strong className="text-black truncate block">{inc.affectedFeature || inc.affectedOperation}</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">Category / Env</span>
                        <strong className="text-black">{inc.category} · {inc.environment}</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">Retries / Occurrences</span>
                        <strong className="text-black">
                          {(inc.recoveryAttempts || []).length} retries · {inc.occurrences}×
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* 3. EXPIRY & MAINTENANCE                                          */}
        {/* ================================================================ */}
        {activeTab === "maintenance" && (
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-extrabold text-black flex items-center gap-2">
                <CalendarClock size={18} className="text-[#2D5A4A]" />
                Expiry &amp; Maintenance Schedule
              </h2>
              <p className="text-xs text-neutral-600 mt-0.5">
                Live TLS certificate expirations, provider migration cutover dates, and quota warnings. Unverified external dates are explicitly marked without fabrication.
              </p>
            </div>

            {(data?.maintenanceItems || []).length === 0 ? (
              <div className="border border-neutral-200 rounded-lg p-6 text-center text-xs text-neutral-600">
                No upcoming expirations or maintenance events detected.
              </div>
            ) : (
              <div className="space-y-3">
                {(data?.maintenanceItems || []).map((m: any, idx: number) => (
                  <div
                    key={`${m.providerId}-${idx}`}
                    className="border border-neutral-200 rounded-xl p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-extrabold text-sm text-black">
                        {m.providerName} — {m.kind}
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          m.verifiedByApi
                            ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                            : "bg-amber-50 text-amber-900 border-amber-300"
                        }`}
                      >
                        {m.badge}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-800">{m.detail}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1 text-[11px] text-neutral-600">
                      <div>
                        Expiry / Target Date:{" "}
                        <strong className="text-black">
                          {m.expiresAt ? fmtDate(m.expiresAt) : m.migrationTargetDate || "Ongoing"}
                        </strong>
                      </div>
                      <div>
                        Days Remaining:{" "}
                        <strong className="text-black">
                          {typeof m.daysRemaining === "number" ? `${m.daysRemaining} days` : "Manual Verification Required"}
                        </strong>
                      </div>
                      <div>
                        Affected Integration: <strong className="text-black">{m.providerName}</strong>
                      </div>
                      <div className="sm:text-right">
                        <button
                          type="button"
                          onClick={() => openIntegrationModal(m.providerId, "maintenance")}
                          className="font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                        >
                          Inspect Integration →
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* 4. DEVELOPER SUPPORT                                             */}
        {/* ================================================================ */}
        {activeTab === "support" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 pb-4">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-lg bg-[#F3F8EE] border border-[#7AA05A]/40">
                    <LifeBuoy size={20} className="text-[#2D5A4A]" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-black">
                      Developer Support &amp; Diagnostic Escalation
                    </h2>
                    <p className="text-xs text-neutral-600 mt-0.5">
                      Internal administrator support channel. Export credential-free incident diagnostics and contact engineering directly.
                    </p>
                  </div>
                </div>
                <a
                  href={`mailto:${data?.settings?.developerContactEmail || "support@drmedex.com"}?subject=${encodeURIComponent(
                    `DR.MEDEX Integration Support${activeSupportIncident ? ` (${activeSupportIncident.incidentId})` : ""}`
                  )}`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  <Mail size={14} />
                  <span>Contact Developer to Resolve</span>
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="border border-neutral-200 rounded-lg p-4 space-y-1">
                  <div className="font-bold text-black">Configured Developer Email</div>
                  <div className="text-[#2D5A4A] font-semibold">
                    {data?.settings?.developerContactEmail || "support@drmedex.com"}
                  </div>
                </div>
                <div className="border border-neutral-200 rounded-lg p-4 space-y-1">
                  <div className="font-bold text-black">Developer Portfolio / Reference</div>
                  <a
                    href={data?.settings?.developerPortfolioUrl || "https://www.shivanshnarain.me/"}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#2D5A4A] font-bold hover:underline"
                  >
                    {data?.settings?.developerPortfolioUrl || "https://www.shivanshnarain.me/"}
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>

              {/* Error Report Reference + Diagnostic Export */}
              <div className="border border-neutral-200 rounded-xl p-4 space-y-3 bg-neutral-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-xs text-black uppercase tracking-wider">
                    Redacted Diagnostic Report Generator
                  </strong>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={activeSupportIncident?.incidentId || ""}
                      onChange={(e) => setSupportIncidentId(e.target.value)}
                      aria-label="Select incident for support report"
                      className="px-2.5 py-1.5 border border-neutral-300 rounded-lg text-xs bg-white"
                    >
                      {incidents.length === 0 ? (
                        <option value="">No recorded incidents</option>
                      ) : (
                        incidents.map((inc) => (
                          <option key={inc.incidentId} value={inc.incidentId}>
                            {inc.incidentId} — {inc.providerName} ({inc.errorCode})
                          </option>
                        ))
                      )}
                    </select>
                    {activeSupportIncident && (
                      <button
                        type="button"
                        onClick={() => handleCopyDiagnosticBundle(activeSupportIncident)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-neutral-300 hover:border-[#2D5A4A] text-xs font-bold cursor-pointer"
                      >
                        {copiedId === activeSupportIncident.incidentId ? <Check size={12} /> : <Copy size={12} />}
                        <span>
                          {copiedId === activeSupportIncident.incidentId ? "Copied Report" : "Copy Safe Report"}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportIncidents("json")}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-neutral-300 hover:border-[#2D5A4A] text-xs font-bold cursor-pointer"
                    >
                      <Download size={12} />
                      <span>Download JSON</span>
                    </button>
                  </div>
                </div>

                {activeSupportIncident ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="bg-white border border-neutral-200 rounded-lg p-3 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-neutral-500">
                        Incident Reference &amp; Diagnostic Summary
                      </span>
                      <p className="font-mono text-[11px] text-black font-bold">
                        {activeSupportIncident.incidentId} · {activeSupportIncident.errorCode}
                      </p>
                      <p className="text-neutral-800">{activeSupportIncident.message}</p>
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-lg p-3 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-[#2D5A4A]">
                        Troubleshooting Next Action
                      </span>
                      <p className="text-black font-semibold">
                        {activeSupportIncident.developerAction?.recommendedNextAction ||
                          activeSupportIncident.suggestedResolution}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        Access Scope: {activeSupportIncident.developerAction?.requiredAccess || "Credentials / Dashboard Access"}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#2D5A4A] font-semibold">
                    Zero open incidents right now. All diagnostics are healthy.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* CLICKABLE INTEGRATION DETAIL VIEW MODAL (Sections A–F)           */}
        {/* ================================================================ */}
        {selectedIntegration && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-6">
            <div className="bg-white border border-neutral-300 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-black">
              <div
                className="h-2 w-full shrink-0"
                style={{ backgroundColor: getProviderColor(selectedIntegration.id).hex }}
              />
              <div className="p-4 sm:p-5 border-b border-neutral-200 flex items-start justify-between gap-3 bg-white">
                <div className="flex items-start gap-3">
                  <div
                    className="p-2.5 rounded-xl border"
                    style={{
                      backgroundColor: getProviderColor(selectedIntegration.id).softBg,
                      borderColor: getProviderColor(selectedIntegration.id).border
                    }}
                  >
                    <ProviderIcon
                      id={selectedIntegration.id}
                      colorHex={getProviderColor(selectedIntegration.id).hex}
                    />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-extrabold text-black">{selectedIntegration.name}</h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                          STATUS_BADGE[selectedIntegration.statusCode]
                        }`}
                      >
                        {selectedIntegration.statusLabel}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 mt-0.5">
                      {selectedIntegration.category} · Environment: <strong>{selectedIntegration.environment}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedIntegrationId(null)}
                  className="p-1.5 rounded-lg hover:bg-neutral-100 cursor-pointer"
                  aria-label="Close integration details"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Detail View Sub-Navigation (A–F) */}
              <div className="px-4 py-2 bg-neutral-50 border-b border-neutral-200 overflow-x-auto shrink-0">
                <div className="flex items-center gap-1 min-w-max">
                  {[
                    { key: "details" as DetailSubTabKey, label: "View Details", icon: FileText },
                    { key: "errors" as DetailSubTabKey, label: `View Error Logs (${selectedIntegrationIncidents.length})`, icon: AlertTriangle },
                    { key: "config" as DetailSubTabKey, label: "View Configuration Status", icon: Lock },
                    { key: "usage" as DetailSubTabKey, label: "View Usage", icon: Gauge },
                    { key: "maintenance" as DetailSubTabKey, label: "View Maintenance History", icon: Wrench },
                    { key: "test" as DetailSubTabKey, label: "Test Connection", icon: Activity }
                  ].map((st) => {
                    const Icon = st.icon;
                    const active = detailSubTab === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => setDetailSubTab(st.key)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                          active
                            ? "bg-[#2D5A4A] text-white"
                            : "text-neutral-700 hover:bg-neutral-200/70"
                        }`}
                      >
                        <Icon size={13} />
                        <span>{st.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Detail Body */}
              <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
                {/* A. View Details */}
                {detailSubTab === "details" && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Integration Purpose</span>
                        <strong className="text-black mt-0.5 block">
                          {selectedIntegration.purpose || selectedIntegration.description}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Connected Application Modules</span>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {(selectedIntegration.connectedModules || [selectedIntegration.category]).map((mod) => (
                            <span
                              key={mod}
                              className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-semibold text-black text-[11px]"
                            >
                              {mod}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Last Successful Connection Check</span>
                        <strong className="text-[#2D5A4A]">{fmtDate(selectedIntegration.lastSuccessAt)}</strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Last Failed Connection Check</span>
                        <strong className={selectedIntegration.lastErrorAt ? "text-red-700" : "text-black"}>
                          {fmtDate(selectedIntegration.lastErrorAt)}
                        </strong>
                      </div>
                    </div>

                    <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3.5 space-y-1">
                      <span className="text-[11px] font-bold uppercase text-neutral-500">
                        Latest Response Info ({selectedIntegration.lastOperation || "Health Check"})
                      </span>
                      <p className="text-black font-medium">{selectedIntegration.message}</p>
                      <div className="text-[11px] text-neutral-600 pt-1">
                        Response latency: <strong>{selectedIntegration.latencyMs != null ? `${selectedIntegration.latencyMs} ms` : "Not measured"}</strong> · Checked: <strong>{fmtDate(selectedIntegration.checkedAt)}</strong>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-neutral-500">
                        Recorded Historical Health Trend
                      </div>
                      {formatTrendChart(
                        selectedIntegration.trendHistory,
                        getProviderColor(selectedIntegration.id).hex
                      )}
                    </div>
                  </div>
                )}

                {/* B. View Error Logs */}
                {detailSubTab === "errors" && (
                  <div className="space-y-3">
                    {selectedIntegrationIncidents.length === 0 ? (
                      <div className="border border-neutral-200 rounded-lg p-6 text-center text-neutral-600">
                        No error incidents logged for {selectedIntegration.name}.
                      </div>
                    ) : (
                      selectedIntegrationIncidents.map((inc) => (
                        <div key={inc.incidentId} className="border border-neutral-200 rounded-xl p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(inc.severity)}`}>
                                {normalizeSeverityLabel(inc.severity)}
                              </span>
                              <strong className="text-black">{inc.errorTitle}</strong>
                              <span className="font-mono text-neutral-500">{inc.errorCode}</span>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-300 text-[10px] font-bold uppercase">
                              {inc.status}
                            </span>
                          </div>
                          <p className="text-neutral-800">{inc.message}</p>
                          <div className="flex flex-wrap gap-4 text-[11px] text-neutral-600">
                            <span>Timestamp: <strong className="text-black">{fmtDate(inc.latestOccurrenceAt)}</strong></span>
                            <span>HTTP: <strong className="text-black">{inc.httpStatus || "—"}</strong></span>
                            <span>Endpoint: <strong className="text-black">{inc.affectedOperation}</strong></span>
                            <span>Module: <strong className="text-black">{inc.affectedFeature || inc.affectedOperation}</strong></span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* C. View Configuration Status (Zero secrets exposed) */}
                {detailSubTab === "config" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Environment Mode</span>
                        <strong className="text-black">{selectedIntegration.environment}</strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">API Endpoint</span>
                        <strong className="font-mono text-black">{selectedIntegration.apiEndpoint || "Configured via environment"}</strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Authentication Configuration</span>
                        <strong className="text-black">{selectedIntegration.authMethod || "Server-side Credentials"}</strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Webhook Configuration Status</span>
                        <strong className="text-black">
                          {selectedIntegration.webhookSupported
                            ? selectedIntegration.webhookConfigured
                              ? "Configured & Secret Verified"
                              : "Webhook Secret Missing"
                            : "Not applicable for this provider"}
                        </strong>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-neutral-600">
                        <span>Environment Variables Presence (Values never transmitted or shown)</span>
                        <span>Last validated: {fmtDate(selectedIntegration.checkedAt)}</span>
                      </div>
                      {selectedIntegration.envVars.map((env) => (
                        <div
                          key={env.name}
                          className="flex items-center justify-between border border-neutral-200 rounded-lg px-3 py-2"
                        >
                          <span className="font-mono font-bold text-black">{env.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              env.present ? "bg-[#F3F8EE] text-[#2D5A4A]" : "bg-red-50 text-red-700"
                            }`}
                          >
                            {env.present ? "Configured" : "Missing"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* D. View Usage (Honest provider metrics, never fabricated quotas) */}
                {detailSubTab === "usage" && (
                  <div className="space-y-3">
                    {!selectedIntegration.quota?.available ? (
                      <div className="border border-neutral-200 rounded-lg p-5 space-y-1.5 bg-neutral-50">
                        <strong className="text-black">Provider Usage &amp; Quota</strong>
                        <p className="text-neutral-700">
                          Not available from provider (this provider API does not expose live billing/quota counters via server SDK).
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Plan / Utilization</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.plan || "Active"} ·{" "}
                            {selectedIntegration.quota.usedPercent != null
                              ? `${selectedIntegration.quota.usedPercent}%`
                              : "Not available from provider"}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Storage Used</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.storageMb != null
                              ? `${selectedIntegration.quota.storageMb} MB`
                              : "Not available from provider"}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Bandwidth Used</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.bandwidthMb != null
                              ? `${selectedIntegration.quota.bandwidthMb} MB`
                              : "Not available from provider"}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Transformations / Requests</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.transformationsUsed != null
                              ? selectedIntegration.quota.transformationsUsed
                              : selectedIntegration.quota.collections != null
                              ? `${selectedIntegration.quota.collections} collections (${selectedIntegration.quota.objects ?? 0} docs)`
                              : "Not available from provider"}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Credits / Limit</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.used != null && selectedIntegration.quota.limit != null
                              ? `${selectedIntegration.quota.used} / ${selectedIntegration.quota.limit}`
                              : "Not available from provider"}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Stored Asset / DB Summary</span>
                          <strong className="text-black">
                            {selectedIntegration.quota.resourcesCount != null
                              ? `${selectedIntegration.quota.resourcesCount} resources`
                              : selectedIntegration.quota.dataMb != null
                              ? `${selectedIntegration.quota.dataMb} MB data`
                              : selectedIntegration.quota.label || "Not available from provider"}
                          </strong>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* E. View Maintenance History */}
                {detailSubTab === "maintenance" && (
                  <div className="space-y-3">
                    <div className="border border-neutral-200 rounded-lg p-3.5 space-y-1">
                      <strong className="text-black">Expiry &amp; Maintenance Notice</strong>
                      <p className="text-neutral-800">
                        {selectedIntegration.expiry?.label || selectedIntegration.maintenanceWarning || "No active maintenance or expiry warnings."}
                      </p>
                    </div>
                    {(selectedIntegration.recoveryAttempts || []).length > 0 && (
                      <div className="border border-neutral-200 rounded-lg p-3.5 space-y-1.5">
                        <strong className="text-black">Recovery Attempts</strong>
                        <ul className="list-disc pl-4 space-y-1 text-neutral-800">
                          {selectedIntegration.recoveryAttempts!.map((a, idx) => (
                            <li key={idx}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="border border-neutral-200 rounded-lg p-3.5 space-y-1.5">
                      <strong className="text-black">Recent Probe History ({selectedIntegration.trendHistory?.length || 0} recorded runs)</strong>
                      {!selectedIntegration.trendHistory?.length ? (
                        <p className="text-neutral-600">No historical probe runs recorded yet.</p>
                      ) : (
                        <div className="space-y-1">
                          {[...selectedIntegration.trendHistory].reverse().slice(0, 8).map((pt, i) => (
                            <div key={i} className="flex items-center justify-between border-b border-neutral-100 py-1 text-[11px]">
                              <span>{fmtDate(pt.checkedAt)} ({pt.trigger || "check"})</span>
                              <span className="font-mono font-bold">
                                {pt.statusCode} {pt.latencyMs != null ? `· ${pt.latencyMs} ms` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* F. Dedicated Safe Test Connection Tab */}
                {detailSubTab === "test" && (
                  <div className="space-y-4">
                    <div className="border border-neutral-200 rounded-xl p-4 bg-neutral-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <strong className="text-black block">Safe Non-Destructive Connection Probe</strong>
                        <p className="text-neutral-600 mt-0.5">
                          Executes a read-only credential and endpoint check without creating payments, orders, shipments, or customer mutations.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTestSingle(selectedIntegration.id)}
                        disabled={testingProviderId === selectedIntegration.id}
                        className="shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {testingProviderId === selectedIntegration.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Activity size={14} />
                        )}
                        <span>
                          {testingProviderId === selectedIntegration.id ? "Testing Connection..." : "Run Test Connection"}
                        </span>
                      </button>
                    </div>

                    {liveTestResult && liveTestResult.providerId === selectedIntegration.id && (
                      <div
                        className={`border rounded-xl p-4 space-y-2 ${
                          liveTestResult.success
                            ? "bg-[#F3F8EE] border-[#7AA05A]"
                            : "bg-red-50 border-red-300"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-black">Result: {liveTestResult.statusLabel}</strong>
                          <span className="font-mono font-bold">
                            {liveTestResult.latencyMs != null ? `${liveTestResult.latencyMs} ms` : "—"}
                          </span>
                        </div>
                        <p>{liveTestResult.message}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-neutral-700 pt-1">
                          <span>Started: <strong>{fmtDate(liveTestResult.startedAt)}</strong></span>
                          <span>Completed: <strong>{fmtDate(liveTestResult.completedAt)}</strong></span>
                        </div>
                        {liveTestResult.errorDetails && (
                          <div className="text-[11px] text-red-800 font-semibold">
                            Error details: {liveTestResult.errorDetails}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* INCIDENT INSPECT MODAL */}
        {selectedIncident && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white border border-neutral-300 rounded-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-2xl text-black">
              <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(selectedIncident.severity)}`}>
                      {normalizeSeverityLabel(selectedIncident.severity)}
                    </span>
                    <span className="text-xs font-mono text-neutral-500">{selectedIncident.incidentId}</span>
                  </div>
                  <h3 className="mt-1 text-base font-extrabold text-black">
                    {selectedIncident.providerName} — {selectedIncident.errorTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedIncident(null)}
                  className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                  aria-label="Close incident modal"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Application Module</span>
                  <strong>{selectedIncident.affectedFeature || selectedIncident.affectedOperation}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Correlation ID</span>
                  <strong className="font-mono">{selectedIncident.correlationId || "—"}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">HTTP Status / Code</span>
                  <strong>
                    {selectedIncident.httpStatus ? `HTTP ${selectedIncident.httpStatus} · ` : ""}
                    {selectedIncident.errorCode}
                  </strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-neutral-500 block">Occurrences &amp; Window</span>
                  <strong>
                    {selectedIncident.occurrences}× ({fmtDate(selectedIncident.firstSeenAt)} → {fmtDate(selectedIncident.latestOccurrenceAt)})
                  </strong>
                </div>
              </div>

              <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3 text-xs space-y-1">
                <strong className="text-black">Safe Diagnostic Message</strong>
                <p className="text-neutral-800">{selectedIncident.message}</p>
              </div>

              <div className="border border-neutral-200 rounded-lg p-3 text-xs space-y-1">
                <strong className="text-black">Retry History &amp; Verification Result</strong>
                <ul className="list-disc pl-4 space-y-0.5 text-neutral-800">
                  {(selectedIncident.recoveryAttempts || ["Safe diagnostic probe recorded"]).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                {selectedIncident.verificationResult && (
                  <p className="pt-1 font-semibold text-[#2D5A4A]">
                    Verification: {selectedIncident.verificationResult}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => handleVerifyIncident(selectedIncident)}
                  disabled={verifyingIncidentId === selectedIncident.incidentId}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
                >
                  {verifyingIncidentId === selectedIncident.incidentId ? "Verifying..." : "Verify"}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyDiagnosticBundle(selectedIncident)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
                >
                  Copy Safe Report
                </button>
                {selectedIncident.status !== "resolved" && (
                  <button
                    type="button"
                    onClick={() => handleIncidentAction(selectedIncident.incidentId, "resolved")}
                    disabled={resolvingIncidentId === selectedIncident.incidentId}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {resolvingIncidentId === selectedIncident.incidentId ? "Verifying Live..." : "Verify & Resolve"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminIntegrationsPage;
