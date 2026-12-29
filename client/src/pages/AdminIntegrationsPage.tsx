import React, { useEffect, useState, useCallback, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
  CalendarClock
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
}

interface IncidentItem {
  incidentId: string;
  providerId: string;
  providerName: string;
  category: string;
  environment: string;
  errorCode: string;
  errorTitle: string;
  message: string;
  affectedOperation: string;
  severity: "critical" | "warning" | "info";
  status: "open" | "acknowledged" | "resolved";
  occurrences: number;
  firstSeenAt: string;
  latestOccurrenceAt: string;
  suggestedResolution: string;
  requiresDeveloperIntervention?: boolean;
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
  developerMaintenanceRequired: boolean;
  developerAlerts: IncidentItem[];
  integrations: IntegrationItem[];
  openIncidentsCount: number;
  incidents: IncidentItem[];
  maintenanceItems: any[];
  history: any[];
  recoveryAttempts: any[];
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
  { key: "history", label: "Automated History" },
  { key: "support", label: "Developer Support" },
  { key: "settings", label: "Integration Settings" }
];

const STATUS_BADGE: Record<StatusCode, string> = {
  GREEN: "bg-[#F2F7EE] text-[#2D5A4A] border-[#7AA05A]/50",
  YELLOW: "bg-amber-50 text-amber-800 border-amber-300",
  RED: "bg-red-50 text-red-700 border-red-300",
  GREY: "bg-neutral-100 text-neutral-600 border-neutral-300",
  BLUE: "bg-sky-50 text-sky-800 border-sky-300"
};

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
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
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
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [incProviderFilter, setIncProviderFilter] = useState<string>("all");
  const [incSeverityFilter, setIncSeverityFilter] = useState<string>("all");
  const [incStatusFilter, setIncStatusFilter] = useState<string>("all");
  const [incEnvFilter, setIncEnvFilter] = useState<string>("all");

  // Modal inspection state
  const [modalState, setModalState] = useState<{
    provider: IntegrationItem;
    mode: "details" | "config" | "maintenance";
  } | null>(null);
  const [copiedBundle, setCopiedBundle] = useState(false);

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
        throw new Error(json.message || "Failed to load integration monitoring overview.");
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
      setErrorBanner(err.message || "Unable to fetch API integration status.");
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
      showToast(`Completed live checks across ${json.overview?.counts?.total ?? 14} integrations in ${json.run?.durationMs ?? 0} ms.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Health check request failed.");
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
        throw new Error(json.message || `Check failed for ${providerId}`);
      }
      setData(json.overview);
      showToast(`${json.result.name}: ${json.result.statusLabel} (${json.result.latencyMs ?? 0} ms)`);
    } catch (err: any) {
      setErrorBanner(err.message || "Provider test failed.");
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleIncidentAction = async (incidentId: string, status: "acknowledged" | "resolved") => {
    try {
      const res = await adminFetch(`/api/admin/integrations/incidents/${encodeURIComponent(incidentId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update incident.");
      await fetchOverview();
      showToast(`Incident marked ${status}.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Could not update incident status.");
    }
  };

  const handleExportIncidents = async (format: "csv" | "json") => {
    try {
      const qs = new URLSearchParams({
        format,
        provider: incProviderFilter,
        severity: incSeverityFilter,
        status: incStatusFilter
      });
      const res = await adminFetch(`/api/admin/integrations/incidents/export?${qs.toString()}`);
      if (!res.ok) throw new Error("Export failed.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `drmedex-integration-incidents.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Exported redacted ${format.toUpperCase()} incident report.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to export incidents.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      const res = await adminFetch("/api/admin/integrations/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settingsForm)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save settings.");
      setData(json.overview);
      showToast("Integration monitoring thresholds saved.");
    } catch (err: any) {
      setErrorBanner(err.message || "Error saving settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const categories = useMemo(() => {
    if (!data?.integrations) return [];
    return Array.from(new Set(data.integrations.map((i) => i.category)));
  }, [data]);

  const filteredIntegrations = useMemo(() => {
    if (!data?.integrations) return [];
    return data.integrations.filter((item) => {
      if (statusFilter !== "ALL" && item.statusCode !== statusFilter) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const text = `${item.name} ${item.category} ${item.description} ${item.message}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [data, statusFilter, categoryFilter, searchTerm]);

  const filteredIncidents = useMemo(() => {
    if (!data?.incidents) return [];
    return data.incidents.filter((inc) => {
      if (incProviderFilter !== "all" && inc.providerId !== incProviderFilter) return false;
      if (incSeverityFilter !== "all" && inc.severity !== incSeverityFilter) return false;
      if (incStatusFilter !== "all" && inc.status !== incStatusFilter) return false;
      if (incEnvFilter !== "all" && !inc.environment.toLowerCase().includes(incEnvFilter.toLowerCase())) return false;
      return true;
    });
  }, [data, incProviderFilter, incSeverityFilter, incStatusFilter, incEnvFilter]);

  const developerMailto = useMemo(() => {
    const email = data?.settings?.developerContactEmail || "support@drmedex.com";
    const summaryLines = (data?.developerAlerts || []).map(
      (a) => `- [${a.providerName}] ${a.errorTitle} (${a.errorCode}) — ${a.suggestedResolution}`
    );
    const subject = encodeURIComponent("DR.MEDEX Developer Maintenance Required — Integration Alert");
    const body = encodeURIComponent(
      `Hello Developer,\n\nThe following DR.MEDEX API integrations require technical attention:\n\n${
        summaryLines.length > 0 ? summaryLines.join("\n") : "Please review active integration diagnostics in /admin/integrations."
      }\n\nTimestamp: ${new Date().toISOString()}`
    );
    return `mailto:${email}?subject=${subject}&body=${body}`;
  }, [data]);

  const copyRedactedDiagnosticBundle = () => {
    if (!data) return;
    const safeBundle = {
      generatedAt: data.generatedAt,
      counts: data.counts,
      openCriticalAlerts: data.developerAlerts.map((a) => ({
        provider: a.providerName,
        errorCode: a.errorCode,
        title: a.errorTitle,
        message: a.message,
        suggestedResolution: a.suggestedResolution
      })),
      statuses: data.integrations.map((i) => ({
        id: i.id,
        status: i.statusLabel,
        environment: i.environment,
        latencyMs: i.latencyMs,
        message: i.message
      }))
    };
    navigator.clipboard?.writeText(JSON.stringify(safeBundle, null, 2));
    setCopiedBundle(true);
    setTimeout(() => setCopiedBundle(false), 2500);
  };

  return (
    <AdminLayout
      title="API & Integration Center"
      subtitle="Centralized live health checks, quota tracking, incident management, and expiry alerts"
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "API & Integration Center" }]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTestAll}
            disabled={runningAll || loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473a] text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            {runningAll ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            <span>{runningAll ? "Running Checks..." : "Test All Integrations"}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportIncidents("csv")}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-neutral-300 hover:bg-neutral-50 text-neutral-800 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Download size={14} className="text-[#2D5A4A]" />
            <span>Export Report</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {toast && (
          <div className="rounded-xl border border-[#7AA05A]/50 bg-[#F2F7EE] px-4 py-3 text-xs font-medium text-[#2D5A4A] flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <CheckCircle2 size={15} />
              {toast}
            </span>
            <button type="button" onClick={() => setToast(null)} className="text-[#2D5A4A] cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {errorBanner && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-medium">
              <XCircle size={15} />
              {errorBanner}
            </span>
            <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Critical Developer Maintenance Banner */}
        {data?.developerMaintenanceRequired && (
          <div className="rounded-xl border border-red-300 bg-red-50/90 p-4 sm:p-5">
            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-red-800 font-bold text-sm">
                  <AlertTriangle size={17} />
                  <span>Developer Maintenance Required</span>
                </div>
                <p className="text-xs text-red-700 leading-relaxed max-w-2xl">
                  An integration requires technical attention. Please contact the developer to resolve the issue and restore normal operation.
                </p>
                <div className="pt-1 space-y-1.5">
                  {data.developerAlerts.slice(0, 3).map((alert) => (
                    <div
                      key={alert.incidentId}
                      className="text-xs bg-white border border-red-200 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div>
                        <span className="font-bold text-neutral-900">{alert.providerName}: </span>
                        <span className="text-red-700 font-medium">{alert.errorTitle}</span>
                        <span className="text-neutral-500 ml-2">Detected {fmtDate(alert.latestOccurrenceAt)}</span>
                        <p className="text-[11px] text-neutral-600 mt-0.5">{alert.suggestedResolution}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleIncidentAction(alert.incidentId, "acknowledged")}
                        className="self-start sm:self-center shrink-0 px-2.5 py-1 rounded border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[11px] font-semibold text-neutral-700 cursor-pointer"
                      >
                        Acknowledge
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <a
                  href={developerMailto}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold tracking-wide transition-colors"
                >
                  <Mail size={14} />
                  <span>CONTACT DEVELOPER TO FIX THIS ISSUE</span>
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Section Tabs */}
        <div className="bg-white border border-neutral-200 rounded-xl p-1.5 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {TABS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => switchTab(tab.key)}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/50 font-bold"
                      : "text-neutral-600 hover:text-[#2D5A4A] hover:bg-neutral-50"
                  }`}
                >
                  {tab.label}
                  {tab.key === "incidents" && (data?.openIncidentsCount ?? 0) > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.5 text-[10px] rounded-full bg-red-100 text-red-700 font-bold">
                      {data?.openIncidentsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {loading && !data ? (
          <div className="bg-white border border-neutral-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-neutral-500 text-xs">
            <Loader2 size={24} className="animate-spin text-[#7AA05A]" />
            <span>Discovering and running safe read-only integration checks...</span>
          </div>
        ) : null}

        {/* 1. OVERVIEW DASHBOARD */}
        {data && activeTab === "overview" && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: "Total Integrations", val: data.counts.total, cls: "border-neutral-200 text-neutral-900" },
                { label: "Operational", val: data.counts.operational, cls: "border-[#7AA05A]/50 bg-[#F2F7EE]/60 text-[#2D5A4A]" },
                { label: "Degraded / Warning", val: data.counts.degraded, cls: "border-amber-200 bg-amber-50/50 text-amber-800" },
                { label: "Critical Failure", val: data.counts.failed, cls: "border-red-200 bg-red-50/50 text-red-700" },
                { label: "Not Configured", val: data.counts.notConfigured, cls: "border-neutral-200 bg-neutral-50 text-neutral-700" },
                { label: "Maintenance / Migration", val: data.counts.maintenance, cls: "border-sky-200 bg-sky-50/50 text-sky-800" }
              ].map((card) => (
                <div key={card.label} className={`rounded-xl border p-4 bg-white ${card.cls}`}>
                  <div className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{card.label}</div>
                  <div className="text-2xl font-bold mt-1">{card.val}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-neutral-900">Real Integration Distribution</h2>
                    <p className="text-xs text-neutral-500">
                      Live read-only verification snapshot · Latest check: {fmtDate(data.latestCheckAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchTab("integrations")}
                    className="text-xs font-semibold text-[#2D5A4A] hover:underline self-start cursor-pointer"
                  >
                    Inspect all {data.counts.total} integrations →
                  </button>
                </div>

                <div className="space-y-3">
                  {[
                    { label: "Operational (Verified Live)", count: data.counts.operational, color: "bg-[#7AA05A]" },
                    { label: "Degraded / Warning", count: data.counts.degraded, color: "bg-amber-500" },
                    { label: "Maintenance / Migration", count: data.counts.maintenance, color: "bg-sky-600" },
                    { label: "Critical Failure", count: data.counts.failed, color: "bg-red-600" },
                    { label: "Not Configured", count: data.counts.notConfigured, color: "bg-neutral-400" }
                  ].map((row) => {
                    const widthPct = data.counts.total > 0 ? Math.round((row.count / data.counts.total) * 100) : 0;
                    return (
                      <div key={row.label} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-neutral-700">{row.label}</span>
                          <span className="font-mono text-neutral-600">
                            {row.count} / {data.counts.total} ({widthPct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                          <div className={`h-full rounded-full ${row.color}`} style={{ width: `${widthPct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-neutral-900">Pending Maintenance & Expiry</h2>
                  <CalendarClock size={16} className="text-[#2D5A4A]" />
                </div>
                {data.maintenanceItems.length === 0 ? (
                  <p className="text-xs text-neutral-500">No urgent expiry or quota alerts.</p>
                ) : (
                  <div className="space-y-2.5">
                    {data.maintenanceItems.slice(0, 4).map((m, idx) => (
                      <div key={idx} className="rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-neutral-900">{m.providerName}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              m.verifiedByApi ? "bg-[#F2F7EE] text-[#2D5A4A] border-[#7AA05A]/40" : "bg-amber-50 text-amber-800 border-amber-300"
                            }`}
                          >
                            {m.badge}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-600 leading-relaxed">{m.detail}</div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => switchTab("maintenance")}
                  className="text-xs font-semibold text-[#2D5A4A] hover:underline cursor-pointer"
                >
                  Open Expiry & Maintenance Center →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 2. ALL INTEGRATIONS GRID */}
        {data && activeTab === "integrations" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search providers, categories, or status messages..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-[#7AA05A]"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white"
              >
                <option value="ALL">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="GREEN">Operational</option>
                <option value="YELLOW">Degraded / Warning</option>
                <option value="RED">Critical Failure</option>
                <option value="BLUE">Maintenance / Migration</option>
                <option value="GREY">Not Configured</option>
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredIntegrations.map((item) => (
                <div key={item.id} className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col justify-between gap-4 shadow-2xs">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg bg-[#F2F7EE] border border-[#7AA05A]/30 flex items-center justify-center">
                          <ProviderIcon id={item.id} />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-neutral-900">{item.name}</h3>
                          <div className="text-[11px] text-neutral-500">
                            {item.category} · {item.environment}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${STATUS_BADGE[item.statusCode]}`}>
                        {item.statusLabel}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-700 leading-relaxed">{item.message}</p>

                    <div className="grid grid-cols-2 gap-2 text-[11px] bg-neutral-50 border border-neutral-200/80 rounded-lg p-2.5">
                      <div>
                        <span className="text-neutral-400 block">Last Check OK</span>
                        <span className="font-medium text-neutral-800">{fmtDate(item.lastSuccessAt)}</span>
                      </div>
                      <div>
                        <span className="text-neutral-400 block">Latency</span>
                        <span className="font-mono font-semibold text-neutral-800">
                          {typeof item.latencyMs === "number" ? `${item.latencyMs} ms` : "N/A"}
                        </span>
                      </div>
                      <div>
                        <span className="text-neutral-400 block">Config Complete</span>
                        <span className="font-mono font-semibold text-neutral-800">{item.configCompleteness}%</span>
                      </div>
                      <div>
                        <span className="text-neutral-400 block">Last Error</span>
                        <span className="font-medium text-neutral-800">{fmtDate(item.lastErrorAt)}</span>
                      </div>
                    </div>

                    <div className="text-[11px] text-neutral-500 space-y-1">
                      <div>
                        <span className="font-semibold text-neutral-700">Last Op:</span> {item.lastOperation || "Inspection"}
                      </div>
                      <div>
                        <span className="font-semibold text-neutral-700">Quota:</span> {item.quota?.label || "Manual Verification Required"}
                      </div>
                      <div>
                        <span className="font-semibold text-neutral-700">Expiry:</span> {item.expiry?.label || "Manual Verification Required"}
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-neutral-100 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTestSingle(item.id)}
                      disabled={testingProviderId === item.id}
                      className="px-2.5 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473a] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {testingProviderId === item.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                      <span>Test Connection</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalState({ provider: item, mode: "details" })}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-[11px] font-semibold cursor-pointer"
                    >
                      View Details
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIncProviderFilter(item.id);
                        switchTab("incidents");
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-[11px] font-semibold cursor-pointer"
                    >
                      View Error Logs
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalState({ provider: item, mode: "config" })}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-[11px] font-semibold cursor-pointer"
                    >
                      View Configuration
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalState({ provider: item, mode: "maintenance" })}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-[11px] font-semibold cursor-pointer"
                    >
                      Maintenance Info
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 3. API HEALTH MONITORING */}
        {data && activeTab === "health" && (
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-neutral-900">Real-Time Service Availability & Latency Matrix</h2>
                <p className="text-xs text-neutral-500">
                  Distinguishes genuine read-only live checks from static configuration inspections. Zero fake payments or real charges occur.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestAll}
                disabled={runningAll}
                className="px-3 py-1.5 rounded-lg bg-[#2D5A4A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start"
              >
                <Activity size={13} />
                <span>{runningAll ? "Probing..." : "Run Live Sweep"}</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 font-semibold">
                    <th className="py-2.5 px-4">Provider</th>
                    <th className="py-2.5 px-4">Verification Source</th>
                    <th className="py-2.5 px-4">Environment</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Latency</th>
                    <th className="py-2.5 px-4">Latest Check</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.integrations.map((i) => (
                    <tr key={i.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4 font-semibold text-neutral-900">{i.name}</td>
                      <td className="py-3 px-4 text-neutral-600">{i.verificationType || "Read-Only Live Check"}</td>
                      <td className="py-3 px-4 text-neutral-600">{i.environment}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_BADGE[i.statusCode]}`}>
                          {i.statusLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono">{typeof i.latencyMs === "number" ? `${i.latencyMs} ms` : "—"}</td>
                      <td className="py-3 px-4 text-neutral-500">{fmtDate(i.checkedAt)}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleTestSingle(i.id)}
                          disabled={testingProviderId === i.id}
                          className="text-xs font-semibold text-[#2D5A4A] hover:underline cursor-pointer"
                        >
                          {testingProviderId === i.id ? "Testing..." : "Test"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. ERROR & INCIDENT LOGS */}
        {data && activeTab === "incidents" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={incProviderFilter}
                  onChange={(e) => setIncProviderFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="all">All Providers</option>
                  {data.integrations.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  value={incSeverityFilter}
                  onChange={(e) => setIncSeverityFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="all">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="warning">Warning</option>
                </select>
                <select
                  value={incStatusFilter}
                  onChange={(e) => setIncStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                </select>
                <select
                  value={incEnvFilter}
                  onChange={(e) => setIncEnvFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="all">All Environments</option>
                  <option value="production">Production</option>
                  <option value="sandbox">Sandbox</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportIncidents("csv")}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-semibold hover:bg-neutral-50 cursor-pointer"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportIncidents("json")}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-semibold hover:bg-neutral-50 cursor-pointer"
                >
                  Export JSON
                </button>
              </div>
            </div>

            {filteredIncidents.length === 0 ? (
              <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center text-xs text-neutral-500">
                No integration incidents match your current filter.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredIncidents.map((inc) => (
                  <div key={inc.incidentId} className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            inc.severity === "critical" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {inc.severity}
                        </span>
                        <span className="text-xs font-bold text-neutral-900">{inc.providerName}</span>
                        <span className="text-xs font-semibold text-neutral-700">— {inc.errorTitle}</span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 bg-neutral-100 rounded text-neutral-600">{inc.errorCode}</span>
                      </div>
                      <span className="text-[11px] font-mono text-neutral-500">
                        {inc.status.toUpperCase()} · {inc.occurrences}x · {fmtDate(inc.latestOccurrenceAt)}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-700">{inc.message}</p>
                    <div className="text-[11px] text-neutral-600 bg-neutral-50 border border-neutral-200/70 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#2D5A4A]">Recommended Action: </span>
                        {inc.suggestedResolution}
                      </div>
                      {inc.status !== "resolved" && (
                        <div className="flex items-center gap-2 shrink-0">
                          {inc.status === "open" && (
                            <button
                              type="button"
                              onClick={() => handleIncidentAction(inc.incidentId, "acknowledged")}
                              className="px-2.5 py-1 rounded border border-neutral-300 bg-white text-[11px] font-semibold cursor-pointer"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleIncidentAction(inc.incidentId, "resolved")}
                            className="px-2.5 py-1 rounded bg-[#2D5A4A] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Mark Resolved
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 5. USAGE & QUOTA */}
        {data && activeTab === "usage" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.integrations.map((item) => {
              const hasApiQuota = Boolean(item.quota?.available);
              return (
                <div key={item.id} className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ProviderIcon id={item.id} />
                      <span className="text-sm font-bold text-neutral-900">{item.name}</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        hasApiQuota ? "bg-[#F2F7EE] text-[#2D5A4A] border-[#7AA05A]/40" : "bg-neutral-100 text-neutral-600 border-neutral-300"
                      }`}
                    >
                      {hasApiQuota ? "Live API Usage" : "Manual Verification Required"}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600">{item.quota?.label || "Provider does not expose usage quotas over REST API."}</p>
                  {hasApiQuota && typeof item.quota?.usedPercent === "number" && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono text-neutral-600">
                        <span>Utilization</span>
                        <span>{item.quota.usedPercent}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.quota.usedPercent >= data.settings.quotaWarningPercent ? "bg-amber-500" : "bg-[#7AA05A]"
                          }`}
                          style={{ width: `${Math.min(100, item.quota.usedPercent)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 6. EXPIRY & MAINTENANCE ALERTS */}
        {data && activeTab === "maintenance" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-neutral-900">Supabase Migration & Owner-Provided Recovery Window</h2>
                  <p className="text-xs text-neutral-500">
                    Migration remains authorized for 20 November 2027 (IST) without removing active Supabase production workflows prematurely.
                  </p>
                </div>
                <Link
                  to="/admin/migration"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D5A4A] text-white text-xs font-semibold self-start"
                >
                  <span>Open Auth Migration Console</span>
                  <ExternalLink size={12} />
                </Link>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-3.5 space-y-1">
                  <div className="font-bold text-sky-900">Configurable Migration Reminder: {data.settings.supabaseMigrationTargetDate} (00:00 IST)</div>
                  <p className="text-sky-800">Prepared and verified in `/admin/migration` for automated Firebase cutover.</p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3.5 space-y-1">
                  <div className="font-bold text-amber-900">
                    Owner-Reported Recovery Deadline: {data.settings.supabaseOwnerRecoveryDeadline}{" "}
                    ({data.settings.supabaseRecoveryDeadlineVerified ? "Verified" : "Manual Verification Required"})
                  </div>
                  <p className="text-amber-800">{data.settings.supabaseDeadlineNote}</p>
                </div>
              </div>
            </div>

            <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-neutral-200">
                <h2 className="text-sm font-bold text-neutral-900">SSL, Credential & Account Expiry Ledger</h2>
                <p className="text-xs text-neutral-500">
                  Only verified API/TLS dates compute live countdowns. Unexposed provider dates require manual verification.
                </p>
              </div>
              <div className="divide-y divide-neutral-100">
                {data.integrations.map((item) => (
                  <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-neutral-900">{item.name}</span>
                      <span className="text-neutral-500 ml-2">({item.category})</span>
                      <div className="text-neutral-600 mt-0.5">{item.expiry?.label || "Manual Verification Required"}</div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border self-start sm:self-center ${
                        item.expiry?.available
                          ? "bg-[#F2F7EE] text-[#2D5A4A] border-[#7AA05A]/40"
                          : "bg-neutral-100 text-neutral-600 border-neutral-300"
                      }`}
                    >
                      {item.expiry?.available && typeof item.expiry?.daysRemaining === "number"
                        ? `${item.expiry.daysRemaining} days left`
                        : "Manual Verification Required"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 7. AUTOMATED TEST HISTORY */}
        {data && activeTab === "history" && (
          <div className="space-y-4">
            <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-neutral-900">Automated Daily Schedule</div>
                <div className="text-neutral-600">{data.settings.dailyScheduleUtc}</div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#F2F7EE] text-[#2D5A4A] border border-[#7AA05A]/40 font-semibold self-start">
                {data.settings.dailyMonitoringEnabled ? "Scheduler Active" : "Scheduler Paused"}
              </span>
            </div>

            <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 font-semibold">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Trigger</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-4">Duration</th>
                    <th className="py-2.5 px-4">Results (OK / Warn / Fail / Uncfg)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.history.map((run) => (
                    <tr key={run.runId}>
                      <td className="py-3 px-4 text-neutral-800 font-medium">{fmtDate(run.checkedAt)}</td>
                      <td className="py-3 px-4 font-mono text-[11px]">{run.trigger}</td>
                      <td className="py-3 px-4 text-neutral-600">{run.triggeredBy}</td>
                      <td className="py-3 px-4 font-mono">{run.durationMs} ms</td>
                      <td className="py-3 px-4 font-mono">
                        {run.counts?.operational ?? 0} / {run.counts?.degraded ?? 0} / {run.counts?.failed ?? 0} /{" "}
                        {run.counts?.notConfigured ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 8. DEVELOPER SUPPORT */}
        {data && activeTab === "support" && (
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                  <LifeBuoy size={17} className="text-[#2D5A4A]" />
                  <span>Developer Escalation & Safe Diagnostics</span>
                </h2>
                <p className="text-xs text-neutral-600 mt-0.5">
                  All secrets, passwords, API tokens, and MongoDB connection strings are automatically redacted before export.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyRedactedDiagnosticBundle}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 text-xs font-semibold hover:bg-neutral-50 cursor-pointer"
                >
                  {copiedBundle ? <Check size={14} className="text-[#2D5A4A]" /> : <Copy size={14} />}
                  <span>{copiedBundle ? "Copied Redacted JSON" : "Copy Safe Diagnostic Summary"}</span>
                </button>
                <a
                  href={developerMailto}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473a] text-white text-xs font-bold"
                >
                  <Mail size={14} />
                  <span>CONTACT DEVELOPER TO FIX THIS ISSUE</span>
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-neutral-50 border border-neutral-200 rounded-lg p-4">
              <div>
                <span className="text-neutral-500 block">Configured Support Email</span>
                <span className="font-bold text-neutral-900">{data.settings.developerContactEmail}</span>
              </div>
              <div>
                <span className="text-neutral-500 block">Developer Portfolio</span>
                <a
                  href={data.settings.developerPortfolioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-[#2D5A4A] hover:underline inline-flex items-center gap-1"
                >
                  {data.settings.developerPortfolioUrl} <ExternalLink size={12} />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* 9. INTEGRATION SETTINGS */}
        {data && activeTab === "settings" && (
          <form onSubmit={handleSaveSettings} className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4 max-w-2xl">
            <div className="flex items-center gap-2 text-sm font-bold text-neutral-900">
              <Sliders size={16} className="text-[#2D5A4A]" />
              <span>Alert Thresholds & Monitoring Preferences</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1 block">
                <span className="font-semibold text-neutral-700">Expiry Warning Threshold (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={settingsForm.expiryWarningDays}
                  onChange={(e) => setSettingsForm({ ...settingsForm, expiryWarningDays: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-neutral-700">Critical Expiry Threshold (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={settingsForm.criticalExpiryDays}
                  onChange={(e) => setSettingsForm({ ...settingsForm, criticalExpiryDays: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-neutral-700">Quota Warning Threshold (%)</span>
                <input
                  type="number"
                  min={10}
                  max={99}
                  value={settingsForm.quotaWarningPercent}
                  onChange={(e) => setSettingsForm({ ...settingsForm, quotaWarningPercent: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-neutral-700">Supabase Migration Reminder Date</span>
                <input
                  type="date"
                  value={settingsForm.supabaseMigrationTargetDate}
                  onChange={(e) => setSettingsForm({ ...settingsForm, supabaseMigrationTargetDate: e.target.value })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
            </div>

            <label className="space-y-1 block text-xs">
              <span className="font-semibold text-neutral-700">Owner-Reported Recovery Deadline Notes (2027-11-26)</span>
              <textarea
                rows={3}
                value={settingsForm.supabaseDeadlineNote}
                onChange={(e) => setSettingsForm({ ...settingsForm, supabaseDeadlineNote: e.target.value })}
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
              />
            </label>

            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.supabaseRecoveryDeadlineVerified}
                  onChange={(e) => setSettingsForm({ ...settingsForm, supabaseRecoveryDeadlineVerified: e.target.checked })}
                />
                <span>Mark Supabase 26 Nov 2027 recovery deadline as manually verified against Supabase Console</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.dailyMonitoringEnabled}
                  onChange={(e) => setSettingsForm({ ...settingsForm, dailyMonitoringEnabled: e.target.checked })}
                />
                <span>Enable automated daily health monitoring checks</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473a] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingSettings ? "Saving..." : "Save Monitoring Settings"}
            </button>
          </form>
        )}
      </div>

      {/* Modal: View Details / Configuration / Maintenance Info */}
      {modalState && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setModalState(null)}>
          <div
            className="bg-white border border-neutral-200 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <div className="flex items-center gap-2">
                <ProviderIcon id={modalState.provider.id} />
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">{modalState.provider.name}</h3>
                  <p className="text-[11px] text-neutral-500 uppercase tracking-wide">{modalState.mode}</p>
                </div>
              </div>
              <button type="button" onClick={() => setModalState(null)} className="p-1 text-neutral-500 hover:text-black cursor-pointer">
                <X size={16} />
              </button>
            </div>

            {modalState.mode === "details" && (
              <div className="space-y-3 text-xs">
                <p className="text-neutral-700">{modalState.provider.description}</p>
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 space-y-1.5">
                  <div>
                    <span className="font-semibold">Status:</span> {modalState.provider.statusLabel}
                  </div>
                  <div>
                    <span className="font-semibold">Environment:</span> {modalState.provider.environment}
                  </div>
                  <div>
                    <span className="font-semibold">Verification Method:</span> {modalState.provider.verificationType}
                  </div>
                  <div>
                    <span className="font-semibold">Last Successful Check:</span> {fmtDate(modalState.provider.lastSuccessAt)}
                  </div>
                  <div>
                    <span className="font-semibold">Latest Latency:</span>{" "}
                    {typeof modalState.provider.latencyMs === "number" ? `${modalState.provider.latencyMs} ms` : "N/A"}
                  </div>
                  <div>
                    <span className="font-semibold">Message:</span> {modalState.provider.message}
                  </div>
                </div>
              </div>
            )}

            {modalState.mode === "config" && (
              <div className="space-y-3 text-xs">
                <p className="text-neutral-600 flex items-center gap-1.5">
                  <Shield size={14} className="text-[#2D5A4A]" />
                  <span>Secret values are never transmitted or displayed. Presence flags only:</span>
                </p>
                <div className="divide-y divide-neutral-100 border border-neutral-200 rounded-lg">
                  {modalState.provider.envVars.map((ev) => (
                    <div key={ev.name} className="px-3 py-2 flex items-center justify-between">
                      <span className="font-mono text-[11px] text-neutral-800">{ev.name}</span>
                      <span className={`text-[11px] font-bold ${ev.present ? "text-[#2D5A4A]" : "text-neutral-400"}`}>
                        {ev.present ? "Configured" : "Not Set"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {modalState.mode === "maintenance" && (
              <div className="space-y-3 text-xs">
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 space-y-2">
                  <div>
                    <span className="font-semibold">Expiry Status:</span>{" "}
                    {modalState.provider.expiry?.label || "Manual Verification Required"}
                  </div>
                  <div>
                    <span className="font-semibold">Quota Status:</span>{" "}
                    {modalState.provider.quota?.label || "Manual Verification Required"}
                  </div>
                  {modalState.provider.maintenanceWarning && (
                    <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                      {modalState.provider.maintenanceWarning}
                    </div>
                  )}
                  {modalState.provider.suggestedResolution && (
                    <div className="text-[#2D5A4A] bg-[#F2F7EE] border border-[#7AA05A]/40 rounded p-2">
                      <span className="font-semibold">Recommended Action:</span> {modalState.provider.suggestedResolution}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
