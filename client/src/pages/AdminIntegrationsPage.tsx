import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Search,
  Shield,
  Sliders,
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
  Info,
  Loader2,
  CalendarClock,
  FileText,
  Gauge,
  History
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";

type StatusCode = "GREEN" | "YELLOW" | "RED" | "GREY" | "BLUE";
type TabKey =
  | "overview"
  | "integrations"
  | "health"
  | "incidents"
  | "usage"
  | "maintenance"
  | "history"
  | "support"
  | "settings";

interface EnvFlag {
  name: string;
  present: boolean;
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

interface AuditEventItem {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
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
  pendingConfigurationCount?: number;
  pendingConfiguration?: IntegrationItem[];
  developerMaintenanceRequired: boolean;
  developerAlerts: IncidentItem[];
  integrations: IntegrationItem[];
  openIncidentsCount: number;
  incidents: IncidentItem[];
  maintenanceItems: any[];
  history: any[];
  recoveryAttempts: any[];
  auditEvents?: AuditEventItem[];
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
    updatedAt?: string | null;
    updatedBy?: string | null;
  };
}

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview Dashboard" },
  { key: "integrations", label: "All Integrations" },
  { key: "health", label: "API Health Monitoring" },
  { key: "incidents", label: "Error & Incident Logs" },
  { key: "usage", label: "Usage & Quota" },
  { key: "maintenance", label: "Expiry & Maintenance" },
  { key: "history", label: "Automated Test History" },
  { key: "support", label: "Developer Support" },
  { key: "settings", label: "Integration Settings" }
];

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

function ProviderIcon({ id }: { id: string }) {
  const cls = "text-[#2D5A4A] shrink-0";
  switch (id) {
    case "cloudinary":
      return <Cloud size={18} className={cls} />;
    case "mongodb":
      return <Database size={18} className={cls} />;
    case "gemini":
    case "cloudflare":
      return <Sparkles size={18} className={cls} />;
    case "firebase":
    case "supabase":
      return <KeyRound size={18} className={cls} />;
    case "razorpay":
    case "paypal":
      return <CreditCard size={18} className={cls} />;
    case "shipglobal":
    case "shiprocket":
    case "dhl":
      return <Truck size={18} className={cls} />;
    case "email_smtp":
      return <Mail size={18} className={cls} />;
    case "web_push":
      return <Bell size={18} className={cls} />;
    default:
      return <Globe size={18} className={cls} />;
  }
}

function fmtDate(iso?: string | null): string {
  if (!iso) return "Not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function quotaSummary(quota?: Record<string, any>): string {
  if (!quota) return "Usage telemetry pending";
  if (quota.percentUsed !== undefined && quota.percentUsed !== null) {
    return `${quota.percentUsed}% used${quota.metric ? ` (${quota.metric})` : ""}`;
  }
  return quota.metric || quota.source || "Active metered plan";
}

function expirySummary(item: IntegrationItem): string {
  if (item.expiry?.expiryDate) {
    return `${item.expiry.label || "Target"}: ${item.expiry.expiryDate}${
      item.expiry.daysRemaining !== undefined ? ` (${item.expiry.daysRemaining}d remaining)` : ""
    }`;
  }
  if (item.maintenanceWarning) return item.maintenanceWarning;
  return item.expiry?.verificationStatus || "No upcoming credential expiry detected";
}

