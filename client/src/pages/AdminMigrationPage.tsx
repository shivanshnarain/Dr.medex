import React, { useEffect, useState, useCallback } from "react";
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  Users,
  Mail,
  RotateCcw,
  Play,
  Loader2,
  Sparkles,
  ExternalLink
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";

interface MigrationStatusResponse {
  success: boolean;
  cutover: {
    activeProvider: "supabase" | "firebase";
    migrationState: string;
    mode: "auto" | "force_firebase" | "rollback_supabase";
    timezone: string;
    cutoverAtIso: string;
    serverNowIst: string;
    countdown: {
      reachedCutoverDate: boolean;
      days: number;
      hours: number;
      minutes: number;
      seconds: number;
      label: string;
    };
    maintenanceBanner: {
      active: boolean;
      severity: string;
      title: string;
      message: string;
      cutoverDate: string;
      provider: string;
      supportEmail?: string;
      supportUrl?: string;
    };
  };
  readinessScore: number;
  readyForCutover: boolean;
  hasCriticalBlocker: boolean;
  blockers: { id: string; label: string; detail: string }[];
  warnings: { id: string; label: string; detail: string }[];
  checks: { id: string; label: string; critical: boolean; passed: boolean; detail: string }[];
  firebase: {
    projectId: string;
    adminInitialized: boolean;
    authEnabled: boolean;
    authCode: string | null;
    authError: string | null;
    firestoreConnected: boolean;
    freePlanNote: string;
  };
  supabase: {
    configured: boolean;
    host: string;
    isPlaceholder: boolean;
    healthy: boolean;
  };
  migrationProgress: {
    totalKnownCustomers: number;
    migratedCount: number;
    pendingCount: number;
    failedCount: number;
    mappingsSample: {
      email: string;
      canonicalCustomerId: string;
      firebaseUid: string | null;
      supabaseUserId: string | null;
      migrationStatus: string;
      lastError?: string | null;
    }[];
  };
  telemetry: {
    lastPasswordResetTest: { passed: boolean; testedAt: string; detail: string } | null;
    lastEmailVerificationTest: { passed: boolean; testedAt: string; detail: string } | null;
    lastReadinessCheckAt: string | null;
    lastMigrationRunAt: string | null;
  };
}

