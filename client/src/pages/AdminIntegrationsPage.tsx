import React, { useEffect, useState, useCallback, useMemo } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  XCircle
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { ProviderBrandLogo } from "../components/admin/ProviderBrandLogo";
import { ShipGlobalControlCenter } from "../components/admin/ShipGlobalControlCenter";
import { useAdminAuth } from "../context/AdminAuthContext";
import { readAdminCache, fetchWithAdminCache, writeAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

type StatusCode = "GREEN" | "YELLOW" | "RED" | "GREY" | "BLUE";
type MainTabKey = "overview" | "incidents" | "maintenance" | "support";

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
  callbackConfig?: string | null;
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
  healthPercent?: number | null;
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
  resolvedBy?: string | null;
  resolutionAction?: string | null;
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

const STATUS_BADGE: Record<StatusCode, string> = {
  GREEN: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]",
  YELLOW: "bg-amber-50 text-amber-900 border-amber-300",
  RED: "bg-red-50 text-red-700 border-red-300",
  GREY: "bg-neutral-100 text-neutral-700 border-neutral-300",
  BLUE: "bg-neutral-100 text-neutral-900 border-neutral-400"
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
  if (label === "Critical") return "bg-red-50 text-red-700 border-red-300";
  if (label === "High") return "bg-amber-50 text-amber-900 border-amber-300";
  if (label === "Medium") return "bg-yellow-50 text-yellow-900 border-yellow-300";
  return "bg-neutral-100 text-neutral-700 border-neutral-300";
}

function fmtDate(iso?: string | null): string {
  if (!iso) return "Not yet recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function formatHealthCell(item: IntegrationItem): string {
  if (item.healthPercent === null || item.healthPercent === undefined) return "N/A";
  return `${item.healthPercent}%`;
}