export const AdminIntegrationsPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get("tab") as TabKey) || "overview";

  const [activeTab, setActiveTab] = useState<TabKey>(TABS.some((t) => t.key === initialTab) ? initialTab : "overview");
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningAll, setRunningAll] = useState(false);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [resolvingIncidentId, setResolvingIncidentId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Integration catalog filters
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  // Centralized Incident Filters
  const [incProviderFilter, setIncProviderFilter] = useState<string>("all");
  const [incSeverityFilter, setIncSeverityFilter] = useState<string>("all");
  const [incStatusFilter, setIncStatusFilter] = useState<string>("all");
  const [incEnvFilter, setIncEnvFilter] = useState<string>("all");
  const [incFeatureFilter, setIncFeatureFilter] = useState<string>("all");
  const [incDateFilter, setIncDateFilter] = useState<string>("");
  const [incSearch, setIncSearch] = useState<string>("");

  // Modals
  const [modalState, setModalState] = useState<{
    provider: IntegrationItem;
    mode: "details" | "config" | "usage" | "maintenance";
  } | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<IncidentItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState({
    expiryWarningDays: 30,
    criticalExpiryDays: 7,
    quotaWarningPercent: 80,
    supabaseMigrationTargetDate: "2027-11-20",
    supabaseRecoveryDeadlineVerified: false,
    supabaseDeadlineNote: "",
    dailyMonitoringEnabled: true
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const switchTab = (next: TabKey) => {
    setActiveTab(next);
    setSearchParams({ tab: next });
  };

  const fetchOverview = useCallback(async () => {
    try {
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/integrations/overview");
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Failed to load API & Integration Center telemetry.");
      }
      setData(json);
      if (json.settings) {
        setSettingsForm({
          expiryWarningDays: json.settings.expiryWarningDays ?? 30,
          criticalExpiryDays: json.settings.criticalExpiryDays ?? 7,
          quotaWarningPercent: json.settings.quotaWarningPercent ?? 80,
          supabaseMigrationTargetDate: json.settings.supabaseMigrationTargetDate || "2027-11-20",
          supabaseRecoveryDeadlineVerified: Boolean(json.settings.supabaseRecoveryDeadlineVerified),
          supabaseDeadlineNote: json.settings.supabaseDeadlineNote || "",
          dailyMonitoringEnabled: json.settings.dailyMonitoringEnabled !== false
        });
      }
    } catch (err: any) {
      setErrorBanner(err.message || "Unable to load integration status.");
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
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
        `Verified all ${json.overview?.counts?.total ?? 14} integrations in ${json.run?.durationMs ?? 0} ms.`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Full health verification failed.");
    } finally {
      setRunningAll(false);
    }
  };

  const handleTestSingle = async (providerId: string) => {
    try {
      setTestingProviderId(providerId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/${providerId}/test`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || `Live verification failed for ${providerId}`);
      }
      setData(json.overview);
      showToast(`${json.result.name}: ${json.result.statusLabel} (${json.result.latencyMs ?? 0} ms)`);
    } catch (err: any) {
      setErrorBanner(err.message || "Live verification failed.");
    } finally {
      setTestingProviderId(null);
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
              ? "Live re-verification failed: service is still returning errors and cannot be marked Resolved."
              : "Failed to update incident status.")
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
          ? `Incident ${incidentId} verified healthy and marked Resolved.`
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
        environment: incEnvFilter,
        feature: incFeatureFilter,
        date: incDateFilter,
        search: incSearch
      });
      const res = await adminFetch(`/api/admin/integrations/incidents/export?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to export incidents.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `drmedex-incidents.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported filtered incident report (${format.toUpperCase()}).`);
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
      affectedFeature: alert.affectedFeature || alert.affectedOperation,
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
      showToast("Redacted developer diagnostic bundle copied to clipboard.");
    } catch {
      setErrorBanner("Clipboard write unavailable.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/integrations/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settingsForm)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save monitoring settings.");
      setData(json.overview);
      showToast("Integration monitoring settings saved.");
    } catch (err: any) {
      setErrorBanner(err.message || "Could not save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const integrations = data?.integrations || [];
  const categories = useMemo(
    () => Array.from(new Set(integrations.map((i) => i.category))).sort(),
    [integrations]
  );

  const filteredIntegrations = useMemo(() => {
    return integrations.filter((item) => {
      if (statusFilter !== "ALL" && item.statusCode !== statusFilter) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${item.name} ${item.id} ${item.category} ${item.message} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [integrations, statusFilter, categoryFilter, searchTerm]);

  const incidents = data?.incidents || [];
  const featureOptions = useMemo(
    () =>
      Array.from(
        new Set(
          incidents
            .map((inc) => inc.affectedFeature || inc.affectedOperation)
            .filter(Boolean)
        )
      ).sort(),
    [incidents]
  );

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (incProviderFilter !== "all" && inc.providerId !== incProviderFilter) return false;
      if (incSeverityFilter !== "all") {
        const target = incSeverityFilter.toLowerCase();
        const norm = normalizeSeverityLabel(inc.severity).toLowerCase();
        if (norm !== target && inc.severity !== target) return false;
      }
      if (incStatusFilter !== "all" && inc.status !== incStatusFilter) return false;
      if (incEnvFilter !== "all" && inc.environment !== incEnvFilter) return false;
      if (
        incFeatureFilter !== "all" &&
        (inc.affectedFeature || inc.affectedOperation) !== incFeatureFilter
      ) {
        return false;
      }
      if (incDateFilter) {
        const d1 = String(inc.firstSeenAt || "").slice(0, 10);
        const d2 = String(inc.latestOccurrenceAt || "").slice(0, 10);
        if (d1 !== incDateFilter && d2 !== incDateFilter) return false;
      }
      if (incSearch.trim()) {
        const q = incSearch.toLowerCase();
        const hay = `${inc.incidentId} ${inc.correlationId || ""} ${inc.providerName} ${
          inc.affectedFeature || ""
        } ${inc.errorCode} ${inc.errorTitle} ${inc.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    incidents,
    incProviderFilter,
    incSeverityFilter,
    incStatusFilter,
    incEnvFilter,
    incFeatureFilter,
    incDateFilter,
    incSearch
  ]);

  const counts = data?.counts || {
    total: 0,
    operational: 0,
    degraded: 0,
    failed: 0,
    notConfigured: 0,
    maintenance: 0
  };

  const pendingConfigs = useMemo(() => {
    if (Array.isArray(data?.pendingConfiguration)) return data.pendingConfiguration;
    return integrations.filter((i) => i.statusCode === "GREY" || i.configCompleteness < 100);
  }, [data, integrations]);

  const healthPercent = useMemo(() => {
    if (!counts.total) return 0;
    return Math.round((counts.operational / counts.total) * 100);
  }, [counts]);

  const openErrorLogsForProvider = (providerId: string) => {
    setIncProviderFilter(providerId);
    setIncStatusFilter("all");
    switchTab("incidents");
  };

  return (
    <AdminLayout
      title="API & Integration Center"
      titleClassName="text-[#7AA05A]"
      subtitle="Centralized real-time monitoring, automatic recovery, and incident diagnostics"
    >
      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 bg-white text-[#000000]">
        {/* Header Row — White Surface, Black Copy, MEDEX Green (#7AA05A) Primary Title */}
        <div className="bg-white border border-neutral-200 rounded-xl p-4 sm:p-6 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#2D5A4A]">
                <Shield size={14} className="text-[#7AA05A]" />
                <span>DR.MEDEX Centralized Infrastructure &amp; Diagnostics</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#7AA05A]">
                API &amp; Integration Center
              </h1>
              <p className="text-xs sm:text-sm text-[#000000]/75 max-w-3xl">
                Centralized real-time monitoring, automatic transient recovery, credential hygiene, and incident management across all 14 connected services. Customer-facing panels never display technical diagnostics.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={fetchOverview}
                disabled={loading || runningAll}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-300 bg-white text-[#000000] text-xs font-bold hover:border-[#7AA05A] hover:text-[#2D5A4A] transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
                Refresh
              </button>
              <button
                type="button"
                onClick={handleTestAll}
                disabled={runningAll || loading}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7AA05A] hover:bg-[#688B4B] text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {runningAll ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
                {runningAll ? "Running Live Checks..." : "Test All Integrations"}
              </button>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-neutral-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#000000]/70">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Last Check: <strong className="text-[#000000]">{fmtDate(data?.latestCheckAt)}</strong>
              </span>
              <span>
                Last Successful Run:{" "}
                <strong className="text-[#2D5A4A]">{fmtDate(data?.latestSuccessfulCheckAt)}</strong>
              </span>
              <span>
                Daily Automation:{" "}
                <strong className="text-[#000000]">
                  {data?.settings?.dailyMonitoringEnabled !== false
                    ? `Enabled (${data?.settings?.dailyScheduleUtc || "02:30 UTC"})`
                    : "Paused"}
                </strong>
              </span>
            </div>
            <span className="font-semibold text-[#2D5A4A]">
              Zero-Leak Policy: Customer error exposure disabled
            </span>
          </div>
        </div>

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
              aria-label="Dismiss alert"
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
              aria-label="Dismiss message"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Top 6 KPI Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: "Total Integrations", value: counts.total, accent: "border-t-neutral-900", tab: "integrations" as TabKey },
            { label: "Operational", value: counts.operational, accent: "border-t-[#7AA05A]", tab: "integrations" as TabKey },
            { label: "Degraded", value: counts.degraded, accent: "border-t-amber-500", tab: "health" as TabKey },
            { label: "Failed", value: counts.failed, accent: "border-t-red-600", tab: "incidents" as TabKey },
            { label: "Not Configured", value: counts.notConfigured, accent: "border-t-neutral-400", tab: "integrations" as TabKey },
            { label: "Active Incidents", value: data?.openIncidentsCount ?? 0, accent: "border-t-[#2D5A4A]", tab: "incidents" as TabKey }
          ].map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={() => switchTab(kpi.tab)}
              className={`text-left bg-white border border-neutral-200 border-t-4 ${kpi.accent} rounded-xl p-3.5 shadow-2xs hover:border-[#7AA05A] transition cursor-pointer`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#000000]/60">
                {kpi.label}
              </div>
              <div className="mt-1 text-2xl font-black text-[#000000]">
                {loading ? "—" : kpi.value}
              </div>
            </button>
          ))}
        </div>

        {/* Navigation Sub-Tabs */}
        <div className="bg-white border border-neutral-200 rounded-xl p-1.5 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {TABS.map((t) => {
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => switchTab(t.key)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-[#7AA05A] text-white shadow-xs"
                      : "text-[#000000]/80 hover:bg-neutral-100 hover:text-[#2D5A4A]"
                  }`}
                >
                  {t.label}
                  {t.key === "incidents" && (data?.openIncidentsCount ?? 0) > 0 && (
                    <span
                      className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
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

        {/* TAB 1: OVERVIEW DASHBOARD */}
        {activeTab === "overview" && (
          <div className="space-y-5">
            {/* 5 Overview Summary Panels */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* 1. Overall Integration Health */}
              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                    <Activity size={16} className="text-[#7AA05A]" />
                    Overall Integration Health
                  </h2>
                  <span className="text-xs font-extrabold text-[#2D5A4A]">{healthPercent}% Healthy</span>
                </div>
                <div className="w-full h-2.5 bg-neutral-100 rounded-full overflow-hidden border border-neutral-200">
                  <div
                    className="h-full bg-[#7AA05A] transition-all duration-300"
                    style={{ width: `${healthPercent}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                  <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-2.5">
                    <span className="text-[#000000]/60 block text-[11px]">Operational</span>
                    <strong className="text-[#2D5A4A] font-extrabold">{counts.operational} / {counts.total}</strong>
                  </div>
                  <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-2.5">
                    <span className="text-[#000000]/60 block text-[11px]">Attention Needed</span>
                    <strong className="text-[#000000] font-extrabold">{counts.failed + counts.degraded}</strong>
                  </div>
                </div>
              </div>

              {/* 2. Last Successful Monitoring Run */}
              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                    <Clock size={16} className="text-[#7AA05A]" />
                    Last Successful Monitoring Run
                  </h2>
                  <button
                    type="button"
                    onClick={() => switchTab("history")}
                    className="text-[11px] font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                  >
                    Full History
                  </button>
                </div>
                <div className="text-xs space-y-1.5">
                  <div className="font-bold text-[#000000]">
                    {fmtDate(data?.latestSuccessfulCheckAt)}
                  </div>
                  {data?.history?.[0] ? (
                    <p className="text-[#000000]/70">
                      Latest run ({data.history[0].triggerType}) inspected{" "}
                      <strong>{data.history[0].summary?.total ?? counts.total}</strong> services in{" "}
                      <strong>{data.history[0].durationMs ?? 0} ms</strong>.
                    </p>
                  ) : (
                    <p className="text-[#000000]/70">
                      Click “Test All Integrations” above to store an immediate verified snapshot.
                    </p>
                  )}
                </div>
              </div>

              {/* 3. Pending Configuration */}
              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                    <Sliders size={16} className="text-[#7AA05A]" />
                    Pending Configuration
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-300 text-[11px] font-bold text-[#000000]">
                    {pendingConfigs.length}
                  </span>
                </div>
                {pendingConfigs.length === 0 ? (
                  <p className="text-xs text-[#2D5A4A] font-semibold">
                    All tracked integrations have required environment keys configured.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {pendingConfigs.slice(0, 4).map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between border border-neutral-200 rounded-lg px-2.5 py-1.5"
                      >
                        <span className="font-bold text-[#000000]">{item.name}</span>
                        <span className="text-[11px] text-[#000000]/65">
                          {item.configCompleteness}% configured
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 4. Recent Incidents */}
              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                    <AlertTriangle size={16} className="text-amber-600" />
                    Recent Incidents
                  </h2>
                  <button
                    type="button"
                    onClick={() => switchTab("incidents")}
                    className="text-xs font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                  >
                    Open Error Center ({incidents.length})
                  </button>
                </div>
                {incidents.length === 0 ? (
                  <div className="border border-neutral-200 rounded-lg p-4 text-xs text-[#2D5A4A] font-semibold">
                    No active or recorded integration incidents.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {incidents.slice(0, 4).map((inc) => (
                      <div
                        key={inc.incidentId}
                        className="border border-neutral-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${severityBadgeClass(
                                inc.severity
                              )}`}
                            >
                              {normalizeSeverityLabel(inc.severity)}
                            </span>
                            <span className="text-xs font-extrabold text-[#000000] truncate">
                              {inc.providerName} — {inc.errorTitle}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#000000]/70 truncate">
                            {inc.affectedFeature || inc.affectedOperation} · {inc.incidentId} ·{" "}
                            {fmtDate(inc.latestOccurrenceAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedIncident(inc)}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg border border-neutral-300 text-[11px] font-bold text-[#000000] hover:border-[#7AA05A] cursor-pointer"
                        >
                          Inspect
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Upcoming Expiry & Maintenance Alerts */}
              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                    <CalendarClock size={16} className="text-[#2D5A4A]" />
                    Upcoming Expiry &amp; Maintenance Alerts
                  </h2>
                  <button
                    type="button"
                    onClick={() => switchTab("maintenance")}
                    className="text-xs font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                  >
                    Expiry &amp; Quota Center
                  </button>
                </div>
                <div className="space-y-2">
                  {(data?.maintenanceItems || []).slice(0, 4).map((m: any) => (
                    <div
                      key={m.id}
                      className="border border-neutral-200 rounded-lg p-3 space-y-1 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-[#000000]">{m.serviceName}: {m.title}</strong>
                        <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-300 text-[10px] font-bold text-[#000000]">
                          {m.verificationStatus || m.source || "Tracked"}
                        </span>
                      </div>
                      <p className="text-[#000000]/75 text-[11px]">{m.message}</p>
                      <div className="text-[10px] text-[#000000]/60 flex flex-wrap gap-3">
                        <span>Target: {m.targetDate || "Ongoing"}</span>
                        <span>Source: {m.source || "System Config"}</span>
                        <span>Verified: {m.lastVerifiedAt ? fmtDate(m.lastVerifiedAt) : "Manual Verification Required"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Admin-Only Developer Action Required Panel */}
            <div className="bg-white border border-neutral-300 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200">
                <div>
                  <h2 className="text-base font-extrabold text-[#000000] flex items-center gap-2">
                    <Wrench size={17} className="text-[#2D5A4A]" />
                    Developer Action Required (Admin-Only Diagnostic Escalations)
                  </h2>
                  <p className="text-xs text-[#000000]/70">
                    Visible exclusively to DR.MEDEX Administrators. Includes safe auto-recovery attempts, failure reasons, and required access scope without exposing secrets.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => switchTab("support")}
                  className="self-start px-3 py-1.5 rounded-lg bg-[#2D5A4A] text-white text-xs font-bold hover:bg-[#23473a] transition cursor-pointer"
                >
                  Open Developer Support
                </button>
              </div>

              {(data?.developerAlerts || []).length === 0 ? (
                <div className="bg-[#F3F8EE] border border-[#7AA05A]/40 rounded-lg p-4 text-xs text-[#2D5A4A] font-semibold">
                  Zero open developer escalations. All failing conditions have either recovered automatically or been resolved after live verification.
                </div>
              ) : (
                <div className="space-y-3">
                  {(data?.developerAlerts || []).map((alert) => {
                    const dev = alert.developerAction;
                    return (
                      <div
                        key={alert.incidentId}
                        className="border border-neutral-200 rounded-xl p-4 space-y-2.5 bg-neutral-50/60"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(
                                alert.severity
                              )}`}
                            >
                              {normalizeSeverityLabel(alert.severity)}
                            </span>
                            <h3 className="text-sm font-extrabold text-[#000000]">
                              {dev?.serviceName || alert.providerName}
                            </h3>
                            <span className="text-[11px] font-mono text-[#000000]/65">
                              {alert.incidentId}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 rounded-md bg-white border border-neutral-300 text-[11px] font-bold text-[#2D5A4A]">
                              Access: {dev?.requiredAccess || "Credentials / Dashboard Access"}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyDiagnosticBundle(alert)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-neutral-300 text-[11px] font-bold text-[#000000] hover:border-[#7AA05A] cursor-pointer"
                            >
                              {copiedId === alert.incidentId ? <Check size={12} /> : <Copy size={12} />}
                              {copiedId === alert.incidentId ? "Copied" : "Copy Report"}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="bg-white border border-neutral-200 rounded-lg p-3 space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[#000000]/60">
                              What Failed (Plain English)
                            </div>
                            <p className="text-[#000000] font-medium">
                              {dev?.whatFailed || alert.message}
                            </p>
                          </div>
                          <div className="bg-white border border-neutral-200 rounded-lg p-3 space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[#000000]/60">
                              Why Automatic Recovery Failed
                            </div>
                            <p className="text-[#000000]">
                              {dev?.whyAutoRecoveryFailed || "Manual configuration or provider verification required."}
                            </p>
                          </div>
                          <div className="bg-white border border-neutral-200 rounded-lg p-3 space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[#000000]/60">
                              Automatic Recovery Attempted
                            </div>
                            <ul className="list-disc pl-4 space-y-0.5 text-[#000000]/80">
                              {(dev?.attemptedActions || alert.recoveryAttempts || ["Bounded retry attempted"]).map(
                                (act, idx) => (
                                  <li key={idx}>{act}</li>
                                )
                              )}
                            </ul>
                          </div>
                          <div className="bg-[#F3F8EE] border border-[#7AA05A]/40 rounded-lg p-3 space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[#2D5A4A]">
                              Exact Recommended Developer Action
                            </div>
                            <p className="text-[#000000] font-semibold">
                              {dev?.recommendedNextAction || alert.suggestedResolution}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: ALL INTEGRATIONS (14 Cards × 10 Fields × 6 Actions) */}
        {activeTab === "integrations" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search services, categories, or diagnostics..."
                  className="w-full pl-9 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-[#000000] focus:outline-none focus:border-[#7AA05A]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter integrations by status"
                  className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold text-[#000000] bg-white"
                >
                  <option value="ALL">All Statuses ({integrations.length})</option>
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
                  className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold text-[#000000] bg-white"
                >
                  <option value="ALL">All Categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredIntegrations.map((item) => {
                const isTesting = testingProviderId === item.id;
                return (
                  <div
                    key={item.id}
                    className="bg-white border border-neutral-200 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-2xs"
                  >
                    <div className="space-y-3">
                      {/* Field 1, 2, 3: Name + Category, Environment, Live Status */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="p-2 rounded-lg bg-[#F3F8EE] border border-[#7AA05A]/30">
                            <ProviderIcon id={item.id} />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-extrabold text-[#000000] truncate">
                              {item.name}
                            </h3>
                            <div className="text-[11px] text-[#000000]/65 flex flex-wrap items-center gap-1.5">
                              <span>{item.category}</span>
                              <span>·</span>
                              <span className="font-semibold text-[#2D5A4A]">Env: {item.environment}</span>
                            </div>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                            STATUS_BADGE[item.statusCode] || STATUS_BADGE.GREY
                          }`}
                        >
                          {item.statusLabel}
                        </span>
                      </div>

                      {/* Field 4: Configuration Completeness % */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#000000]/70">
                            Configuration Completeness
                          </span>
                          <span className="font-extrabold text-[#000000]">
                            {item.configCompleteness}% ({item.envVars.filter((v) => v.present).length}/
                            {item.envVars.length || 0} keys)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${
                              item.configCompleteness === 100 ? "bg-[#7AA05A]" : "bg-amber-500"
                            }`}
                            style={{ width: `${item.configCompleteness}%` }}
                          />
                        </div>
                      </div>

                      {/* Field 10: Short Status Explanation */}
                      <p className="text-xs text-[#000000]/85 bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2">
                        {item.message}
                      </p>

                      {/* Fields 5, 6, 7, 8, 9: Timestamps, Usage/Quota, Expiry/Maintenance */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="border border-neutral-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#000000]/55 block">Last Checked</span>
                          <strong className="text-[#000000]">{fmtDate(item.checkedAt)}</strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#000000]/55 block">Last Successful Check</span>
                          <strong className="text-[#2D5A4A]">{fmtDate(item.lastSuccessAt)}</strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#000000]/55 block">Last Error Timestamp</span>
                          <strong className={item.lastErrorAt ? "text-red-700" : "text-[#000000]"}>
                            {fmtDate(item.lastErrorAt)}
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-[#000000]/55 block">Usage / Quota</span>
                          <strong className="text-[#000000]">{quotaSummary(item.quota)}</strong>
                        </div>
                      </div>

                      <div className="border border-neutral-200 rounded-lg px-2.5 py-1.5 text-[11px]">
                        <span className="text-[#000000]/55">Expiry / Maintenance: </span>
                        <strong className="text-[#000000]">{expirySummary(item)}</strong>
                      </div>
                    </div>

                    {/* All 6 Card Action Buttons */}
                    <div className="pt-3 border-t border-neutral-200 grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => handleTestSingle(item.id)}
                        disabled={isTesting}
                        className="px-2.5 py-1.5 rounded-lg bg-[#7AA05A] hover:bg-[#688B4B] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isTesting ? <Loader2 size={12} className="animate-spin" /> : <Activity size={12} />}
                        {isTesting ? "Testing..." : "Test Connection"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalState({ provider: item, mode: "details" })}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[#000000] hover:border-[#7AA05A] text-[11px] font-bold cursor-pointer"
                      >
                        View Details
                      </button>
                      <button
                        type="button"
                        onClick={() => openErrorLogsForProvider(item.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[#000000] hover:border-[#7AA05A] text-[11px] font-bold cursor-pointer"
                      >
                        View Error Logs
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalState({ provider: item, mode: "config" })}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[#000000] hover:border-[#7AA05A] text-[11px] font-bold cursor-pointer"
                      >
                        View Configuration Status
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalState({ provider: item, mode: "usage" })}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[#000000] hover:border-[#7AA05A] text-[11px] font-bold cursor-pointer"
                      >
                        View Usage
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalState({ provider: item, mode: "maintenance" })}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white text-[#000000] hover:border-[#7AA05A] text-[11px] font-bold cursor-pointer"
                      >
                        View Maintenance History
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: API HEALTH MONITORING */}
        {activeTab === "health" && (
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-[#000000]">
                  Real-Time Endpoint Health &amp; Latency Telemetry
                </h2>
                <p className="text-xs text-[#000000]/65">
                  Every health probe executes server-side against provider endpoints with bounded transient retry recovery.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestAll}
                disabled={runningAll}
                className="px-3 py-1.5 rounded-lg bg-[#7AA05A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {runningAll ? "Probing..." : "Re-Verify All"}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-[#000000]/70 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Latency</th>
                    <th className="px-4 py-3">Verification Method</th>
                    <th className="px-4 py-3">Operation</th>
                    <th className="px-4 py-3">Last Verified</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {integrations.map((item) => (
                    <tr key={item.id} className="hover:bg-neutral-50/70">
                      <td className="px-4 py-3 font-bold text-[#000000]">{item.name}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                            STATUS_BADGE[item.statusCode]
                          }`}
                        >
                          {item.statusLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#000000]">
                        {item.latencyMs != null ? `${item.latencyMs} ms` : "—"}
                      </td>
                      <td className="px-4 py-3 text-[#000000]/75">{item.verificationType || "Diagnostic"}</td>
                      <td className="px-4 py-3 text-[#000000]/75">{item.lastOperation || "Health Check"}</td>
                      <td className="px-4 py-3 text-[#000000]/75">{fmtDate(item.checkedAt)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleTestSingle(item.id)}
                          disabled={testingProviderId === item.id}
                          className="px-2.5 py-1 rounded border border-neutral-300 text-[11px] font-bold hover:border-[#7AA05A] cursor-pointer"
                        >
                          {testingProviderId === item.id ? "Testing..." : "Test"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: CENTRALIZED ERROR & INCIDENT LOGS */}
        {activeTab === "incidents" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#000000]">
                    Centralized Error &amp; Incident Center
                  </h2>
                  <p className="text-xs text-[#000000]/65">
                    Every API failure, auth/recovery failure, payment gateway error, and unhandled server error is recorded here instead of customer pages. Incidents can only be marked Resolved after live verification confirms the issue is fixed.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportIncidents("csv")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold hover:border-[#7AA05A] cursor-pointer"
                  >
                    <Download size={13} /> Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportIncidents("json")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold hover:border-[#7AA05A] cursor-pointer"
                  >
                    <Download size={13} /> Export JSON
                  </button>
                </div>
              </div>

              {/* All Required Incident Filters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 pt-2">
                <input
                  type="text"
                  value={incSearch}
                  onChange={(e) => setIncSearch(e.target.value)}
                  placeholder="Search ID, Correlation ID..."
                  className="lg:col-span-2 px-3 py-2 border border-neutral-300 rounded-lg text-xs text-[#000000]"
                />
                <select
                  value={incProviderFilter}
                  onChange={(e) => setIncProviderFilter(e.target.value)}
                  aria-label="Filter incidents by service"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Services</option>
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
                <select
                  value={incFeatureFilter}
                  onChange={(e) => setIncFeatureFilter(e.target.value)}
                  aria-label="Filter incidents by affected feature"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
                >
                  <option value="all">All Affected Features</option>
                  {featureOptions.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={incDateFilter}
                  onChange={(e) => setIncDateFilter(e.target.value)}
                  aria-label="Filter incidents by date"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg text-xs bg-white"
                />
              </div>
            </div>

            {filteredIncidents.length === 0 ? (
              <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center text-xs text-[#000000]/65">
                No incidents match the selected filters.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredIncidents.map((inc) => (
                  <div
                    key={inc.incidentId}
                    className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(
                            inc.severity
                          )}`}
                        >
                          {normalizeSeverityLabel(inc.severity)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-neutral-300 text-[10px] font-bold uppercase text-[#000000]">
                          {inc.status}
                        </span>
                        <strong className="text-sm text-[#000000]">
                          {inc.providerName}: {inc.errorTitle}
                        </strong>
                        <span className="text-[11px] font-mono text-[#000000]/60">
                          {inc.incidentId}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedIncident(inc)}
                          className="px-2.5 py-1 rounded-lg border border-neutral-300 text-[11px] font-bold text-[#000000] hover:border-[#7AA05A] cursor-pointer"
                        >
                          Inspect Details
                        </button>
                        {inc.status === "open" && (
                          <button
                            type="button"
                            onClick={() => handleIncidentAction(inc.incidentId, "acknowledged")}
                            disabled={resolvingIncidentId === inc.incidentId}
                            className="px-2.5 py-1 rounded-lg border border-neutral-300 text-[11px] font-bold text-[#000000] hover:bg-neutral-100 cursor-pointer"
                          >
                            Acknowledge
                          </button>
                        )}
                        {inc.status !== "resolved" && (
                          <button
                            type="button"
                            onClick={() => handleIncidentAction(inc.incidentId, "resolved")}
                            disabled={resolvingIncidentId === inc.incidentId}
                            className="px-2.5 py-1 rounded-lg bg-[#7AA05A] hover:bg-[#688B4B] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {resolvingIncidentId === inc.incidentId
                              ? "Verifying..."
                              : "Verify & Resolve"}
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-[#000000]/85">{inc.message}</p>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#000000]/65 pt-1 border-t border-neutral-100">
                      <span>
                        Affected Feature:{" "}
                        <strong className="text-[#000000]">
                          {inc.affectedFeature || inc.affectedOperation}
                        </strong>
                      </span>
                      {inc.httpStatus && (
                        <span>
                          HTTP Status: <strong className="text-[#000000]">{inc.httpStatus}</strong>
                        </span>
                      )}
                      {inc.correlationId && (
                        <span>
                          Correlation ID:{" "}
                          <strong className="font-mono text-[#000000]">{inc.correlationId}</strong>
                        </span>
                      )}
                      <span>Occurrences: <strong>{inc.occurrences}</strong></span>
                      <span>First Seen: <strong>{fmtDate(inc.firstSeenAt)}</strong></span>
                      <span>Latest: <strong>{fmtDate(inc.latestOccurrenceAt)}</strong></span>
                      {inc.verificationResult && (
                        <span>
                          Verification: <strong className="text-[#2D5A4A]">{inc.verificationResult}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: USAGE & QUOTA */}
        {activeTab === "usage" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {integrations.map((item) => {
              const q = item.quota || {};
              const pct = typeof q.percentUsed === "number" ? q.percentUsed : null;
              return (
                <div key={item.id} className="bg-white border border-neutral-200 rounded-xl p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ProviderIcon id={item.id} />
                      <h3 className="text-sm font-extrabold text-[#000000]">{item.name}</h3>
                    </div>
                    <span className="text-[11px] font-bold text-[#2D5A4A]">
                      {q.source || "Telemetry Source"}
                    </span>
                  </div>
                  <div className="text-xs text-[#000000]/80">{q.metric || "Provider plan active"}</div>
                  {pct !== null && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span>Utilization</span>
                        <strong>{pct}%</strong>
                      </div>
                      <div className="w-full h-2 bg-neutral-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${
                            pct >= (data?.settings?.quotaWarningPercent || 80) ? "bg-amber-500" : "bg-[#7AA05A]"
                          }`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="text-[11px] text-[#000000]/65 flex flex-wrap justify-between gap-2 pt-1">
                    <span>Source: {q.source || "Estimated / Plan Metadata"}</span>
                    <span>Last Verified: {fmtDate(item.checkedAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 6: EXPIRY & MAINTENANCE CENTER (With Source + Last Verified) */}
        {activeTab === "maintenance" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <h2 className="text-base font-extrabold text-[#000000] flex items-center gap-2">
                <Gauge size={17} className="text-[#7AA05A]" />
                Expiry &amp; Maintenance Center (Verified Sources &amp; Dates)
              </h2>
              <p className="text-xs text-[#000000]/70">
                Every maintenance notice displays its exact data source and last verification timestamp. Notices lacking automated API verification are explicitly labeled <strong>Manual Verification Required</strong>.
              </p>

              <div className="space-y-3 pt-2">
                {(data?.maintenanceItems || []).map((m: any) => (
                  <div
                    key={m.id}
                    className="border border-neutral-200 rounded-xl p-4 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-extrabold text-sm text-[#000000]">
                        {m.serviceName} — {m.title}
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900">
                        {m.verificationStatus || "Tracked"}
                      </span>
                    </div>
                    <p className="text-xs text-[#000000]/80">{m.message}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                      <div>
                        <span className="text-[#000000]/55">Target Date: </span>
                        <strong>{m.targetDate || "Ongoing"}</strong>
                      </div>
                      <div>
                        <span className="text-[#000000]/55">Source: </span>
                        <strong>{m.source || "Configured Policy"}</strong>
                      </div>
                      <div>
                        <span className="text-[#000000]/55">Verification Status: </span>
                        <strong>{m.verificationStatus || "Manual Verification Required"}</strong>
                      </div>
                      <div>
                        <span className="text-[#000000]/55">Last Verified: </span>
                        <strong>
                          {m.lastVerifiedAt ? fmtDate(m.lastVerifiedAt) : "Manual Verification Required"}
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 7: AUTOMATED TEST HISTORY & AUDIT TRAIL */}
        {activeTab === "history" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                <History size={16} className="text-[#7AA05A]" />
                Automated &amp; Manual Monitoring Run History
              </h2>
              {(data?.history || []).length === 0 ? (
                <p className="text-xs text-[#000000]/65">No runs recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {(data?.history || []).map((run: any) => (
                    <div
                      key={run.runId}
                      className="border border-neutral-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <strong className="text-[#000000]">{run.triggerType}</strong> ·{" "}
                        <span>{fmtDate(run.completedAt || run.startedAt)}</span> ·{" "}
                        <span className="font-mono">{run.runId}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-[#2D5A4A] font-bold">
                          Operational: {run.summary?.operational ?? 0}
                        </span>
                        <span>Degraded: {run.summary?.degraded ?? 0}</span>
                        <span className="text-red-700 font-bold">
                          Failed: {run.summary?.failed ?? 0}
                        </span>
                        <span>Duration: {run.durationMs ?? 0} ms</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-extrabold text-[#000000] flex items-center gap-2">
                <FileText size={16} className="text-[#2D5A4A]" />
                Incident Resolution &amp; Configuration Audit Trail
              </h2>
              {(data?.auditEvents || []).length === 0 ? (
                <p className="text-xs text-[#000000]/65">
                  Actions such as incident acknowledgment, verified resolution, and monitoring setting updates appear here.
                </p>
              ) : (
                <div className="space-y-2">
                  {(data?.auditEvents || []).map((ev) => (
                    <div
                      key={ev.id}
                      className="border border-neutral-200 rounded-lg p-3 text-xs flex flex-wrap justify-between gap-2"
                    >
                      <div>
                        <strong className="text-[#000000]">{ev.action}</strong> ({ev.target}) — {ev.detail}
                      </div>
                      <div className="text-[11px] text-[#000000]/60">
                        {ev.actor} · {fmtDate(ev.timestamp)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 8: DEVELOPER SUPPORT */}
        {activeTab === "support" && (
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <LifeBuoy size={20} className="text-[#7AA05A] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-extrabold text-[#000000]">
                  Developer Escalation &amp; Integration Engineering Support
                </h2>
                <p className="text-xs text-[#000000]/75">
                  Internal admin support channel. Use “Copy Report” on any open alert to share a credential-free JSON diagnostic payload.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="border border-neutral-200 rounded-lg p-4 space-y-1.5">
                <div className="font-bold text-[#000000]">Engineering Contact Email</div>
                <div className="text-[#2D5A4A] font-semibold">
                  {data?.settings?.developerContactEmail || "renterprises.official7@gmail.com"}
                </div>
              </div>
              <div className="border border-neutral-200 rounded-lg p-4 space-y-1.5">
                <div className="font-bold text-[#000000]">Developer Portfolio</div>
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
          </div>
        )}

        {/* TAB 9: INTEGRATION SETTINGS */}
        {activeTab === "settings" && (
          <form onSubmit={handleSaveSettings} className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-extrabold text-[#000000]">
              Monitoring Thresholds &amp; Migration Cutover Settings
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1">
                <span className="font-bold text-[#000000]">Expiry Warning Window (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={settingsForm.expiryWarningDays}
                  onChange={(e) =>
                    setSettingsForm((s) => ({ ...s, expiryWarningDays: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-[#000000]">Critical Expiry Window (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={settingsForm.criticalExpiryDays}
                  onChange={(e) =>
                    setSettingsForm((s) => ({ ...s, criticalExpiryDays: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-[#000000]">Quota Warning Threshold (%)</span>
                <input
                  type="number"
                  min={10}
                  max={99}
                  value={settingsForm.quotaWarningPercent}
                  onChange={(e) =>
                    setSettingsForm((s) => ({ ...s, quotaWarningPercent: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-[#000000]">Migration Cutover Target Date</span>
                <input
                  type="date"
                  value={settingsForm.supabaseMigrationTargetDate}
                  onChange={(e) =>
                    setSettingsForm((s) => ({ ...s, supabaseMigrationTargetDate: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-[#000000] cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.dailyMonitoringEnabled}
                onChange={(e) =>
                  setSettingsForm((s) => ({ ...s, dailyMonitoringEnabled: e.target.checked }))
                }
              />
              Enable daily automated integration monitoring run
            </label>
            <div className="pt-2">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 rounded-lg bg-[#7AA05A] hover:bg-[#688B4B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? "Saving..." : "Save Monitoring Settings"}
              </button>
            </div>
          </form>
        )}

        {/* MODAL: PROVIDER DETAILS / CONFIG / USAGE / MAINTENANCE HISTORY */}
        {modalState && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white border border-neutral-200 rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-5 space-y-4 shadow-xl">
              <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-[#000000]">
                    {modalState.provider.name} —{" "}
                    {modalState.mode === "config"
                      ? "Configuration Status"
                      : modalState.mode === "usage"
                      ? "Usage & Quota"
                      : modalState.mode === "maintenance"
                      ? "Maintenance History"
                      : "Integration Details"}
                  </h3>
                  <p className="text-xs text-[#000000]/65">
                    {modalState.provider.category} · Env: {modalState.provider.environment}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalState(null)}
                  className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                  aria-label="Close modal"
                >
                  <X size={16} />
                </button>
              </div>

              {modalState.mode === "details" && (
                <div className="space-y-3 text-xs">
                  <p className="text-[#000000]">{modalState.provider.description}</p>
                  <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3 space-y-1">
                    <strong>Current Status ({modalState.provider.statusLabel}):</strong>
                    <p>{modalState.provider.message}</p>
                  </div>
                  {modalState.provider.suggestedResolution && (
                    <div className="bg-[#F3F8EE] border border-[#7AA05A]/40 rounded-lg p-3">
                      <strong className="text-[#2D5A4A]">Recommended Resolution:</strong>
                      <p className="mt-0.5 text-[#000000]">{modalState.provider.suggestedResolution}</p>
                    </div>
                  )}
                </div>
              )}

              {modalState.mode === "config" && (
                <div className="space-y-2.5 text-xs">
                  <p className="text-[#000000]/70">
                    Environment variable presence check (actual secret values are never transmitted or displayed):
                  </p>
                  {modalState.provider.envVars.map((env) => (
                    <div
                      key={env.name}
                      className="flex items-center justify-between border border-neutral-200 rounded-lg px-3 py-2"
                    >
                      <span className="font-mono font-bold text-[#000000]">{env.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          env.present
                            ? "bg-[#F3F8EE] text-[#2D5A4A]"
                            : "bg-red-50 text-red-700"
                        }`}
                      >
                        {env.present ? "Configured" : "Missing"}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {modalState.mode === "usage" && (
                <div className="space-y-2.5 text-xs">
                  <div className="border border-neutral-200 rounded-lg p-3 space-y-1">
                    <div>
                      <span className="text-[#000000]/60">Metric: </span>
                      <strong>{modalState.provider.quota?.metric || "N/A"}</strong>
                    </div>
                    <div>
                      <span className="text-[#000000]/60">Source: </span>
                      <strong>{modalState.provider.quota?.source || "System Telemetry"}</strong>
                    </div>
                    <div>
                      <span className="text-[#000000]/60">Last Verified: </span>
                      <strong>{fmtDate(modalState.provider.checkedAt)}</strong>
                    </div>
                  </div>
                </div>
              )}

              {modalState.mode === "maintenance" && (
                <div className="space-y-2.5 text-xs">
                  <div className="border border-neutral-200 rounded-lg p-3 space-y-1">
                    <strong>Expiry &amp; Notice:</strong>
                    <p>{expirySummary(modalState.provider)}</p>
                  </div>
                  {(modalState.provider.recoveryAttempts || []).length > 0 && (
                    <div className="border border-neutral-200 rounded-lg p-3 space-y-1">
                      <strong>Recent Safe Auto-Recovery Attempts:</strong>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {modalState.provider.recoveryAttempts!.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODAL: INCIDENT DETAIL MODAL */}
        {selectedIncident && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white border border-neutral-200 rounded-xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-xl">
              <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${severityBadgeClass(
                        selectedIncident.severity
                      )}`}
                    >
                      {normalizeSeverityLabel(selectedIncident.severity)}
                    </span>
                    <span className="text-xs font-mono text-[#000000]/70">
                      {selectedIncident.incidentId}
                    </span>
                  </div>
                  <h3 className="mt-1 text-base font-extrabold text-[#000000]">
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
                  <span className="text-[#000000]/55 block">Affected Feature</span>
                  <strong>{selectedIncident.affectedFeature || selectedIncident.affectedOperation}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-[#000000]/55 block">Correlation ID</span>
                  <strong className="font-mono">{selectedIncident.correlationId || "—"}</strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-[#000000]/55 block">HTTP Status / Error Code</span>
                  <strong>
                    {selectedIncident.httpStatus ? `HTTP ${selectedIncident.httpStatus} · ` : ""}
                    {selectedIncident.errorCode}
                  </strong>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <span className="text-[#000000]/55 block">Occurrences / Window</span>
                  <strong>
                    {selectedIncident.occurrences}× ({fmtDate(selectedIncident.firstSeenAt)} →{" "}
                    {fmtDate(selectedIncident.latestOccurrenceAt)})
                  </strong>
                </div>
              </div>

              <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3 text-xs space-y-1">
                <strong className="text-[#000000]">Sanitized Diagnostic Error</strong>
                <p className="text-[#000000]/85">{selectedIncident.message}</p>
              </div>

              <div className="border border-neutral-200 rounded-lg p-3 text-xs space-y-1">
                <strong className="text-[#000000]">Safe Recovery Attempts &amp; Verification Result</strong>
                <ul className="list-disc pl-4 space-y-0.5">
                  {(selectedIncident.recoveryAttempts || ["Diagnostic probe executed"]).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                {selectedIncident.verificationResult && (
                  <p className="pt-1 font-semibold text-[#2D5A4A]">
                    Verification: {selectedIncident.verificationResult}
                  </p>
                )}
              </div>

              {selectedIncident.developerAction && (
                <div className="bg-[#F3F8EE] border border-[#7AA05A]/40 rounded-lg p-3 text-xs space-y-1">
                  <strong className="text-[#2D5A4A]">
                    Recommended Developer Action (Access: {selectedIncident.developerAction.requiredAccess})
                  </strong>
                  <p className="text-[#000000]">{selectedIncident.developerAction.recommendedNextAction}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => handleCopyDiagnosticBundle(selectedIncident)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold cursor-pointer"
                >
                  Copy Report
                </button>
                {selectedIncident.status !== "resolved" && (
                  <button
                    type="button"
                    onClick={() => handleIncidentAction(selectedIncident.incidentId, "resolved")}
                    disabled={resolvingIncidentId === selectedIncident.incidentId}
                    className="px-3.5 py-1.5 rounded-lg bg-[#7AA05A] hover:bg-[#688B4B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {resolvingIncidentId === selectedIncident.incidentId
                      ? "Re-Verifying Live..."
                      : "Verify Live & Resolve"}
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