export const AdminMigrationPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();
  const [status, setStatus] = useState<MigrationStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [isTestingEmails, setIsTestingEmails] = useState(false);
  const [isSavingMode, setIsSavingMode] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [rollbackReason, setRollbackReason] = useState("");
  const [actionBanner, setActionBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadStatus = useCallback(
    async (refresh = false) => {
      try {
        if (refresh) setIsRefreshing(true);
        const res = await adminFetch(`/api/admin/auth-migration/status${refresh ? "?refresh=1" : ""}`);
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          setStatus(data);
        } else {
          setActionBanner({ type: "error", text: data?.message || "Failed to load migration diagnostics." });
        }
      } catch (err: any) {
        setActionBanner({ type: "error", text: err?.message || "Network error loading migration status." });
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [adminFetch]
  );

  useEffect(() => {
    loadStatus(false);
  }, [loadStatus]);

  const handleRunMigration = async (dryRun: boolean) => {
    setIsMigrating(true);
    setActionBanner(null);
    try {
      const res = await adminFetch("/api/admin/auth-migration/migrate", {
        method: "POST",
        body: JSON.stringify({
          dryRun,
          testOnlyEmail: testEmail.trim() || undefined,
          provisionInFirebase: true
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setActionBanner({
          type: data.failedCount > 0 ? "error" : "success",
          text: `${dryRun ? "Dry-run reconciliation" : "Customer migration"} complete: ${data.migratedCount || 0} migrated, ${data.failedCount || 0} failed (${data.processedCount || 0} processed).`
        });
        await loadStatus(true);
      } else {
        setActionBanner({ type: "error", text: data.message || "Migration execution failed." });
      }
    } catch (err: any) {
      setActionBanner({ type: "error", text: err?.message || "Failed to execute migration." });
    } finally {
      setIsMigrating(false);
    }
  };

  const handleRunEmailTests = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmail.trim()) {
      setActionBanner({ type: "error", text: "Enter an authorized test email address first." });
      return;
    }
    setIsTestingEmails(true);
    setActionBanner(null);
    try {
      const res = await adminFetch("/api/admin/auth-migration/test-emails", {
        method: "POST",
        body: JSON.stringify({ testEmail: testEmail.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setActionBanner({
          type: data.success ? "success" : "error",
          text: data.success
            ? "Firebase password reset & email verification checks passed."
            : data.passwordReset?.detail || "Firebase email readiness check failed."
        });
        await loadStatus(true);
      } else {
        setActionBanner({ type: "error", text: data.message || "Email verification test failed." });
      }
    } catch (err: any) {
      setActionBanner({ type: "error", text: err?.message || "Error running email test." });
    } finally {
      setIsTestingEmails(false);
    }
  };

  const handleChangeMode = async (mode: "auto" | "force_firebase" | "rollback_supabase") => {
    setIsSavingMode(true);
    setActionBanner(null);
    try {
      const res = await adminFetch("/api/admin/auth-migration/mode", {
        method: "PUT",
        body: JSON.stringify({ mode, rollbackReason: rollbackReason.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setStatus(data);
        setActionBanner({ type: "success", text: `Authentication cutover mode set to "${mode}".` });
      } else {
        setActionBanner({ type: "error", text: data?.message || "Could not update cutover mode." });
      }
    } catch (err: any) {
      setActionBanner({ type: "error", text: err?.message || "Failed updating mode." });
    } finally {
      setIsSavingMode(false);
    }
  };

  const handleToggleMaintenanceBanner = async (enabled: boolean) => {
    setActionBanner(null);
    try {
      const res = await adminFetch("/api/admin/auth-migration/maintenance-banner", {
        method: "PUT",
        body: JSON.stringify({ enabled })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setStatus(data);
        setActionBanner({
          type: "success",
          text: `Customer maintenance banner ${enabled ? "enabled" : "disabled"}.`
        });
      }
    } catch (err: any) {
      setActionBanner({ type: "error", text: err?.message || "Failed to update banner." });
    }
  };

  return (
    <AdminLayout
      title="AUTHENTICATION & SERVICE MIGRATION"
      subtitle="Automated Supabase → Firebase Cutover (Target: 20 Nov 2027 00:00 IST · ₹0 Paid Upgrade Architecture)"
      actions={
        <button
          type="button"
          onClick={() => loadStatus(true)}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#F2F7EE] hover:bg-[#E4EFE0] text-[#2D5A4A] border border-[#7AA05A]/40 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          <span>Run Live Readiness Check</span>
        </button>
      }
    >
      <div className="space-y-6">
        {actionBanner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
              actionBanner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            {actionBanner.type === "success" ? (
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle size={16} className="text-rose-600 shrink-0" />
            )}
            <span>{actionBanner.text}</span>
          </div>
        )}

        {isLoading || !status ? (
          <div className="bg-white rounded-2xl border border-neutral-200 p-12 flex items-center justify-center gap-3 text-xs text-neutral-500">
            <Loader2 size={18} className="animate-spin text-[#7AA05A]" />
            <span>Running Supabase → Firebase readiness & connectivity audit...</span>
          </div>
        ) : (
          <>
            {/* Critical Failure / Blocker Warning Banner */}
            {status.hasCriticalBlocker ? (
              <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 space-y-2.5">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={20} className="text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h2 className="text-sm font-extrabold text-amber-950">Developer Maintenance Required</h2>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      An authentication or account service requires technical attention. Please contact the developer to restore normal operation.
                    </p>
                    <ul className="mt-2 space-y-1 text-xs text-amber-950 list-disc pl-4">
                      {status.blockers.map((b) => (
                        <li key={b.id}>
                          <strong>{b.label}:</strong> {b.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#7AA05A]/40 bg-[#F2F7EE] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck size={20} className="text-[#2D5A4A] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h2 className="text-sm font-extrabold text-[#1F4034]">DR.MEDEX Authentication Maintenance</h2>
                    <p className="text-xs text-[#2D5A4A]">
                      All critical Firebase & MongoDB migration checks pass. Ready for automatic cutover on {status.cutover.cutoverAtIso}.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono font-bold px-3 py-1.5 rounded-lg bg-white border border-[#7AA05A]/40 text-[#2D5A4A] self-start sm:self-center">
                  Readiness {status.readinessScore}%
                </span>
              </div>
            )}

            {/* KPI Overview Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-xl border border-neutral-200 p-4 space-y-1">
                <div className="text-[11px] font-mono uppercase text-neutral-500">Current Provider</div>
                <div className="text-lg font-extrabold text-neutral-900">
                  {status.cutover.activeProvider === "firebase" ? "Firebase Auth" : "Supabase Auth"}
                </div>
                <div className="text-[11px] text-neutral-500">Mode: {status.cutover.mode}</div>
              </div>

              <div className="bg-white rounded-xl border border-neutral-200 p-4 space-y-1">
                <div className="text-[11px] font-mono uppercase text-neutral-500">Migration State</div>
                <div className="text-sm font-extrabold text-[#2D5A4A] break-all">
                  {status.cutover.migrationState}
                </div>
                <div className="text-[11px] text-neutral-500">Server IST: {status.cutover.serverNowIst}</div>
              </div>

              <div className="bg-white rounded-xl border border-neutral-200 p-4 space-y-1">
                <div className="text-[11px] font-mono uppercase text-neutral-500 flex items-center gap-1">
                  <Clock size={12} /> Target Cutover Countdown
                </div>
                <div className="text-base font-extrabold text-neutral-900">
                  {status.cutover.countdown.reachedCutoverDate
                    ? "Cutover Active"
                    : `${status.cutover.countdown.days}d ${status.cutover.countdown.hours}h ${status.cutover.countdown.minutes}m`}
                </div>
                <div className="text-[11px] text-neutral-500">20 Nov 2027 · 00:00 IST</div>
              </div>

              <div className="bg-white rounded-xl border border-neutral-200 p-4 space-y-1">
                <div className="text-[11px] font-mono uppercase text-neutral-500">Readiness Score</div>
                <div className="text-lg font-extrabold text-[#2D5A4A]">{status.readinessScore}%</div>
                <div className="text-[11px] text-neutral-500">
                  Firebase Auth: {status.firebase.authEnabled ? "Enabled" : status.firebase.authCode || "Blocked"}
                </div>
              </div>
            </div>

            {/* Service Health & Customer Counts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Connection Status & Customer Progress */}
              <div className="bg-white rounded-2xl border border-neutral-200 p-5 space-y-4">
                <h3 className="text-sm font-extrabold text-neutral-900 flex items-center gap-2">
                  <Users size={16} className="text-[#7AA05A]" />
                  <span>Service Status & Customer Account Reconciliation</span>
                </h3>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                    <div className="text-neutral-500 text-[11px]">Firebase Auth ({status.firebase.projectId})</div>
                    <div className="font-bold text-neutral-900 mt-0.5">
                      {status.firebase.authEnabled ? "Connected & Enabled" : "Not Yet Enabled in Console"}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                    <div className="text-neutral-500 text-[11px]">Firestore Customer Reviews</div>
                    <div className="font-bold text-neutral-900 mt-0.5">
                      {status.firebase.firestoreConnected ? "Preserved & Active" : "Unavailable"}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                    <div className="text-neutral-500 text-[11px]">Legacy Supabase Host</div>
                    <div className="font-bold text-neutral-900 mt-0.5 break-all">
                      {status.supabase.host} ({status.supabase.isPlaceholder ? "NXDOMAIN" : status.supabase.healthy ? "Configured" : "Offline"})
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                    <div className="text-neutral-500 text-[11px]">Customer UID Mappings</div>
                    <div className="font-bold text-neutral-900 mt-0.5">
                      {status.migrationProgress.migratedCount} Migrated · {status.migrationProgress.pendingCount} Pending · {status.migrationProgress.failedCount} Failed
                    </div>
                  </div>
                </div>

                <div className="pt-2 space-y-2.5">
                  <label className="block text-[11px] font-bold text-neutral-700">
                    Test Account Email (Optional Filter for Migration / Email Checks)
                  </label>
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="authorized-test@domain.com"
                    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-hidden focus:border-[#7AA05A]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isMigrating}
                      onClick={() => handleRunMigration(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-xs font-bold text-neutral-800 cursor-pointer disabled:opacity-50"
                    >
                      <Play size={13} />
                      <span>Dry-Run Reconcile</span>
                    </button>
                    <button
                      type="button"
                      disabled={isMigrating}
                      onClick={() => handleRunMigration(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473a] text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                    >
                      {isMigrating ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}
                      <span>Sync & Map Customers</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Email Action Tests & Cutover Controls */}
              <div className="bg-white rounded-2xl border border-neutral-200 p-5 space-y-4">
                <h3 className="text-sm font-extrabold text-neutral-900 flex items-center gap-2">
                  <Mail size={16} className="text-[#7AA05A]" />
                  <span>Password Reset, Cutover & Rollback Controls</span>
                </h3>

                <form onSubmit={handleRunEmailTests} className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50">
                      <div className="text-[10px] font-mono uppercase text-neutral-500">Last Password Reset Test</div>
                      <div className="font-bold mt-0.5">
                        {status.telemetry.lastPasswordResetTest
                          ? status.telemetry.lastPasswordResetTest.passed
                            ? "PASS"
                            : "FAILED"
                          : "Not run yet"}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50">
                      <div className="text-[10px] font-mono uppercase text-neutral-500">Last Verification Test</div>
                      <div className="font-bold mt-0.5">
                        {status.telemetry.lastEmailVerificationTest
                          ? status.telemetry.lastEmailVerificationTest.passed
                            ? "PASS"
                            : "FAILED"
                          : "Not run yet"}
                      </div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={isTestingEmails}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#7AA05A] hover:bg-[#698c4d] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isTestingEmails ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />}
                    <span>Test Firebase Password Reset & Verification Links</span>
                  </button>
                </form>

                <div className="pt-3 border-t border-neutral-200 space-y-2.5">
                  <div className="text-[11px] font-bold text-neutral-700">Server-Side Cutover & Emergency Rollback</div>
                  <input
                    type="text"
                    value={rollbackReason}
                    onChange={(e) => setRollbackReason(e.target.value)}
                    placeholder="Optional audit note for rollback or manual activation"
                    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-hidden focus:border-[#7AA05A]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isSavingMode}
                      onClick={() => handleChangeMode("auto")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        status.cutover.mode === "auto"
                          ? "bg-[#F2F7EE] border-[#7AA05A] text-[#2D5A4A]"
                          : "bg-white border-neutral-300 text-neutral-700"
                      }`}
                    >
                      Auto (20 Nov 2027 IST)
                    </button>
                    <button
                      type="button"
                      disabled={isSavingMode}
                      onClick={() => handleChangeMode("force_firebase")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        status.cutover.mode === "force_firebase"
                          ? "bg-[#2D5A4A] border-[#2D5A4A] text-white"
                          : "bg-white border-neutral-300 text-neutral-700"
                      }`}
                    >
                      Activate Firebase Now
                    </button>
                    <button
                      type="button"
                      disabled={isSavingMode}
                      onClick={() => handleChangeMode("rollback_supabase")}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                        status.cutover.mode === "rollback_supabase"
                          ? "bg-rose-600 border-rose-600 text-white"
                          : "bg-white border-rose-300 text-rose-700 hover:bg-rose-50"
                      }`}
                    >
                      <RotateCcw size={12} />
                      <span>Emergency Rollback</span>
                    </button>
                  </div>

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-neutral-600">
                      Customer Maintenance Banner: <strong>{status.cutover.maintenanceBanner.active ? "Visible" : "Hidden"}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleMaintenanceBanner(!status.cutover.maintenanceBanner.active)}
                      className="px-2.5 py-1 rounded border border-neutral-300 hover:bg-neutral-50 text-[11px] font-bold cursor-pointer"
                    >
                      {status.cutover.maintenanceBanner.active ? "Hide Banner" : "Preview Banner"}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Detailed Readiness Checklist */}
            <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
              <div className="p-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-neutral-900">Pre-Cutover Readiness Checklist</h3>
                <span className="text-[11px] text-neutral-500 inline-flex items-center gap-1">
                  <Sparkles size={12} className="text-[#7AA05A]" /> ₹0 Additional Infrastructure (Firebase Spark Free Tier)
                </span>
              </div>
              <div className="divide-y divide-neutral-100">
                {status.checks.map((chk) => (
                  <div key={chk.id} className="p-3.5 flex items-start justify-between gap-4 text-xs">
                    <div className="flex items-start gap-2.5">
                      {chk.passed ? (
                        <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle size={16} className={chk.critical ? "text-rose-600 shrink-0 mt-0.5" : "text-amber-500 shrink-0 mt-0.5"} />
                      )}
                      <div>
                        <div className="font-bold text-neutral-900">
                          {chk.label}{" "}
                          {chk.critical && (
                            <span className="ml-1 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600">
                              Critical
                            </span>
                          )}
                        </div>
                        <div className="text-neutral-600 mt-0.5 leading-relaxed">{chk.detail}</div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        chk.passed ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {chk.passed ? "PASS" : "BLOCKED"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Spark Free-Tier Limitations & Console Link */}
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-xs text-neutral-600 flex flex-wrap items-center justify-between gap-3">
              <div>
                <strong>Free-Tier Transparency:</strong> Runs on Firebase Spark Plan (₹0) + existing MongoDB Atlas. Spark limits apply (50K free MAUs/month; Firebase Auth built-in daily email quotas — not unlimited). Never enables Blaze billing automatically.
              </div>
              <a
                href={`https://console.firebase.google.com/project/${status.firebase.projectId}/authentication`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold text-[#2D5A4A] hover:underline"
              >
                <span>Open Firebase Auth Console</span>
                <ExternalLink size={12} />
              </a>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
};