export const AdminIntegrationsPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const { providerId } = useParams<{ providerId?: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") || "overview";
  const activeTab: MainTabKey =
    rawTab === "incidents" || rawTab === "maintenance" || rawTab === "support" ? rawTab : "overview";

  const [data, setData] = useState<OverviewPayload | null>(() =>
    readAdminCache<OverviewPayload>("integrations_overview")
  );
  const [loading, setLoading] = useState(!readAdminCache<OverviewPayload>("integrations_overview"));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [runningAll, setRunningAll] = useState(false);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [verifyingIncidentId, setVerifyingIncidentId] = useState<string | null>(null);
  const [resolvingIncidentId, setResolvingIncidentId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Consolidated Auth Migration & Cloudinary Storage state (used inside provider detail views)
  const [authMigStatus, setAuthMigStatus] = useState<any>(() => readAdminCache<any>("auth_migration_status"));
  const [authMigBusy, setAuthMigBusy] = useState<string | null>(null);
  const [storageSummary, setStorageSummary] = useState<any>(() => readAdminCache<any>("storage_summary"));
  const [orphanReport, setOrphanReport] = useState<{ scanned?: number; orphans?: any[] } | null>(null);
  const [scanningOrphans, setScanningOrphans] = useState(false);
  const [deletingOrphans, setDeletingOrphans] = useState(false);

  // Dedicated provider test result
  const [liveTestResult, setLiveTestResult] = useState<{
    providerId: string;
    startedAt: string;
    completedAt: string;
    success: boolean;
    statusCode: StatusCode;
    statusLabel: string;
    latencyMs?: number | null;
    operation?: string;
    message: string;
    errorDetails?: string | null;
  } | null>(null);

  // Incident filters & expanded terminal inspector + resolution action gate
  const [incSearch, setIncSearch] = useState("");
  const [incProviderFilter, setIncProviderFilter] = useState("all");
  const [incSeverityFilter, setIncSeverityFilter] = useState("all");
  const [incStatusFilter, setIncStatusFilter] = useState("all");
  const [incDateFrom, setIncDateFrom] = useState("");
  const [incDateTo, setIncDateTo] = useState("");
  const [inspectedIncidentId, setInspectedIncidentId] = useState<string | null>(null);
  const [resolvePromptIncidentId, setResolvePromptIncidentId] = useState<string | null>(null);
  const [resolutionActionText, setResolutionActionText] = useState("");

  // Developer support state
  const [supportIncidentId, setSupportIncidentId] = useState("");
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);

  const switchTab = (next: MainTabKey) => {
    setSearchParams({ tab: next });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const fetchOverview = useCallback(
    async (forceRefresh = false) => {
      try {
        setErrorBanner(null);
        if (forceRefresh) setIsRefreshing(true);
        else if (!readAdminCache<OverviewPayload>("integrations_overview")) setLoading(true);
        const json = await fetchWithAdminCache<OverviewPayload>(
          "integrations_overview",
          async () => {
            const res = await adminFetch("/api/admin/integrations/overview");
            const body = await res.json();
            if (!res.ok || !body.success) {
              throw new Error(body.message || "Failed to load API & Integration Center data.");
            }
            return body;
          },
          { forceRefresh }
        );
        setData(json);
        if (forceRefresh) showToast("Integration health telemetry refreshed.");
      } catch (err: any) {
        setErrorBanner(err.message || "Unable to fetch API & Integration Center data.");
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch]
  );

  const loadProviderSubTools = useCallback(
    async (pid?: string) => {
      if (pid === "supabase" || pid === "firebase_auth") {
        try {
          const st = await fetchWithAdminCache("auth_migration_status", async () => {
            const res = await adminFetch("/api/admin/auth-migration/status");
            if (!res.ok) return null;
            return res.json();
          });
          if (st) setAuthMigStatus(st);
        } catch {
          // non-fatal
        }
      } else if (pid === "cloudinary") {
        try {
          const sum = await fetchWithAdminCache("storage_summary", async () => {
            const res = await adminFetch("/api/admin/storage/summary");
            if (!res.ok) return null;
            return res.json();
          });
          if (sum) setStorageSummary(sum);
        } catch {
          // non-fatal
        }
      }
    },
    [adminFetch]
  );

  useEffect(() => {
    fetchOverview(false);
    return subscribeAdminCacheKey("integrations_overview", () => {
      const fresh = readAdminCache<OverviewPayload>("integrations_overview");
      if (fresh) {
        setData(fresh);
        setLoading(false);
      }
    });
  }, [fetchOverview]);

  useEffect(() => {
    if (providerId) loadProviderSubTools(providerId);
  }, [providerId, loadProviderSubTools]);

  const handleAuthMigrationAction = async (
    action: "dry_run" | "test_emails" | "rollback_supabase" | "auto" | "force_firebase"
  ) => {
    try {
      setAuthMigBusy(action);
      setErrorBanner(null);
      if (action === "dry_run") {
        const res = await adminFetch("/api/admin/auth-migration/migrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dryRun: true, provisionInFirebase: false })
        });
        const j = await res.json();
        showToast(
          `Dry-run complete: ${j.processedCount ?? 0} checked, ${j.migratedCount ?? 0} mapped, ${j.failedCount ?? 0} failed.`
        );
      } else if (action === "test_emails") {
        const res = await adminFetch("/api/admin/auth-migration/test-emails", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        });
        const j = await res.json();
        showToast(j.success ? "Email action templates verified." : j.message || "Email verification completed with warnings.");
      } else {
        const res = await adminFetch("/api/admin/auth-migration/mode", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: action })
        });
        const j = await res.json();
        if (!res.ok || j.success === false) {
          throw new Error(j.message || "Mode change rejected due to active blockers.");
        }
        setAuthMigStatus(j);
        writeAdminCache("auth_migration_status", j);
        showToast(`Authentication mode updated to ${action}.`);
        return;
      }
      const stRes = await adminFetch("/api/admin/auth-migration/status?refresh=1");
      if (stRes.ok) {
        const stJson = await stRes.json();
        setAuthMigStatus(stJson);
        writeAdminCache("auth_migration_status", stJson);
      }
    } catch (err: any) {
      setErrorBanner(err.message || "Auth migration operation failed.");
    } finally {
      setAuthMigBusy(null);
    }
  };

  const handleScanOrphans = async () => {
    try {
      setScanningOrphans(true);
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/storage/orphaned-assets");
      const j = await res.json();
      if (!res.ok || !j.success) throw new Error(j.message || "Failed to scan Cloudinary assets.");
      setOrphanReport({ scanned: j.totalScanned ?? j.scanned ?? 0, orphans: j.orphans || j.orphanedAssets || [] });
      showToast(`Scanned Cloudinary assets: ${(j.orphans || j.orphanedAssets || []).length} orphan(s) detected.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Orphan scan failed.");
    } finally {
      setScanningOrphans(false);
    }
  };

  const handleDeleteAllOrphans = async () => {
    const list = orphanReport?.orphans || [];
    if (list.length === 0) return;
    try {
      setDeletingOrphans(true);
      setErrorBanner(null);
      const publicIds = list.map((o: any) => o.publicId || o.public_id).filter(Boolean);
      const res = await adminFetch("/api/admin/storage/delete-orphans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicIds, confirmed: true })
      });
      const j = await res.json();
      if (!res.ok || !j.success) throw new Error(j.message || "Failed to remove orphaned assets.");
      setOrphanReport({ scanned: orphanReport?.scanned || 0, orphans: [] });
      showToast(`Cleaned ${publicIds.length} orphaned Cloudinary asset(s).`);
    } catch (err: any) {
      setErrorBanner(err.message || "Orphan cleanup failed.");
    } finally {
      setDeletingOrphans(false);
    }
  };

  const handleTestAll = async () => {
    try {
      setRunningAll(true);
      setErrorBanner(null);
      const res = await adminFetch("/api/admin/integrations/test-all", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Health check run failed.");
      }
      setData(json.overview);
      writeAdminCache("integrations_overview", json.overview);
      showToast(
        `Checked ${json.overview?.counts?.total ?? 11} integrations in ${json.run?.durationMs ?? 0} ms.`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Health check run failed.");
    } finally {
      setRunningAll(false);
    }
  };

  const handleTestSingle = async (targetId: string) => {
    const startedAt = new Date().toISOString();
    try {
      setTestingProviderId(targetId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/${encodeURIComponent(targetId)}/test`, {
        method: "POST"
      });
      const json = await res.json();
      const completedAt = new Date().toISOString();
      if (!res.ok || !json.success) {
        setLiveTestResult({
          providerId: targetId,
          startedAt,
          completedAt,
          success: false,
          statusCode: "RED",
          statusLabel: "Critical Failure",
          latencyMs: null,
          message: json.message || `Connection test failed for ${targetId}`,
          errorDetails: json.message || `HTTP ${res.status}`
        });
        throw new Error(json.message || `Connection test failed for ${targetId}`);
      }
      setData(json.overview);
      writeAdminCache("integrations_overview", json.overview);
      const r = json.result as IntegrationItem;
      setLiveTestResult({
        providerId: targetId,
        startedAt,
        completedAt,
        success: r.statusCode === "GREEN",
        statusCode: r.statusCode,
        statusLabel: r.statusLabel,
        latencyMs: r.latencyMs ?? null,
        operation: r.lastOperation,
        message: r.message,
        errorDetails: r.statusCode === "RED" || r.statusCode === "YELLOW" ? r.message : null
      });
      showToast(`${r.name}: ${r.statusLabel}${r.latencyMs != null ? ` (${r.latencyMs} ms)` : ""}`);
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
      const res = await adminFetch(`/api/admin/integrations/${encodeURIComponent(inc.providerId)}/test`, {
        method: "POST"
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Live verification probe failed.");
      }
      setData(json.overview);
      writeAdminCache("integrations_overview", json.overview);
      showToast(
        `Verify (${inc.providerName}): ${json.result.statusLabel}${
          json.result.latencyMs != null ? ` (${json.result.latencyMs} ms)` : ""
        }`
      );
    } catch (err: any) {
      setErrorBanner(err.message || "Verification failed.");
    } finally {
      setVerifyingIncidentId(null);
    }
  };

  const submitResolveIncident = async (incidentId: string) => {
    const cleanAction = resolutionActionText.trim();
    if (!cleanAction) {
      setErrorBanner("Please record the resolution action performed before marking an incident Resolved.");
      return;
    }
    try {
      setResolvingIncidentId(incidentId);
      setErrorBanner(null);
      const res = await adminFetch(`/api/admin/integrations/incidents/${encodeURIComponent(incidentId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "resolved", resolutionAction: cleanAction })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "Unable to resolve incident.");
      }
      setResolvePromptIncidentId(null);
      setResolutionActionText("");
      await fetchOverview();
      showToast(`Incident ${incidentId} resolved with recorded action.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Could not resolve incident.");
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
      showToast(`Downloaded redacted ${format.toUpperCase()} incident report.`);
    } catch (err: any) {
      setErrorBanner(err.message || "Incident export failed.");
    }
  };

  const buildSafeSupportBundle = (alert: IncidentItem) => {
    const dev = alert.developerAction;
    return {
      platform: "DR.MEDEX API & Integration Center",
      generatedAt: new Date().toISOString(),
      incidentId: alert.incidentId,
      correlationId: alert.correlationId || null,
      provider: alert.providerName,
      affectedModule: alert.affectedFeature || alert.affectedOperation,
      environment: alert.environment,
      severity: normalizeSeverityLabel(alert.severity),
      httpStatus: alert.httpStatus || null,
      errorCode: alert.errorCode,
      errorMessage: dev?.whatFailed || alert.message,
      recoveryAttempts: dev?.attemptedActions || alert.recoveryAttempts || [],
      recommendedAction: dev?.recommendedNextAction || alert.suggestedResolution,
      occurrences: alert.occurrences,
      firstSeenAt: alert.firstSeenAt,
      latestOccurrenceAt: alert.latestOccurrenceAt
    };
  };

  const handleCopySafeReport = async (alert: IncidentItem) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildSafeSupportBundle(alert), null, 2));
      setCopiedReportId(alert.incidentId);
      setTimeout(() => setCopiedReportId(null), 2500);
      showToast("Redacted diagnostic report copied to clipboard.");
    } catch {
      setErrorBanner("Clipboard write unavailable.");
    }
  };

  const integrations = data?.integrations || [];
  const incidents = data?.incidents || [];

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (incProviderFilter !== "all" && inc.providerId !== incProviderFilter) return false;
      if (incSeverityFilter !== "all") {
        if (normalizeSeverityLabel(inc.severity).toLowerCase() !== incSeverityFilter.toLowerCase()) return false;
      }
      if (incStatusFilter !== "all" && inc.status !== incStatusFilter) return false;
      const d = String(inc.latestOccurrenceAt || inc.firstSeenAt || "").slice(0, 10);
      if (incDateFrom && d && d < incDateFrom) return false;
      if (incDateTo && d && d > incDateTo) return false;
      if (incSearch.trim()) {
        const q = incSearch.toLowerCase();
        const hay = `${inc.incidentId} ${inc.correlationId || ""} ${inc.providerName} ${inc.affectedFeature || ""} ${inc.errorCode} ${inc.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [incidents, incProviderFilter, incSeverityFilter, incStatusFilter, incDateFrom, incDateTo, incSearch]);

  const activeSupportIncident = useMemo(() => {
    if (supportIncidentId) {
      return incidents.find((i) => i.incidentId === supportIncidentId) || incidents[0] || null;
    }
    return data?.developerAlerts?.[0] || incidents[0] || null;
  }, [incidents, data, supportIncidentId]);

  const selectedProvider = useMemo(() => {
    if (!providerId) return null;
    return integrations.find((i) => i.id === providerId) || null;
  }, [integrations, providerId]);

  const providerIncidents = useMemo(() => {
    if (!selectedProvider) return [];
    return incidents.filter((i) => i.providerId === selectedProvider.id);
  }, [incidents, selectedProvider]);

  const providerMaintenanceEvents = useMemo(() => {
    if (!selectedProvider) return [];
    const list: { timestamp: string; endTimestamp?: string | null; title: string; status: string; action: string; actor: string }[] = [];
    if (selectedProvider.expiry?.label) {
      list.push({
        timestamp: selectedProvider.checkedAt || new Date().toISOString(),
        title: selectedProvider.expiry.label,
        status: selectedProvider.expiry.available ? "Verified" : "Not verified",
        action: selectedProvider.maintenanceWarning || "Scheduled check",
        actor: "System"
      });
    }
    for (const inc of providerIncidents) {
      list.push({
        timestamp: inc.firstSeenAt,
        endTimestamp: inc.resolvedAt,
        title: `${inc.errorCode} — ${inc.errorTitle}`,
        status: inc.status,
        action: inc.resolutionAction || (inc.recoveryAttempts || []).join("; ") || inc.suggestedResolution,
        actor: inc.resolvedBy || "System"
      });
    }
    const audits = (data?.auditEvents || []).filter(
      (a: any) => String(a.targetId || "").toLowerCase() === selectedProvider.id || String(a.action || "").includes(selectedProvider.id.toUpperCase())
    );
    for (const a of audits) {
      list.push({
        timestamp: a.timestamp,
        title: a.action,
        status: "Recorded",
        action: typeof a.details === "object" ? JSON.stringify(a.details) : String(a.details || "Admin action"),
        actor: a.adminEmail || "Admin"
      });
    }
    return list;
  }, [selectedProvider, providerIncidents, data?.auditEvents]);

  // ============================================================================
  // DEDICATED FULL PAGE: /admin/integrations/:providerId (NO MODAL / POPUP)
  // ============================================================================
  if (providerId) {
    const providerTitle = selectedProvider?.name || providerId;
    return (
      <AdminLayout
        title={providerTitle}
        titleClassName="text-[#2D5A4A]"
        subtitle={selectedProvider?.purpose || selectedProvider?.description || "Provider connection diagnostics and configuration"}
        mainClassName="bg-white"
        breadcrumbs={[
          { label: "API & Integration Center", href: "/admin/integrations" },
          { label: providerTitle }
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/admin/integrations"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black transition"
            >
              <ArrowLeft size={14} />
              <span>Back to Overview</span>
            </Link>
            <button
              type="button"
              onClick={() => handleTestSingle(providerId)}
              disabled={testingProviderId === providerId || loading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
            >
              {testingProviderId === providerId ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
              <span>{testingProviderId === providerId ? "Testing Connection..." : "Test Connection"}</span>
            </button>
          </div>
        }
      >
        <div className="space-y-6 bg-white text-black">
          {errorBanner && (
            <div className="bg-red-50 border border-red-300 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-red-800">
              <span className="font-semibold">{errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer" aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}

          {toast && (
            <div className="bg-[#F3F8EE] border border-[#7AA05A] rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#2D5A4A]">
              <span className="font-semibold">{toast}</span>
              <button type="button" onClick={() => setToast(null)} className="cursor-pointer" aria-label="Dismiss notice">
                <X size={14} />
              </button>
            </div>
          )}

          {loading && !selectedProvider ? (
            <div className="border border-neutral-200 rounded-xl p-10 text-center text-xs text-neutral-600 flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin text-[#2D5A4A]" />
              <span>Loading provider diagnostics...</span>
            </div>
          ) : providerId === "shipglobal" ? (
            <ShipGlobalControlCenter
              adminFetch={adminFetch}
              providerIncidents={providerIncidents}
              onRefreshParent={() => fetchOverview(true)}
            />
          ) : !selectedProvider ? (
            <div className="border border-neutral-200 rounded-xl p-8 text-center space-y-3">
              <p className="text-sm font-bold text-black">Integration &ldquo;{providerId}&rdquo; not found in the 11 configured providers.</p>
              <Link
                to="/admin/integrations"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white text-xs font-bold"
              >
                <ArrowLeft size={14} /> Return to API &amp; Integration Center
              </Link>
            </div>
          ) : (
            <>
              {/* A. Overview */}
              <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 pb-4">
                  <div className="flex items-center gap-3.5">
                    <ProviderBrandLogo id={selectedProvider.id} size={24} />
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="text-lg font-extrabold text-black">{selectedProvider.name}</h2>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            STATUS_BADGE[selectedProvider.statusCode] || STATUS_BADGE.GREY
                          }`}
                        >
                          {selectedProvider.statusLabel}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600 mt-0.5">
                        {selectedProvider.purpose || selectedProvider.description}
                      </p>
                    </div>
                  </div>
                  <div className="text-xs text-right">
                    <div className="text-neutral-500">Environment</div>
                    <strong className="text-black">{selectedProvider.environment}</strong>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="border border-neutral-200 rounded-lg p-3">
                    <span className="text-neutral-500 block">Last Successful Check</span>
                    <strong className="text-[#2D5A4A] mt-0.5 block">{fmtDate(selectedProvider.lastSuccessAt)}</strong>
                  </div>
                  <div className="border border-neutral-200 rounded-lg p-3">
                    <span className="text-neutral-500 block">Configuration Readiness</span>
                    <strong className="text-black font-mono mt-0.5 block">
                      {selectedProvider.configCompleteness}% ({selectedProvider.envVars.filter((v) => v.present).length}/{selectedProvider.envVars.length} vars)
                    </strong>
                  </div>
                  <div className="border border-neutral-200 rounded-lg p-3">
                    <span className="text-neutral-500 block">Health Score</span>
                    <strong className="text-black font-mono mt-0.5 block">{formatHealthCell(selectedProvider)}</strong>
                  </div>
                  <div className="border border-neutral-200 rounded-lg p-3">
                    <span className="text-neutral-500 block">Latest Latency</span>
                    <strong className="text-black font-mono mt-0.5 block">
                      {selectedProvider.latencyMs != null ? `${selectedProvider.latencyMs} ms` : "Not measured"}
                    </strong>
                  </div>
                </div>

                <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3.5 text-xs space-y-1">
                  <span className="text-[11px] font-bold uppercase text-neutral-500">
                    Latest Health-Check Result ({selectedProvider.lastOperation || "Health Check"})
                  </span>
                  <p className="text-black font-medium">{selectedProvider.message}</p>
                </div>
              </section>

              {/* F. Test Connection Live Terminal Result */}
              <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-black">Test Connection</h3>
                    <p className="text-xs text-neutral-600">
                      Runs a non-destructive provider check and updates the main integration table immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTestSingle(selectedProvider.id)}
                    disabled={testingProviderId === selectedProvider.id}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {testingProviderId === selectedProvider.id ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
                    <span>{testingProviderId === selectedProvider.id ? "Testing Connection..." : "Test Connection"}</span>
                  </button>
                </div>

                {liveTestResult && liveTestResult.providerId === selectedProvider.id && (
                  <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 font-mono text-xs space-y-1.5 text-neutral-200">
                    <div className="text-neutral-400">
                      $ drmedex-probe --provider={selectedProvider.id} --started={liveTestResult.startedAt}
                    </div>
                    <div
                      className={
                        liveTestResult.statusCode === "RED"
                          ? "text-red-400 font-bold"
                          : liveTestResult.statusCode === "YELLOW"
                          ? "text-amber-400 font-bold"
                          : "text-emerald-400 font-bold"
                      }
                    >
                      [{liveTestResult.statusLabel}] {liveTestResult.message}
                    </div>
                    <div className="text-neutral-400">
                      completedAt={liveTestResult.completedAt} latency={liveTestResult.latencyMs != null ? `${liveTestResult.latencyMs}ms` : "N/A"} operation={liveTestResult.operation || "probe"}
                    </div>
                  </div>
                )}
              </section>

              {/* B. View Error Logs (Terminal-Style Diagnostic Panel) */}
              <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
                    <Terminal size={16} className="text-[#2D5A4A]" />
                    View Error Logs ({providerIncidents.length})
                  </h3>
                  <span className="text-[11px] font-mono text-neutral-500">Secrets &amp; credentials redacted</span>
                </div>

                <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 font-mono text-xs space-y-3 max-h-96 overflow-y-auto">
                  {providerIncidents.length === 0 ? (
                    <div className="text-emerald-400">
                      [OK] Zero active or historical error logs recorded for {selectedProvider.name}.
                    </div>
                  ) : (
                    providerIncidents.map((inc) => (
                      <div key={inc.incidentId} className="border-b border-neutral-800/80 pb-3 last:border-b-0 last:pb-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-neutral-400">[{fmtDate(inc.latestOccurrenceAt)}]</span>
                          <span
                            className={
                              inc.status === "resolved"
                                ? "text-emerald-400 font-bold"
                                : normalizeSeverityLabel(inc.severity) === "Critical"
                                ? "text-red-400 font-bold"
                                : "text-amber-400 font-bold"
                            }
                          >
                            {inc.status === "resolved" ? "RESOLVED" : normalizeSeverityLabel(inc.severity).toUpperCase()}
                          </span>
                          <span className="text-red-400 font-bold">{inc.errorCode}</span>
                          <span className="text-neutral-400">
                            id={inc.incidentId} corr={inc.correlationId || "N/A"}
                          </span>
                        </div>
                        <div className={inc.status === "resolved" ? "text-emerald-300" : "text-red-300"}>
                          {inc.message}
                        </div>
                        <div className="text-neutral-400 text-[11px]">
                          endpoint={inc.affectedOperation} | module={inc.affectedFeature || inc.affectedOperation} | retries={(inc.recoveryAttempts || []).length} ({(inc.recoveryAttempts || []).join(" ; ") || "none"})
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {/* C & D: Configuration Status + Usage & Quota */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
                  <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
                    <Lock size={15} className="text-[#2D5A4A]" />
                    View Configuration Status
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="border border-neutral-200 rounded-lg p-2.5">
                      <span className="text-neutral-500 block">Provider Endpoint</span>
                      <strong className="font-mono text-black break-all">{selectedProvider.apiEndpoint || "Not configured"}</strong>
                    </div>
                    <div className="border border-neutral-200 rounded-lg p-2.5">
                      <span className="text-neutral-500 block">Environment</span>
                      <strong className="text-black">{selectedProvider.environment}</strong>
                    </div>
                    <div className="border border-neutral-200 rounded-lg p-2.5 sm:col-span-2">
                      <span className="text-neutral-500 block">Redirect / Callback Configuration</span>
                      <strong className="font-mono text-black break-all">
                        {selectedProvider.callbackConfig || (selectedProvider.webhookSupported ? (selectedProvider.webhookConfigured ? "Webhook secret configured" : "Webhook secret missing") : "Not applicable")}
                      </strong>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {selectedProvider.envVars.map((env) => (
                      <div key={env.name} className="flex items-center justify-between border border-neutral-200 rounded-lg px-3 py-2 text-xs">
                        <span className="font-mono font-bold text-black">{env.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            env.present
                              ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                              : "bg-red-50 text-red-700 border-red-300"
                          }`}
                        >
                          {env.present ? "Configured" : "Missing"}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
                  <h3 className="text-sm font-extrabold text-black">View Usage &amp; Quota</h3>
                  {!selectedProvider.quota?.available ? (
                    <div className="border border-neutral-200 rounded-lg p-5 bg-neutral-50 text-xs text-neutral-700">
                      <strong className="text-black block mb-1">Not available for this provider</strong>
                      <span>
                        This provider does not expose usage or quota metrics via its server API.
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Plan</span>
                        <strong className="text-black">{selectedProvider.quota.plan || "Active"}</strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Percentage Used</span>
                        <strong className="text-black font-mono">
                          {selectedProvider.quota.usedPercent != null ? `${selectedProvider.quota.usedPercent}%` : "N/A"}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Usage</span>
                        <strong className="text-black font-mono">
                          {selectedProvider.quota.storageMb != null
                            ? `${selectedProvider.quota.storageMb} MB`
                            : selectedProvider.quota.used ?? "N/A"}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Remaining Quota</span>
                        <strong className="text-black font-mono">
                          {selectedProvider.quota.remaining != null
                            ? `${selectedProvider.quota.remaining}${selectedProvider.quota.limit === 512 ? " MB" : " credits"}`
                            : "N/A"}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3 sm:col-span-2">
                        <span className="text-neutral-500 block">Last Updated</span>
                        <strong className="text-black">{fmtDate(selectedProvider.quota.updatedAt || selectedProvider.checkedAt)}</strong>
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* Consolidated Auth Cutover & Readiness Controls (Supabase / Firebase Auth) */}
              {(selectedProvider.id === "supabase" || selectedProvider.id === "firebase_auth") && (
                <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={17} className="text-[#2D5A4A]" />
                      <h3 className="text-sm font-extrabold text-black">
                        Authentication &amp; Migration Readiness
                      </h3>
                    </div>
                    {authMigStatus?.cutover && (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F3F8EE] text-[#2D5A4A] border border-[#7AA05A]">
                        Active Provider: {String(authMigStatus.cutover.activeProvider || "supabase").toUpperCase()}
                      </span>
                    )}
                  </div>
                  {authMigStatus ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Readiness Score</span>
                          <strong className="text-black font-mono text-base">
                            {authMigStatus.readinessScore ?? 0}%
                          </strong>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Target Cutover (IST)</span>
                          <strong className="text-black">20 Nov 2027 · 00:00 IST</strong>
                          <span className="block text-[11px] text-neutral-500 mt-0.5">
                            {authMigStatus.cutover?.countdown?.label || "Scheduled"}
                          </span>
                        </div>
                        <div className="border border-neutral-200 rounded-lg p-3">
                          <span className="text-neutral-500 block">Mapped Customers</span>
                          <strong className="text-black font-mono">
                            {authMigStatus.migrationProgress?.migratedCount ?? 0} /{" "}
                            {authMigStatus.migrationProgress?.totalKnownCustomers ?? 0}
                          </strong>
                        </div>
                      </div>
                      {Array.isArray(authMigStatus.blockers) && authMigStatus.blockers.length > 0 && (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 space-y-1">
                          <div className="font-bold">
                            Active Blockers ({authMigStatus.blockers.length}) — Incomplete migration remains safely blocked:
                          </div>
                          {authMigStatus.blockers.map((b: any) => (
                            <div key={b.id || b.label}>• {b.label}: {b.detail}</div>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleAuthMigrationAction("dry_run")}
                          disabled={authMigBusy !== null}
                          className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black cursor-pointer disabled:opacity-50"
                        >
                          {authMigBusy === "dry_run" ? "Running Dry-Run..." : "Run Dry-Run Reconcile"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAuthMigrationAction("test_emails")}
                          disabled={authMigBusy !== null}
                          className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black cursor-pointer disabled:opacity-50"
                        >
                          {authMigBusy === "test_emails" ? "Testing..." : "Test Recovery Email Flow"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAuthMigrationAction("rollback_supabase")}
                          disabled={authMigBusy !== null || authMigStatus.cutover?.mode === "rollback_supabase"}
                          className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black cursor-pointer disabled:opacity-50"
                        >
                          Pin Supabase Auth
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAuthMigrationAction("auto")}
                          disabled={authMigBusy !== null || authMigStatus.cutover?.mode === "auto"}
                          className="px-3 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Scheduled Auto Cutover
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-neutral-600">Loading authentication migration telemetry...</p>
                  )}
                </section>
              )}

              {/* Consolidated Cloudinary Storage & Orphan Asset Diagnostics */}
              {selectedProvider.id === "cloudinary" && (
                <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Database size={17} className="text-[#2D5A4A]" />
                      <h3 className="text-sm font-extrabold text-black">
                        Cloudinary Media Storage &amp; Orphan Diagnostics
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleScanOrphans}
                      disabled={scanningOrphans}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:border-[#2D5A4A] text-xs font-bold text-black cursor-pointer disabled:opacity-50"
                    >
                      {scanningOrphans ? "Scanning Assets..." : "Scan Orphaned Assets"}
                    </button>
                  </div>
                  {storageSummary && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Referenced Product Images</span>
                        <strong className="text-black font-mono text-base">
                          {storageSummary.productImageCount ?? storageSummary.referencedImages ?? "—"}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Cloudinary Stored Assets</span>
                        <strong className="text-black font-mono text-base">
                          {storageSummary.cloudinaryResources ?? storageSummary.totalStoredAssets ?? "—"}
                        </strong>
                      </div>
                      <div className="border border-neutral-200 rounded-lg p-3">
                        <span className="text-neutral-500 block">Storage Footprint</span>
                        <strong className="text-black font-mono text-base">
                          {storageSummary.storageUsedHuman || (storageSummary.storageUsedMb != null ? `${storageSummary.storageUsedMb} MB` : "—")}
                        </strong>
                      </div>
                    </div>
                  )}
                  {orphanReport && (
                    <div className="border border-neutral-200 rounded-lg p-3 bg-neutral-50 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-black">
                          Unreferenced Cloudinary assets detected: {orphanReport.orphans?.length ?? 0}
                        </span>
                        {(orphanReport.orphans?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={handleDeleteAllOrphans}
                            disabled={deletingOrphans}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 size={12} />
                            <span>{deletingOrphans ? "Cleaning..." : "Confirm & Remove Orphans"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* E. View Maintenance History */}
              <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
                <h3 className="text-sm font-extrabold text-black">View Maintenance History</h3>
                {providerMaintenanceEvents.length === 0 ? (
                  <p className="text-xs text-neutral-600 border border-neutral-200 rounded-lg p-4 bg-neutral-50">
                    No maintenance events or incident resolution records logged for {selectedProvider.name}.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                        <tr>
                          <th className="px-3 py-2.5">Start Time</th>
                          <th className="px-3 py-2.5">End Time</th>
                          <th className="px-3 py-2.5">Event / Incident</th>
                          <th className="px-3 py-2.5">Resolution Status</th>
                          <th className="px-3 py-2.5">Actions Performed</th>
                          <th className="px-3 py-2.5">Recorded By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {providerMaintenanceEvents.map((ev, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(ev.timestamp)}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap">{ev.endTimestamp ? fmtDate(ev.endTimestamp) : "Ongoing / N/A"}</td>
                            <td className="px-3 py-2.5 font-semibold text-black">{ev.title}</td>
                            <td className="px-3 py-2.5 uppercase font-bold text-[10px]">{ev.status}</td>
                            <td className="px-3 py-2.5 text-neutral-700">{ev.action}</td>
                            <td className="px-3 py-2.5">{ev.actor}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </AdminLayout>
    );
  }

  // ============================================================================
  // MAIN PAGE: /admin/integrations (4 CLEAN TABS + 11-ROW TABLE)
  // ============================================================================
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
            onClick={() => fetchOverview(true)}
            disabled={loading || isRefreshing || runningAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-300 bg-white text-black text-xs font-bold hover:border-[#2D5A4A] transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading || isRefreshing ? "animate-spin" : ""} />
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
          <button
            type="button"
            onClick={handleTestAll}
            disabled={runningAll || loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
          >
            {runningAll ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            <span>{runningAll ? "Running Live Checks..." : "Test All Integrations"}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5 bg-white text-black">
        {errorBanner && (
          <div className="bg-red-50 border border-red-300 rounded-lg px-4 py-3 flex items-start justify-between gap-3 text-xs text-red-800">
            <div className="flex items-start gap-2">
              <XCircle size={15} className="text-red-600 shrink-0 mt-0.5" />
              <span className="font-semibold">{errorBanner}</span>
            </div>
            <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer" aria-label="Dismiss error">
              <X size={14} />
            </button>
          </div>
        )}

        {toast && (
          <div className="bg-[#F3F8EE] border border-[#7AA05A] rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#2D5A4A]">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 size={15} className="text-[#7AA05A] shrink-0" />
              <span>{toast}</span>
            </div>
            <button type="button" onClick={() => setToast(null)} className="cursor-pointer" aria-label="Dismiss notice">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Only 4 Navigation Tabs */}
        <div className="border-b border-neutral-200 overflow-x-auto">
          <nav aria-label="API & Integration Center Tabs" className="flex items-center gap-1 min-w-max">
            {MAIN_TABS.map((t) => {
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => switchTab(t.key)}
                  className={`px-4 py-2.5 text-xs font-bold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    active
                      ? "border-[#2D5A4A] text-[#2D5A4A]"
                      : "border-transparent text-neutral-600 hover:text-black"
                  }`}
                >
                  {t.label}
                  {t.key === "incidents" && (data?.openIncidentsCount ?? 0) > 0 && (
                    <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">
                      {data?.openIncidentsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* 1. OVERVIEW DASHBOARD — Single Clean 11-Integration Table */}
        {activeTab === "overview" && (
          <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
            {loading && integrations.length === 0 ? (
              <div className="p-10 text-center text-xs text-neutral-600 flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin text-[#2D5A4A]" />
                <span>Loading integrations...</span>
              </div>
            ) : (
              <div tabIndex={0} role="region" aria-label="Integrations Directory" className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="hidden md:table-header-group bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold tracking-wider">
                    <tr>
                      <th scope="col" className="px-4 py-3">Provider</th>
                      <th scope="col" className="px-4 py-3">Integration / Purpose</th>
                      <th scope="col" className="px-4 py-3">Status</th>
                      <th scope="col" className="px-4 py-3">Last Successful Check</th>
                      <th scope="col" className="px-4 py-3">Health</th>
                      <th scope="col" className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 block md:table-row-group">
                    {integrations.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => navigate(`/admin/integrations/${item.id}`)}
                        className="block md:table-row p-4 md:p-0 hover:bg-neutral-50 transition-colors cursor-pointer"
                      >
                        <td className="flex md:table-cell items-center gap-3 md:px-4 md:py-3.5 mb-2 md:mb-0">
                          <div className="flex items-center gap-3">
                            <ProviderBrandLogo id={item.id} size={22} />
                            <span className="font-bold text-sm md:text-xs text-black">{item.name}</span>
                          </div>
                        </td>
                        <td className="flex md:table-cell justify-between md:px-4 md:py-3.5 py-1 text-neutral-700">
                          <span className="font-bold text-neutral-500 md:hidden">Purpose:</span>
                          <span>{item.purpose || item.description}</span>
                        </td>
                        <td className="flex md:table-cell justify-between md:px-4 md:py-3.5 py-1">
                          <span className="font-bold text-neutral-500 md:hidden">Status:</span>
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                              STATUS_BADGE[item.statusCode] || STATUS_BADGE.GREY
                            }`}
                          >
                            {item.statusLabel}
                          </span>
                        </td>
                        <td className="flex md:table-cell justify-between md:px-4 md:py-3.5 py-1 text-neutral-700 whitespace-nowrap">
                          <span className="font-bold text-neutral-500 md:hidden">Last Check:</span>
                          <span>{fmtDate(item.lastSuccessAt)}</span>
                        </td>
                        <td className="flex md:table-cell justify-between md:px-4 md:py-3.5 py-1 font-mono font-bold text-black">
                          <span className="font-sans text-neutral-500 md:hidden">Health:</span>
                          <span>{formatHealthCell(item)}</span>
                        </td>
                        <td
                          className="flex md:table-cell justify-end md:px-4 md:py-3.5 pt-2 md:pt-3.5 md:text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Link
                            to={`/admin/integrations/${item.id}`}
                            className="inline-flex items-center gap-1 text-xs font-bold text-[#2D5A4A] hover:underline whitespace-nowrap"
                          >
                            Manage &amp; Inspect →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2. ERROR & INCIDENT LOGS */}
        {activeTab === "incidents" && (
          <div className="space-y-4">
            {/* Search & Filters + Export */}
            <div className="border border-neutral-200 rounded-xl p-4 bg-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-black">Filter &amp; Export Diagnostic Logs</span>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="relative lg:col-span-2">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={incSearch}
                    onChange={(e) => setIncSearch(e.target.value)}
                    placeholder="Search error code, summary, correlation ID..."
                    className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg text-xs text-black"
                  />
                </div>
                <select
                  value={incProviderFilter}
                  onChange={(e) => setIncProviderFilter(e.target.value)}
                  aria-label="Filter incidents by provider"
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="all">All Providers</option>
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
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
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
                  className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="all">All Statuses</option>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={incDateFrom}
                    onChange={(e) => setIncDateFrom(e.target.value)}
                    aria-label="From date"
                    className="w-1/2 px-2 py-2 border border-neutral-300 rounded-lg bg-white text-[11px]"
                  />
                  <input
                    type="date"
                    value={incDateTo}
                    onChange={(e) => setIncDateTo(e.target.value)}
                    aria-label="To date"
                    className="w-1/2 px-2 py-2 border border-neutral-300 rounded-lg bg-white text-[11px]"
                  />
                </div>
              </div>
            </div>

            {/* Clean Incidents Table */}
            <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
              {filteredIncidents.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-600">
                  No incidents match the selected filters.
                </div>
              ) : (
                <div tabIndex={0} role="region" aria-label="Incident Logs Table" className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="px-3 py-2.5">Timestamp</th>
                        <th className="px-3 py-2.5">Provider</th>
                        <th className="px-3 py-2.5">Severity</th>
                        <th className="px-3 py-2.5">Error Code</th>
                        <th className="px-3 py-2.5">Error Summary</th>
                        <th className="px-3 py-2.5">Affected Module</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {filteredIncidents.map((inc) => {
                        const isInspected = inspectedIncidentId === inc.incidentId;
                        const isResolvingPrompt = resolvePromptIncidentId === inc.incidentId;
                        return (
                          <React.Fragment key={inc.incidentId}>
                            <tr className="hover:bg-neutral-50/70">
                              <td className="px-3 py-2.5 whitespace-nowrap text-neutral-700">
                                {fmtDate(inc.latestOccurrenceAt)}
                              </td>
                              <td className="px-3 py-2.5 font-bold text-black whitespace-nowrap">
                                {inc.providerName}
                              </td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${severityBadgeClass(
                                    inc.severity
                                  )}`}
                                >
                                  {normalizeSeverityLabel(inc.severity)}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-mono font-bold text-red-700 whitespace-nowrap">
                                {inc.errorCode}
                              </td>
                              <td className="px-3 py-2.5 text-neutral-800 max-w-xs truncate">
                                {inc.message}
                              </td>
                              <td className="px-3 py-2.5 text-neutral-700 whitespace-nowrap">
                                {inc.affectedFeature || inc.affectedOperation}
                              </td>
                              <td className="px-3 py-2.5 uppercase font-bold text-[10px] whitespace-nowrap">
                                {inc.status}
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedIncidentId(isInspected ? null : inc.incidentId)
                                    }
                                    className="px-2 py-1 rounded border border-neutral-300 text-[11px] font-bold hover:border-[#2D5A4A] cursor-pointer"
                                  >
                                    Inspect Details
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyIncident(inc)}
                                    disabled={verifyingIncidentId === inc.incidentId}
                                    className="px-2 py-1 rounded border border-neutral-300 text-[11px] font-bold hover:border-[#2D5A4A] cursor-pointer disabled:opacity-50"
                                  >
                                    {verifyingIncidentId === inc.incidentId ? "..." : "Verify"}
                                  </button>
                                  {inc.status !== "resolved" && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInspectedIncidentId(inc.incidentId);
                                        setResolvePromptIncidentId(isResolvingPrompt ? null : inc.incidentId);
                                        setResolutionActionText("");
                                      }}
                                      className="px-2 py-1 rounded bg-[#2D5A4A] text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      Resolve
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleTestSingle(inc.providerId)}
                                    disabled={testingProviderId === inc.providerId}
                                    className="px-2 py-1 rounded border border-neutral-300 text-[11px] font-semibold hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
                                  >
                                    Retry
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setIncProviderFilter(inc.providerId)}
                                    className="px-2 py-1 rounded border border-neutral-300 text-[11px] font-semibold hover:bg-neutral-50 cursor-pointer"
                                  >
                                    View Related Logs
                                  </button>
                                  <Link
                                    to={`/admin/integrations/${inc.providerId}`}
                                    className="px-2 py-1 rounded border border-neutral-300 text-[11px] font-semibold text-[#2D5A4A] hover:border-[#2D5A4A]"
                                  >
                                    View Affected Module
                                  </Link>
                                </div>
                              </td>
                            </tr>

                            {/* Dark Terminal-Style Detail Area + Mandatory Resolution Action Input */}
                            {(isInspected || isResolvingPrompt) && (
                              <tr>
                                <td colSpan={8} className="p-4 bg-neutral-50">
                                  <div className="space-y-3">
                                    <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 font-mono text-xs space-y-1.5 text-neutral-200">
                                      <div className="text-neutral-400">
                                        incident={inc.incidentId} | corr={inc.correlationId || "N/A"} | provider={inc.providerName} | env={inc.environment}
                                      </div>
                                      <div className="text-red-400 font-bold">
                                        [ERROR] {inc.errorCode} (HTTP {inc.httpStatus || "—"}): {inc.message}
                                      </div>
                                      <div className="text-amber-400">
                                        [RETRIES] {(inc.recoveryAttempts || []).join(" -> ") || "No automated retries recorded"}
                                      </div>
                                      <div className="text-emerald-400">
                                        [GUIDANCE] {inc.suggestedResolution}
                                      </div>
                                      {inc.resolutionAction && (
                                        <div className="text-emerald-300 font-bold">
                                          [RESOLVED ACTION] {inc.resolutionAction} ({inc.resolvedBy || "Admin"})
                                        </div>
                                      )}
                                    </div>

                                    {isResolvingPrompt && inc.status !== "resolved" && (
                                      <div className="bg-white border border-neutral-300 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5 sm:items-center">
                                        <input
                                          type="text"
                                          value={resolutionActionText}
                                          onChange={(e) => setResolutionActionText(e.target.value)}
                                          placeholder="Required: describe the resolution action taken..."
                                          className="flex-1 px-3 py-2 border border-neutral-300 rounded-lg text-xs text-black"
                                        />
                                        <div className="flex items-center gap-2 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => submitResolveIncident(inc.incidentId)}
                                            disabled={resolvingIncidentId === inc.incidentId || !resolutionActionText.trim()}
                                            className="px-3.5 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                                          >
                                            {resolvingIncidentId === inc.incidentId ? "Verifying..." : "Confirm Resolve"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setResolvePromptIncidentId(null)}
                                            className="px-3 py-2 rounded-lg border border-neutral-300 text-xs font-semibold cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 3. EXPIRY & MAINTENANCE */}
        {activeTab === "maintenance" && (
          <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
            <div>
              <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
                <CalendarClock size={16} className="text-[#2D5A4A]" />
                Expiry &amp; Maintenance
              </h2>
              <p className="text-xs text-neutral-600 mt-0.5">
                Verified SSL/certificate dates, migration cutover targets, and quota warnings. Unverified dates are labeled Not verified.
              </p>
            </div>

            {(data?.maintenanceItems || []).length === 0 ? (
              <div className="border border-neutral-200 rounded-lg p-6 text-center text-xs text-neutral-600">
                No verified expiry or maintenance alerts right now.
              </div>
            ) : (
              <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                    <tr>
                      <th className="px-3 py-2.5">Provider</th>
                      <th className="px-3 py-2.5">Event</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Date / Window</th>
                      <th className="px-3 py-2.5 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {(data?.maintenanceItems || []).map((m: any, idx: number) => (
                      <tr key={`${m.providerId}-${idx}`}>
                        <td className="px-3 py-3 font-bold text-black">{m.providerName}</td>
                        <td className="px-3 py-3 text-neutral-800">{m.kind}</td>
                        <td className="px-3 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              m.verifiedByApi
                                ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                                : "bg-neutral-100 text-neutral-700 border-neutral-300"
                            }`}
                          >
                            {m.verifiedByApi ? m.badge : "Not verified"}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-neutral-700">
                          {m.verifiedByApi && m.expiresAt ? fmtDate(m.expiresAt) : m.migrationTargetDate ? `Target ${m.migrationTargetDate} (Not verified)` : "Not verified"}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <Link
                            to={`/admin/integrations/${m.providerId}`}
                            className="font-bold text-[#2D5A4A] hover:underline whitespace-nowrap"
                          >
                            Inspect Provider →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 4. DEVELOPER SUPPORT */}
        {activeTab === "support" && (
          <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 pb-4">
              <div>
                <h2 className="text-sm font-extrabold text-black">Developer Support</h2>
                <p className="text-xs text-neutral-600 mt-0.5">
                  Select an incident to inspect its credential-redacted diagnostic report and escalate to engineering.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activeSupportIncident && (
                  <button
                    type="button"
                    onClick={() => handleCopySafeReport(activeSupportIncident)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] text-xs font-bold cursor-pointer"
                  >
                    {copiedReportId === activeSupportIncident.incidentId ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedReportId === activeSupportIncident.incidentId ? "Copied" : "Copy Safe Report"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExportIncidents("json")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] text-xs font-bold cursor-pointer"
                >
                  <Download size={13} />
                  <span>Download JSON</span>
                </button>
                <a
                  href={`mailto:${data?.settings?.developerContactEmail || "support@drmedex.com"}?subject=${encodeURIComponent(
                    `DR.MEDEX Integration Support${activeSupportIncident ? ` (${activeSupportIncident.incidentId})` : ""}`
                  )}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold"
                >
                  <Mail size={13} />
                  <span>Contact Developer</span>
                </a>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-1">
                <label htmlFor="support-incident-select" className="font-bold text-black shrink-0">
                  Incident:
                </label>
                <select
                  id="support-incident-select"
                  value={activeSupportIncident?.incidentId || ""}
                  onChange={(e) => setSupportIncidentId(e.target.value)}
                  className="flex-1 max-w-md px-3 py-2 border border-neutral-300 rounded-lg bg-white text-xs text-black"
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
              </div>
              {data?.settings?.developerPortfolioUrl && (
                <a
                  href={data.settings.developerPortfolioUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#2D5A4A] hover:underline"
                >
                  <span>{data.settings.developerPortfolioUrl}</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>

            <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 font-mono text-xs space-y-2 text-neutral-200 overflow-x-auto">
              {activeSupportIncident ? (
                <>
                  <div className="text-neutral-400">
                    # Redacted Diagnostic Bundle ({activeSupportIncident.incidentId})
                  </div>
                  <div className="text-red-400 font-bold">
                    ERROR [{activeSupportIncident.errorCode}]: {activeSupportIncident.message}
                  </div>
                  <div className="text-amber-400">
                    WARNING: Affected module = {activeSupportIncident.affectedFeature || activeSupportIncident.affectedOperation} · Severity = {normalizeSeverityLabel(activeSupportIncident.severity)}
                  </div>
                  <div className="text-emerald-400">
                    NEXT ACTION: {activeSupportIncident.developerAction?.recommendedNextAction || activeSupportIncident.suggestedResolution}
                  </div>
                  <pre className="text-neutral-400 text-[11px] pt-2 border-t border-neutral-800 whitespace-pre-wrap break-all">
                    {JSON.stringify(buildSafeSupportBundle(activeSupportIncident), null, 2)}
                  </pre>
                </>
              ) : (
                <div className="text-emerald-400">
                  [OK] Zero active incidents. All diagnostic checks healthy.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminIntegrationsPage;
